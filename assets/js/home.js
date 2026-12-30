/* ============================================================
   PORTADA — Catálogo de herramientas con buscador. También se
   puede empezar por el archivo: se suelta (o se elige, se pega o
   se abre desde el sistema) y el catálogo queda reducido a las
   herramientas que lo admiten.
   ============================================================ */
import './core/app.js';
import { $, h } from './core/dom.js';
import { icon } from './core/icons.js';
import { TOOLS, CATEGORIES, toolById, toolUrl } from './core/registry.js';
import { initDropZone, sniffFile, MAX_SIZE } from './core/file-handler.js';
import { putHandoff } from './core/handoff.js';
import { toast, formatBytes, toggle, fileSummary } from './core/ui.js';

const catalog = $('#catalog');
const search = $('#search');
const empty = $('#empty');

/** Normaliza para buscar sin tildes ni mayúsculas. */
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// ---- Archivos elegidos antes que la herramienta ------------------
let chosen = null; // {files: File[], kind: 'pdf'|'image'}

/** ¿Puede la herramienta abrir lo que se ha elegido? */
const accepts = (tool) => !chosen || (tool.input === chosen.kind && (chosen.files.length === 1 || Boolean(tool.multiple)));

const cards = new Map();
function card(t) {
  const el = h('a', { href: toolUrl(t), class: 'tool-card', 'data-tool': t.id },
    h('div', { class: 'tool-card__icon' }, icon(t.icon)),
    t.isNew ? h('span', { class: 'badge badge-primary tool-card__new' }, 'Nuevo') : null,
    h('div', { class: 'tool-card__body' },
      h('h3', { class: 'tool-card__title' }, t.title),
      h('p', { class: 'tool-card__desc' }, t.desc)));
  el._haystack = norm(`${t.title} ${t.desc} ${t.keywords || ''}`);
  cards.set(t.id, el);
  return el;
}

catalog.replaceChildren(...CATEGORIES.map((cat) =>
  h('section', { class: 'tools-category', 'data-category': cat.id, 'aria-labelledby': `cat-${cat.id}` },
    h('h2', { class: 'tools-category__title', id: `cat-${cat.id}` }, cat.name),
    h('div', { class: 'tools-grid' }, TOOLS.filter((t) => t.category === cat.id).map(card)))));

function filter() {
  const terms = norm(search.value.trim()).split(/\s+/).filter(Boolean);
  let visible = 0;
  for (const el of cards.values()) {
    const ok = accepts(toolById(el.dataset.tool)) && terms.every((t) => el._haystack.includes(t));
    el.hidden = !ok;
    if (ok) visible++;
  }
  catalog.querySelectorAll('.tools-category').forEach((sec) => {
    sec.hidden = !sec.querySelector('.tool-card:not([hidden])');
  });
  empty.hidden = visible > 0;
}

search.addEventListener('input', filter);
search.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const first = catalog.querySelector('.tool-card:not([hidden])');
    if (first) first.click(); // con archivo elegido, también lo lleva
  } else if (e.key === 'Escape') {
    search.value = '';
    filter();
  }
});
// «/» enfoca el buscador (como en GitHub)
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !e.target.closest('input, textarea, select')) {
    e.preventDefault();
    search.focus();
  }
});

// ---- Empezar por el archivo ---------------------------------------
const dropZone = $('#dropZone');
const chosenBox = $('#chosen');

async function choose(files) {
  const kinds = await Promise.all(files.map(sniffFile));
  const kind = kinds.find(Boolean);
  if (!kind) { toast('Solo se pueden abrir archivos PDF e imágenes.', 'error'); return; }
  const valid = files.filter((f, i) => kinds[i] === kind && f.size <= MAX_SIZE);
  if (!valid.length) { toast(`El archivo supera el límite de ${formatBytes(MAX_SIZE)}.`, 'error'); return; }
  if (valid.length < files.length) toast('Se han descartado los archivos demasiado grandes o de otro tipo.', 'warning');
  chosen = { files: valid, kind };
  search.value = '';

  const options = TOOLS.filter(accepts);
  if (options.length === 1) { await openWith(options[0]); return; } // no hay nada que elegir
  chosenBox.replaceChildren(
    h('h2', { class: 'tools-start__title' }, '¿Qué quieres hacer con este archivo?'),
    fileSummary(valid[0], formatBytes(valid[0].size), release));
  toggle(chosenBox, true);
  toggle(dropZone, false);
  filter();
  chosenBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
  catalog.querySelector('.tool-card:not([hidden])')?.focus({ preventScroll: true });
}

/** Vuelve al catálogo completo. */
function release() {
  chosen = null;
  toggle(chosenBox, false);
  toggle(dropZone, true);
  filter();
}

/** Abre una herramienta con los archivos elegidos ya cargados. */
async function openWith(tool) {
  try {
    const files = await Promise.all(chosen.files.map(async (f) => ({
      name: f.name, type: f.type, bytes: new Uint8Array(await f.arrayBuffer()),
    })));
    await putHandoff(files);
    location.href = `${toolUrl(tool)}#handoff`;
  } catch (err) {
    console.error(err);
    toast('No se pudo pasar el archivo a la herramienta. Ábrela y selecciónalo allí.', 'error');
    release();
  }
}

catalog.addEventListener('click', (e) => {
  const link = e.target.closest('.tool-card');
  if (!link || !chosen || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  openWith(toolById(link.dataset.tool));
});

initDropZone(dropZone, { accept: 'any', multiple: true, onFiles: choose });
dropZone.querySelector('input').accept = '.pdf,application/pdf,image/*';

// Aplicación instalada: PDFs abiertos desde el explorador de archivos.
window.launchQueue?.setConsumer(async ({ files }) => {
  if (files?.length) choose(await Promise.all(files.map((f) => f.getFile())));
});
