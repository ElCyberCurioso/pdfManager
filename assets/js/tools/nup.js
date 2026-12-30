/* ============================================================
   VARIAS PÁGINAS POR HOJA
   2, 4, 6, 9 o 16 páginas por cara, o folleto listo para
   imprimir a doble cara y plegar. La vista previa usa el mismo
   código que el guardado.
   ============================================================ */
import '../core/app.js';
import { $, debounce, plural } from '../core/dom.js';
import { toast, createProgress, toggle } from '../core/ui.js';
import { loadPlain, createPdf, savePdf } from '../core/pdf-engine.js';
import { parsePageList } from '../core/ranges.js';
import { PAPERS, planSheets, chooseGrid, drawSheets } from '../core/nup.js';
import { pageFrame } from '../core/geometry.js';
import { N, removeUnreachable } from '../core/pdf-objects.js';
import { openRender } from '../core/render.js';
import { singlePdfTool, runTask, yieldToUI, createResultArea, radioValue, createPager, inputNotes } from '../core/tool.js';
import { buildName } from '../core/download.js';

const MARGINS = { none: 0, small: 5, large: 12 }; // mm
const mm = (v) => v * 72 / 25.4;

const editor    = $('#editor');
const actionBar = $('#actionBar');
const runBtn    = $('#runBtn');
const canvas    = $('#previewCanvas');
const stage     = $('#previewWrap');
const errorEl   = $('#previewError');
const infoEl    = $('#sheetInfo');
const progress  = createProgress($('#progress'));
const result    = createResultArea($('#result'), { onRestart: () => tool.reset() });

let previewToken = 0;
let sheetCount = 0;

const refresh = debounce(renderPreview, 120);
const pager = createPager($('#pager'), () => refresh());
const tool = singlePdfTool({ dropZone: $('#dropZone'), summary: $('#fileSummary'), onLoad, onReset });

const onOption = (e) => { if (!e.target.closest('#pager')) sync(); };
editor.addEventListener('input', onOption);
editor.addEventListener('change', onOption);
runBtn.addEventListener('click', () => runTask(runBtn, progress, save));

function onLoad() {
  toggle(editor, true);
  toggle(actionBar, true);
  sheetCount = 0;
  sync();
}

function onReset() {
  previewToken++;
  toggle(editor, false);
  toggle(actionBar, false);
  result.hide();
}

/** Ajustes actuales → reparto de páginas y geometría de la hoja. */
function plan() {
  const ctx = tool.current;
  const booklet = radioValue('mode') === 'booklet';
  const perSheet = booklet ? 2 : Number(radioValue('per'));
  const list = $('#pages').value.trim();
  const pages = list ? parsePageList(list, ctx.pageCount) : Array.from({ length: ctx.pageCount }, (_, i) => i);
  const margin = mm(MARGINS[radioValue('margin')] ?? 0);
  const gap = booklet ? 0 : margin;
  const { vw, vh } = pageFrame(ctx.doc.getPage(pages[0]));
  const grid = chooseGrid(perSheet, PAPERS[$('#paper').value] ?? PAPERS.a4, { w: vw, h: vh }, {
    margin, gap, fixed: booklet ? { cols: 2, rows: 1 } : null,
  });
  return {
    pages, booklet,
    sheets: planSheets(pages, { perSheet, booklet }),
    draw: { grid, margin, gap, border: $('#border').checked, byColumns: !booklet && $('#order').value === 'columns' },
  };
}

function sync() {
  if (!tool.current) return;
  result.hide();
  const booklet = radioValue('mode') === 'booklet';
  toggle($('#gridOpts'), !booklet);
  toggle($('#bookletHint'), booklet);
  try {
    const p = plan();
    const papers = p.booklet ? p.sheets.length / 2 : p.sheets.length;
    infoEl.textContent = p.booklet
      ? `${plural(p.pages.length, 'página')} → ${plural(papers, 'hoja')} a doble cara`
      : `${plural(p.pages.length, 'página')} → ${plural(papers, 'cara')}`;
    errorEl.hidden = true;
    runBtn.disabled = false;
    if (p.sheets.length !== sheetCount) { sheetCount = p.sheets.length; pager.setTotal(sheetCount); }
    refresh();
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.hidden = false;
    runBtn.disabled = true;
  }
}

/** Monta un PDF con las caras indicadas. */
async function build(sheets, draw) {
  const src = await loadPlain(tool.current.bytes);
  const out = await createPdf();
  await drawSheets(out, src, sheets, draw);
  await out.flush(); // escribe las páginas incrustadas antes de limpiar
  removeUnreachable(out);
  return savePdf(out);
}

async function renderPreview() {
  if (!tool.current) return;
  const my = ++previewToken;
  stage.classList.add('is-loading');
  try {
    const p = plan();
    const sheet = p.sheets[Math.min(pager.index, p.sheets.length - 1)];
    const r = await openRender(await build([sheet], p.draw));
    try {
      if (my !== previewToken) return;
      const off = await r.renderPage(1, { width: 640 * Math.min(2, window.devicePixelRatio || 1) });
      if (my !== previewToken) return;
      canvas.width = off.width;
      canvas.height = off.height;
      canvas.getContext('2d').drawImage(off, 0, 0);
    } finally { r.destroy(); }
  } catch (err) {
    if (my !== previewToken) return;
    errorEl.textContent = err.message;
    errorEl.hidden = false;
  } finally {
    if (my === previewToken) stage.classList.remove('is-loading');
  }
}

/** ¿Hay anotaciones visibles (que no sean enlaces) en esas páginas? */
function hasVisibleAnnotations(doc, pages) {
  return pages.some((i) => {
    const annots = doc.getPage(i).node.lookup(N('Annots'));
    return Array.from({ length: annots?.size?.() ?? 0 }, (_, k) => annots.lookup(k))
      .some((a) => a?.get && ![N('Link'), N('Popup')].includes(a.get(N('Subtype'))));
  });
}

async function save() {
  const ctx = tool.current;
  const p = plan();
  p.draw.onSheet = async (i) => {
    if (i % 5) return;
    progress.set(20 + (i / p.sheets.length) * 60, `Montando ${i + 1} de ${p.sheets.length}…`);
    await yieldToUI();
  };
  progress.set(10, 'Leyendo páginas…');
  const bytes = await build(p.sheets, p.draw);
  progress.set(100, 'Listo');
  const notes = inputNotes(ctx);
  if (p.booklet) notes.push({ type: 'info', text: 'Imprímelo a doble cara, girando por el lado corto y al 100 % (sin «ajustar a la página»). Después pliega las hojas juntas por el centro.' });
  if (hasVisibleAnnotations(ctx.doc, p.pages)) notes.push({ type: 'warning', text: 'Los comentarios y los campos de formulario del original no aparecen en el resultado.' });
  result.show({
    title: p.booklet ? '¡Folleto listo!' : '¡Hojas montadas!',
    meta: infoEl.textContent,
    notes,
    files: [{ name: buildName(ctx.file.name, p.booklet ? '_folleto' : `_${radioValue('per')}_por_hoja`), data: bytes }],
  });
  toast('PDF creado', 'success');
}

toggle(editor, false);
toggle(actionBar, false);
