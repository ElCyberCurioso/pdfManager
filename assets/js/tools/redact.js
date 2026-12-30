/* ============================================================
   CENSURAR
   Tapa zonas del PDF y elimina lo que hay debajo. Las páginas
   con recuadros se convierten en imagen con la censura ya
   pintada, de modo que el texto original no viaja en el archivo;
   el resto se copia tal cual. Al terminar se vuelve a buscar en
   el resultado lo que se mandó tapar.
   ============================================================ */
import '../core/app.js';
import { $, h, clear, plural } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { toast, createProgress, toggle, setButtonLoading } from '../core/ui.js';
import { loadPlain, createPdf, savePdf } from '../core/pdf-engine.js';
import { copyPagesClean, pruneResources } from '../core/page-copy.js';
import { removeUnreachable, hasFormFields } from '../core/pdf-objects.js';
import { matchBoxes, paintBoxes } from '../core/redact.js';
import { canvasBytes } from '../core/images.js';
import { openRender } from '../core/render.js';
import { FORM_NOTE, singlePdfTool, runTask, yieldToUI, createResultArea, radioValue, createPager, inputNotes } from '../core/tool.js';
import { buildName } from '../core/download.js';

const editor    = $('#editor');
const actionBar = $('#actionBar');
const runBtn    = $('#runBtn');
const undoBtn   = $('#undoBtn');
const findBtn   = $('#findBtn');
const query     = $('#query');
const pageCanvas = $('#pageCanvas');
const layer     = $('#layer');
const progress  = createProgress($('#progress'));
const result    = createResultArea($('#result'), { onRestart: () => tool.reset() });

/** Recuadros por página (índice 0-based), en fracciones de la página visible. */
let boxes = new Map();
const history = [];
const searched = new Set(); // lo buscado, para comprobarlo en el resultado

const pager = createPager($('#pager'), () => showPage());
const tool = singlePdfTool({ dropZone: $('#dropZone'), summary: $('#fileSummary'), onLoad, onReset });

function onLoad(ctx) {
  forget();
  result.hide();
  toggle(editor, true);
  toggle(actionBar, true);
  pager.setTotal(ctx.pageCount);
  paint();
}

function onReset() {
  forget();
  toggle(editor, false);
  toggle(actionBar, false);
  result.hide();
}

/** Los recuadros y las búsquedas son de un documento: no pasan al siguiente. */
function forget() {
  boxes = new Map();
  history.length = 0;
  searched.clear();
  query.value = '';
}

// ---- Cambios sobre los recuadros -------------------------------------
const boxesOn = (page) => boxes.get(page) ?? [];

/** Guarda el estado (para «Deshacer») y aplica un cambio. */
function change(fn) {
  history.push(new Map([...boxes].map(([page, list]) => [page, list.slice()])));
  if (history.length > 50) history.shift();
  fn();
  paint();
}

const EPS = 0.002;
const covers = (a, b) =>
  a.x <= b.x + EPS && a.y <= b.y + EPS && a.x + a.w >= b.x + b.w - EPS && a.y + a.h >= b.y + b.h - EPS;

/** Añade un recuadro, sin repetir zonas ya tapadas. Devuelve si hacía falta. */
function add(page, box) {
  const list = boxesOn(page);
  if (list.some((other) => covers(other, box))) return false;
  boxes.set(page, [...list.filter((other) => !covers(box, other)), box]);
  return true;
}

function removeBox(page, box) {
  change(() => {
    const rest = boxesOn(page).filter((b) => b !== box);
    if (rest.length) boxes.set(page, rest);
    else boxes.delete(page);
  });
}

undoBtn.addEventListener('click', () => {
  if (!history.length) return;
  boxes = history.pop();
  paint();
});
$('#clearBtn').addEventListener('click', () => { if (boxes.size) change(() => { boxes = new Map(); }); });
$('#wholeBtn').addEventListener('click', () => change(() => boxes.set(pager.index, [{ x: 0, y: 0, w: 1, h: 1 }])));
$('#repeatBtn').addEventListener('click', () => {
  const list = boxesOn(pager.index);
  if (!list.length) { toast('Dibuja antes algún recuadro en esta página.', 'info'); return; }
  const total = tool.current.pageCount;
  change(() => { for (let page = 0; page < total; page++) list.forEach((box) => add(page, { ...box })); });
  toast(`Recuadros copiados a las ${total} páginas.`, 'success');
});

// ---- Página y recuadros en pantalla -----------------------------------
async function showPage() {
  const ctx = tool.current;
  if (!ctx) return;
  paint();
  const index = pager.index;
  const r = await ctx.getRender();
  const width = Math.min(760, $('#previewWrap').clientWidth - 32) * Math.min(2, window.devicePixelRatio || 1);
  const off = await r.renderPage(index + 1, { width });
  if (tool.current !== ctx || pager.index !== index) return; // ya se está viendo otra
  pageCanvas.width = off.width;
  pageCanvas.height = off.height;
  pageCanvas.getContext('2d').drawImage(off, 0, 0);
}

const setRect = (el, { x, y, w, h: height }) => Object.assign(el.style, {
  left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${height * 100}%`,
});

function paint() {
  result.hide();
  const page = pager.index;
  clear(layer);
  layer.dataset.color = radioValue('color');
  boxesOn(page).forEach((box, i) => {
    const el = h('div', {
      class: 'redact-box', tabindex: '0', role: 'group', 'data-testid': 'redact-box',
      'aria-label': `Recuadro ${i + 1}. Flechas para moverlo, Mayús y flechas para cambiar su tamaño, Supr para quitarlo`,
      onkeydown: (e) => onBoxKey(e, page, box),
    }, h('button', {
      type: 'button', class: 'redact-box__remove', 'aria-label': `Quitar el recuadro ${i + 1}`,
      onclick: () => removeBox(page, box),
    }, icon('x')));
    setRect(el, box);
    layer.append(el);
  });
  const total = [...boxes.values()].reduce((n, list) => n + list.length, 0);
  $('#boxInfo').textContent = total
    ? `${plural(total, 'recuadro')} en ${plural(boxes.size, 'página')}: ${pageList([...boxes.keys()])}`
    : 'Todavía no hay nada tapado.';
  runBtn.disabled = !total;
  undoBtn.disabled = !history.length;
}

function onBoxKey(e, page, box) {
  if (e.target !== e.currentTarget) return; // teclas del botón «Quitar»
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    removeBox(page, box);
    layer.querySelector('.redact-box')?.focus();
    return;
  }
  const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!move) return;
  e.preventDefault();
  const [dx, dy] = move.map((n) => n * 0.005);
  const next = e.shiftKey
    ? { ...box, w: Math.min(1 - box.x, Math.max(0.005, box.w + dx)), h: Math.min(1 - box.y, Math.max(0.005, box.h + dy)) }
    : { ...box, x: Math.min(1 - box.w, Math.max(0, box.x + dx)), y: Math.min(1 - box.h, Math.max(0, box.y + dy)) };
  const at = boxesOn(page).indexOf(box);
  change(() => boxes.set(page, boxesOn(page).with(at, next)));
  layer.querySelectorAll('.redact-box')[at]?.focus();
}

/** «1, 2, 5…» (páginas 1-based, en orden) */
function pageList(pages, max = 12) {
  const sorted = [...pages].sort((a, b) => a - b).map((p) => p + 1);
  return sorted.slice(0, max).join(', ') + (sorted.length > max ? '…' : '');
}

// Dibujar arrastrando (ratón, dedo o lápiz)
let drawing = null;
const pointAt = (e) => {
  const r = layer.getBoundingClientRect();
  return {
    x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
    y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
  };
};
layer.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('button')) return;
  e.preventDefault();
  layer.setPointerCapture(e.pointerId);
  drawing = { from: pointAt(e), box: null, on: e.target.closest('.redact-box'), ghost: h('div', { class: 'redact-box is-drawing' }) };
  layer.append(drawing.ghost);
});
layer.addEventListener('pointermove', (e) => {
  if (!drawing) return;
  const { from } = drawing;
  const to = pointAt(e);
  drawing.box = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) };
  setRect(drawing.ghost, drawing.box);
});
layer.addEventListener('pointerup', () => {
  if (!drawing) return;
  const { box, on, ghost } = drawing;
  drawing = null;
  ghost.remove();
  const r = layer.getBoundingClientRect();
  if (!box || box.w * r.width < 4 || box.h * r.height < 4) { on?.focus(); return; } // un clic, no un arrastre
  change(() => add(pager.index, box));
});
layer.addEventListener('pointercancel', () => { drawing?.ghost.remove(); drawing = null; });

document.querySelectorAll('input[name="color"]').forEach((r) => r.addEventListener('change', paint));
$('#dpi').addEventListener('change', () => result.hide());

// ---- Buscar y tapar ------------------------------------------------------
const ruler = document.createElement('canvas').getContext('2d');
function measure(text, family) {
  ruler.font = `100px ${family}`;
  return ruler.measureText(text).width;
}

/** Busca un texto en todas las páginas. Devuelve [{page, matches, boxes}]. */
async function findIn(render, text) {
  const found = [];
  for (let page = 0; page < render.numPages; page++) {
    const p = await render.page(page + 1);
    const hit = matchBoxes(await p.getTextContent(), p.getViewport({ scale: 1 }), text, measure);
    if (hit.matches) found.push({ page, ...hit });
  }
  return found;
}

async function coverText() {
  const ctx = tool.current;
  const text = query.value.trim();
  if (!ctx) return;
  if (text.length < 2) { toast('Escribe al menos dos caracteres.', 'info'); return; }
  setButtonLoading(findBtn, true);
  try {
    const found = await findIn(await ctx.getRender(), text);
    if (tool.current !== ctx) return;
    if (!found.length) {
      toast(`No se ha encontrado «${text}». Si es un documento escaneado, tápalo dibujando los recuadros.`, 'warning');
      return;
    }
    searched.add(text);
    change(() => found.forEach(({ page, boxes: list }) => list.forEach((box) => add(page, box))));
    if (!found.some((f) => f.page === pager.index)) pager.go(found[0].page);
    const matches = found.reduce((n, f) => n + f.matches, 0);
    toast(`«${text}»: ${plural(matches, 'vez tapada', 'veces tapadas')} en ${plural(found.length, 'página')}. Revisa que queden bien cubiertas.`, 'success');
  } catch (err) {
    console.error(err);
    toast(`No se pudo buscar en el documento: ${err.message}`, 'error');
  } finally {
    setButtonLoading(findBtn, false);
  }
}
findBtn.addEventListener('click', coverText);
query.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); coverText(); } });

// ---- Guardar ----------------------------------------------------------------
async function save() {
  const ctx = tool.current;
  const color = radioValue('color') === 'white' ? '#ffffff' : '#000000';
  const dpi = Number($('#dpi').value) || 200;
  const src = await loadPlain(ctx.bytes);
  const out = await createPdf();
  // Si no se puede comprobar qué recursos usa una página, podría arrastrar
  // imágenes de otra ya censurada: se convierte también en imagen.
  const asImage = new Set(src.getPages().flatMap((p, i) => (boxes.has(i) || !pruneResources(p) ? [i] : [])));
  const intact = Array.from({ length: ctx.pageCount }, (_, i) => i).filter((i) => !asImage.has(i));
  const copied = new Map((intact.length ? await copyPagesClean(out, src, intact) : []).map((p, k) => [intact[k], p]));
  const render = await ctx.getRender();

  let done = 0;
  for (let i = 0; i < ctx.pageCount; i++) {
    if (copied.has(i)) { out.addPage(copied.get(i)); continue; }
    progress.set((done++ / asImage.size) * 80, `Censurando la página ${i + 1}…`);
    await yieldToUI();
    const size = await render.pageSize(i + 1);
    const canvas = await render.renderPage(i + 1, { dpi });
    paintBoxes(canvas, boxesOn(i), color);
    const img = await out.embedJpg(await canvasBytes(canvas, 'image/jpeg', 0.9));
    canvas.width = canvas.height = 0; // libera memoria
    out.addPage([size.width, size.height]).drawImage(img, { x: 0, y: 0, width: size.width, height: size.height });
  }
  await out.flush();
  removeUnreachable(out);
  progress.set(85, 'Guardando…');
  const bytes = await savePdf(out);

  progress.set(90, 'Comprobando el resultado…');
  const notes = [];
  const check = searched.size ? await openRender(bytes) : null;
  try {
    for (const text of searched) {
      const left = await findIn(check, text);
      if (left.length) notes.push({ type: 'warning', text: `«${text}» sigue apareciendo sin tapar en: página ${pageList(left.map((f) => f.page))}.` });
    }
  } finally { check?.destroy(); }
  progress.set(100, 'Listo');

  notes.push({ type: 'info', text: 'Las páginas censuradas ahora son imágenes: su texto ya no existe en el archivo ni se puede seleccionar. Tampoco se conservan el título, los marcadores ni los adjuntos, que podían contener datos.' });
  if (intact.length && hasFormFields(src)) notes.push(FORM_NOTE);
  notes.push(...inputNotes(ctx));
  result.show({
    title: '¡PDF censurado!',
    meta: plural(boxes.size, 'página censurada', 'páginas censuradas'),
    notes,
    files: [{ name: buildName(ctx.file.name, '_censurado'), data: bytes }],
  });
  toast('PDF censurado', 'success');
}

runBtn.addEventListener('click', () => runTask(runBtn, progress, save));
toggle(editor, false);
toggle(actionBar, false);
