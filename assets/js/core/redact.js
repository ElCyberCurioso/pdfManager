/* ============================================================
   REDACT — Geometría de «Censurar»: de una búsqueda de texto a
   los recuadros que la tapan, y pintado sobre la imagen final.
   Los recuadros son fracciones (0–1) de la página tal como se
   ve, con origen arriba a la izquierda.
   ============================================================ */
import { findInItems } from './text.js';

const clamp = (v) => Math.min(1, Math.max(0, v));

/**
 * Recuadros que cubren cada aparición de `query`.
 * El ancho de cada letra se estima con `measure`, así que se añade
 * un margen: conviene que la persona revise el resultado.
 *
 * @param {{items: Array, styles: Object}} content  de page.getTextContent()
 * @param {{width: number, height: number, convertToViewportPoint: Function}} viewport
 * @param {string} query
 * @param {(text: string, family: string) => number} measure
 * @returns {{matches: number, boxes: {x: number, y: number, w: number, h: number}[]}}
 */
export function matchBoxes(content, viewport, query, measure) {
  const found = findInItems(content.items, query);
  const boxes = found.flat().map(({ item, from, to }) => {
    const it = content.items[item];
    const style = content.styles?.[it.fontName] ?? {};
    const [a, b, c, d, x, y] = it.transform;
    const size = Math.hypot(c, d) || it.height || 10;
    const up = [c / size, d / size];
    const pad = size * 0.15;

    // Rectángulo de t0 a t1 en el sentido de la escritura y de s0 a s1 en el otro.
    const cover = (along, across, [t0, t1], [s0, s1]) => toBox(
      [[t0, s0], [t0, s1], [t1, s0], [t1, s1]]
        .map(([t, s]) => [x + along[0] * t + across[0] * s, y + along[1] * t + across[1] * s]), viewport);

    if (style.vertical) { // escritura vertical: se tapa el fragmento entero
      return cover([-up[0], -up[1]], [up[1], -up[0]], [-pad, it.height + pad], [-size * 0.6, size * 0.6]);
    }
    const len = Math.hypot(a, b) || 1;
    const family = style.fontFamily || 'sans-serif';
    const whole = measure(it.str, family) || 1;
    let f0 = measure(it.str.slice(0, from), family) / whole;
    let f1 = measure(it.str.slice(0, to), family) / whole;
    if (it.dir === 'rtl') [f0, f1] = [1 - f1, 1 - f0];
    // En vertical: desde los rasgos descendentes (g, ç) a las mayúsculas con tilde.
    return cover([a / len, b / len], up, [f0 * it.width - pad, f1 * it.width + pad], [-size * 0.3, size * 1.05]);
  });
  return { matches: found.length, boxes };
}

/** Caja envolvente, en fracciones de página, de unos puntos del PDF. */
function toBox(points, viewport) {
  const view = points.map(([px, py]) => viewport.convertToViewportPoint(px, py));
  const xs = view.map((p) => clamp(p[0] / viewport.width));
  const ys = view.map((p) => clamp(p[1] / viewport.height));
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** Tapa los recuadros con color opaco, redondeando siempre hacia fuera. */
export function paintBoxes(canvas, boxes, color) {
  const g = canvas.getContext('2d');
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = color;
  for (const b of boxes) {
    const x0 = Math.floor(b.x * canvas.width), y0 = Math.floor(b.y * canvas.height);
    const x1 = Math.ceil((b.x + b.w) * canvas.width), y1 = Math.ceil((b.y + b.h) * canvas.height);
    g.fillRect(x0, y0, x1 - x0, y1 - y0);
  }
  g.restore();
}
