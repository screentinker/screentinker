# Vendored front-end libraries

Third-party libraries committed directly to the repo (not fetched from a CDN or built
from npm) so self-hosted / air-gapped instances work with no external dependency and no
build step.

**Anything added here ships in the release tarball**, so it must carry its licence notice —
a minified bundle usually has its headers stripped, which is exactly when the notice has to
be kept as a separate file next to it. Record the licence below and add a `<name>.LICENSE`.
Binary files (such as the pdf.js `.wasm` codecs) also get their source and sha256 recorded in
[`docs/vendored-binaries.md`](../../docs/vendored-binaries.md).

## redoc.standalone.js
- **Library:** Redoc — renders the OpenAPI reference served at `/docs`.
- **Version:** 2.3.9
- **Licence:** MIT — Copyright (c) 2015-present, Rebilly, Inc. Full text in
  [`redoc.LICENSE`](redoc.LICENSE). The bundle itself carries no header (stripped by the
  upstream minifier), which is why the notice is kept separately.
- **Source:** https://cdn.redoc.ly/redoc/v2.3.9/bundles/redoc.standalone.js
- **Why committed:** the API reference must render on offline instances — no CDN, no build step.
- **Regenerate / update:**
  ```sh
  curl -sL https://cdn.redoc.ly/redoc/v2.3.9/bundles/redoc.standalone.js \
    -o frontend/vendor/redoc.standalone.js
  # drop the trailing sourcemap comment (the .map is intentionally not vendored)
  sed -i '/sourceMappingURL=redoc.standalone.js.map/d' frontend/vendor/redoc.standalone.js
  ```

## pdfjs/
- **Library:** pdf.js (`pdfjs-dist`) — renders an uploaded PDF to one image per page, in the
  uploader's browser, so the pages reach the server as ordinary PNGs. The server never parses a
  PDF and carries no PDF dependency; see `frontend/js/components/pdf-pages.js`.
- **Version:** 6.3.289
- **Licence:** Apache-2.0 — Copyright Mozilla Foundation. Full text in
  [`pdfjs/pdfjs.LICENSE`](pdfjs/pdfjs.LICENSE). The three optional image codecs under `wasm/`
  each carry their own permissive notice beside them: OpenJPEG (BSD-2-Clause, `openjpeg.LICENSE`),
  the JBIG2 decoder (Apache-2.0, `jbig2.LICENSE`) and qcms colour management (MIT, `qcms.LICENSE`).
  All are on the licence gate's ALLOW list. `quickjs-eval.wasm` (PDF form scripting) is
  deliberately NOT vendored — page rendering does not need it.
- **Files:** `pdf.min.mjs` (API), `pdf.worker.min.mjs` (loaded as a same-origin Web Worker),
  `wasm/{openjpeg,jbig2,qcms_bg}.wasm` (JPEG 2000 / JBIG2 / ICC, hit by scanned PDFs).
- **Why committed:** offline instances and no build step, same as Redoc. It is loaded lazily —
  the dashboard imports it only when someone actually uploads a PDF, so the 1.7 MB never lands
  on a session that does not.
- ⚠️ The dashboard CSP needs `'wasm-unsafe-eval'` in `script-src` for the codecs (it allows
  WebAssembly compilation only, NOT `eval`). Worker and wasm are same-origin, so `'self'` covers them.
- **Regenerate / update:**
  ```sh
  cd "$(mktemp -d)" && npm pack pdfjs-dist@6.3.289 --silent && tar xzf pdfjs-dist-*.tgz
  V=<repo>/frontend/vendor/pdfjs
  cp package/build/pdf.min.mjs package/build/pdf.worker.min.mjs "$V"/
  cp package/wasm/{openjpeg,jbig2,qcms_bg}.wasm "$V"/wasm/
  cp package/LICENSE "$V"/pdfjs.LICENSE
  cat package/wasm/LICENSE_OPENJPEG package/wasm/LICENSE_PDFJS_OPENJPEG > "$V"/wasm/openjpeg.LICENSE
  cat package/wasm/LICENSE_JBIG2    package/wasm/LICENSE_PDFJS_JBIG2    > "$V"/wasm/jbig2.LICENSE
  cat package/wasm/LICENSE_QCMS     package/wasm/LICENSE_PDFJS_QCMS     > "$V"/wasm/qcms.LICENSE
  sed -i '/^\/\/# sourceMappingURL=/d' "$V"/pdf.min.mjs "$V"/pdf.worker.min.mjs
  ```
  Then bump the version in this section and in `pdf-pages.js` (it pins the version for the
  worker path).

## xterm/
- **Library:** xterm.js (`@xterm/xterm`) + its fit addon (`@xterm/addon-fit`) — the terminal
  emulator behind the device Terminal tab's **Interactive** mode (a real PTY on a native Linux
  player, relayed by `server/lib/pty-relay.js`). The one-shot shell mode does not use it.
- **Version:** xterm 6.0.0, addon-fit 0.11.0
- **Licence:** MIT for both — Copyright (c) 2017-2024 The xterm.js authors, (c) 2014-2016
  SourceLair, (c) 2012-2013 Christopher Jeffrey. Full texts in
  [`xterm/xterm.LICENSE`](xterm/xterm.LICENSE) and [`xterm/addon-fit.LICENSE`](xterm/addon-fit.LICENSE).
  The `.mjs` bundles keep their `@license MIT` headers; the files are kept anyway, per the rule above.
- **Files:** `xterm.mjs` (ESM build, exports `Terminal`), `addon-fit.mjs` (exports `FitAddon`),
  `xterm.css` (required — without it the helper textarea and the viewport render as visible junk).
- **Why committed:** offline instances and no build step. Loaded lazily with `import()` the first
  time an operator opens Interactive mode, so the ~340 KB never lands on a session that does not.
- **Regenerate / update:**
  ```sh
  cd "$(mktemp -d)" && npm pack @xterm/xterm@6.0.0 @xterm/addon-fit@0.11.0 --silent
  mkdir x f && tar xzf xterm-xterm-*.tgz -C x && tar xzf xterm-addon-fit-*.tgz -C f
  V=<repo>/frontend/vendor/xterm
  cp x/package/lib/xterm.mjs x/package/css/xterm.css "$V"/ && cp f/package/lib/addon-fit.mjs "$V"/
  cp x/package/LICENSE "$V"/xterm.LICENSE && cp f/package/LICENSE "$V"/addon-fit.LICENSE
  sed -i '/^\/\/# sourceMappingURL=/d' "$V"/xterm.mjs "$V"/addon-fit.mjs
  ```

## powerbi/
- **Library:** Power BI JavaScript client (`powerbi-client`), which embeds a Power BI report in the
  `bi-dashboard` widget's page on a screen (`server/lib/bi/widget.js`). Loaded only by that page,
  never by the dashboard.
- **Version:** 2.25.0
- **Licence:** MIT — Copyright (c) Microsoft Corporation. Full text in
  [`powerbi/powerbi.LICENSE`](powerbi/powerbi.LICENSE). The bundle includes powerbi-models,
  powerbi-router, http-post-message and window-post-message-proxy, all MIT (Microsoft); the
  bundle keeps their headers.
- **Files:** `powerbi.min.js` (UMD; sets `window.powerbi`).
- **Why committed:** screens must not depend on a CDN, and players cache the widget page offline.
- **Regenerate / update:**
  ```sh
  cd "$(mktemp -d)" && npm pack powerbi-client@2.25.0 --silent && tar xzf powerbi-client-*.tgz
  cp package/dist/powerbi.min.js <repo>/frontend/vendor/powerbi/
  cp package/LICENSE.txt <repo>/frontend/vendor/powerbi/powerbi.LICENSE
  sed -i '/sourceMappingURL=/d' <repo>/frontend/vendor/powerbi/powerbi.min.js
  ```

## leaflet/
- **Library:** Leaflet — draws the radar widget's map (`server/lib/radar/widget.js`).
- **Version:** 1.9.4
- **Licence:** BSD-2-Clause — Copyright (c) 2010-2023 Volodymyr Agafonkin, (c) 2010-2011 CloudMade.
  Full text in [`leaflet/leaflet.LICENSE`](leaflet/leaflet.LICENSE). The bundle keeps its `@preserve`
  header, and the notice is kept separately as well.
- **Files:** `leaflet.js`, `leaflet.css` (the marker images are not vendored; the widget draws none).
- **Source:** https://unpkg.com/leaflet@1.9.4/dist/ (sha256 of leaflet.js:
  `db49d009c841f5ca34a888c96511ae936fd9f5533e90d8b2c4d57596f4e5641a`)
- **Why committed:** the radar page runs in a screen's sandboxed frame with a CSP naming this server;
  a CDN would be one more host and would fail offline. Served with `Cross-Origin-Resource-Policy:
  cross-origin` (server.js) because a sandboxed page is an opaque origin.
- **Regenerate / update:**
  ```sh
  curl -sL https://unpkg.com/leaflet@1.9.4/dist/leaflet.js  -o frontend/vendor/leaflet/leaflet.js
  curl -sL https://unpkg.com/leaflet@1.9.4/dist/leaflet.css -o frontend/vendor/leaflet/leaflet.css
  curl -sL https://raw.githubusercontent.com/Leaflet/Leaflet/v1.9.4/LICENSE -o frontend/vendor/leaflet/leaflet.LICENSE
  ```

## Barlow (`fonts/barlow/`)

- **What:** the dashboard's typeface in the Control room and Light themes (css/variables.css).
- **Version / licence:** from `@fontsource/barlow` 5.3.0, SIL Open Font License 1.1 (`OFL.txt` beside the files).
- **Files:** `barlow-latin-{400,500,600,700}-normal.woff2`, `barlow-latin-ext-{400,500,600,700}-normal.woff2`.
- **Why committed:** a self-hosted or offline instance must look the same; nothing is fetched from a font service.
- **Regenerate / update:** download the `@fontsource/barlow` tarball from the npm registry and copy those eight files and its `LICENSE`.

## tfjs/
- **Library:** TensorFlow.js core and its WebGL backend: the maths (convolutions on the graphics
  card) under a guest's "Remove my background" switch on `/guest/<token>`. Only these two files:
  no model loaders, no converter. The network is run by our own `frontend/js/seg-net.js`.
- **Version:** 4.22.0 (`@tensorflow/tfjs-core`, `@tensorflow/tfjs-backend-webgl`)
- **Licence:** Apache-2.0, Copyright Google LLC. Full text in [`tfjs/tfjs.LICENSE`](tfjs/tfjs.LICENSE).
  The bundles keep their own headers.
- **Files:** `tf-core.es2017.min.js`, `tf-backend-webgl.es2017.min.js` (the `dist/` builds from the
  npm tarballs, with the trailing sourcemap comment dropped). Neither uses `eval` or `new Function`,
  so they run under the dashboard's `script-src 'self'`.
- **Why committed:** offline instances and no build step. Loaded lazily, only when a guest turns
  the switch on: nobody else pays for it.

## segmenter/
- **What:** the trained person-segmentation network behind the same switch: MediaPipe Selfie
  Segmentation, in two shapes (`general` 256x256 for an upright picture, `landscape` 256x144).
  Each is a `.json` (the list of the network's steps) and a `.bin` (its weights, half floats).
- **Licence:** Apache-2.0, Copyright Google LLC. Notice and full text in
  [`segmenter/segmenter.LICENSE`](segmenter/segmenter.LICENSE).
- **Source:** `https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite`
  and `.../selfie_segmenter_landscape/float16/latest/selfie_segmenter_landscape.tflite`.
- **Regenerate / update:** `pip install tflite`, then
  `python3 scripts/segmenter-convert.py selfie_segmenter.tflite frontend/vendor/segmenter/general`
  (and the same for `landscape`). The converter only rewrites the container: the weights are
  copied as they are. Our runner was checked against MediaPipe's own on the same picture: the
  two masks differ by at most 0.00002.
- **Why not MediaPipe's library:** its WebAssembly runtime is 6 to 15 MB. This is 0.45 MB of
  model and 0.6 MB of maths.
