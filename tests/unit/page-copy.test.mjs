// Copia de páginas: nada de las páginas no elegidas debe viajar en el resultado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as PDFLib from '../../assets/vendor/pdf-lib/pdf-lib.esm.min.js';
import { copyPagesClean, outlineFor, pruneResources } from '../../assets/js/core/page-copy.js';
import { N, setOutline, readOutline, removeUnreachable, safeInfo } from '../../assets/js/core/pdf-objects.js';

const { PDFDocument, PDFRawStream, PDFDict, PDFString, StandardFonts, decodePDFRawStream } = PDFLib;
const load = (bytes) => PDFDocument.load(bytes, { updateMetadata: false });

/** Todo el contenido legible del archivo, descomprimido. */
function dump(doc) {
  return doc.context.enumerateIndirectObjects().map(([, obj]) => {
    if (!(obj instanceof PDFRawStream)) return obj.toString();
    let body = '';
    try { body = Buffer.from(decodePDFRawStream(obj).decode()).toString('latin1'); } catch { /* binario */ }
    return obj.dict.toString() + body;
  }).join('\n');
}

const hex = (s) => Buffer.from(s, 'latin1').toString('hex').toUpperCase();

/** Documento de n páginas; `edit` recibe el contexto y las páginas antes de guardar. */
async function source(n, edit) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= n; i++) doc.addPage([300, 400]).drawText(`SECRETO-${i}`, { x: 20, y: 200, font });
  await doc.flush();
  edit?.(doc.context, doc.getPages(), doc);
  return doc.save();
}

async function extract(bytes, indices) {
  const src = await load(bytes);
  const out = await PDFDocument.create();
  (await copyPagesClean(out, src, indices)).forEach((p) => out.addPage(p));
  removeUnreachable(out);
  return load(await out.save());
}

const link = (ctx, dest) => ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 10, 10], ...dest }));

test('un enlace a otra página no arrastra su contenido', async () => {
  const bytes = await source(3, (ctx, pages) => {
    pages[0].node.set(N('Annots'), ctx.obj([
      link(ctx, { Dest: [pages[2].ref, N('Fit')] }),
      link(ctx, { A: ctx.obj({ S: 'GoTo', D: [pages[1].ref, N('Fit')] }) }),
      link(ctx, { A: ctx.obj({ S: 'URI', URI: PDFString.of('https://example.com') }) }),
    ]));
  });
  const doc = await extract(bytes, [0]);
  const text = dump(doc);
  assert.ok(text.includes(hex('SECRETO-1')));
  assert.ok(!text.includes(hex('SECRETO-2')) && !text.includes(hex('SECRETO-3')));
  assert.equal(doc.getPage(0).node.Annots().size(), 1, 'solo queda el enlace externo');
});

test('los enlaces entre páginas copiadas apuntan a su nueva posición', async () => {
  const bytes = await source(3, (ctx, pages) => {
    pages[0].node.set(N('Annots'), ctx.obj([link(ctx, { Dest: [pages[2].ref, N('XYZ'), 10, 20, null] })]));
  });
  const doc = await extract(bytes, [2, 0]);
  const annot = doc.getPage(1).node.Annots().lookup(0);
  const dest = annot.lookup(N('Dest'));
  assert.equal(dest.get(0).tag, doc.getPage(0).ref.tag);
  assert.equal(dest.get(2).asNumber(), 10, 'conserva la posición del destino');
});

test('un /Resources compartido no arrastra las imágenes de otras páginas', async () => {
  const bytes = await source(3, (ctx, pages) => {
    const image = (mark) => ctx.register(ctx.stream(new Uint8Array(3), {
      Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Marca: mark,
    }));
    // Un formulario con sus propios recursos, también compartidos de más
    const form = (mark, inner) => ctx.register(ctx.stream(`/${inner} Do`, {
      Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1], Marca: mark, Resources: nested,
    }));
    const nested = ctx.register(ctx.obj({ XObject: { A: image('InteriorA'), B: image('InteriorB') } }));
    const shared = ctx.obj({ ExtGState: {}, XObject: { 'Im 1': image('FotoUno'), Im2: image('FotoDos'), Fm1: form('FormUno', 'A'), Fm2: form('FormDos', 'B') } });
    shared.set(N('Font'), pages[0].node.Resources().get(N('Font')));
    const ref = ctx.register(shared);
    pages.forEach((p, i) => {
      const fonts = p.node.Resources().lookup(N('Font'));
      for (const [k, v] of fonts.entries()) ctx.lookup(ref).lookup(N('Font')).set(k, v);
      p.node.set(N('Resources'), ref);
      p.node.addContentStream(ctx.register(ctx.stream(i === 0 ? '/Im#201 Do /Fm1 Do' : '/Im2 Do /Fm2 Do')));
    });
  });
  const text = dump(await extract(bytes, [0]));
  for (const kept of ['FotoUno', 'FormUno', 'InteriorA']) assert.ok(text.includes(kept), `falta ${kept}`);
  for (const gone of ['FotoDos', 'FormDos', 'InteriorB']) assert.ok(!text.includes(gone), `sobra ${gone}`);
  assert.ok(text.includes('Helvetica'), 'la fuente usada se conserva');
});

test('si el contenido no se puede leer, los recursos no se tocan', async () => {
  const doc = await load(await source(1, (ctx, pages) => {
    pages[0].node.set(N('Contents'), ctx.register(ctx.stream(new Uint8Array([1, 2, 3]), { Filter: 'FiltroRaro' })));
  }));
  const before = doc.getPage(0).node.Resources().toString();
  assert.equal(pruneResources(doc.getPage(0)), false);
  assert.equal(doc.getPage(0).node.Resources().toString(), before);
});

test('un campo de formulario no arrastra los de otras páginas y conserva su valor', async () => {
  const bytes = await source(2, (ctx, pages, doc) => {
    const parent = ctx.nextRef();
    const kids = pages.map((p) => {
      const w = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Widget', Rect: [0, 0, 50, 20], Parent: parent, P: p.ref }));
      p.node.set(N('Annots'), ctx.obj([w]));
      return w;
    });
    ctx.assign(parent, ctx.obj({ FT: 'Tx', T: PDFString.of('nombre'), V: PDFString.of('Ana'), Kids: kids }));
    doc.catalog.set(N('AcroForm'), ctx.obj({ Fields: [parent] }));
  });
  const doc = await extract(bytes, [0]);
  assert.ok(!dump(doc).includes(hex('SECRETO-2')));
  const widget = doc.getPage(0).node.Annots().lookup(0);
  assert.equal(widget.lookup(N('V')).decodeText(), 'Ana');
  assert.equal(widget.has(N('Parent')), false);
});

test('los marcadores siguen a sus páginas, con niveles', async () => {
  const bytes = await source(4, (_, __, doc) => setOutline(doc, [
    { title: 'Uno', pageIndex: 0, children: [{ title: 'Uno.a', pageIndex: 1 }] },
    { title: 'Dos', pageIndex: 2, children: [{ title: 'Dos.a', pageIndex: 3 }] },
  ]));
  const src = await load(bytes);
  assert.deepEqual(outlineFor(src, [3, 0, 1], 5), [
    { title: 'Uno', pageIndex: 6, children: [{ title: 'Uno.a', pageIndex: 7, children: [] }] },
    { title: 'Dos.a', pageIndex: 5, children: [] }, // su capítulo no se ha copiado: sube de nivel
  ]);
  // Las páginas de otro origen (-1) no reciben marcadores sin destino
  assert.deepEqual(outlineFor(src, [-1, 0]).map((o) => o.pageIndex), [1]);

  const doc = await PDFDocument.create();
  for (let i = 0; i < 3; i++) doc.addPage();
  setOutline(doc, [{ title: 'A', pageIndex: 0, children: [{ title: 'B', pageIndex: 2 }] }]);
  assert.deepEqual(readOutline(await load(await doc.save()), 5), [
    { title: 'A', pageIndex: 0, depth: 0 }, { title: 'B', pageIndex: 2, depth: 1 },
  ]);
});

test('los metadatos con formato inesperado no impiden abrir el PDF', async () => {
  const doc = await PDFDocument.create();
  doc.addPage();
  const info = doc.context.lookup(doc.context.trailerInfo.Info);
  assert.ok(info instanceof PDFDict);
  info.set(N('CreationDate'), PDFString.of('Tue Jan 5 2010'));
  info.set(N('Title'), doc.context.obj(5));
  assert.equal(safeInfo(doc, 'CreationDate'), undefined);
  assert.equal(safeInfo(doc, 'Title'), undefined);
});
