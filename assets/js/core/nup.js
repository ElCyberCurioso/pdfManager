/* ============================================================
   NUP — Imposición: varias páginas por hoja y folletos.
   El reparto (planSheets, chooseGrid) es puro y se prueba con
   node --test; drawSheets dibuja con pdf-lib.
   ============================================================ */
import { PDFLib } from './libs.js';
import { pageFrame, rotatedPlacement } from './geometry.js';
import { chunkPages } from './ranges.js';
import { N } from './pdf-objects.js';
import { pruneResources } from './page-copy.js';

/** Tamaños de papel en puntos, en vertical. */
export const PAPERS = {
  a4: [595.28, 841.89],
  a3: [841.89, 1190.55],
  letter: [612, 792],
};

/**
 * Reparte páginas en caras de papel.
 * @param {number[]} pages     índices de página, en orden de lectura
 * @param {{perSheet?: number, booklet?: boolean}} opts
 * @returns {(number|null)[][]} cada cara: páginas por hueco (null = en blanco)
 */
export function planSheets(pages, { perSheet = 2, booklet = false } = {}) {
  if (!booklet) {
    return chunkPages(pages.length, perSheet).map((slots) => {
      const side = slots.map((i) => pages[i]);
      while (side.length < perSheet) side.push(null);
      return side;
    });
  }
  // Folleto: cada hoja plegada lleva 4 páginas; la primera cara une la
  // última con la primera, el dorso la segunda con la penúltima, etc.
  const total = Math.ceil(pages.length / 4) * 4;
  const at = (i) => pages[i] ?? null;
  const sides = [];
  for (let s = 0; s < total / 4; s++) {
    sides.push([at(total - 1 - 2 * s), at(2 * s)]);
    sides.push([at(2 * s + 1), at(total - 2 - 2 * s)]);
  }
  return sides;
}

/**
 * Elige filas, columnas y orientación del papel para que las páginas
 * salgan lo más grandes posible.
 * @param {number} perSheet
 * @param {[number, number]} paper   en vertical
 * @param {{w: number, h: number}} page  tamaño visible de la página tipo
 * @param {{margin?: number, gap?: number, fixed?: {cols: number, rows: number}}} [opts]
 */
export function chooseGrid(perSheet, paper, page, { margin = 0, gap = 0, fixed = null } = {}) {
  const shapes = [];
  if (fixed) shapes.push(fixed);
  else for (let cols = 1; cols <= perSheet; cols++) if (perSheet % cols === 0) shapes.push({ cols, rows: perSheet / cols });
  let best = null;
  for (const [w, h] of [paper, [paper[1], paper[0]]]) {
    for (const { cols, rows } of shapes) {
      const cellW = (w - 2 * margin - gap * (cols - 1)) / cols;
      const cellH = (h - 2 * margin - gap * (rows - 1)) / rows;
      if (cellW <= 0 || cellH <= 0) continue;
      const scale = Math.min(cellW / page.w, cellH / page.h);
      if (!best || scale > best.scale + 1e-6) best = { w, h, cols, rows, cellW, cellH, scale };
    }
  }
  if (!best) throw new Error('El margen es demasiado grande para este papel.');
  return best;
}

/**
 * Dibuja las caras indicadas en `out`.
 * @param {PDFLib.PDFDocument} out
 * @param {PDFLib.PDFDocument} src   documento desechable (se le quitan las anotaciones)
 * @param {(number|null)[][]} sheets
 * @param {{grid: ReturnType<typeof chooseGrid>, margin?: number, gap?: number,
 *          border?: boolean, byColumns?: boolean, onSheet?: (i: number) => Promise<void>|void}} opts
 */
export async function drawSheets(out, src, sheets, { grid, margin = 0, gap = 0, border = false, byColumns = false, onSheet }) {
  const all = src.getPages();
  const used = [...new Set(sheets.flat())].filter((i) => i !== null);
  // Solo interesa el contenido: los enlaces y los recursos compartidos
  // arrastrarían otras páginas.
  for (const i of used) {
    all[i].node.delete(N('Annots'));
    all[i].node.delete(N('B'));
    pruneResources(all[i]);
  }
  const drawable = used.filter((i) => all[i].node.Contents()); // las páginas vacías no se pueden incrustar
  const embedded = new Map();
  if (drawable.length) {
    const boxes = drawable.map((i) => {
      const { x, y, width, height } = all[i].getCropBox();
      return { left: x, bottom: y, right: x + width, top: y + height };
    });
    const list = await out.embedPages(drawable.map((i) => all[i]), boxes);
    drawable.forEach((i, k) => embedded.set(i, list[k]));
  }

  for (let s = 0; s < sheets.length; s++) {
    await onSheet?.(s);
    const sheet = out.addPage([grid.w, grid.h]);
    sheets[s].forEach((index, slot) => {
      if (index === null) return;
      const col = byColumns ? Math.floor(slot / grid.rows) : slot % grid.cols;
      const row = byColumns ? slot % grid.rows : Math.floor(slot / grid.cols);
      const { vw, vh, rot } = pageFrame(all[index]);
      const k = Math.min(grid.cellW / vw, grid.cellH / vh);
      const w = vw * k, h = vh * k;
      const x = margin + col * (grid.cellW + gap) + (grid.cellW - w) / 2;
      const y = grid.h - margin - row * (grid.cellH + gap) - (grid.cellH + h) / 2;
      if (embedded.has(index)) sheet.drawPage(embedded.get(index), rotatedPlacement(rot, x, y, w, h));
      if (border) sheet.drawRectangle({ x, y, width: w, height: h, borderWidth: 0.5, borderColor: PDFLib.rgb(0.6, 0.6, 0.6) });
    });
  }
}
