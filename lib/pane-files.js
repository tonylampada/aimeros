const path = require('path');

const types = {
  md: 'text/plain', markdown: 'text/plain', txt: 'text/plain', log: 'text/plain',
  html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript',
  csv: 'text/csv', tsv: 'text/tab-separated-values', json: 'application/json', map: 'application/json',
  jsonl: 'application/x-ndjson', ndjson: 'application/x-ndjson', xml: 'application/xml', pdf: 'application/pdf',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  svg: 'image/svg+xml', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', wasm: 'application/wasm',
  mp4: 'video/mp4', webm: 'video/webm', m4v: 'video/mp4', mov: 'video/quicktime',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac',
  ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac',
};
const kinds = new Map();
for (const [kind, extensions] of Object.entries({
  md: 'md markdown', html: 'html htm', pdf: 'pdf', table: 'csv tsv', drawing: 'excalidraw',
  code: 'json jsonl ndjson js jsx mjs cjs ts tsx py rb go rs java c h cpp hpp cs sh bash sql css xml yml yaml php swift kt scala lua pl r ini toml graphql less scss',
  diff: 'diff patch', binary: 'zip gz tgz tar xls xlsx doc docx ppt pptx bin exe dmg iso woff woff2 ttf otf parquet pkl npz so dll wasm class jar',
})) {
  for (const ext of extensions.split(' ')) kinds.set(ext, kind);
}
for (const [ext, type] of Object.entries(types)) {
  if (/^(audio|video|image)\//.test(type)) kinds.set(ext, type.split('/')[0]);
}
const extension = (file) => path.extname(file).slice(1).toLowerCase();
const kindOf = (file) => kinds.get(extension(file)) || 'text';
const supported = (file) => kinds.has(extension(file)) || /\.(txt|log)$/i.test(file);
function mime(file, raw) {
  const type = Object.hasOwn(types, extension(file)) ? types[extension(file)]
    : raw && kindOf(file) !== 'binary' ? 'text/plain' : 'application/octet-stream';
  return type.startsWith('text/') ? type + '; charset=utf-8' : type;
}

// Ignore unsupported units and multipart requests. Null means an unsatisfiable byte range.
function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2])) return undefined;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start <= end ? { start, end } : null;
}
// A new diagram's file: an Excalidraw scene with nothing in it (the same text scene.js emptyScene() writes).
const EMPTY_DRAWING = JSON.stringify({ type: 'excalidraw', version: 2, source: 'aimeros', elements: [], appState: { gridSize: null, viewBackgroundColor: '#ffffff' }, files: {} }, null, 2) + '\n';
// Panes persisted before the new viewers were saved as text.
const paneKinds = (panes) => panes.map((p) => p.kind === 'text' && p.path ? { ...p, kind: kindOf(p.path) } : p);
module.exports = { paneKinds, kindOf, supported, mime, byteRange, EMPTY_DRAWING };
