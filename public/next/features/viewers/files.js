import { AM } from '../../core.js';
import { pdf } from './pdf.js';
import { makeEditor } from './editor.js';

const md = new window.marked.Marked({ gfm: true });
const purify = window.DOMPurify(window);
const scripts = new Map();
function vendor(name) {
  if (!scripts.has(name)) scripts.set(name, new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('./vendor/' + name + '.js', import.meta.url);
    script.onload = resolve;
    script.onerror = () => { scripts.delete(name); reject(new Error('Viewer unavailable. Reload to retry.')); };
    document.head.append(script);
  }));
  return scripts.get(name);
}

function element(tag, text) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  return el;
}

function copyButton(text) {
  const button = element('button', 'Copy');
  button.onclick = async () => {
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(text);
      else {
        const field = element('textarea', text);
        document.body.append(field);
        field.select();
        const copied = document.execCommand('copy');
        field.remove();
        if (!copied) throw new Error();
      }
      button.textContent = 'Copied';
    } catch { button.textContent = 'Copy failed'; }
    setTimeout(() => { button.textContent = 'Copy'; }, 1800);
  };
  return button;
}

async function highlight(code, lang) {
  if (!lang || code.textContent.length > 200000) return;
  await vendor('highlight.min');
  if (!window.hljs.getLanguage(lang)) return;
  code.className = 'language-' + lang;
  window.hljs.highlightElement(code);
}

function picture(src, title) {
  const img = element('img');
  img.src = src;
  img.alt = title;
  img.tabIndex = 0;
  img.title = 'Toggle zoom';
  img.onclick = () => img.classList.toggle('zoomed');
  img.onkeydown = (e) => { if (e.key === 'Enter') img.click(); };
  return img;
}

// Keep generated SVG in image context, outside the application's document.
function svgImage(svg, title) {
  return picture('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg), title);
}

let diagramId = 0;
async function diagram(pre, text) {
  await vendor('mermaid.min');
  const mm = window.mermaid;
  mm.initialize({ startOnLoad: false, securityLevel: 'strict', htmlLabels: false, flowchart: { htmlLabels: false } });
  await mm.parse(text);
  const { svg } = await mm.render('paneDiagram' + ++diagramId, text);
  const img = svgImage(svg, 'Mermaid diagram');
  img.className = 'diagram';
  pre.replaceChildren(img);
}

// Display top-level fields as literal text. Keep lists and nested metadata with their key.
function frontmatter(doc, text) {
  const block = /^\uFEFF?(---|\+\+\+)[ \t]*\r?\n([\s\S]*?)\r?\n\1[ \t]*(?:\r?\n|$)/.exec(text);
  if (!block) return text;
  const yaml = block[1] === '---';
  const field = yaml ? /^([^\s:#][^:]*):(?:\s+|$)(.*)$/ : /^([^\s=#][^=]*?)\s*=\s*(.*)$/;
  const fields = [];
  for (const line of block[2].split(/\r?\n/)) {
    const match = line.match(field);
    if (!yaml && line.startsWith('[')) fields.push({ key: line, lines: [] });
    else if (match) fields.push({ key: match[1].trim(), lines: [match[2]] });
    else if (fields.length) fields.at(-1).lines.push(line);
    else if (line.trim() && !line.startsWith('#')) return text;
  }
  if (!fields.length) return text;
  const list = element('dl');
  list.className = 'frontmatter';
  for (const { key, lines } of fields) {
    const folded = yaml && /^>[+-]?$/.test(lines[0]);
    if (yaml && /^[>|][+-]?$/.test(lines[0])) lines.shift();
    const value = folded ? lines.map(line => line.trim()).join(' ') : lines.join('\n');
    const row = element('div');
    row.append(element('dt', key), element('dd', value.trim()));
    list.append(row);
  }
  doc.append(list);
  return text.slice(block[0].length);
}

function sectionLink(doc, link, fragment) {
  link.onclick = event => {
    event.preventDefault(); // The app owns the location hash.
    let name;
    try { name = decodeURIComponent(fragment.slice(1)); } catch { return; }
    const target = Array.from(doc.querySelectorAll('h1,h2,h3,h4,h5,h6,[id],a[name]')).find(el =>
      el.id === name || el.name === name || (el.matches('h1,h2,h3,h4,h5,h6') &&
        el.textContent.trim().toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').replaceAll(' ', '-') === name));
    (target || doc).scrollIntoView();
  };
}

function markdown(text, base) {
  const doc = element('div');
  doc.className = 'doc';
  const template = element('template');
  template.innerHTML = purify.sanitize(md.parse(frontmatter(doc, text)), {
    USE_PROFILES: { html: true }, FORBID_TAGS: ['style', 'form', 'button'], FORBID_ATTR: ['style', 'srcset'],
    ALLOW_DATA_ATTR: false,
  });
  for (const el of template.content.querySelectorAll('a[href],img[src],video[src],audio[src],source[src]')) {
    const attr = el.tagName === 'A' ? 'href' : 'src';
    const value = el.getAttribute(attr).trim();
    if (value.startsWith('#')) {
      if (attr === 'href') sectionLink(doc, el, value);
      continue;
    }
    if (!/^([a-z][a-z0-9+.-]*:|\/)/i.test(value)) {
      if (attr === 'href' && /\.md$/i.test(value)) {
        try { el.dataset.markdown = decodeURIComponent(value); } catch { el.removeAttribute(attr); continue; }
        el.setAttribute(attr, '#');
        continue;
      }
      const url = new URL(value, location.origin + base);
      if (!url.href.startsWith(location.origin + base)) { el.removeAttribute(attr); continue; }
      el.setAttribute(attr, url.href);
    }
    if (attr === 'href') { el.target = '_blank'; el.rel = 'noopener noreferrer'; }
    if (el.tagName !== 'IMG') continue;
    const ext = value.split(/[?#]/)[0].split('.').pop();
    const tag = /^(mp4|mov|webm|m4v)$/i.test(ext) ? 'video' : /^(mp3|m4a|wav|ogg|oga|opus|aac|flac)$/i.test(ext) ? 'audio' : '';
    if (tag) el.replaceWith(player(tag, el.getAttribute(attr)));
  }
  doc.append(template.content);
  for (const code of doc.querySelectorAll('pre > code')) {
    const pre = code.parentNode;
    const lang = code.className.match(/language-([\w+-]+)/)?.[1];
    const text = code.textContent;
    pre.prepend(copyButton(text));
    const enhance = lang === 'mermaid' ? diagram(pre, text) : highlight(code, lang);
    enhance.catch(() => {}); // The escaped source is already a usable fallback.
  }
  return doc;
}

async function table(text, delimiter) {
  await vendor('papaparse.min');
  const table = element('table');
  const { data, errors } = window.Papa.parse(text, { delimiter, skipEmptyLines: true, preview: 2002 });
  if (errors.length) throw new Error('Could not parse the table. Download the original to inspect it.');
  let cells = 0;
  for (const row of data) {
    if ((cells += row.length) > 30000 || table.rows.length === 2001) {
      table.createCaption().textContent = 'Preview limited. Download for all rows.';
      break;
    }
    const tr = table.insertRow();
    for (const field of row) tr.append(element(tr.rowIndex ? 'td' : 'th', field));
  }
  return table;
}

function source(text, kind, ext) {
  const content = element('div');
  const tools = element('div');
  tools.className = 'tools';
  const wrap = element('button', 'Wrap');
  const pre = element('pre');
  pre.className = 'txt';
  wrap.onclick = () => wrap.setAttribute('aria-pressed', pre.classList.toggle('wrapped'));
  tools.append(wrap, copyButton(text));
  const code = element('code', text);
  pre.append(code);
  content.append(tools, pre);
  const aliases = { jsonl: 'json', ndjson: 'json', patch: 'diff', jsx: 'js', cjs: 'js', tsx: 'ts' };
  if (kind !== 'text') highlight(code, aliases[ext] || ext).catch(() => {});
  return content;
}

function player(tag, src) {
  const media = element(tag);
  media.controls = true;
  media.playsInline = true;
  media.preload = 'metadata';
  media.src = src;
  return media;
}

// Kinds shown rendered first, with a toggle to their source in the editor. Other text opens in the editor.
// A drawing's rendered view is its canvas (viewers/drawing.js), with the toggle in its own bar.
const RENDERED = new Set(['md', 'html', 'table', 'drawing']);
const VIEWERS = new Set(['image', 'pdf', 'audio', 'video', 'binary']);

function stop(host) {
  host.controller?.abort();
  for (const media of host.querySelectorAll('audio,video')) media.pause();
}
export function dispose(host) {
  stop(host);
  host.disposed = true;
  host.editor?.destroy();
  host.editor = null;
  host.drawing?.destroy();
  host.drawing = null;
}

// The pill over a rendered file that turns it to its source.
function flip(host, p) {
  const bar = element('div');
  bar.className = 'vflip';
  const b = element('button', host.editor?.isDirty() ? 'Source •' : 'Source');
  b.type = 'button';
  b.title = 'Edit the source';
  b.onclick = () => toSource(host, p);
  bar.append(b);
  return bar;
}
function toSource(host, p) {
  host.dataset.view = 'source';
  showFile(host, p);
}
// A drawing's source is the file the canvas saves to. Going back to the canvas, what was typed is saved first:
// two unsaved copies of one file, one of them saving itself, would only meet as a conflict.
async function toCanvas(host, p) {
  const ed = host.editor;
  if (ed && ed.isDirty()) { await ed.save(false); if (ed.isDirty()) return; }
  host.dataset.view = '';
  showFile(host, p);
}

// The editor for a pane, made once and kept on the node while it lives (also while the rendered view shows).
async function editor(host, p) {
  if (host.editor) { await host.editor.check(); return host.editor; }
  if (!host.editorMaking) {
    host.editorMaking = makeEditor(p, {
      preview: p.kind === 'drawing' ? () => toCanvas(host, p) : RENDERED.has(p.kind) ? () => { host.dataset.view = ''; showFile(host, p); } : null,
      onDirty: (on) => { if (on) host.dataset.dirty = '1'; else delete host.dataset.dirty; },
    }).finally(() => { host.editorMaking = null; });
  }
  const ed = await host.editorMaking;
  if (host.disposed) { ed.destroy(); throw new Error('gone'); }
  host.editor = host.editor || ed;
  return host.editor;
}

export async function showFile(host, p) {
  const url = '/pane/' + p.id + '/raw';
  const ext = p.path.split('.').pop().toLowerCase();
  const sourceView = !VIEWERS.has(p.kind) && (host.dataset.view === 'source' || !RENDERED.has(p.kind));
  host.classList.toggle('in-editor', sourceView);
  // A rendered html page reloads in place.
  const frame = !sourceView && p.kind === 'html' && host.querySelector(':scope > iframe');
  if (frame) { stop(host); frame.src = frame.getAttribute('src'); return; }
  const { scrollTop, scrollLeft } = host;
  stop(host);
  host.controller = new AbortController();
  const { signal } = host.controller;
  const note = element('p', 'Loading…');
  note.className = 'pnote';
  note.setAttribute('role', 'status');
  // The source view takes the canvas's place: it saves what it has and goes (its frame cannot be kept aside,
  // an iframe that is moved loads again).
  if (sourceView && host.drawing) { host.drawing.destroy(); host.drawing = null; }
  // A canvas that is up follows the disk by itself, in place.
  if (!sourceView && host.drawing) { await host.drawing.check(); return; }
  if (!(sourceView && host.editor) && !host.editorMaking) host.replaceChildren(note);
  function fail(message, always) {
    if (signal.aborted && !always) return;
    note.textContent = message + ' ';
    const link = element('a', 'Download file');
    link.download = p.path.split('/').pop();
    link.href = url;
    note.append(link);
    host.replaceChildren(...(RENDERED.has(p.kind) && !sourceView ? [flip(host, p)] : []), note);
  }
  try {
    if (sourceView) {
      let ed;
      try { ed = await editor(host, p); } catch (e) {
        if (signal.aborted) return;
        if (e.status) return fail(e.message);
        // No editor (the bundle did not load): the read-only source, as before.
        const r = await fetch(url, { cache: 'no-store', signal });
        const content = source(await r.text(), p.kind, ext);
        host.replaceChildren(content);
        host.classList.remove('in-editor');
        return;
      }
      if (signal.aborted) return;
      if (ed.el.parentNode !== host) { host.replaceChildren(ed.el); ed.view.requestMeasure(); }
      host.dataset.loaded = '1';
      return;
    }
    if (p.kind === 'drawing') {
      // Loaded with the first diagram opened; the editor itself loads inside the canvas's frame.
      const { makeDrawing } = await import('./drawing.js');
      if (signal.aborted || host.disposed || host.drawing) return;
      const d = host.drawing = makeDrawing(p, {
        toSource: () => toSource(host, p),
        onStuck: (on) => { if (on) host.dataset.dirty = '1'; else if (!host.editor?.isDirty()) delete host.dataset.dirty; },
      });
      host.replaceChildren(d.el);
      try { await d.ready; } catch (e) {
        if (host.drawing !== d) return; // closed, or turned to its source, while it loaded
        d.destroy();
        host.drawing = null;
        // No canvas: say why, with the way to the source and the file itself. Nothing was written.
        return fail(e.status === 404 ? 'The file is gone from disk.' : e.message || 'Could not open this diagram.', true);
      }
      host.dataset.loaded = '1';
      return;
    }
    if (p.kind === 'binary') return fail('No inline preview for this file type.');
    if (p.kind === 'pdf') return await pdf(host, url, signal, Number(host.dataset.page), p.path.split('/').pop());
    let content;
    if (p.kind === 'audio' || p.kind === 'video') {
      content = player(p.kind, url);
      content.onerror = () => fail('Cannot play this file in this browser.');
    } else if (p.kind === 'image') {
      content = picture(url, p.title);
      await content.decode();
    } else if (p.kind === 'html') {
      content = element('iframe');
      content.setAttribute('sandbox', 'allow-scripts allow-forms allow-popups');
      // A sandboxed frame sends no cookie: its address carries this device's signature for the pane, and the
      // files beside the page inherit it (core.js signed, lib/gate.js).
      content.src = (await AM.signed('pane:' + p.id)) + '/pane/' + p.id + '/f/' + encodeURIComponent(p.path.split('/').pop());
      content.title = p.title;
    } else {
      // An editor kept from the source view: follow the disk, and show its text, saved or not.
      let text;
      if (host.editor) { await host.editor.check(); text = host.editor.text(); } else {
        const response = await fetch(url, { cache: 'no-store', signal });
        if (!response.ok) { note.textContent = response.status === 404 ? 'The file is gone from disk.' : 'Cannot read this file.'; return; }
        if (Number(response.headers.get('content-length')) > 5 * 1024 * 1024) {
          await response.body.cancel();
          return fail('Text preview limited to 5 MiB.');
        }
        text = await response.text();
      }
      if (text.includes('\0')) return fail('Binary file.');
      if (!text) { content = element('p', 'Empty file.'); content.className = 'pnote'; }
      else if (p.kind === 'md') content = markdown(text, '/pane/' + p.id + '/f/');
      else content = await table(text, ext === 'tsv' ? '\t' : ',');
    }
    if (signal.aborted) return;
    host.replaceChildren(...(RENDERED.has(p.kind) ? [flip(host, p)] : []), content);
    host.scrollTo(scrollLeft, scrollTop);
    host.dataset.loaded = '1';
  } catch {
    fail('Could not preview this file.');
  }
}
