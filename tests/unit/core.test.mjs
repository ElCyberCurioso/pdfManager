// Funciones puras: texto, nombres de archivo, imágenes, imposición y censura.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findInItems, formatTemplate, itemsToText } from '../../assets/js/core/text.js';
import { buildName, sanitizeFilename } from '../../assets/js/core/download.js';
import { sniffImage, jpegOrientation } from '../../assets/js/core/images.js';
import { PAPERS, planSheets, chooseGrid } from '../../assets/js/core/nup.js';
import { matchBoxes } from '../../assets/js/core/redact.js';

const item = (str, extra = {}) => ({ str, transform: [10, 0, 0, 10, 0, 0], width: str.length * 5, height: 10, ...extra });
const found = (items, query) => findInItems(items, query).map((m) => m.map((p) => items[p.item].str.slice(p.from, p.to)).join('|'));

test('buscar: sin tildes ni mayúsculas, entre fragmentos y saltos de línea', () => {
  assert.deepEqual(found([item('Doña MARÍA Gómez y maria gomez')], 'maría gómez'), ['MARÍA Gómez', 'maria gomez']);
  assert.deepEqual(found([item('Mar'), item('ía Gó'), item('mez')], 'Maria Gomez'), ['Mar|ía Gó|mez']);
  assert.deepEqual(found([item('María', { hasEOL: true }), item('Gómez')], 'maria gomez'), ['María|Gómez']);
  assert.deepEqual(found([item('A  B')], 'a b').length, 1);
  assert.deepEqual(found([item('Mari\u0301a')], 'maría').length, 1, 'tilde escrita como carácter aparte');
  assert.deepEqual(found([item('nada')], '   '), []);
  assert.deepEqual(found([item('a.c abc')], 'a.c'), ['a.c'], 'no es una expresión regular');
});

test('plantillas y texto por líneas', () => {
  const date = new Date(2024, 0, 2);
  assert.equal(formatTemplate('{n}/{TOTAL} {archivo} {fecha}', { n: 1, total: 9, file: "a$&b$'", date }), "1/9 a$&b$' 2/1/2024");
  assert.equal(itemsToText([item('Hola'), item('mundo', { transform: [10, 0, 0, 10, 24, 0] }), item('Otra', { transform: [10, 0, 0, 10, 0, -20] })]), 'Hola mundo\nOtra');
});

test('nombres de archivo válidos en cualquier sistema', () => {
  assert.equal(sanitizeFilename('a/b:c*?.pdf').includes('/'), false);
  assert.doesNotMatch(sanitizeFilename('CON.pdf'), /^CON\.pdf$/i);
  const long = buildName(`${'ñ'.repeat(300)}.pdf`, '_firmado');
  assert.ok(long.endsWith('_firmado.pdf') && long.length <= 180, long.length);
  assert.doesNotThrow(() => encodeURIComponent(buildName(`${'😀'.repeat(200)}.pdf`, '_x')), 'no parte un emoji por la mitad');
  assert.equal(buildName('informe.PDF', '_dividido', 'zip'), 'informe_dividido.zip');
});

test('formato de imagen por contenido', () => {
  const iso = (...brands) => new Uint8Array([0, 0, 0, 8 + 8 + 4 * (brands.length - 1), ...Buffer.from(`ftyp${brands[0]}\0\0\0\0${brands.slice(1).join('')}`, 'latin1')]);
  assert.equal(sniffImage(iso('avif', 'mif1', 'miaf')), 'avif');
  assert.equal(sniffImage(iso('mif1', 'avif')), 'avif');
  assert.equal(sniffImage(iso('heic', 'mif1')), 'heic');
  assert.equal(sniffImage(iso('isom', 'mp42')), null, 'un vídeo no es una imagen');
  assert.equal(jpegOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 40, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x49, 0x49])), 1, 'EXIF cortado');
});

test('varias por hoja: reparto y folleto', () => {
  assert.deepEqual(planSheets([0, 1, 2, 3, 4], { perSheet: 4 }), [[0, 1, 2, 3], [4, null, null, null]]);
  assert.deepEqual(planSheets([0, 1, 2, 3, 4, 5, 6, 7], { booklet: true }), [[7, 0], [1, 6], [5, 2], [3, 4]]);
  assert.deepEqual(planSheets([0, 1, 2, 3, 4], { booklet: true }), [[null, 0], [1, null], [null, 2], [3, 4]]);
});

test('varias por hoja: papel y rejilla que aprovechan mejor el espacio', () => {
  const shape = ({ cols, rows, w, h }) => `${cols}x${rows}${w > h ? 'h' : 'v'}`;
  const portrait = { w: 595, h: 842 }, slide = { w: 960, h: 540 };
  assert.equal(shape(chooseGrid(2, PAPERS.a4, portrait)), '2x1h');
  assert.equal(shape(chooseGrid(4, PAPERS.a4, portrait)), '2x2v');
  assert.equal(shape(chooseGrid(2, PAPERS.a4, slide)), '1x2v');
  assert.equal(shape(chooseGrid(2, PAPERS.a4, slide, { fixed: { cols: 2, rows: 1 } })), '2x1h');
  assert.throws(() => chooseGrid(16, PAPERS.a4, portrait, { margin: 400 }), /margen/);
});

test('censura: los recuadros cubren la coincidencia, también en páginas giradas', () => {
  const measure = (s) => s.length;
  const content = { items: [item('DNI 12345678Z', { transform: [10, 0, 0, 10, 100, 700], width: 130 })], styles: {} };
  const upright = { width: 600, height: 800, convertToViewportPoint: (x, y) => [x, 800 - y] };
  const { matches, boxes: [b] } = matchBoxes(content, upright, '12345678z', measure);
  assert.equal(matches, 1);
  assert.ok(b.x * 600 < 140 && (b.x + b.w) * 600 > 230, 'cubre de la primera a la última cifra');
  assert.ok(b.x * 600 > 120, 'no tapa la palabra anterior');
  assert.ok(b.y * 800 < 90 && (b.y + b.h) * 800 > 100, 'cubre toda la altura');
  const turned = { width: 800, height: 600, convertToViewportPoint: (x, y) => [y, x] };
  const { boxes: [t] } = matchBoxes(content, turned, '12345678z', measure);
  assert.ok(t.h * 600 > 90 && t.w * 800 < 20, 'el recuadro gira con la página');
});
