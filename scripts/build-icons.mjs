/* ============================================================
   BUILD-ICONS — Genera los iconos PNG a partir de icon.svg con
   Chromium (Playwright). iOS y algunos lanzadores de Android no
   admiten iconos SVG.

   Uso: npm run icons        (solo hace falta si cambia icon.svg)
   ============================================================ */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'img');
const svg = readFileSync(join(dir, 'icon.svg'), 'utf8');
const background = /<rect[^>]*fill="(#[0-9a-f]{6})"/i.exec(svg)[1];

// full: fondo hasta el borde (el sistema recorta la forma); scale: tamaño del dibujo.
const ICONS = [
  { name: 'icon-192.png', size: 192 },
  { name: 'icon-512.png', size: 512 },
  { name: 'icon-maskable-512.png', size: 512, full: true, scale: 0.82 }, // zona segura: 80 % central
  { name: 'apple-touch-icon.png', size: 180, full: true },
];

const browser = await chromium.launch();
try {
  for (const { name, size, full = false, scale = 1 } of ICONS) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const side = Math.round(size * scale);
    await page.setContent(`<style>
      body { margin: 0; height: 100vh; display: grid; place-items: center; background: ${full ? background : 'transparent'}; }
      svg { width: ${side}px; height: ${side}px; display: block; }
    </style>${svg}`);
    writeFileSync(join(dir, name), await page.screenshot({ omitBackground: !full }));
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(`Iconos generados en ${dir}`);
