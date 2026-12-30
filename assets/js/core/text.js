/* ============================================================
   TEXT — Texto de las páginas: reconstrucción de líneas,
   búsqueda con posición y plantillas de numeración.
   Módulo puro (sin DOM), probado con node --test.
   ============================================================ */

/**
 * Convierte los fragmentos de PDF.js en texto con saltos de línea.
 * @param {{str:string, transform:number[], width:number, height:number, hasEOL?:boolean}[]} items
 */
export function itemsToText(items) {
  let out = '';
  let last = null;
  for (const it of items) {
    if (typeof it.str !== 'string') continue;
    const [, , , d, x, y] = it.transform;
    const size = Math.abs(d) || it.height || 10;
    if (last) {
      const sameLine = Math.abs(y - last.y) < size * 0.5;
      if (!sameLine && !last.eol) out += '\n';
      else if (sameLine && !last.eol) {
        const gap = x - (last.x + last.width);
        if (gap > size * 0.15 && !/\s$/.test(out) && !/^\s/.test(it.str)) out += ' ';
      }
    }
    out += it.str;
    if (it.hasEOL) out += '\n';
    last = { x, y, width: it.width, eol: Boolean(it.hasEOL) };
  }
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Sustituye {n}, {total}, {fecha} y {archivo} en una plantilla. */
export function formatTemplate(tpl, { n, total, file, date = new Date() }) {
  const values = { n: String(n), total: String(total), fecha: date.toLocaleDateString('es-ES'), archivo: file };
  return tpl.replace(/\{(n|total|fecha|archivo)\}/gi, (_, key) => values[key.toLowerCase()]);
}

/** Una letra sin tilde ni mayúscula (siempre un solo carácter). */
const fold = (ch) => [...ch.normalize('NFD')][0].toLowerCase()[0];

/**
 * Busca un texto en los fragmentos de PDF.js, sin distinguir tildes ni
 * mayúsculas y aunque esté repartido entre varios fragmentos.
 *
 * @param {{str: string, hasEOL?: boolean}[]} items
 * @param {string} query
 * @returns {{item: number, from: number, to: number}[][]}
 *   una lista de tramos por coincidencia: letras [from, to) de cada fragmento
 */
export function findInItems(items, query) {
  const clean = query.normalize('NFC').trim().replace(/\s+/g, ' ');
  const needle = clean.split('').map(fold).join('');
  if (!needle) return [];
  let text = '';
  const origin = []; // posición en text → {item, index} (o null en los espacios añadidos)
  const push = (ch, from) => {
    if (/\s/.test(ch)) {
      if (!text || text.endsWith(' ')) return; // espacios seguidos cuentan como uno
      ch = ' ';
    }
    text += ch;
    origin.push(from);
  };
  items.forEach((it, item) => {
    if (typeof it.str !== 'string') return;
    for (let index = 0; index < it.str.length; index++) {
      if (/\p{M}/u.test(it.str[index])) continue; // tilde suelta tras su letra
      push(fold(it.str[index]), { item, index });
    }
    if (it.hasEOL) push(' ', null);
  });

  const matches = [];
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) {
    const parts = [];
    for (const o of origin.slice(at, at + needle.length)) {
      if (!o) continue;
      const last = parts[parts.length - 1];
      if (last?.item === o.item) last.to = o.index + 1;
      else parts.push({ item: o.item, from: o.index, to: o.index + 1 });
    }
    matches.push(parts);
  }
  return matches;
}
