// The Slack views' state and what happens on a click: a thread with its reply box, the inbox, search. What
// Slack says comes through the plugin's backend (the only thing a view can reach); the token never comes here.
// lib.js (window.SL) turns Slack's text into HTML and names a message when the user points at it.
/* global SL */
const A = window.aimeros;
const { esc } = SL;
const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
const API = '/api/plugins/slack';

const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const IC = {
  ext: svg('<path d="M14 5h5v5M19 5l-8 8M10 6H6a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-4"/>'),
  reload: svg('<path d="M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5"/>'),
  bell: svg('<path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0"/>'),
  agent: svg('<path d="M12 3l2.2 5.3L20 10l-5.8 1.7L12 17l-2.2-5.3L4 10l5.8-1.7zM18 16l.9 2.1L21 19l-2.1.9L18 22l-.9-2.1L15 19l2.1-.9z"/>'),
  clip: svg('<path d="M20 11.5l-8.2 8.2a5 5 0 0 1-7-7l8.6-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.5a1.7 1.7 0 0 1-2.4-2.4l7.9-7.8"/>'),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>'),
};

/* ---------- small things every view uses ---------- */
let toastTimer = 0;
function toast(text, bad) {
  const t = $('#toast');
  t.textContent = text; t.hidden = false; t.classList.toggle('bad', !!bad);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, bad ? 6000 : 3200);
}
const initial = (name) => esc((String(name || '?').replace(/^[@#]/, '').trim()[0] || '?').toUpperCase());
const avatar = (m) => (m.avatar ? `<img class="av" src="${esc(m.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-initial="${initial(m.name)}">` : `<span class="av none">${initial(m.name)}</span>`);
// A picture that did not come leaves the person's initial.
document.addEventListener('error', (e) => { const i = e.target; if (i && i.tagName === 'IMG' && i.classList.contains('av')) { const s = document.createElement('span'); s.className = 'av none'; s.textContent = i.dataset.initial || '?'; i.replaceWith(s); } }, true);
const ref = (r) => ` data-aimeros-ref="${esc(JSON.stringify(r))}"`;
const failed = (e) => `<div class="empty"><b>${esc(e.status === 404 ? 'Not found' : e.status === 429 ? 'Slack asked to slow down' : 'Could not load this')}</b><p>${esc(e.message || 'failed')}</p><button type="button" data-a="retry">Try again</button></div>`;
const waitHtml = '<div class="empty wait"><span class="spinner"></span>Loading…</div>';

// No token, or one Slack refuses: say where it is set, since a view cannot open Settings itself.
function drawSetup(s) {
  app.innerHTML = `<div class="empty setup"><b>${esc(s.reason === 'no-token' ? 'Slack is not connected yet' : 'Slack is not connected')}</b><p>${esc(s.error || '')}</p>
    <p class="dim">Open <b>Settings → Plugins → Slack</b>: "How to set this up" has the steps, and the Token field takes the token.</p><button type="button" class="pri" data-a="retry">Check again</button></div>`;
}

/* ---------- a row of a list (the inbox, search): who, where, when, the words ---------- */
const WHY = { mentions: 'Mention', dms: 'Unread', saved: 'Bookmarked' };
function rowHtml(r, mark) {
  const text = SL.plain(r.text, r.names, 400);
  const why = (r.why || []).map((w) => `<span class="pill ${w === 'dms' ? 'acc' : ''}" data-why="${w}">${w === 'dms' && r.unread ? `${r.unread} unread` : w === 'saved' && mark ? `${SL.emoji(mark) || `:${esc(mark)}:`} ${WHY[w]}` : WHY[w]}</span>`).join('');
  return `<a class="rowm" href="${esc(r.permalink || '#')}" target="_blank" rel="noopener" data-open data-channel="${esc(r.channel.id)}" data-at="${esc(r.at)}" data-ts="${esc(r.ts)}"${ref(SL.refOf({ ...r }, r.channel.label))}>
    ${avatar(r)}<span class="rb"><span class="rh"><b>${esc(r.name)}</b><span class="in">${esc(r.channel.label)}</span><time title="${esc(SL.stamp(r.ts))}">${esc(SL.when(r.ts))}</time></span>
    <span class="sn">${esc(text) || '<i>no text</i>'}</span>${why ? `<span class="why">${why}</span>` : ''}</span></a>`;
}
// A row opens its thread as a pane of its own, on the message the row is about. Cmd or Ctrl+click goes to Slack.
function openRow(e) {
  const a = e.target.closest('a[data-open]');
  if (!a || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  e.preventDefault();
  A.store.set('focus', { channel: a.dataset.channel, at: a.dataset.at, ts: a.dataset.ts, when: Date.now() }).catch(() => {});
  A.openPane('thread', { channel: a.dataset.channel, ts: a.dataset.at }).catch((err) => toast(err.message, true));
  return true;
}

/* ====================================================================== a thread ====================================================================== */
const T = { channel: '', ts: '', data: null, err: null, loading: false, confirm: false, sending: false, sendErr: '', seen: 0, kept: '', by: '', offer: null, saveTimer: 0, following: false, focus: null };

function fileHtml(f) {
  const full = `${API}/file?id=${encodeURIComponent(f.id)}&v=full`;
  if (f.remote) return f.link ? `<a class="file" href="${esc(f.link)}" target="_blank" rel="noopener" data-outside>${IC.clip}<span>${esc(f.name)}</span>${IC.ext}</a>` : `<span class="file">${IC.clip}<span>${esc(f.name)}</span></span>`;
  if (f.image) return `<a class="pic" href="${full}" target="_blank" rel="noopener" data-outside title="${esc(f.name)}"><img src="${API}/file?id=${encodeURIComponent(f.id)}&v=thumb" alt="${esc(f.name)}" loading="lazy"${f.w && f.h ? ` width="${f.w}" height="${f.h}"` : ''}></a>`;
  return `<a class="file" href="${full}" download="${esc(f.name)}" data-outside>${IC.clip}<span>${esc(f.name)}</span><small>${esc(SL.fileSize(f.size))}</small></a>`;
}
function msgHtml(m, d, i) {
  const names = d.names, label = d.channel.label;
  const atts = m.attachments.map((a) => `<div class="att">${a.by ? `<small>${esc(a.by)}</small>` : ''}${a.title ? (a.link ? `<a class="at-t" href="${esc(a.link)}" target="_blank" rel="noopener">${esc(a.title)}</a>` : `<b class="at-t">${esc(a.title)}</b>`) : ''}${a.text ? `<div class="tx">${SL.mrkdwn(a.text, names)}</div>` : ''}</div>`).join('');
  const rx = m.reactions.map((r) => `<span class="rx${r.mine ? ' mine' : ''}" title=":${esc(r.name)}:">${SL.emoji(r.name) || `:${esc(r.name)}:`} <b>${r.count}</b></span>`).join('');
  return `<article class="msg${i === 0 ? ' root' : ''}${T.focus === m.ts ? ' focus' : ''}" data-ts="${esc(m.ts)}"${ref(SL.refOf({ ...m, names }, label))}>
    ${avatar(m)}<div class="mb">
      <div class="mh"><b class="who">${esc(m.name)}</b>${m.app ? '<span class="tag">APP</span>' : ''}<time title="${esc(SL.stamp(m.ts))}">${esc(SL.when(m.ts))}</time>${m.edited ? '<span class="dim">(edited)</span>' : ''}
        <button type="button" class="ib" data-a="investigate" data-ts="${esc(m.ts)}" title="Investigate: hand this message to the agent" aria-label="Investigate: hand this message to the agent">${IC.agent}<span>Investigate</span></button></div>
      ${m.text ? `<div class="tx">${SL.mrkdwn(m.text, names)}</div>` : ''}${atts}
      ${m.files.length ? `<div class="files">${m.files.map(fileHtml).join('')}</div>` : ''}${rx ? `<div class="rxs">${rx}</div>` : ''}
    </div></article>${i === 0 && d.messages.length > 1 ? `<div class="sep"><span>${d.messages.length - 1} ${d.messages.length === 2 ? 'reply' : 'replies'}</span></div>` : ''}`;
}
function drawThread() {
  const d = T.data;
  if (!d) { app.innerHTML = T.err ? failed(T.err) : waitHtml; return; }
  const top = `<header class="top"><div class="where"><b>${esc(d.channel.label)}</b><span class="dim">${esc(d.team.name)}</span></div>
    <button type="button" class="tgl${T.following ? ' on' : ''}" data-a="follow" aria-pressed="${T.following}" title="${T.following ? 'You are told of new replies. Press to stop.' : 'Be told when someone replies'}">${IC.bell}<span>${T.following ? 'Following' : 'Follow'}</span></button>
    <button type="button" class="ic" data-a="refresh" aria-label="Refresh" title="Refresh">${IC.reload}</button>
    <a class="btn" data-a="ext" data-outside href="${esc(d.permalink || d.team.url)}" target="_blank" rel="noopener">${IC.ext}<span>Open in Slack</span></a></header>`;
  const more = d.more ? '<div class="sep"><span>The thread is longer than what is shown: open it in Slack for the rest</span></div>' : '';
  const scr = $('.scr'), at = scr ? scr.scrollTop : 0, had = !!scr;
  // The reply box is made once and kept: redrawing the messages must not take the words being typed.
  if (!$('.reply')) app.innerHTML = '<div class="head"></div><div class="scr"><div class="msgs"></div></div><footer class="reply"></footer>';
  $('.head').innerHTML = top;
  $('.msgs').innerHTML = d.messages.map((m, i) => msgHtml(m, d, i)).join('') + more;
  if (had) $('.scr').scrollTop = at;
  drawReply();
}
function drawReply() {
  const d = T.data, box = $('.reply');
  if (!d || !box) return;
  if (!$('textarea', box)) {
    box.innerHTML = `<div class="from" hidden></div><div class="offer" hidden></div><textarea rows="2" maxlength="12000" aria-label="Reply in thread" placeholder="Reply in thread…"></textarea>
      <div class="bar"><span class="as dim"></span><button type="button" class="pri" data-a="send">Send…</button></div><div class="confirm" hidden></div>`;
    const ta = $('textarea', box);
    ta.addEventListener('input', () => { T.by = 'user'; T.confirm = false; T.sendErr = ''; grow(ta); clearTimeout(T.saveTimer); T.saveTimer = setTimeout(saveDraft, 700); drawReply(); });
    ta.addEventListener('blur', () => { if (ta.value !== T.kept) { clearTimeout(T.saveTimer); saveDraft(); } });
  }
  const ta = $('textarea', box), text = ta.value.trim();
  $('.as', box).textContent = `Posts as ${d.me.name} in ${d.channel.label}`;
  const from = $('.from', box);
  from.hidden = !(T.by === 'agent' && text);
  from.textContent = 'Draft from the agent. Read it, change it, then send it yourself.';
  const offer = $('.offer', box);
  offer.hidden = !T.offer;
  offer.innerHTML = T.offer ? '<span>The agent left a new draft for this thread.</span><button type="button" data-a="use-offer">Use it</button><button type="button" data-a="drop-offer">Keep mine</button>' : '';
  $('[data-a=send]', box).disabled = !text || T.sending || T.confirm;
  const c = $('.confirm', box);
  c.hidden = !(T.confirm || T.sendErr);
  c.innerHTML = T.confirm
    ? `<p>Post this reply in <b>${esc(d.channel.label)}</b> as <b>${esc(d.me.name)}</b>? Everyone in the conversation sees it, and it cannot be unsent from here.</p><div class="acts"><button type="button" class="pri" data-a="post"${T.sending ? ' disabled' : ''}>${T.sending ? 'Posting…' : 'Post reply'}</button><button type="button" data-a="cancel"${T.sending ? ' disabled' : ''}>Cancel</button></div>`
    : T.sendErr ? `<p class="bad">Not sent: ${esc(T.sendErr)}</p>` : '';
}
const grow = (ta) => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight + 2, Math.round(innerHeight * 0.4))}px`; };
function setText(text, by, at) {
  const ta = $('.reply textarea');
  if (!ta) return;
  ta.value = text; T.kept = text; T.by = by || ''; T.seen = at || 0; T.offer = null; T.confirm = false;
  grow(ta); drawReply();
}
async function saveDraft() {
  const ta = $('.reply textarea');
  if (!ta || !T.data || ta.value === T.kept) return;
  const text = ta.value;
  try { const r = await A.post('/draft', { channel: T.channel, ts: T.data.root, text }); T.kept = text; T.seen = r.draft ? r.draft.at : 0; }
  catch { /* kept in the box; the next change tries again */ }
}
// What the server holds for this thread now: a draft an agent just left, a reply the poller saw, the follow.
function takeState(s) {
  const ta = $('.reply textarea');
  if (!ta) return;
  if (s.following !== T.following) { T.following = s.following; drawThread(); }
  const d = s.draft;
  if (d && d.at !== T.seen) {
    if (d.text === ta.value) { T.seen = d.at; T.kept = d.text; T.by = d.by; drawReply(); }
    else if (!ta.value.trim() || ta.value === T.kept) setText(d.text, d.by, d.at);   // nothing of the user's is lost
    else if (d.by === 'agent') { T.offer = d; drawReply(); }
    else if (document.activeElement !== ta) setText(d.text, d.by, d.at);             // typed on another device
  } else if (!d && T.seen && ta.value === T.kept && ta.value && document.activeElement !== ta) setText('', '', 0); // sent or cleared elsewhere
}
async function loadThread(fresh) {
  if (T.loading) return;
  T.loading = true;
  try {
    const d = await A.get('/thread', { channel: T.channel, ts: T.data ? T.data.root : T.ts, ...(fresh ? { fresh: 1 } : {}) });
    const first = !T.data;
    T.data = d; T.err = null; T.following = d.following;
    if (first && d.focus) T.focus = d.focus;
    drawThread();
    if (first) {
      if (d.draft) setText(d.draft.text, d.draft.by, d.draft.at);
      const root = d.messages[0];
      T.title = `${d.channel.label} · ${root.name}`.slice(0, 80);
      A.setPane({ title: T.title, link: d.permalink || undefined }).catch(() => {});
      await wanted();
      showFocus();
    }
  } catch (e) { if (!T.data) { T.err = e; drawThread(); } else if (fresh) toast(e.message, true); }
  finally { T.loading = false; }
}
// The message a row or a link asked for: brought into view, and marked for a moment.
function showFocus() {
  if (!T.focus) return;
  const n = document.querySelector(`.msg[data-ts="${CSS.escape(T.focus)}"]`);
  if (!n) return;
  for (const x of document.querySelectorAll('.msg.focus')) x.classList.remove('focus');
  n.classList.add('focus');
  n.scrollIntoView({ block: 'center' });
}
// A row of the inbox or of search left word of which message it was about.
async function wanted() {
  try {
    const f = await A.store.get('focus');
    if (!f || !T.data || f.channel !== T.channel || Date.now() - f.when > 15000) return;
    if (T.data.messages.some((m) => m.ts === f.ts)) { T.focus = f.ts; A.store.set('focus', null).catch(() => {}); }
  } catch {}
}
// A link to this pane was clicked while it was open: land on the message it names.
function linked(url) {
  let u; try { u = new URL(url); } catch { return; }
  const m = /\/archives\/[^/]+\/p(\d+)(\d{6})\/?$/.exec(u.pathname);
  if (m && T.data && T.data.messages.some((x) => x.ts === `${m[1]}.${m[2]}`)) { T.focus = `${m[1]}.${m[2]}`; showFocus(); }
}
async function threadClick(e) {
  const b = e.target.closest('[data-a]');
  if (!b || b.disabled) return;
  const a = b.dataset.a, d = T.data, ta = $('.reply textarea');
  if (a === 'retry') { T.err = null; drawThread(); return loadThread(true); }
  if (!d) return;
  if (a === 'refresh') { await loadThread(true); return toast('Up to date'); }
  if (a === 'follow') {
    const on = !T.following;
    try { const r = await A.post('/follow', { channel: T.channel, ts: d.root, on, space: A.space && A.space.id }); T.following = r.following; drawThread(); toast(on ? 'Following: a new reply here sends a notification' : 'No longer following'); }
    catch (err) { toast(err.message, true); }
    return;
  }
  if (a === 'investigate') {
    b.disabled = true;
    try {
      const r = await A.post('/investigate', { channel: T.channel, ts: b.dataset.ts, root: d.root, terminal: A.conv ? A.conv.terminal : '', pane: A.pane.id, title: T.title || A.pane.title });
      toast(`Sent to ${r.agent.title || r.agent.name}`);
    } catch (err) { toast(err.message, true); }
    b.disabled = false;
    return;
  }
  if (a === 'send') { if (!ta.value.trim()) return; T.confirm = true; T.sendErr = ''; drawReply(); const p = $('[data-a=post]'); if (p) p.focus(); return; }
  if (a === 'cancel') { T.confirm = false; drawReply(); return ta.focus(); }
  if (a === 'use-offer') return setText(T.offer.text, T.offer.by, T.offer.at);
  // The user's own words stay, and become what the server holds too.
  if (a === 'drop-offer') { T.seen = T.offer.at; T.offer = null; T.kept = '\u0000'; T.by = 'user'; saveDraft(); return drawReply(); }
  if (a === 'post') {
    const text = ta.value.trim();
    if (!text || T.sending) return;
    T.sending = true; clearTimeout(T.saveTimer); drawReply();
    try {
      await A.post('/send', { channel: T.channel, ts: d.root, text, confirm: true });
      T.sending = false; setText('', '', 0);
      toast('Posted');
      await loadThread(true);
      const last = document.querySelector('.msg:last-of-type'); if (last) last.scrollIntoView({ block: 'end' });
    } catch (err) { T.sending = false; T.confirm = false; T.sendErr = err.message; drawReply(); }
  }
}
function startThread() {
  T.channel = A.params.channel || ''; T.ts = A.params.ts || '';
  app.addEventListener('click', threadClick);
  A.on('link', (l) => l && l.url && linked(l.url));
  A.on('visible', (v) => { if (v) { wanted().then(showFocus); tickThread(); } });
  if (A.link) { const u = A.link; const m = /\/p(\d+)(\d{6})\/?(?:[?#]|$)/.exec(u); if (m) T.focus = `${m[1]}.${m[2]}`; }
  drawThread();
  loadThread();
  // Often, and cheap: the server's own word on the draft and the last reply it saw. Now and then, Slack itself.
  let n = 0;
  async function tickThread() {
    if (!A.visible || !T.data || T.sending) return;
    try {
      const s = await A.get('/thread/state', { channel: T.channel, ts: T.data.root });
      takeState(s);
      const last = T.data.messages[T.data.messages.length - 1].ts;
      if ((s.latest && s.latest !== last) || ++n % 15 === 0) await loadThread();
    } catch {}
  }
  setInterval(tickThread, 4000);
}

/* ====================================================================== the inbox ====================================================================== */
const I = { src: {}, failed: {}, filter: 'all', loading: false, err: null, team: null, mark: 'bookmark', note: '' };
const KINDS = [['all', 'All'], ['mentions', 'Mentions'], ['dms', 'Direct messages'], ['saved', 'Bookmarks']];
function drawInbox() {
  const any = Object.keys(I.src).length > 0;
  const src = I.filter === 'all' ? I.src : { [I.filter]: I.src[I.filter] };
  const { rows, held } = SL.merge(src);
  const more = Object.entries(src).some(([, s]) => s && !s.done);
  const count = (k) => (k === 'all' ? '' : I.src[k] ? ` <small>${I.src[k].rows.length}${I.src[k].done ? '' : '+'}</small>` : '');
  const bad = Object.entries(I.failed).map(([k, m]) => `<div class="warnl">${esc(KINDS.find((x) => x[0] === k)[1])} did not load: ${esc(m)}</div>`).join('');
  app.innerHTML = `<div class="head"><header class="top"><div class="where"><b>Inbox</b><span class="dim">${esc(I.team ? I.team.name : '')}</span></div>
      <button type="button" class="ic" data-a="refresh" aria-label="Refresh" title="Refresh">${IC.reload}</button></header>
    <nav class="seg" role="tablist">${KINDS.map(([k, l]) => `<button type="button" role="tab" data-a="filter" data-k="${k}" aria-selected="${I.filter === k}" class="${I.filter === k ? 'on' : ''}">${l}${count(k)}</button>`).join('')}</nav></div>
    <div class="scr">${I.err ? failed(I.err) : !any ? waitHtml : `${bad}${I.note ? `<div class="notel">${esc(I.note)}</div>` : ''}<div class="list">${rows.map((r) => rowHtml(r, I.mark)).join('')}</div>
      ${!rows.length && !more ? `<div class="empty"><b>Nothing here</b><p class="dim">${I.filter === 'saved' ? `React to a message with :${esc(I.mark)}: in Slack and it shows up here.` : 'No mention, no unread direct message, nothing bookmarked.'}</p></div>` : ''}
      ${more ? `<div class="morel"><button type="button" data-a="more"${I.loading ? ' disabled' : ''}>${I.loading ? 'Loading…' : 'Load more'}</button>${held ? `<small class="dim">${held} older ${held === 1 ? 'one waits' : 'ones wait'} for the rest</small>` : ''}</div>` : ''}`}</div>`;
}
async function loadInbox({ fresh, more } = {}) {
  if (I.loading) return;
  I.loading = true; if (more) drawInbox();
  try {
    const q = {};
    if (more) for (const k of ['mentions', 'saved', 'dms']) q[k] = I.src[k] && !I.src[k].done ? (k === 'dms' ? 1 : I.src[k].page + 1) : 0;
    if (fresh) q.fresh = 1;
    const d = await A.get('/inbox', q);
    I.team = d.team; I.mark = d.mark; I.err = null;
    if (!more) { I.src = {}; I.failed = d.failed || {}; }
    for (const [k, s] of Object.entries(d.sources)) I.src[k] = more && I.src[k] ? { ...s, rows: [...I.src[k].rows, ...s.rows] } : s;
    const dm = I.src.dms;
    I.note = dm && dm.of > dm.checked ? `Direct messages: the ${dm.checked} conversations with the latest messages were checked, of ${dm.of}.` : '';
  } catch (e) { if (more) toast(e.message, true); else I.err = e; }
  I.loading = false; drawInbox();
}
function startInbox() {
  A.setPane({ title: 'Slack inbox' }).catch(() => {});
  app.addEventListener('click', (e) => {
    if (openRow(e)) return;
    const b = e.target.closest('[data-a]');
    if (!b || b.disabled) return;
    if (b.dataset.a === 'filter') { I.filter = b.dataset.k; return drawInbox(); }
    if (b.dataset.a === 'more') return loadInbox({ more: true });
    if (b.dataset.a === 'refresh' || b.dataset.a === 'retry') { I.err = null; I.src = {}; drawInbox(); return loadInbox({ fresh: true }); }
  });
  drawInbox();
  loadInbox();
}

/* ====================================================================== search ====================================================================== */
const Q = { q: '', sort: 'new', rows: [], total: 0, page: 0, done: true, loading: false, err: null, asked: false };
function drawSearch(keep) {
  const ops = ['in:#channel', 'from:@name', 'after:2031-01-31', 'before:2031-03-01', 'has:link', 'has:pin', 'is:thread', '"exact words"'];
  const body = Q.err ? failed(Q.err) : Q.loading && !Q.rows.length ? waitHtml
    : !Q.asked ? `<div class="empty"><b>Search Slack</b><p class="dim">Words, and Slack's own operators:</p><p class="ops">${ops.map((o) => `<button type="button" class="op" data-a="op" data-op="${esc(o)}">${esc(o)}</button>`).join('')}</p></div>`
      : `<div class="count">${Q.total === 1 ? '1 result' : `${Q.total.toLocaleString('en-US')} results`}${Q.rows.length < Q.total ? ` · ${Q.rows.length} shown` : ''}</div><div class="list">${Q.rows.map((r) => rowHtml(r)).join('')}</div>
        ${!Q.rows.length ? '<div class="empty"><b>Nothing found</b><p class="dim">Slack searches what you can see: try fewer words, or an operator.</p></div>' : ''}
        ${!Q.done ? `<div class="morel"><button type="button" data-a="more"${Q.loading ? ' disabled' : ''}>${Q.loading ? 'Loading…' : 'Load more'}</button></div>` : ''}`;
  if (keep && $('.scr')) { $('.scr').innerHTML = body; $('.sorts').innerHTML = sorts(); return; }
  app.innerHTML = `<div class="head"><form class="find" role="search">${IC.search}<input type="search" name="q" value="${esc(Q.q)}" placeholder="Search Slack" aria-label="Search Slack" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search"><button type="submit" class="pri">Search</button></form>
    <nav class="seg sorts">${sorts()}</nav></div><div class="scr">${body}</div>`;
}
const sorts = () => [['new', 'Newest'], ['best', 'Most relevant']].map(([k, l]) => `<button type="button" data-a="sort" data-k="${k}" aria-pressed="${Q.sort === k}" class="${Q.sort === k ? 'on' : ''}">${l}</button>`).join('');
async function runSearch(more) {
  if (Q.loading || !Q.q) return;
  Q.loading = true; Q.err = null; Q.asked = true;
  if (!more) { Q.rows = []; Q.page = 0; Q.total = 0; }
  drawSearch(true);
  try {
    const d = await A.get('/search', { q: Q.q, sort: Q.sort, page: Q.page + 1 });
    Q.rows = more ? [...Q.rows, ...d.rows] : d.rows; Q.total = d.total; Q.page = d.page; Q.done = d.done;
    A.setPane({ title: `Slack: ${Q.q}`.slice(0, 80) }).catch(() => {});
    A.store.set('q', Q.q).catch(() => {});
  } catch (e) { if (more) toast(e.message, true); else Q.err = e; }
  Q.loading = false; drawSearch(true);
}
async function startSearch() {
  Q.q = String(A.params.q || '').trim();
  if (!Q.q) { try { Q.q = String((await A.store.get('q')) || ''); } catch {} }
  drawSearch();
  app.addEventListener('submit', (e) => { e.preventDefault(); Q.q = $('.find input').value.replace(/\s+/g, ' ').trim(); if (Q.q) runSearch(); });
  app.addEventListener('click', (e) => {
    if (openRow(e)) return;
    const b = e.target.closest('[data-a]');
    if (!b || b.disabled) return;
    const a = b.dataset.a;
    if (a === 'sort') { Q.sort = b.dataset.k; if (Q.asked) runSearch(); else drawSearch(true); }
    else if (a === 'more') runSearch(true);
    else if (a === 'retry') runSearch();
    else if (a === 'op') { const i = $('.find input'); i.value = `${i.value.trim()} ${b.dataset.op}`.trim(); i.focus(); }
  });
  if (A.params.q) runSearch();
}

/* ====================================================================== start ====================================================================== */
async function start() {
  app.innerHTML = waitHtml;
  let s;
  try { s = await A.get('/status'); } catch (e) { s = { ok: false, error: e.message }; }
  if (!s.ok) {
    drawSetup(s);
    app.addEventListener('click', (e) => { if (e.target.closest('[data-a=retry]')) location.reload(); }, { once: true });
    return;
  }
  if (A.view === 'inbox') startInbox();
  else if (A.view === 'search') startSearch();
  else startThread();
}
A.ready.then(() => { document.body.classList.toggle('phone', !!A.phone); start(); }, (e) => { app.innerHTML = `<div class="empty"><p>${esc(e.message)}</p></div>`; });
