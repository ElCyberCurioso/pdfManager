/* ============================================================
   PAGE COPY — Copia de páginas entre documentos sin arrastrar
   contenido ajeno.

   PDFDocument.copyPages() copia TODO lo que la página referencia.
   Si contiene un enlace interno («ir a la página 5»), la página 5
   entera viaja dentro del resultado aunque no se haya elegido: el
   archivo engorda, el enlace queda roto y, sobre todo, quien
   reciba el «extracto» puede recuperar páginas que no debía ver.

   Lo mismo pasa con los recursos: muchos programas comparten un
   único diccionario /Resources entre todas las páginas, así que
   copiar una arrastra las imágenes de todas las demás.

   copyPagesClean() deja fuera las páginas no elegidas y los
   recursos que la página no usa, rehace los enlaces entre las que
   sí están y elimina los que apuntan a páginas que ya no existen.
   Módulo sin DOM: se prueba con node --test.
   ============================================================ */
import { PDFLib } from './libs.js';
import { N, destResolver, readOutline, inheritedValue } from './pdf-objects.js';

const { PDFDict, PDFArray, PDFName, PDFStream, PDFRawStream } = PDFLib;

const MARK = 'pdfm-page-';
const DEAD = `${MARK}none`;
const FIELD_KEYS = ['FT', 'Ff', 'V', 'DV', 'DA', 'Q', 'MaxLen', 'Opt', 'TU'];

const prepared = new WeakSet();

const annotsOf = (pageNode) => {
  const a = pageNode.lookup(N('Annots'));
  return a instanceof PDFArray ? a : null;
};

/** Un widget hereda datos de su campo padre: los copia y corta el vínculo. */
function detachWidget(annot) {
  let parent = annot.lookup(N('Parent'));
  for (let guard = 0; parent instanceof PDFDict && guard < 32; guard++) {
    for (const key of FIELD_KEYS) {
      const value = parent.get(N(key));
      if (value !== undefined && !annot.has(N(key))) annot.set(N(key), value);
    }
    parent = parent.lookup(N('Parent'));
  }
  annot.delete(N('Parent')); // /Parent → /Kids llevaría a widgets de otras páginas
}

// ---- Recursos que la página no usa ----------------------------------
const PRUNABLE = ['XObject', 'Pattern', 'Shading', 'ExtGState', 'Font', 'Properties'];
const NAME_TOKEN = /\/([^\s()<>[\]{}/%]+)/g;

/** Bytes → texto con un carácter por byte, como lee los nombres pdf-lib. */
function latin1(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return out;
}

/** Contenido descomprimido de un stream. Lanza un error si no se puede leer. */
function decoded(stream) {
  if (!(stream instanceof PDFRawStream)) throw new Error('Stream no legible');
  return latin1(PDFLib.decodePDFRawStream(stream).decode());
}

const streamsIn = (dict) => (dict instanceof PDFDict ? dict.keys().map((k) => dict.lookup(k)) : [])
  .flatMap((v) => (v instanceof PDFStream ? [v] : streamsIn(v)));

/**
 * Deja en `holder` (página, formulario o patrón) solo los recursos cuyo
 * nombre aparece en su contenido. Es prudente: ante la duda, conserva.
 */
function pruneHolder(holder, resources, contents, done) {
  const used = new Set();
  const scanned = new Set();
  const scan = (stream) => {
    if (scanned.has(stream)) return;
    scanned.add(stream);
    for (const [, token] of decoded(stream).matchAll(NAME_TOKEN)) used.add(N(token));
  };
  contents.forEach(scan);

  const usedIn = (category) => {
    const dict = resources.lookup(N(category));
    return dict instanceof PDFDict ? dict.keys().filter((k) => used.has(k)).map((k) => dict.lookup(k)) : [];
  };
  // Lo que no declara recursos propios usa los de quien lo contiene.
  for (let before = -1; before !== used.size;) {
    before = used.size;
    for (const s of [...usedIn('XObject'), ...usedIn('Pattern')]) {
      if (s instanceof PDFStream && s.dict.get(N('Subtype')) !== N('Image') && !s.dict.has(N('Resources'))) scan(s);
    }
    for (const font of usedIn('Font')) {
      if (font instanceof PDFDict && font.get(N('Subtype')) === N('Type3') && !font.has(N('Resources'))) streamsIn(font.lookup(N('CharProcs'))).forEach(scan);
    }
  }

  const own = holder.context.obj({});
  for (const [key, value] of resources.entries()) own.set(key, value);
  for (const category of PRUNABLE) {
    const dict = resources.lookup(N(category));
    if (!(dict instanceof PDFDict)) continue;
    const kept = holder.context.obj({});
    for (const [key, value] of dict.entries()) if (used.has(key)) kept.set(key, value);
    own.set(N(category), kept);
  }

  for (const s of [...usedIn('XObject'), ...usedIn('Pattern')]) {
    if (!(s instanceof PDFStream) || done.has(s)) continue;
    done.add(s);
    const inner = s.dict.lookup(N('Resources'));
    if (s.dict.get(N('Subtype')) !== N('Image') && inner instanceof PDFDict) pruneHolder(s.dict, inner, [s], done);
  }
  holder.set(N('Resources'), own);
}

/**
 * Quita de una página los recursos que no usa.
 * @param {PDFLib.PDFPage} page
 * @returns {boolean} false si su contenido no se puede leer (no se toca)
 */
export function pruneResources(page) {
  const { node } = page;
  const context = node.context;
  const found = context.lookup(inheritedValue(node, 'Resources'));
  if (!(found instanceof PDFDict)) return true;
  const contents = node.lookup(N('Contents'));
  const list = contents instanceof PDFArray ? contents.asArray().map((r) => context.lookup(r)) : [contents];
  const looks = (annotsOf(node)?.asArray() ?? [])
    .map((a) => context.lookup(a))
    .flatMap((a) => (a instanceof PDFDict ? streamsIn(a.lookup(N('AP'))) : []))
    .filter((s) => !s.dict.has(N('Resources')));
  try {
    pruneHolder(node, found, [...list, ...looks].filter(Boolean), new Set());
    return true;
  } catch {
    return false;
  }
}

/**
 * Deja el documento de origen listo para copiar: sustituye las
 * referencias a páginas de los enlaces por una marca con su índice.
 */
function prepareSource(src) {
  if (prepared.has(src)) return;
  prepared.add(src);
  const { resolve, explicit } = destResolver(src);
  const ctx = src.context;

  const markDest = (dest) => {
    const index = resolve(dest);
    const target = explicit(dest);
    const view = target ? target.asArray().slice(1) : [N('Fit')];
    return ctx.obj([N(index >= 0 ? `${MARK}${index}` : DEAD), ...view]);
  };

  for (const page of src.getPages()) {
    page.node.delete(N('B')); // hilos de artículos: enlazan con otras páginas
    const annots = annotsOf(page.node);
    if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) {
      const annot = annots.lookup(i);
      if (!(annot instanceof PDFDict)) continue;
      annot.delete(N('P')); // se vuelve a poner tras copiar
      const popup = annot.lookup(N('Popup'));
      if (popup instanceof PDFDict) popup.delete(N('P'));
      if (annot.get(N('Subtype')) === N('Widget') && annot.has(N('Parent'))) detachWidget(annot);

      const action = annot.lookup(N('A'));
      if (annot.has(N('Dest'))) annot.set(N('Dest'), markDest(annot.get(N('Dest'))));
      else if (action instanceof PDFDict && action.get(N('S')) === N('GoTo')) {
        annot.set(N('Dest'), markDest(action.get(N('D'))));
        annot.delete(N('A'));
      }
    }
  }
}

/** Convierte las marcas en referencias a las páginas del documento nuevo. */
function relink(copied, indices) {
  const target = new Map();
  indices.forEach((srcIndex, i) => { if (!target.has(srcIndex)) target.set(srcIndex, copied[i].ref); });

  for (const page of copied) {
    const annots = annotsOf(page.node);
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const annot = annots.lookup(i);
      if (!(annot instanceof PDFDict)) continue;
      annot.set(N('P'), page.ref);
      const dest = annot.lookup(N('Dest'));
      const mark = dest instanceof PDFArray ? dest.get(0) : null;
      if (!(mark instanceof PDFName) || !mark.decodeText().startsWith(MARK)) continue;
      const ref = target.get(Number(mark.decodeText().slice(MARK.length)));
      if (ref) dest.set(0, ref);
      else if (annot.get(N('Subtype')) === N('Link')) annots.remove(i);
      else annot.delete(N('Dest'));
    }
  }
}

/**
 * Copia páginas de `src` a `out` (sin añadirlas todavía).
 * `src` se modifica: usa un documento recién cargado con loadPlain().
 *
 * @param {PDFLib.PDFDocument} out
 * @param {PDFLib.PDFDocument} src
 * @param {number[]} indices  índices 0-based, se pueden repetir
 * @returns {Promise<PDFLib.PDFPage[]>}
 */
export async function copyPagesClean(out, src, indices) {
  prepareSource(src);
  const wanted = new Set(indices);
  const pages = src.getPages();
  for (const i of wanted) {
    if (prepared.has(pages[i])) continue;
    prepared.add(pages[i]);
    pruneResources(pages[i]);
  }
  const hidden = pages.filter((_, i) => !wanted.has(i));
  // Red de seguridad: cualquier otra referencia a una página no elegida
  // (acciones, extensiones…) encontrará un diccionario vacío.
  for (const p of hidden) src.context.assign(p.ref, src.context.obj({}));
  let copied;
  try {
    copied = await out.copyPages(src, indices);
  } finally {
    for (const p of hidden) src.context.assign(p.ref, p.node);
  }
  relink(copied, indices);
  return copied;
}

/**
 * Marcadores del original que siguen teniendo sentido tras copiar `indices`.
 * Si un marcador apunta a una página que no está, sus hijos suben de nivel.
 *
 * @param {PDFLib.PDFDocument} src
 * @param {number[]} indices  páginas copiadas, en su nuevo orden (-1: página de otro origen)
 * @param {number} [offset]   posición de la primera en el documento nuevo
 * @returns {{title: string, pageIndex: number, children: Array}[]}
 */
export function outlineFor(src, indices, offset = 0) {
  const position = new Map();
  indices.forEach((srcIndex, i) => { if (srcIndex >= 0 && !position.has(srcIndex)) position.set(srcIndex, offset + i); });
  const root = [];
  const stack = [{ depth: -1, children: root }];
  for (const item of readOutline(src, 32)) {
    while (stack[stack.length - 1].depth >= item.depth) stack.pop();
    if (!position.has(item.pageIndex)) continue;
    const node = { title: item.title, pageIndex: position.get(item.pageIndex), children: [] };
    stack[stack.length - 1].children.push(node);
    stack.push({ depth: item.depth, children: node.children });
  }
  return root;
}

