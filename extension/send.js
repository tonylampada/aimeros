// The send panel: what was captured, where it goes (a live conversation, or a new one in a space), and a prompt.
// Drawn in the user's aimeros theme; picking a destination tints it with that space's own, as the app does.
const S = globalThis.AimerosShared;
const T = globalThis.AimerosTheme;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const asWindow = new URLSearchParams(location.search).has('window');
if (asWindow) document.body.classList.add('window');
let base, cap, spaces = [], value = '';

const ICONS = {
  agent: '<circle cx="12" cy="12" r="3"/><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.1 2.1M15.9 15.9L18 18M6 18l2.1-2.1M15.9 8.1L18 6"/>',
  codex: [0, 60, 120].map((r) => `<rect x="9.2" y="3" width="5.6" height="18" rx="2.8" transform="rotate(${r} 12 12)"/>`).join(''),
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  chevdown: '<path d="M6 9l6 6 6-6"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  chat: '<path d="M20 11.5a7.5 7.5 0 0 1-11.2 6.5L4.5 19.5l1.4-3.9A7.5 7.5 0 1 1 20 11.5z"/>',
  code: '<path d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5M13.5 5l-3 14"/>',
};
const icon = (n, cls = '') => `<svg viewBox="0 0 24 24" class="${cls}">${ICONS[n] || ''}</svg>`;

const status = (text, kind = '') => { $('status').textContent = text; $('status').className = 'status ' + kind; };
const close = () => window.close();
const unreachable = (err) => (err.message === 'Failed to fetch' ? 'aimeros is not reachable, or the extension has no access to it (Settings).' : err.message);

async function api(path, body) {
  const r = await fetch(base + path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  let out = null;
  try { out = await r.json(); } catch {}
  if (!r.ok) throw new Error((out && (out.message || out.error)) || `aimeros answered ${r.status}`);
  return out;
}

async function capture() {
  const { pending } = await chrome.storage.session.get('pending');
  await chrome.storage.session.remove('pending');
  if (pending && Date.now() - pending.at < 20000) return pending;
  return (await chrome.runtime.sendMessage({ type: 'captureActive' })) || {};
}

// ---------- what was captured ----------
function drawCapture() {
  $('quote').textContent = cap.text || '';
  $('quote').hidden = !cap.text;
  const site = { slack: 'Slack', whatsapp: 'WhatsApp', github: 'GitHub' }[cap.site];
  const code = cap.code && `${cap.code.path}${cap.code.lines ? ':' + cap.code.lines.join('–').replace(/^(\d+)–\1$/, '$1') : ''}`;
  const bits = [
    cap.author && `<b>${esc(cap.author)}</b>`,
    cap.chat && esc(cap.chat),
    cap.github && esc(`${cap.github.kind === 'pull' ? 'PR' : 'Issue'} #${cap.github.number}`),
    code && esc(code),
    cap.time && esc(cap.time),
    !cap.chat && !code && esc(cap.title || cap.url || ''),
    site && esc(site),
  ].filter(Boolean);
  const ic = cap.code ? 'code' : cap.chat ? 'chat' : 'link';
  $('src').innerHTML = `${icon(ic)}<span class="bits">${bits.join('<span class="sep"> · </span>')}</span>`;
  $('src').title = [cap.link, cap.url].filter(Boolean)[0] || '';
  $('cap').hidden = !cap.text && !bits.length;
}

// ---------- the destination picker ----------
// The app's sidebar in a list: each space with its glyph and name, in its own theme; its live conversations, the
// most recent first, with their agent icon and status; then "New Claude / New Codex conversation".
const kind = (c) => (c.agent === 'codex' ? 'codex' : 'claude');
const right = (c) => (c.status === 'working' ? '<span class="pulse"><i></i><i></i><i></i></span>' : c.status === 'blocked' ? '<span class="stl blocked">blocked</span>' : c.status === 'error' ? '<span class="stl error">error</span>' : '');
const aicon = (c) => `<span class="aicon ${kind(c)}">${icon(kind(c) === 'codex' ? 'codex' : 'agent')}<span class="sd ${esc(c.status || 'idle')}"></span></span>`;
const tile = (sp) => `<span class="stile">${esc(sp.glyph)}</span>`;
const varsOf = (sp) => Object.entries(S.themeVars(S.themeFor(T.cache, sp.id))).map(([k, v]) => `${k}:${v}`).join(';');

function options() {
  const out = [];
  for (const sp of spaces) {
    for (const c of sp.convs) out.push({ value: 't:' + c.address, sp, conv: c, text: `${c.title} ${sp.label}` });
    for (const run of ['claude', 'codex']) out.push({ value: `new:${sp.id}:${run}`, sp, run, text: `new ${run} conversation ${sp.label}` });
  }
  return out;
}
const find = (v) => options().find((o) => o.value === v);

function drawPick() {
  const o = find(value);
  if (!o) { $('dest').innerHTML = `<span class="tx"><span class="t1">${spaces.length ? 'Choose where it goes' : 'No spaces in aimeros'}</span></span>${icon('chevdown', 'chev')}`; return; }
  const ico = o.conv ? aicon(o.conv) : `<span class="aicon new">${icon('plus')}</span>`;
  const t1 = o.conv ? o.conv.title : `New ${o.run === 'codex' ? 'Codex' : 'Claude'} conversation`;
  $('dest').innerHTML = `<span class="ico">${ico}${tile(o.sp)}</span><span class="tx"><span class="t1">${esc(t1)}</span><span class="t2">${esc(o.sp.label)}${o.conv && o.conv.status === 'working' ? ' · working' : o.conv && o.conv.status === 'blocked' ? ' · blocked' : ''}</span></span>${icon('chevdown', 'chev')}`;
  $('dest').style.cssText = varsOf(o.sp);
  $('dest').dataset.value = value;
}

let active = -1;
function drawList() {
  const q = $('filter').value.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const hit = (o) => words.every((w) => o.text.toLowerCase().includes(w));
  const all = options();
  let html = '';
  for (const sp of spaces) {
    const rows = all.filter((o) => o.sp === sp && hit(o));
    if (!rows.length) continue;
    html += `<div class="grp" role="group" aria-label="${esc(sp.label)}" style="${varsOf(sp)}"><div class="gh">${tile(sp)}<span class="nm">${esc(sp.label)}</span></div>`;
    for (const o of rows) {
      const sel = o.value === value;
      if (o.conv) html += `<div class="opt" role="option" id="o-${esc(o.value)}" data-value="${esc(o.value)}" aria-selected="${sel}">${aicon(o.conv)}<span class="ct">${esc(o.conv.title)}</span><span class="cr">${right(o.conv)}${icon('check', 'ck')}</span></div>`;
      else html += `<div class="opt new" role="option" id="o-${esc(o.value)}" data-value="${esc(o.value)}" aria-selected="${sel}"><span class="aicon new">${icon('plus')}</span><span class="ct">New ${o.run === 'codex' ? 'Codex' : 'Claude'} conversation</span><span class="cr">${icon('check', 'ck')}</span></div>`;
    }
    html += '</div>';
  }
  $('list').innerHTML = html || `<div class="empty">${spaces.length ? 'Nothing matches.' : 'No spaces in aimeros.'}</div>`;
  const opts = rowsNow();
  const cur = opts.findIndex((el) => el.dataset.value === value);
  setActive(words.length ? 0 : cur >= 0 ? cur : 0);
}
const rowsNow = () => [...$('list').querySelectorAll('.opt')];
function setActive(i) {
  const opts = rowsNow();
  opts.forEach((el) => el.classList.remove('act'));
  if (!opts.length) { active = -1; $('filter').removeAttribute('aria-activedescendant'); return; }
  active = (i + opts.length) % opts.length;
  const el = opts[active];
  el.classList.add('act');
  $('filter').setAttribute('aria-activedescendant', el.id);
  el.scrollIntoView({ block: 'nearest' });
}

const isOpen = () => !$('pop').hidden;
function open(seed = '') {
  if (!spaces.length) return;
  $('pop').hidden = false;
  $('picker').classList.add('open');
  $('dest').setAttribute('aria-expanded', 'true');
  $('filter').value = seed;
  drawList();
  $('filter').focus();
}
function shut(focusPick = true) {
  if (!isOpen()) return;
  $('pop').hidden = true;
  $('picker').classList.remove('open');
  $('dest').setAttribute('aria-expanded', 'false');
  if (focusPick) $('dest').focus();
}
function choose(v, then = 'prompt') {
  if (!find(v)) return;
  value = v;
  drawPick();
  tint();
  shut(false);
  if (then === 'prompt') $('prompt').focus();
}
// The window takes the destination space's theme.
function tint() {
  const o = find(value);
  T.apply(document.documentElement, S.themeFor(T.cache, o && o.sp.id));
}

function wirePicker() {
  $('dest').addEventListener('click', () => (isOpen() ? shut() : open()));
  $('dest').addEventListener('keydown', (e) => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); open(); }
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); open(e.key); }
  });
  $('filter').addEventListener('input', drawList);
  $('filter').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
    else if (e.key === 'Home' && !$('filter').value) { e.preventDefault(); setActive(0); }
    else if (e.key === 'End' && !$('filter').value) { e.preventDefault(); setActive(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); const el = rowsNow()[active]; if (el) choose(el.dataset.value); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); shut(); }
    else if (e.key === 'Tab') shut(false);
  });
  $('list').addEventListener('mousemove', (e) => { const el = e.target.closest('.opt'); if (el) { const i = rowsNow().indexOf(el); if (i !== active) setActive(i); } });
  $('list').addEventListener('mousedown', (e) => e.preventDefault()); // keep the focus in the filter
  $('list').addEventListener('click', (e) => { const el = e.target.closest('.opt'); if (el) choose(el.dataset.value); });
  document.addEventListener('mousedown', (e) => { if (isOpen() && !$('picker').contains(e.target)) shut(false); });
}

async function drawDestinations(state) {
  spaces = S.destinations(state);
  const { lastDest } = await chrome.storage.local.get('lastDest');
  const all = options();
  value = (lastDest && all.some((o) => o.value === lastDest)) ? lastDest : (all[0] && all[0].value) || '';
  drawPick();
  tint();
  $('send').disabled = !spaces.length;
}

// ---------- send ----------
async function send(e) {
  e.preventDefault();
  if (isOpen()) return;
  const dest = value, prompt = $('prompt').value;
  if (!dest) return;
  const text = S.buildMessage({ ...cap, prompt });
  if (!text.trim()) return status('Nothing to send.', 'bad');
  $('send').disabled = true;
  $('send').classList.add('sending');
  status('Sending…');
  try {
    if (dest.startsWith('t:')) {
      const r = await api('/api/send', { t: dest.slice(2), text });
      status(r.queued ? 'Queued: it is mid-turn.' : 'Sent.', 'ok');
    } else {
      const [, space, run] = dest.split(':');
      await api('/api/tab/new', { space, run, prompt: text });
      status('Started.', 'ok');
    }
    $('send').classList.remove('sending');
    await chrome.storage.local.set({ lastDest: dest });
    setTimeout(close, 700);
  } catch (err) {
    $('send').classList.remove('sending');
    status(unreachable(err), 'bad');
    $('send').disabled = false;
  }
}

async function main() {
  await T.load();
  base = (await chrome.storage.local.get('base')).base;
  $('setup').onclick = () => { chrome.runtime.openOptionsPage(); close(); };
  if (!base) { $('need').hidden = false; return; }
  T.font(base);
  $('form').hidden = false;
  $('composer').onsubmit = send;
  $('prompt').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(e); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !isOpen()) close(); });
  wirePicker();
  drawPick();
  cap = await capture();
  drawCapture();
  $('prompt').focus();
  try {
    const state = await T.refresh(base);
    $('conn').className = 'conn on';
    $('conn').title = 'Connected to ' + base;
    await drawDestinations(state);
  } catch (err) {
    $('conn').className = 'conn off';
    status(unreachable(err), 'bad');
    $('send').disabled = true;
  }
}
main();
