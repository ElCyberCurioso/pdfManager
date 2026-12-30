/* ============================================================
   DOWNLOAD — Descarga de resultados y nombres de archivo.
   ============================================================ */

export const MIME = {
  pdf: 'application/pdf',
  zip: 'application/zip',
  png: 'image/png',
  jpg: 'image/jpeg',
  txt: 'text/plain;charset=utf-8',
  json: 'application/json',
};

/**
 * Descarga bytes o un Blob con el nombre indicado.
 * @param {Uint8Array|Blob} data
 * @param {string} filename
 * @param {string} [type]
 */
export function saveFile(data, filename, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: type || guessType(filename) });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = sanitizeFilename(filename);
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function guessType(name) {
  const ext = name.split('.').pop().toLowerCase();
  return MIME[ext === 'jpeg' ? 'jpg' : ext] || 'application/octet-stream';
}

const MAX_NAME = 180;
// Nombres reservados por Windows, con o sin extensión (CON, nul.pdf…).
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?=\.|$)/i;

/** Recorta sin partir un emoji u otro carácter de dos unidades UTF-16. */
function truncate(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, Math.max(1, max));
  return /[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/**
 * Quita caracteres no válidos en nombres de archivo de Windows/macOS/Linux.
 * Si hay que acortar el nombre, conserva la extensión.
 */
export function sanitizeFilename(name) {
  const clean = String(name)
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '_')
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '');
  if (!clean) return 'documento';
  const ext = clean.match(/\.[a-z0-9]{1,5}$/i)?.[0] ?? '';
  const base = truncate(clean.slice(0, clean.length - ext.length), MAX_NAME - ext.length);
  return `${base}${ext}`.replace(RESERVED, '$1_');
}

/** "informe.pdf" → "informe" */
export function stem(name) {
  return String(name || 'documento').replace(/\.[a-z0-9]{1,5}$/i, '') || 'documento';
}

/** Construye un nombre: buildName('informe.pdf', '_rotado') → 'informe_rotado.pdf' */
export function buildName(originalName, suffix = '', ext = 'pdf') {
  const tail = `${suffix}.${ext}`;
  return sanitizeFilename(`${truncate(stem(originalName), MAX_NAME - tail.length)}${tail}`);
}
