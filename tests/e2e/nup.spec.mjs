import { test, expect } from '@playwright/test';
import { openTool, upload, downloadResult, loadPdf, dump } from './helpers.mjs';

/** Texto de cada página con su posición, leído con PDF.js. */
const layout = (page, bytes) => page.evaluate(async (data) => {
  const { openRender } = await import(new URL('../assets/js/core/render.js', location.href).href);
  const r = await openRender(new Uint8Array(data));
  const out = [];
  for (let n = 1; n <= r.numPages; n++) {
    const p = await r.page(n);
    const vp = p.getViewport({ scale: 1 });
    const items = (await p.getTextContent()).items.filter((i) => /^Página \d+$/.test(i.str))
      .map((i) => ({ text: i.str, pos: vp.convertToViewportPoint(i.transform[4], i.transform[5]), dir: [Math.sign(Math.round(i.transform[0])), Math.sign(Math.round(i.transform[1]))] }));
    out.push({ w: Math.round(vp.width), h: Math.round(vp.height), items });
  }
  await r.destroy();
  return out;
}, Array.from(bytes));

test('4 páginas por hoja, en orden de lectura', async ({ page }) => {
  const errors = await openTool(page, 'nup');
  await upload(page, 'sample-10.pdf');
  await page.locator('input[name=per][value="4"]').check();
  await expect(page.locator('#sheetInfo')).toHaveText('10 páginas → 3 caras');
  await page.locator('#border').check();
  await page.getByTestId('run').click();
  const { name, bytes } = await downloadResult(page);
  expect(name).toBe('sample-10_4_por_hoja.pdf');
  const sheets = await layout(page, bytes);
  expect(sheets.map((s) => [s.w, s.h])).toEqual([[595, 842], [595, 842], [595, 842]]);
  expect(sheets.map((s) => s.items.length)).toEqual([4, 4, 2]);
  const at = Object.fromEntries(sheets[0].items.map((i) => [i.text, i.pos]));
  expect(at['Página 2'][0]).toBeGreaterThan(at['Página 1'][0] + 200);
  expect(Math.abs(at['Página 2'][1] - at['Página 1'][1])).toBeLessThan(1);
  expect(at['Página 3'][1]).toBeGreaterThan(at['Página 1'][1] + 300);
  expect(errors).toEqual([]);
});

test('folleto: orden de imposición y páginas giradas derechas', async ({ page }) => {
  await openTool(page, 'nup');
  await upload(page, 'sample-3.pdf'); // la tercera tiene /Rotate 90
  await page.locator('input[name=mode][value=booklet]').check();
  await expect(page.locator('#sheetInfo')).toHaveText('3 páginas → 1 hoja a doble cara');
  await page.getByTestId('run').click();
  const { name, bytes } = await downloadResult(page);
  expect(name).toBe('sample-3_folleto.pdf');
  const [front, back] = await layout(page, bytes);
  expect([front.w, front.h]).toEqual([842, 595]);
  expect(front.items.map((i) => i.text)).toEqual(['Página 1']);
  expect(front.items[0].pos[0]).toBeGreaterThan(421); // a la derecha del pliegue
  expect(back.items.map((i) => i.text).sort()).toEqual(['Página 2', 'Página 3']);
  const third = back.items.find((i) => i.text === 'Página 3');
  expect(third.pos[0]).toBeGreaterThan(421);
  expect(third.dir).toEqual([0, -1]); // girada 90° a la derecha, como se ve en el original
  await expect(page.locator('#result')).toContainText('doble cara');
});

test('no arrastra páginas que no se han elegido', async ({ page }) => {
  await openTool(page, 'nup');
  await upload(page, 'contract.pdf');
  await page.locator('#pages').fill('9');
  await expect(page.locator('#previewError')).toBeVisible();
  await expect(page.getByTestId('run')).toBeDisabled();
  await page.locator('#pages').fill('2, 4');
  await expect(page.locator('#sheetInfo')).toHaveText('2 páginas → 1 cara');
  await page.getByTestId('run').click();
  const { bytes } = await downloadResult(page);
  const doc = await loadPdf(bytes);
  const all = dump(doc);
  expect(all).toMatch(/Pagina2/);
  expect(all).toMatch(/Pagina4/);
  expect(all).not.toMatch(/Pagina[13]/);
});
