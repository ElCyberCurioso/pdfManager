import { test, expect } from '@playwright/test';
import { openTool, upload, downloadResult, loadPdf, dump } from './helpers.mjs';

const hex = (s) => Buffer.from(s, 'latin1').toString('hex').toUpperCase();

/** Color medio de una zona (en fracciones) de una página del PDF. */
async function pixel(page, bytes, n, fx, fy) {
  return page.evaluate(async ([data, num, x, y]) => {
    const { openRender } = await import(new URL('../assets/js/core/render.js', location.href).href);
    const r = await openRender(new Uint8Array(data));
    const c = await r.renderPage(num, { width: 600 });
    const p = c.getContext('2d').getImageData(Math.round(x * c.width), Math.round(y * c.height), 1, 1).data;
    await r.destroy();
    return Array.from(p.slice(0, 3));
  }, [Array.from(bytes), n, fx, fy]);
}

test('buscar y tapar elimina el texto del archivo y no toca el resto', async ({ page }) => {
  const errors = await openTool(page, 'redact');
  await upload(page, 'contract.pdf');
  await expect(page.getByTestId('run')).toBeDisabled();
  await page.locator('#query').fill('maria gómez');
  await page.locator('#query').press('Enter');
  await expect(page.locator('#boxInfo')).toHaveText('2 recuadros en 2 páginas: 1, 3');
  await page.locator('#query').fill('12345678z');
  await page.locator('#findBtn').click();
  await expect(page.locator('#boxInfo')).toHaveText('3 recuadros en 2 páginas: 1, 3');
  await page.getByTestId('run').click();
  await expect(page.locator('#result')).toContainText('2 páginas censuradas');
  await expect(page.locator('#result')).not.toContainText('sigue apareciendo');

  const { name, bytes } = await downloadResult(page);
  expect(name).toBe('contract_censurado.pdf');
  const doc = await loadPdf(bytes);
  expect(doc.getPageCount()).toBe(4);
  expect(doc.getTitle()).toBeUndefined(); // «Contrato de María Gómez»
  const all = dump(doc);
  for (const secret of ['María', 'MARIA', '12345678Z', 'Contrato, hoja 1', 'Contrato, hoja 3']) {
    expect(all).not.toContain(hex(secret));
    expect(all).not.toContain(secret);
  }
  // Ni las imágenes originales de las hojas censuradas; sí las demás
  expect(all).not.toMatch(/Marca \/Pagina[13]/);
  expect(all).toMatch(/Marca \/Pagina2/);
  expect(all).toContain(hex('Condiciones generales'));
  // El nombre queda en negro; el texto de más abajo, sin tapar
  expect(await pixel(page, bytes, 1, 0.24, 1 - 703 / 841.89)).toEqual([0, 0, 0]);
  expect(await pixel(page, bytes, 1, 0.24, 1 - 670 / 841.89)).toEqual([255, 255, 255]);
  expect(errors).toEqual([]);
});

test('dibujar, deshacer, quitar, mover con el teclado y repetir en todas', async ({ page }) => {
  await openTool(page, 'redact');
  await upload(page, 'contract.pdf');
  const layer = page.getByTestId('redact-layer');
  const box = page.getByTestId('redact-box');
  await expect.poll(async () => (await layer.boundingBox()).height).toBeGreaterThan(300);
  const draw = async (x0, y0, x1, y1) => {
    await layer.scrollIntoViewIfNeeded();
    const r = await layer.boundingBox();
    await page.mouse.move(r.x + r.width * x0, r.y + r.height * y0);
    await page.mouse.down();
    await page.mouse.move(r.x + r.width * x1, r.y + r.height * y1, { steps: 4 });
    await page.mouse.up();
  };
  await draw(0.1, 0.2, 0.5, 0.3);
  await expect(box).toHaveCount(1);
  await draw(0.6, 0.9, 0.9, 0.8); // en sentido contrario
  await expect(box).toHaveCount(2);
  await draw(0.15, 0.22, 0.4, 0.28); // dentro de lo ya tapado: no añade nada
  await expect(box).toHaveCount(2);
  await page.locator('#undoBtn').click();
  await page.locator('#undoBtn').click();
  await expect(box).toHaveCount(1);

  const left = () => box.first().evaluate((el) => parseFloat(el.style.left));
  const before = await left();
  await box.first().focus();
  await page.keyboard.press('ArrowRight');
  expect(await left()).toBeCloseTo(before + 0.5, 3);
  await page.locator('#repeatBtn').click();
  await expect(page.locator('#boxInfo')).toHaveText('4 recuadros en 4 páginas: 1, 2, 3, 4');
  await box.first().focus();
  await page.keyboard.press('Delete');
  await expect(page.locator('#boxInfo')).toHaveText('3 recuadros en 3 páginas: 2, 3, 4');
  await page.locator('#clearBtn').click();
  await expect(page.getByTestId('run')).toBeDisabled();

  // Página entera en blanco
  await page.locator('#wholeBtn').click();
  await page.locator('input[name=color][value=white]').check();
  await page.getByTestId('run').click();
  const { bytes } = await downloadResult(page);
  expect(await pixel(page, bytes, 1, 0.12, 1 - 767 / 841.89)).toEqual([255, 255, 255]);
});

test('avisa si lo buscado sigue visible y si no hay nada que tapar', async ({ page }) => {
  await openTool(page, 'redact');
  await upload(page, 'contract.pdf');
  await page.locator('#query').fill('no existe');
  await page.locator('#findBtn').click();
  await expect(page.locator('.toast-warning')).toContainText('No se ha encontrado');
  await page.locator('#query').fill('hoja');
  await page.locator('#findBtn').click();
  await expect(page.getByTestId('redact-box')).toHaveCount(2); // «hoja 1» y «primera hoja»
  await page.locator('#pager').getByRole('button', { name: 'Página siguiente' }).click();
  await expect(page.getByTestId('redact-box')).toHaveCount(1);
  await page.getByTestId('redact-box').hover();
  await page.getByRole('button', { name: 'Quitar el recuadro 1' }).click();
  await page.getByTestId('run').click();
  await expect(page.locator('#result')).toContainText('«hoja» sigue apareciendo sin tapar en: página 2');
});
