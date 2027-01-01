# Desarrollo

Guía técnica de PDF Manager. La presentación del producto está en el [README](../README.md) y el historial de versiones, en [CHANGELOG.md](../CHANGELOG.md).

## Puesta en marcha

Requisitos: Node.js 20 o superior (21 o superior en Windows).

```bash
npm install          # dependencias de desarrollo (pdf-lib, PDF.js, Playwright)
npm run serve        # http://localhost:8080
npm test             # tests unitarios + E2E (genera los PDFs de prueba)
```

- **Sin compilación**: el sitio son ES modules servidos tal cual. Lo que se publica es exactamente lo que hay en el repositorio.
- **Actualizar librerías**: cambia la versión en `package.json`, `npm install` y `npm run vendor` (copia a `assets/vendor/`, recalcula hashes y regenera `sw.js`).
- **Service worker**: `sw.js` se genera con `npm run sw`; un test falla si está desfasado.
- **Tests**: `tests/unit` (Node) y `tests/e2e` (Playwright + Chromium). Los PDFs de prueba —incluidos uno cifrado y uno «sospechoso» inofensivo para el analizador— los crea `tests/fixtures/make-fixtures.mjs`. Los resultados se comprueban con pdf-lib y, si está instalado, con `qpdf`.
- **Iconos**: `npm run icons` vuelve a generar los PNG si cambia `assets/img/icon.svg`.
- **Despliegue**: GitHub Pages publica la rama `master` tal cual con cada push (Settings → Pages → *Deploy from a branch*).
- **CI**: `.github/workflows/tests.yml` ejecuta los tests unitarios y de navegador en cada push. Es independiente del despliegue: avisa si algo falla, pero no impide que se publique.

## Estructura

```
index.html, 404.html, sw.js, manifest.webmanifest
tools/*.html                 Una página por herramienta
assets/css/                  base (variables y tema), components, layout
assets/js/core/              Núcleo compartido
  app.js                     Cabecera, pie, tema, service worker
  registry.js                Catálogo de herramientas (portada, menús, «Continuar con…»)
  pdf-engine.js              Carga/guardado y gestión de PDFs cifrados
  render.js                  PDF.js: miniaturas diferidas con cola limitada
  page-grid.js, sortable.js  Rejilla de páginas accesible y reordenación táctil
  geometry.js, stamp.js      Dibujo en coordenadas visuales (respeta /Rotate y CropBox)
  optimize.js                Compresión de imágenes y limpieza estructural
  pdf-analyzer.js            Análisis de seguridad y saneado
  pdf-objects.js             Objetos huérfanos, deduplicación, marcadores
  page-copy.js               Copia de páginas sin arrastrar contenido de otras
  text.js                    Texto por líneas, búsqueda y plantillas
  redact.js, nup.js          Geometría de «Censurar» y de «Varias páginas por hoja»
  ranges.js, zip.js, password.js, images.js, …
assets/js/tools/*.js         Lógica de cada herramienta
assets/vendor/               Librerías con versión fijada (no editar a mano)
docs/                        Esta guía y las capturas del README (docs/img, con documentos ficticios)
```

## Añadir una herramienta

1. Añádela a `TOOLS` en `assets/js/core/registry.js`.
2. Crea `tools/<id>.html` (copia la cabecera de otra página: CSP, estilos, `data-tool="<id>"`) y `assets/js/tools/<id>.js` importando `../core/app.js`.
3. Para herramientas de un solo PDF usa `singlePdfTool()`, `runTask()` y `createResultArea()` de `core/tool.js`.
4. Añade un test E2E y ejecuta `npm run sw`.
