import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { openTool, upload, downloadResult, fixture, loadPdf, pageTexts } from './helpers.mjs';

async function drawSignature(page) {
  const pad = page.locator('#padCanvas');
  await pad.scrollIntoViewIfNeeded();
  const b = await pad.boundingBox();
  await page.mouse.move(b.x + 30, b.y + b.height * 0.6);
  await page.mouse.down();
  for (let i = 0; i <= 25; i++) await page.mouse.move(b.x + 30 + i * 9, b.y + b.height * 0.6 - Math.sin(i / 3) * 25);
  await page.mouse.up();
}

test('dibuja una firma, la mueve y la aplica en la última página', async ({ page }) => {
  const errors = await openTool(page, 'sign');
  await upload(page, 'sample-3.pdf');
  await expect(page.getByTestId('run')).toBeDisabled();
  await drawSignature(page);
  const box = page.locator('#signBox');
  await expect(box).toBeVisible();
  await expect(page.getByTestId('run')).toBeEnabled();
  // Mover con el teclado
  await box.focus();
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowUp');
  await page.locator('input[name=where][value=last]').check();
  await page.locator('#addDate').check();
  await page.getByTestId('run').click();
  const { name, bytes } = await downloadResult(page);
  expect(name).toBe('sample-3_firmado.pdf');
  const texts = await pageTexts(bytes);
  expect(texts[0]).not.toMatch(/ Do/);
  expect(texts[2]).toMatch(/ Do/);
  expect(texts[2]).toMatch(/Tj/); // fecha
  expect((await loadPdf(bytes)).getPageCount()).toBe(3);
  expect(errors).toEqual([]);
});

test('firma escrita en todas las páginas', async ({ page }) => {
  await openTool(page, 'sign');
  await upload(page, 'sample-3.pdf');
  await page.getByRole('tab', { name: 'Escribir' }).click();
  await page.locator('#typedName').fill('Ana Pérez');
  await expect(page.locator('#signBox')).toBeVisible();
  await page.locator('input[name=where][value=all]').check();
  await page.getByTestId('run').click();
  const { bytes } = await downloadResult(page);
  const texts = await pageTexts(bytes);
  expect(texts.every((t) => / Do/.test(t))).toBe(true);
});

test('la firma dibujada conserva sus proporciones en el móvil y se puede borrar', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openTool(page, 'sign');
  await upload(page, 'sample-3.pdf');
  // La página va encima del recuadro: al pintarse lo desplaza hacia abajo
  await expect.poll(() => page.locator('#pageCanvas').evaluate((c) => c.height)).toBeGreaterThan(300);
  const pad = page.locator('#padCanvas');
  await pad.scrollIntoViewIfNeeded();
  const b = await pad.boundingBox();
  // Un cuadrado de 80 px
  const [x, y] = [b.x + 60, b.y + 25];
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (const [dx, dy] of [[80, 0], [80, 80], [0, 80], [0, 0]]) await page.mouse.move(x + dx, y + dy, { steps: 5 });
  await page.mouse.up();
  const size = await page.locator('#signPreview canvas').evaluate((c) => c.width / c.height);
  expect(size).toBeGreaterThan(0.93);
  expect(size).toBeLessThan(1.07);
  await page.locator('#padUndo').click();
  await expect(page.locator('#signBox')).toBeHidden();
  await expect(page.getByTestId('run')).toBeDisabled();
});

/** Espera a que el lienzo muestre la página n de sample-3.pdf y no otra (ni en negro, ni a medias). */
async function expectPageShown(page, n) {
  const bytes = Array.from(readFileSync(fixture('sample-3.pdf')));
  await expect.poll(() => page.evaluate(async (data) => {
    const { openRender } = await import(new URL('../assets/js/core/render.js', location.href).href);
    const shown = document.querySelector('#pageCanvas');
    const { width, height } = shown;
    const pixels = (c) => c.getContext('2d').getImageData(0, 0, width, height).data;
    const seen = pixels(shown);
    const doc = await openRender(new Uint8Array(data));
    const wrong = []; // por página, fracción de píxeles claramente distintos
    for (let k = 1; k <= doc.numPages; k++) {
      const real = pixels(await doc.renderPage(k, { width }));
      let count = 0;
      for (let i = 0; i < seen.length; i += 4) if (Math.abs(seen[i] - real[i]) > 100 || seen[i + 3] !== real[i + 3]) count++;
      wrong.push(count / (width * height));
    }
    await doc.destroy();
    const best = Math.min(...wrong);
    return best < 0.001 ? wrong.indexOf(best) + 1 : `ninguna (${wrong.map((w) => w.toFixed(3))})`;
  }, bytes), { timeout: 8000 }).toBe(n);
}

test('cambiar de página antes de que termine de pintarse muestra la correcta', async ({ page }) => {
  const errors = await openTool(page, 'sign');
  await upload(page, 'sample-3.pdf');
  await expectPageShown(page, 1);
  await page.getByRole('button', { name: 'Página siguiente' }).click();
  await expectPageShown(page, 2);
  // Vuelve a la 1 y, en cuanto empieza a pintarse, otra vez a la 2
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      observer.disconnect();
      document.querySelector('#pager [aria-label="Página siguiente"]').click();
    });
    observer.observe(document.querySelector('#pageCanvas'), { attributes: true });
    document.querySelector('#pager [aria-label="Página anterior"]').click();
  });
  await expect(page.getByRole('spinbutton', { name: 'Página' })).toHaveValue('2');
  await expectPageShown(page, 2);
  // Y con dos clics seguidos, sin esperar a nada
  await page.evaluate(() => {
    const click = (name) => document.querySelector(`#pager [aria-label="${name}"]`).click();
    click('Página anterior'); click('Página siguiente'); click('Página siguiente');
  });
  await expectPageShown(page, 3);
  expect(errors).toEqual([]);
});
