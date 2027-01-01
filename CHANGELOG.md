# Historial de cambios

## 2.1.1

- **Firmar mostraba una página equivocada o en negro** si se cambiaba de página mientras la anterior aún se estaba pintando.

## 2.1

Fallos corregidos (cada uno con su test):

- **Dividir, Unir y Organizar podían incluir páginas que no se habían elegido.** Si una página extraída tenía un enlace a otra, o compartía con ella el diccionario de recursos, el contenido o las imágenes de esa otra página viajaban ocultos en el resultado. Ahora `core/page-copy.js` copia solo lo que cada página usa, rehace los enlaces internos y quita los que ya no llevan a ningún sitio.
- **Comprimir estropeaba imágenes** en tintas planas, paletas o Lab, y las que usan transparencia por color. Ahora se dejan como están.
- Dividir y Organizar perdían los **marcadores**, y Unir los propios de cada archivo. Se conservan.
- Un PDF con fechas o título en un formato inesperado hacía fallar varias herramientas.
- La firma dibujada se **deformaba en pantallas estrechas**, y seguía aplicándose después de borrar los trazos.
- Marca de agua: pulsar el botón antes de que terminara de leerse la imagen daba error.
- Los nombres largos perdían la extensión, y los reservados de Windows (`CON`, `AUX`…) no se podían guardar.
- El service worker podía guardar copias antiguas de los archivos al actualizarse.
- `npm run test:unit` no ejecutaba **ningún** test en Windows y aun así terminaba bien.

Además: aviso cuando el PDF está firmado digitalmente o tiene formularios que se verán afectados, mensajes claros para fotos HEIC e imágenes dañadas, iconos PNG y accesos directos de la aplicación instalada, y apertura de PDFs desde el explorador de archivos (Chrome y Edge de escritorio).

## 2.0 (revisión del código)

Fallos de la versión anterior, verificados con pruebas reales antes de corregirlos:

- **«Proteger PDF» no cifraba**: la `pdf-lib` estándar ignora las opciones de contraseña y el PDF salía en claro mientras la interfaz decía «¡PDF protegido!». Además, con «Permitir impresión» marcado lanzaba un `TypeError` (`PDFLib.PrintingAllowedValues` no existe).
- **«Desbloquear» nunca funcionaba**: la `pdf-lib` estándar no descifra y, como el error contiene «encrypt», mostraba «Contraseña incorrecta» incluso con la clave buena.
- **PDF.js 3.11.174 vulnerable a [CVE-2024-4367](https://github.com/advisories/GHSA-wgrm-67xf-hhpq)** (ejecución de JavaScript arbitrario al abrir un PDF malicioso). Actualizado a PDF.js 6.4 con `isEvalSupported: false` y `enableXfa: false`.
- **Cadena de suministro**: `pdf-lib` se cargaba de `unpkg.com/pdf-lib` **sin versión fijada ni SRI**. Ahora todas las librerías están vendorizadas con versión fijada (ver `assets/vendor/versions.json`, con hashes SHA-384 que comprueban los tests) y cada página declara una **CSP** que impide cargar código de terceros.
- **DOM-XSS**: en «Unir» el nombre del archivo se insertaba con `innerHTML`; un PDF llamado `<img src=x onerror=…>.pdf` (nombre válido en macOS/Linux) ejecutaba código en la página. Ahora todo dato externo se inserta como texto (y un test lo vigila).
- **Unir: arrastrar para reordenar no funcionaba** (la variable `dragSrc` era local a cada elemento) y el DnD de HTML5 no funciona en móviles. Sustituido por un componente con Pointer Events (ratón, lápiz y táctil, con auto-scroll y alternativa por teclado).
- **Comprimir (modo imagen) encogía las páginas** al 75–90 % de su tamaño físico y las rasterizaba a 54–72 ppp, perdiendo además el texto. Ahora se recomprimen solo las imágenes y el texto sigue siendo vectorial.
- **Marca de agua**: la vista previa no coincidía con el resultado (otra fuente y otras métricas) y no respetaba páginas giradas (`/Rotate`) ni el `CropBox`. Ahora la vista previa es el PDF real renderizado.
- El workflow `deploy.yml` escuchaba la rama `main`, que no existe; solo desplegaba `static.yml`, que publicaba el repositorio entero.
- Rendimiento: al cargar se renderizaban todas las miniaturas de golpe (bloqueante con PDFs grandes) y cada vista volvía a parsear el PDF. Ahora se parsea una vez y solo se renderizan las miniaturas visibles, con concurrencia limitada.

Además, durante el desarrollo aparecieron dos comportamientos de `@cantoo/pdf-lib` que se corrigen en `assets/js/core/pdf-engine.js` y `pdf-objects.js`: al descifrar conservaba el antiguo stream XRef con `/Encrypt` (el resultado se detectaba otra vez como cifrado) y escribe en el archivo **todos** los objetos aunque nadie los referencie (al «borrar» metadatos o JavaScript, seguían dentro del PDF).
