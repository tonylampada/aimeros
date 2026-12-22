# Vendored libraries

Everything the page runs is served from this repo, with no CDN. Each file here is an upstream build, unmodified unless it says otherwise, with its licence beside it as `<name>.LICENSE`. None of it is in the app's first load: each is fetched the first time a pane needs it (`../files.js vendor()`, `../editor.js`, `../pdf.js`, `../draw-frame.js`).

To update one: `npm pack <name>@<version>`, copy the files named below out of the tarball, and change the line here.

| File | Library | Licence | Source | From the tarball |
| --- | --- | --- | --- | --- |
| `excalidraw/` | Excalidraw 0.17.6 | MIT | https://github.com/excalidraw/excalidraw | `npm pack @excalidraw/excalidraw@0.17.6` → `package/dist/excalidraw.production.min.js` and `package/dist/excalidraw-assets/` |
| `react.production.min.js`, `react-dom.production.min.js` | React 18.3.1 | MIT | https://github.com/facebook/react | `npm pack react@18.3.1 react-dom@18.3.1` → `package/umd/` |
| `mermaid.min.js` | Mermaid 11.16.0 | MIT | https://github.com/mermaid-js/mermaid | `package/dist/mermaid.min.js` |
| `highlight.min.js` | highlight.js 11.11.1, common languages | BSD-3-Clause | https://github.com/highlightjs/highlight.js | `@highlightjs/cdn-assets` → `package/highlight.min.js` |
| `papaparse.min.js` | Papa Parse 5.5.3 | MIT | https://github.com/mholt/PapaParse | `package/papaparse.min.js` |
| `pdfjs/` | PDF.js 6.3.289, legacy build | Apache-2.0 | https://github.com/mozilla/pdf.js | `pdfjs-dist` → `package/legacy/build/{pdf.min.mjs,pdf.worker.min.mjs}`, renamed to `.js` |
| `codemirror.js` | CodeMirror 6 | MIT | https://github.com/codemirror/dev | built here: `codemirror-src/build.sh`, versions in `codemirror-src/versions.txt` |

## Excalidraw and React

Only the diagram pane uses them, and only inside its frame (`../draw-frame.html`, loaded by `../drawing.js`): the app's own window never has `React` or `ExcalidrawLib` on it.

- **0.17, not 0.18.** 0.18 ships ES modules with bare imports (`react`, `jotai`, `roughjs`, …) that only a bundler can resolve, and this page has no build step. 0.17.6 is the last UMD release: it takes `window.React` and `window.ReactDOM` and leaves `window.ExcalidrawLib`.
- **React 18, not 19.** 19 dropped the UMD builds.
- **`excalidraw-assets/`** holds the fonts (Virgil, Cascadia, Assistant) and the lazy `vendor-*.js` chunk the bundle fetches when it mounts. `window.EXCALIDRAW_ASSET_PATH` must name `excalidraw/` before the bundle runs; `draw-frame.js` sets it. The server gives `.woff2` under `/assets/` its type for this.
- **The locales are not vendored** (60 files): English is in the main bundle.
- **Size**: 4.3 MB on disk, the bundle 1.2 MB and its chunk 3.0 MB. The same files as Bridge Commander's `ui/vendor/`.
