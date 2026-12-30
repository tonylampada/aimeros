// The Slack views' state and what happens on a click: a thread with its reply box, a channel as a conversation,
// the inbox, search; a reaction put or taken back, and the list an emoji is picked from. What
// Slack says comes through the plugin's backend (the only thing a view can reach); the token never comes here.
// lib.js (window.SL) turns Slack's text into HTML and names a message when the user points at it.
/* global SL */
const A = window.aimeros;
const { esc } = SL;
const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
// What the view asks for by itself (a picture, a file's link): the plugin's routes, with the signature of the
// frame's own address (A.url, docs/plugins.md "Addresses").
const API = A.url('/api/plugins/slack');

const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const IC = {
  ext: svg('<path d="M14 5h5v5M19 5l-8 8M10 6H6a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-4"/>'),
  reload: svg('<path d="M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5"/>'),
  bell: svg('<path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0"/>'),
  agent: svg('<path d="M12 3l2.2 5.3L20 10l-5.8 1.7L12 17l-2.2-5.3L4 10l5.8-1.7zM18 16l.9 2.1L21 19l-2.1.9L18 22l-.9-2.1L15 19l2.1-.9z"/>'),
  clip: svg('<path d="M20 11.5l-8.2 8.2a5 5 0 0 1-7-7l8.6-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.5a1.7 1.7 0 0 1-2.4-2.4l7.9-7.8"/>'),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>'),
  chat: svg('<path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7l-4.5 3.5V16H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/>'),
  smile: svg('<circle cx="11" cy="13" r="7.5"/><path d="M8 14.5a3.5 3.5 0 0 0 6 0M8.6 10.8v.4M13.4 10.8v.4M19 2.5v5M16.5 5h5"/>'),
  down: svg('<path d="M12 5v14M6 13l6 6 6-6"/>'),
  x: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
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
// A picture that did not come leaves the person's initial; an emoji that did not, its name.
document.addEventListener('error', (e) => {
  const i = e.target;
  if (!i || i.tagName !== 'IMG') return;
  if (i.classList.contains('av')) { const s = document.createElement('span'); s.className = 'av none'; s.textContent = i.dataset.initial || '?'; i.replaceWith(s); }
  else if (i.classList.contains('emo')) i.replaceWith(document.createTextNode(i.alt || ''));
}, true);
// "1700000000.123456" → "p1700000000123456": how a pane's target names a message.
const pOf = (ts) => `p${String(ts).replace('.', '')}`;
// A conversation's name, wherever it is written ([data-chan]: a #channel in a message, a row's, a thread's
// title), opens that channel as a pane of its own. Cmd or Ctrl+click is left alone.
function openChan(e) {
  const c = e.target.closest && e.target.closest('[data-chan]');
  if (!c || (e.type === 'click' ? e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey : e.key !== 'Enter')) return;
  e.preventDefault(); e.stopPropagation();
  if (A.view === 'channel' && c.dataset.chan === C.channel) return;
  A.openPane('channel', { channel: c.dataset.chan }).catch((err) => toast(err.message, true));
}
document.addEventListener('click', openChan, true);
document.addEventListener('keydown', openChan, true);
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
  const text = SL.snippet(r.text, r.names, 400);
  const why = (r.why || []).map((w) => `<span class="pill ${w === 'dms' ? 'acc' : ''}" data-why="${w}">${w === 'dms' && r.unread ? `${r.unread} unread` : w === 'saved' && mark ? `${SL.emoji(mark) || `:${esc(mark)}:`} ${WHY[w]}` : WHY[w]}</span>`).join('');
  return `<a class="rowm" href="${esc(r.permalink || '#')}" target="_blank" rel="noopener" data-open data-channel="${esc(r.channel.id)}" data-at="${esc(r.at)}" data-ts="${esc(r.ts)}"${ref(SL.refOf({ ...r }, r.channel.label))}>
    ${avatar(r)}<span class="rb"><span class="rh"><b>${esc(r.name)}</b><span class="in" data-chan="${esc(r.channel.id)}" role="link" tabindex="0" title="Open ${esc(r.channel.label)}">${esc(r.channel.label)}</span><time title="${esc(SL.stamp(r.ts))}">${esc(SL.when(r.ts))}</time></span>
    <span class="sn">${text || '<i>no text</i>'}</span>${why ? `<span class="why">${why}</span>` : ''}</span></a>`;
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
const T = { channel: '', ts: '', data: null, err: null, loading: false, confirm: false, sending: false, sendErr: '', seen: 0, kept: '', by: '', offer: null, saveTimer: 0, following: false, focus: null, io: null,
  // The words of the box as Slack will show them (`pv`: HTML, or null when nothing in them is formatting), the
  // words that is the preview of, and whether the box shows them ('read') or takes typing ('write').
  pv: null, pvOf: null, pvShown: null, pvN: 0, pvTimer: 0, mode: 'write',
  // Who the words notify (names), and each @ in them that stays text and why.
  pings: [], notes: [],
  // The files that go with the words (the server keeps them with the draft), the ones on their way there
  // ({ name, size, sent }), what went wrong with one, when the list last changed here, and what a draft takes.
  files: [], ups: [], fileErr: '', filesAt: 0, lim: { max: 10, size: 20 * 1024 * 1024, part: 700 * 1024 } };
const withFiles = (n) => (n ? ` <b>with ${n === 1 ? '1 file' : `${n} files`}</b>` : '');
// What the box under the messages writes: a reply in the thread here, a message to the channel in a channel's
// pane (CHANNEL_IO). The words it shows, where its draft is kept, and what posts it.
const THREAD_IO = {
  place: 'Reply in thread…', aria: 'Reply in thread', go: 'Post reply', offer: 'The agent left a new draft for this thread.',
  ask: (d, n) => `Post this reply${withFiles(n)} in <b>${esc(d.channel.label)}</b> as <b>${esc(d.me.name)}</b>? Everyone in the conversation sees it, and it cannot be unsent from here.`,
  at: () => ({ channel: T.channel, ts: T.data.root }),
  draft: (text) => A.post('/draft', { channel: T.channel, ts: T.data.root, text }),
  send: (text, files) => A.post('/send', { channel: T.channel, ts: T.data.root, text, files, confirm: true }),
  // A message with files can reach the thread a moment after Slack took it: it is read once more.
  after: async (n) => { if (n) setTimeout(() => loadThread(true), 2500); await loadThread(true); const last = document.querySelector('.msg:last-of-type'); if (last) last.scrollIntoView({ block: 'end' }); },
};
// What the view on screen shows, for what works the same in a thread and in a channel (a reaction): its
// messages, the names their words need, how it is drawn again.
const V = { msgs: () => [], names: () => ({}), draw: () => {} };

function fileHtml(f) {
  const full = `${API}/file?id=${encodeURIComponent(f.id)}&v=full`;
  if (f.remote) return f.link ? `<a class="file" href="${esc(f.link)}" target="_blank" rel="noopener" data-outside>${IC.clip}<span>${esc(f.name)}</span>${IC.ext}</a>` : `<span class="file">${IC.clip}<span>${esc(f.name)}</span></span>`;
  if (f.image) return `<a class="pic" href="${full}" target="_blank" rel="noopener" data-outside title="${esc(f.name)}"><img src="${API}/file?id=${encodeURIComponent(f.id)}&v=thumb" alt="${esc(f.name)}" loading="lazy"${f.w && f.h ? ` width="${f.w}" height="${f.h}"` : ''}></a>`;
  return `<a class="file" href="${full}" download="${esc(f.name)}" data-outside>${IC.clip}<span>${esc(f.name)}</span><small>${esc(SL.fileSize(f.size))}</small></a>`;
}
// A message's reactions: each a button that puts the user's own on it or takes it back, and one that adds another.
function rxHtml(m, names) {
  if (!m.reactions.length) return '';
  return `<div class="rxs">${m.reactions.map((r) => `<button type="button" class="rx${r.mine ? ' mine' : ''}" data-a="rx" data-ts="${esc(m.ts)}" data-name="${esc(r.name)}" aria-pressed="${!!r.mine}" title=":${esc(r.name)}:${r.mine ? ' · yours: press to take it back' : ''}">${SL.emojiHtml(r.name, names)} <b>${r.count}</b></button>`).join('')}<button type="button" class="rxa" data-a="rx-add" data-ts="${esc(m.ts)}" aria-label="Add a reaction" title="Add a reaction">${IC.smile}</button></div>`;
}
// One message. `o.cls`: more classes; `o.after`: what follows its words inside it (a channel's "3 replies").
function msgHtml(m, names, label, o = {}) {
  const atts = m.attachments.map((a) => `<div class="att">${a.by ? `<small>${esc(a.by)}</small>` : ''}${a.title ? (a.link ? `<a class="at-t" href="${esc(a.link)}" target="_blank" rel="noopener">${esc(a.title)}</a>` : `<b class="at-t">${esc(a.title)}</b>`) : ''}${a.text ? `<div class="tx">${SL.mrkdwn(a.text, names)}</div>` : ''}</div>`).join('');
  return `<article class="msg${o.cls || ''}" data-ts="${esc(m.ts)}"${ref(SL.refOf({ ...m, names }, label))}>
    ${avatar(m)}<div class="mb">
      <div class="mh"><b class="who">${esc(m.name)}</b>${m.app ? '<span class="tag">APP</span>' : ''}<time title="${esc(SL.stamp(m.ts))}">${esc(SL.when(m.ts))}</time>${m.edited ? '<span class="dim">(edited)</span>' : ''}
        <button type="button" class="ib" data-a="rx-add" data-ts="${esc(m.ts)}" title="Add a reaction" aria-label="Add a reaction">${IC.smile}</button><button type="button" class="ib" data-a="investigate" data-ts="${esc(m.ts)}" title="Investigate: hand this message to the agent" aria-label="Investigate: hand this message to the agent">${IC.agent}<span>Investigate</span></button></div>
      ${m.text || m.rich ? `<div class="tx">${SL.body(m, names)}</div>` : ''}${atts}
      ${m.files.length ? `<div class="files">${m.files.map(fileHtml).join('')}</div>` : ''}${rxHtml(m, names)}${o.after || ''}
    </div></article>`;
}
function drawThread() {
  const d = T.data;
  if (!d) { app.innerHTML = T.err ? failed(T.err) : waitHtml; return; }
  const top = `<header class="top"><div class="where"><b data-chan="${esc(d.channel.id)}" role="link" tabindex="0" title="Open ${esc(d.channel.label)}">${esc(d.channel.label)}</b><span class="dim">${esc(d.team.name)}</span></div>
    <button type="button" class="tgl${T.following ? ' on' : ''}" data-a="follow" aria-pressed="${T.following}" title="${T.following ? 'You are told of new replies. Press to stop.' : 'Be told when someone replies'}">${IC.bell}<span>${T.following ? 'Following' : 'Follow'}</span></button>
    <button type="button" class="ic" data-a="refresh" aria-label="Refresh" title="Refresh">${IC.reload}</button>
    <a class="btn" data-a="ext" data-outside href="${esc(d.permalink || d.team.url)}" target="_blank" rel="noopener">${IC.ext}<span>Open in Slack</span></a></header>`;
  const more = d.more ? '<div class="sep"><span>The thread is longer than what is shown: open it in Slack for the rest</span></div>' : '';
  const scr = $('.scr'), at = scr ? scr.scrollTop : 0, had = !!scr;
  // The reply box is made once and kept: redrawing the messages must not take the words being typed.
  if (!$('.reply')) app.innerHTML = '<div class="head"></div><div class="scr"><div class="msgs"></div></div><footer class="reply"></footer>';
  $('.head').innerHTML = top;
  $('.msgs').innerHTML = d.messages.map((m, i) => msgHtml(m, d.names, d.channel.label, { cls: `${i === 0 ? ' root' : ''}${T.focus === m.ts ? ' focus' : ''}` })
    + (i === 0 && d.messages.length > 1 ? `<div class="sep"><span>${d.messages.length - 1} ${d.messages.length === 2 ? 'reply' : 'replies'}</span></div>` : '')).join('') + more;
  if (had) $('.scr').scrollTop = at;
  drawReply();
}
function drawReply() {
  const d = T.data, box = $('.reply');
  if (!d || !box) return;
  if (!$('textarea', box)) {
    box.innerHTML = `<div class="from" hidden></div><div class="offer" hidden></div>
      <div class="modes" role="tablist" aria-label="The words, or how Slack will show them" hidden><button type="button" role="tab" data-a="mode" data-m="write">Write</button><button type="button" role="tab" data-a="mode" data-m="read">Preview</button><span class="dim">Written in Markdown</span></div>
      <textarea rows="2" maxlength="12000" aria-label="${esc(T.io.aria)}" placeholder="${esc(T.io.place)}"></textarea><div class="pv tx" role="region" aria-label="How Slack will show it" hidden></div><div class="who" hidden></div>
      <div class="atts" role="list" aria-label="Files that go with it" hidden></div><p class="ferr bad" role="alert" hidden></p>
      <div class="bar"><button type="button" class="ic" data-a="attach" aria-label="Attach a file" title="Attach a file: pick one, paste a picture, or drop it here">${IC.clip}</button><input type="file" multiple hidden tabindex="-1" aria-label="Files to attach">
        <span class="as dim"></span><button type="button" class="pri" data-a="send">Send…</button></div><div class="confirm" hidden></div>`;
    const ta = $('textarea', box), pick = $('input[type=file]', box);
    pick.addEventListener('change', () => { const list = [...pick.files]; pick.value = ''; attach(list); });
    ta.addEventListener('input', () => {
      T.by = 'user'; T.confirm = false; T.sendErr = ''; T.fileErr = ''; T.mode = 'write'; grow(ta);
      clearTimeout(T.saveTimer); T.saveTimer = setTimeout(saveDraft, 700);
      clearTimeout(T.pvTimer); T.pvTimer = setTimeout(preview, 350);
      drawReply();
    });
    ta.addEventListener('blur', () => { if (ta.value !== T.kept) { clearTimeout(T.saveTimer); saveDraft(); } });
    ta.addEventListener('input', () => suggest(ta));
    ta.addEventListener('click', () => suggest(ta));
    ta.addEventListener('keydown', (e) => suggestKey(e, ta));
    // Left, the list goes (after a press on it had its turn); not when the box was come back to meanwhile.
    ta.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== ta) closeSuggest(); }, 150));
  }
  const ta = $('textarea', box), text = ta.value.trim();
  $('.as', box).textContent = `Posts as ${d.me.name} in ${d.channel.label}`;
  const from = $('.from', box);
  from.hidden = !((T.by === 'agent' && text) || T.files.some((f) => f.by === 'agent'));
  from.textContent = 'Draft from the agent. Read it, change it, then send it yourself.';
  const offer = $('.offer', box);
  offer.hidden = !T.offer;
  offer.innerHTML = T.offer ? `<span>${esc(T.io.offer)}</span><button type="button" data-a="use-offer">Use it</button><button type="button" data-a="drop-offer">Keep mine</button>` : '';
  // Words with formatting in them can be read as Slack will show them: the preview then stands where the box
  // was, and Write brings the words back. Words with none have no preview: the box is all there is.
  const read = !!T.pv && T.mode === 'read', pv = $('.pv', box), hid = ta.hidden;
  $('.modes', box).hidden = !T.pv;
  for (const b of box.querySelectorAll('[data-a=mode]')) { const on = (b.dataset.m === 'read') === read; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); }
  if (read && T.pvShown !== T.pv) { pv.innerHTML = T.pv; T.pvShown = T.pv; }
  pv.hidden = !read; ta.hidden = read;
  if (hid && !read) grow(ta);   // a box out of sight has no height to measure
  const who = $('.who', box), told = [...(T.pings.length ? [`<p>Notifies ${T.pings.map((p) => `<span class="at">@${esc(p)}</span>`).join(', ')}</p>`] : []), ...T.notes.map((n) => `<p class="warn"><b>${esc(n.text)}</b> stays text and notifies no one: ${n.why === 'ambiguous' ? `more than one person answers to it (${esc((n.who || []).join(', '))}). Write the full name.` : n.why === 'whole' ? 'a whole channel is notified only by typing it in Slack.' : 'nobody here has this name.'}</p>`)].join('');
  who.hidden = !told || !text;
  if (who.dataset.h !== told) { who.innerHTML = told; who.dataset.h = told; }
  // The files: a picture as itself, small; another kind as its name; one on its way as how far it got.
  const atts = $('.atts', box), q = new URLSearchParams(T.io.at()), busy = T.sending || T.confirm;
  const drawn = [...T.files.map((f) => `<span class="af${f.image ? ' img' : ''}" role="listitem" data-id="${esc(f.id)}" title="${esc(f.name)} · ${esc(SL.fileSize(f.size))}${f.by === 'agent' ? ' · from the agent' : ''}">${f.image ? `<img src="${API}/attached?${esc(String(q))}&amp;id=${esc(f.id)}" alt="${esc(f.name)}">` : `${IC.clip}<span class="an">${esc(f.name)}</span><small class="dim">${esc(SL.fileSize(f.size))}</small>`}<button type="button" class="ax" data-a="detach" data-id="${esc(f.id)}" aria-label="Remove ${esc(f.name)}" title="Remove"${busy ? ' disabled' : ''}>${IC.x}</button></span>`),
    ...T.ups.map((u) => `<span class="af up" role="listitem" title="${esc(u.name)}"><span class="spinner"></span><span class="an">${esc(u.name)}</span><small class="dim">${Math.floor((u.sent / u.size) * 100)}%</small></span>`)].join('');
  atts.hidden = !drawn;
  if (atts.dataset.h !== drawn) { atts.innerHTML = drawn; atts.dataset.h = drawn; }
  const ferr = $('.ferr', box);
  ferr.hidden = !T.fileErr; ferr.textContent = T.fileErr;
  $('[data-a=attach]', box).disabled = busy;
  $('[data-a=send]', box).disabled = (!text && !T.files.length) || T.sending || T.confirm || T.ups.length > 0;
  const c = $('.confirm', box);
  c.hidden = !(T.confirm || T.sendErr);
  c.innerHTML = T.confirm
    ? `<p>${T.io.ask(d, T.files.length)}</p><div class="acts"><button type="button" class="pri" data-a="post"${T.sending ? ' disabled' : ''}>${T.sending ? 'Posting…' : T.io.go}</button><button type="button" data-a="cancel"${T.sending ? ' disabled' : ''}>Cancel</button></div>`
    : T.sendErr ? `<p class="bad">Not sent: ${esc(T.sendErr)}</p>` : '';
}
const grow = (ta) => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight + 2, Math.round(innerHeight * 0.4))}px`; };
// Words that came from elsewhere (a draft the agent left, one kept on the server): they are shown as Slack
// will show them, when there is formatting in them, since they are to be read first.
function setText(text, by, at) {
  const ta = $('.reply textarea');
  if (!ta) return;
  ta.value = text; T.kept = text; T.by = by || ''; T.seen = at || 0; T.offer = null; T.confirm = false;
  T.mode = text.trim() ? 'read' : 'write'; T.pv = null; T.pvOf = null; T.pings = []; T.notes = [];
  grow(ta); drawReply();
  preview();
}
// Naming a person: an @ and the letters after it, just before the cursor, bring the people they may be, in a
// list over the box. ↑ ↓ move, Enter or Tab (or a tap) writes the one chosen, Esc puts the list away. What is
// written is a name only that person answers to, so the draft notifies the one who was picked.
const AT = /(?:^|[\s(])@([\p{L}\p{N}_.'-]*(?: [\p{L}\p{N}_.'-]+)?)$/u;
const AC = { n: 0, list: [], i: 0, from: -1, timer: 0 };
function closeSuggest() { AC.n++; AC.list = []; clearTimeout(AC.timer); const el = $('.reply .ac'); if (el) el.remove(); }
function suggest(ta) {
  const m = ta.selectionStart === ta.selectionEnd ? AT.exec(ta.value.slice(0, ta.selectionStart)) : null;
  if (!m) return closeSuggest();
  const q = m[1], from = ta.selectionStart - q.length - 1, n = ++AC.n;
  clearTimeout(AC.timer);
  AC.timer = setTimeout(async () => {
    let list = [];
    try { list = (await A.get('/people', { q })).people || []; } catch { /* no list: the name can still be typed */ }
    if (n !== AC.n) return;
    if (!list.length) return closeSuggest();
    AC.list = list; AC.i = 0; AC.from = from;
    drawSuggest(ta);
  }, 120);
}
function drawSuggest(ta) {
  const box = $('.reply');
  let el = $('.ac', box);
  if (!el) {
    el = document.createElement('div'); el.className = 'ac'; el.setAttribute('role', 'listbox'); el.setAttribute('aria-label', 'People to name');
    // A press must not take the cursor out of the box.
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); const b = e.target.closest('[data-i]'); if (b) takeSuggest(ta, Number(b.dataset.i)); });
    box.appendChild(el);
  }
  el.innerHTML = AC.list.map((p, i) => `<div class="ao${i === AC.i ? ' on' : ''}" role="option" aria-selected="${i === AC.i}" data-i="${i}">${p.group ? `<span class="av none">@</span>` : avatar(p)}<b>${esc(p.name)}</b><span class="dim">${esc(p.also)}</span></div>`).join('');
  const on = $('.ao.on', el); if (on) on.scrollIntoView({ block: 'nearest' });
}
function takeSuggest(ta, i) {
  const p = AC.list[i];
  if (!p) return;
  const end = ta.selectionStart, text = `${p.insert} `;
  ta.setRangeText(text, AC.from, end, 'end');
  closeSuggest();
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}
function suggestKey(e, ta) {
  if (!AC.list.length || e.isComposing) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); AC.i = (AC.i + (e.key === 'ArrowDown' ? 1 : AC.list.length - 1)) % AC.list.length; drawSuggest(ta); }
  else if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); takeSuggest(ta, AC.i); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSuggest(); }
}
// How the words in the box will look in Slack: asked of the backend, which answers with the very blocks a post
// of them would carry, so what is read here is what is sent. Asked a moment after the words change.
async function preview() {
  const ta = $('.reply textarea');
  if (!ta) return;
  const text = ta.value, n = ++T.pvN;
  clearTimeout(T.pvTimer);
  let html = null, pings = [], notes = [];
  if (text.trim()) { try { const r = await A.post('/preview', { text }); if (r.rich) html = SL.rich(r.blocks, r.names); pings = r.pings || []; notes = r.notes || []; } catch { /* no preview: the words still go */ } }
  if (n !== T.pvN) return;   // the words changed meanwhile: a later ask answers for them
  T.pv = html; T.pvOf = text; T.pings = pings; T.notes = notes;
  drawReply();
}
async function saveDraft() {
  const ta = $('.reply textarea');
  if (!ta || !T.data || ta.value === T.kept) return;
  const text = ta.value;
  try { const r = await T.io.draft(text); T.kept = text; T.seen = r.draft ? r.draft.at : 0; }
  catch { /* kept in the box; the next change tries again */ }
}
/* ---------- the files of a draft ---------- */
// The list is the server's: it keeps the files, so the phone and the desk show the same. `draft` is what a
// route answered with (null: there is none).
function takeFiles(draft, mine) {
  const list = (draft && draft.files) || [];
  if (mine) T.filesAt = Date.now();
  if (JSON.stringify(list) === JSON.stringify(T.files)) return;
  T.files = list; T.confirm = false;
  drawReply();
}
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
// Files the user pasted, dropped or picked: each goes to the server a piece at a time (a request there is
// small), and is the draft's once the last piece arrived. One that is refused says why and the others still go.
async function attach(list) {
  if (!T.data || !list.length || T.sending || T.confirm) return;
  T.fileErr = '';
  const errs = [], mb = `${Math.round(T.lim.size / 1048576)} MB`;
  for (const f of list) {
    if (T.files.length + T.ups.length >= T.lim.max) { errs.push(`A message takes ${T.lim.max} files at most${list.length > 1 ? ': the rest were left out' : ''}.`); break; }
    if (!f.size) { errs.push(`${f.name || 'The file'} is empty${f.type ? '' : ', or is a folder'}.`); continue; }
    if (f.size > T.lim.size) { errs.push(`${f.name} is ${SL.fileSize(f.size)}: a file here is ${mb} at most.`); continue; }
    const u = { name: f.name || 'file', size: f.size, sent: 0 };
    T.ups.push(u); drawReply();
    try {
      let r = null;
      while (u.sent < f.size) {
        const part = new Uint8Array(await f.slice(u.sent, u.sent + T.lim.part).arrayBuffer());
        if (!part.length) throw new Error('it could not be read');
        r = await A.post('/attach', { ...T.io.at(), name: u.name, size: f.size, at: u.sent, data: b64(part), ...(r ? { up: r.up } : {}) });
        u.sent += part.length; drawReply();
      }
      T.ups = T.ups.filter((x) => x !== u);
      takeFiles(r.draft, true);
    } catch (e) { T.ups = T.ups.filter((x) => x !== u); errs.push(`${u.name} was not attached: ${e.message}`); }
    drawReply();
  }
  T.fileErr = [...new Set(errs)].join(' '); drawReply();
}
// A picture in the clipboard (a screenshot) is attached, wherever in the pane it is pasted. Words that were
// copied with a picture of them (cells of a spreadsheet) are pasted as words.
document.addEventListener('paste', (e) => {
  const cd = e.clipboardData, list = cd ? [...cd.files] : [];
  if (!$('.reply') || !list.length || cd.getData('text/plain')) return;
  e.preventDefault();
  attach(list);
});
// A file dragged over the pane goes with the draft, wherever it is dropped: the box says so while it is over
// it. (Left to the browser, a dropped file would take the pane's place.)
const dragged = (e) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
document.addEventListener('dragover', (e) => { if (!dragged(e)) return; e.preventDefault(); const box = $('.reply'); e.dataTransfer.dropEffect = box ? 'copy' : 'none'; if (box) box.classList.add('drop'); });
document.addEventListener('dragleave', (e) => { const box = $('.reply'); if (box && !e.relatedTarget) box.classList.remove('drop'); });
document.addEventListener('drop', (e) => {
  if (!dragged(e)) return;
  e.preventDefault();
  const box = $('.reply');
  if (!box) return;
  box.classList.remove('drop');
  attach([...e.dataTransfer.files]);
});

// What the server holds for this thread now: a draft an agent just left, a reply the poller saw, the follow.
// `began`: when it was asked. An answer asked for before a file was attached or removed here does not know of it.
function takeState(s, began = Date.now()) {
  const ta = $('.reply textarea');
  if (!ta) return;
  if ('following' in s && s.following !== T.following) { T.following = s.following; drawThread(); }
  if (!T.ups.length && began >= T.filesAt) takeFiles(s.draft);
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
  const began = Date.now();
  try {
    const d = await A.get('/thread', { channel: T.channel, ts: T.data ? T.data.root : T.ts, ...(fresh ? { fresh: 1 } : {}) });
    if (R.at > began) return;   // a reaction was put meanwhile: this answer is older than it
    const first = !T.data;
    T.data = d; T.err = null; T.following = d.following;
    if (first && d.focus) T.focus = d.focus;
    drawThread();
    if (first) {
      if (d.draft) { setText(d.draft.text, d.draft.by, d.draft.at); takeFiles(d.draft); }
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
// The presses of the box under the messages (a thread's and a channel's) → whether this was one of them.
async function replyClick(a, b) {
  const ta = $('.reply textarea');
  if (!ta) return false;
  if (a === 'mode') {
    const read = b.dataset.m === 'read';
    if (read && ta.value !== T.pvOf) await preview();
    T.mode = read ? 'read' : 'write'; drawReply();
    if (!read) ta.focus();
    return true;
  }
  if (a === 'attach') { $('.reply input[type=file]').click(); return true; }
  if (a === 'detach') {
    T.fileErr = '';
    try { takeFiles((await A.post('/detach', { ...T.io.at(), id: b.dataset.id })).draft, true); }
    catch (err) { T.fileErr = `Not removed: ${err.message}`; }
    drawReply();
    return true;
  }
  if (a === 'send') {
    const text = ta.value;
    if ((!text.trim() && !T.files.length) || T.ups.length) return true;
    // The question is asked over the words as Slack will show them.
    if (text !== T.pvOf) await preview();
    if (ta.value !== text) return true;   // they changed meanwhile: what is confirmed is what was read
    if (T.pv) T.mode = 'read';
    T.confirm = true; T.sendErr = ''; drawReply(); const p = $('[data-a=post]'); if (p) p.focus(); return true;
  }
  if (a === 'cancel') { T.confirm = false; drawReply(); ta.focus(); return true; }
  if (a === 'use-offer') { setText(T.offer.text, T.offer.by, T.offer.at); return true; }
  // The user's own words stay, and become what the server holds too.
  if (a === 'drop-offer') { T.seen = T.offer.at; T.offer = null; T.kept = '\u0000'; T.by = 'user'; saveDraft(); drawReply(); return true; }
  if (a !== 'post') return false;
  const text = ta.value.trim(), n = T.files.length;
  if ((!text && !n) || T.sending) return true;
  T.sending = true; clearTimeout(T.saveTimer); drawReply();
  try {
    await T.io.send(text, T.files.map((f) => f.id));
  } catch (err) {
    T.sending = false; T.confirm = false; T.sendErr = err.message; drawReply();
    // The files changed on another device meanwhile: the list is read again, to be looked at.
    if (err.status === 409) { try { takeState(await A.get(T.io.at().ts ? '/thread/state' : '/channel/state', T.io.at())); } catch { /* the next look brings it */ } }
    return true;
  }
  T.sending = false; T.files = []; T.filesAt = Date.now(); T.fileErr = ''; setText('', '', 0);
  toast('Posted');
  try { await T.io.after(n); } catch { /* it was posted; the next look at Slack shows it */ }
  return true;
}
// "Investigate" on a message of a thread or of a channel: it goes to the agent beside the pane.
async function investigate(b, root, view) {
  b.disabled = true;
  try {
    const r = await A.post('/investigate', { channel: T.channel, ts: b.dataset.ts, root, view, terminal: A.conv ? A.conv.terminal : '', pane: A.pane.id, title: T.title || A.pane.title });
    toast(`Sent to ${r.agent.title || r.agent.name}`);
  } catch (err) { toast(err.message, true); }
  b.disabled = false;
}
async function threadClick(e) {
  const b = e.target.closest('[data-a]');
  if (!b || b.disabled) return;
  const a = b.dataset.a, d = T.data;
  if (a === 'retry') { T.err = null; drawThread(); return loadThread(true); }
  if (!d) return;
  if (reactClick(b) || await replyClick(a, b)) return;
  if (a === 'refresh') { await loadThread(true); return toast('Up to date'); }
  if (a === 'follow') {
    const on = !T.following;
    try { const r = await A.post('/follow', { channel: T.channel, ts: d.root, on, space: A.space && A.space.id }); T.following = r.following; drawThread(); toast(on ? 'Following: a new reply here sends a notification' : 'No longer following'); }
    catch (err) { toast(err.message, true); }
    return;
  }
  if (a === 'investigate') return investigate(b, d.root, 'thread');
}
function startThread() {
  T.channel = A.params.channel || ''; T.ts = A.params.ts || ''; T.io = THREAD_IO;
  V.msgs = () => (T.data ? T.data.messages : []); V.names = () => (T.data ? T.data.names : {}); V.draw = drawThread;
  app.addEventListener('click', threadClick);
  A.on('link', (l) => l && l.url && linked(l.url));
  // Back on screen: the message asked for, and what changed meanwhile (a reaction put from the channel's pane).
  A.on('visible', (v) => { if (v) { wanted().then(showFocus); tickThread(); if (T.data) loadThread(); } });
  if (A.link) { const u = A.link; const m = /\/p(\d+)(\d{6})\/?(?:[?#]|$)/.exec(u); if (m) T.focus = `${m[1]}.${m[2]}`; }
  drawThread();
  loadThread();
  // Often, and cheap: the server's own word on the draft and the last reply it saw. Now and then, Slack itself.
  let n = 0;
  async function tickThread() {
    if (!A.visible || !T.data || T.sending) return;
    try {
      const began = Date.now(), s = await A.get('/thread/state', { channel: T.channel, ts: T.data.root });
      takeState(s, began);
      const last = T.data.messages[T.data.messages.length - 1].ts;
      if ((s.latest && s.latest !== last) || ++n % 15 === 0) await loadThread();
    } catch {}
  }
  setInterval(tickThread, 4000);
}

/* ====================================================================== reactions ====================================================================== */
// A reaction is the user's own, put by a tap and taken back by the same tap: it shows at once, and goes back to
// what it was when Slack refuses. `at` is when the last one was sent: an answer of Slack's asked for before
// that does not know of it yet, and is let go.
const R = { at: 0, ts: '', q: '', custom: null, recent: [], failed: '' };
async function setReaction(ts, name, on) {
  const m = V.msgs().find((x) => x.ts === ts);
  if (!m || !name) return;
  const before = m.reactions;
  m.reactions = SL.react(before, name, on);
  R.at = Date.now();
  V.draw();
  try { await A.post('/react', { channel: T.channel, ts, name, on }); R.at = Date.now(); }
  catch (e) {
    const now = V.msgs().find((x) => x.ts === ts);
    if (now) { now.reactions = before; V.draw(); }
    toast(`${on ? 'Not added' : 'Not taken back'}: ${e.message}`, true);
  }
}
// The list an emoji is picked from: the last ones used, the common ones, the workspace's own; a search by name.
const peHtml = (e) => `<button type="button" class="pe" data-a="pick" data-name="${esc(e.name)}"${e.own ? ' data-own="1"' : ''} title=":${esc(e.name)}:" aria-label="${esc(e.name)}">${e.own ? SL.emojiHtml(e.name, { emoji: { [e.name]: 1 } }) : e.char}</button>`;
function drawPicker() {
  const box = $('#pick .pk-b');
  if (!box) return;
  const custom = R.custom || [], own = new Set(custom);
  const part = (title, list, note = '') => (list.length ? `<h3>${title}</h3><div class="pg">${list.map(peHtml).join('')}</div>${note}` : '');
  if (R.q) {
    const hits = SL.findEmoji(R.q, custom);
    box.innerHTML = hits.length ? `<div class="pg">${hits.map(peHtml).join('')}</div>` : '<p class="dim pk-n">No emoji of that name.</p>';
    return;
  }
  const recent = R.recent.map((name) => (own.has(name) ? { name, own: true } : SL.emoji(name) ? { name, char: SL.emoji(name) } : null)).filter(Boolean);
  box.innerHTML = part('Recent', recent) + part('Common', SL.common().map(([name, char]) => ({ name, char })))
    + (R.custom ? part('This workspace', custom.slice(0, 150).map((name) => ({ name, own: true })), custom.length > 150 ? `<p class="dim pk-n">${custom.length - 150} more: search by name.</p>` : '') : `<p class="dim pk-n">${esc(R.failed || 'Loading the workspace\'s emoji…')}</p>`);
}
async function openPicker(ts) {
  closePicker();
  R.ts = ts; R.q = '';
  const el = document.createElement('div');
  el.id = 'pick';
  el.innerHTML = `<div class="pk-bg" data-a="pick-close"></div><div class="pk" role="dialog" aria-label="Add a reaction"><div class="pk-h"><input type="search" placeholder="Search emoji" aria-label="Search emoji" autocomplete="off" autocapitalize="off" spellcheck="false"><button type="button" class="ic" data-a="pick-close" aria-label="Close" title="Close">${IC.x}</button></div><div class="pk-b"></div></div>`;
  document.body.appendChild(el);
  const input = $('input', el);
  input.addEventListener('input', () => { R.q = input.value; drawPicker(); });
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePicker(); else if (e.key === 'Enter' && e.target === input) { const one = $('.pe', el); if (one && R.q) one.click(); } });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    if (b.dataset.a === 'pick-close') return closePicker();
    const name = b.dataset.name, at = R.ts;
    R.recent = [name, ...R.recent.filter((x) => x !== name)].slice(0, 16);
    A.store.set('recent', R.recent).catch(() => {});
    // The view learns the name is one of the workspace's own, so it is drawn as its picture.
    if (b.dataset.own) { const n = V.names(); n.emoji = { ...(n.emoji || {}), [name]: 1 }; }
    closePicker();
    setReaction(at, name, true);
  });
  drawPicker();
  if (!A.phone) input.focus();
  try { const r = await A.store.get('recent'); if (Array.isArray(r)) R.recent = r.filter((x) => typeof x === 'string').slice(0, 16); } catch {}
  if (!R.custom) { try { R.custom = (await A.get('/emojis')).custom || []; R.failed = ''; } catch (e) { R.failed = `The workspace's emoji did not load: ${e.message}`; } }
  drawPicker();
}
function closePicker() { const el = $('#pick'); if (el) el.remove(); R.ts = ''; }
// A press on a reaction, or on "add a reaction" → whether this was one.
function reactClick(b) {
  if (b.dataset.a === 'rx') { const m = V.msgs().find((x) => x.ts === b.dataset.ts), r = m && m.reactions.find((x) => x.name === b.dataset.name); if (r) setReaction(m.ts, r.name, !r.mine); return true; }
  if (b.dataset.a === 'rx-add') { openPicker(b.dataset.ts); return true; }
  return false;
}

/* ====================================================================== a channel ====================================================================== */
// A conversation as Slack shows it: the newest message at the bottom, older ones as you go up. It asks Slack
// for the newest page now and then while it is on screen (C.every, the backend's word), and never marks
// anything as read.
const C = { channel: '', data: null, msgs: [], names: { users: {}, channels: {} }, more: false, err: null, job: null, older: false, unseen: 0, stick: true };
const CHANNEL_IO = {
  place: 'Message…', aria: 'Message', go: 'Post message', offer: 'The agent left a new draft for this channel.',
  ask: (d, n) => `Post this message${withFiles(n)} in <b>${esc(d.channel.label)}</b> as <b>${esc(d.me.name)}</b>? Everyone in the ${d.channel.kind === 'channel' || d.channel.kind === 'private' ? 'channel' : 'conversation'} sees it, and it cannot be unsent from here.`,
  at: () => ({ channel: C.channel }),
  draft: (text) => A.post('/channel/draft', { channel: C.channel, text }),
  send: (text, files) => A.post('/channel/send', { channel: C.channel, text, files, confirm: true }),
  after: (n) => { if (n) setTimeout(() => pollChannel(true).catch(() => {}), 2500); return pollChannel(true, 'bottom'); },
};
const SYS = /^(channel|group)_(join|leave|topic|purpose|name|archive|unarchive)$/;   // someone came, left, renamed: one line
const atEnd = (s) => s.scrollHeight - s.scrollTop - s.clientHeight < 80;
function chanMsgHtml(m, prev) {
  const d = C.data;
  const day = !prev || !SL.sameDay(prev.ts, m.ts) ? `<div class="sep day"><span>${esc(SL.day(m.ts))}</span></div>` : '';
  if (SYS.test(m.subtype || '')) return `${day}<div class="sys" data-ts="${esc(m.ts)}"><span class="tx">${SL.mrkdwn(m.text, C.names)}</span><time title="${esc(SL.stamp(m.ts))}">${esc(SL.when(m.ts))}</time></div>`;
  // Its thread, as a pane of its own: how many replies it has; or, for a reply also sent to the channel, the thread it is in.
  const chip = m.replies ? `<button type="button" class="thr" data-a="thread" data-ts="${esc(m.ts)}">${IC.chat}<b>${m.replies} ${m.replies === 1 ? 'reply' : 'replies'}</b>${m.lastReply ? `<span class="dim">Last reply ${esc(SL.when(m.lastReply))}</span>` : ''}</button>`
    : m.thread ? `<button type="button" class="thr" data-a="thread" data-ts="${esc(m.thread)}">${IC.chat}<b>Replied in a thread</b><span class="dim">View thread</span></button>` : '';
  return day + msgHtml(m, C.names, d.channel.label, { after: chip });
}
// how: 'bottom' goes to the newest; 'older' keeps what was on screen where it was while a page is put above it;
// else the place is kept, and a pane that was at the newest stays there.
function drawChannel(how) {
  const d = C.data;
  if (!d) { app.innerHTML = C.err ? failed(C.err) : waitHtml; return; }
  const topic = SL.plain(d.channel.topic, C.names, 300);
  const top = `<header class="top"><div class="where"><b>${esc(d.channel.label)}</b><span class="dim topic" title="${esc(topic)}">${d.channel.archived ? 'Archived · ' : ''}${topic ? SL.snippet(d.channel.topic, C.names, 300) : esc(d.team.name)}</span></div>
    <button type="button" class="ic" data-a="refresh" aria-label="Refresh" title="Refresh">${IC.reload}</button>
    <a class="btn" data-a="ext" data-outside href="${esc(d.permalink || d.team.url)}" target="_blank" rel="noopener">${IC.ext}<span>Open in Slack</span></a></header>`;
  const first = !$('.reply');
  // The box is made once and kept: redrawing the messages must not take the words being typed.
  if (first) {
    app.innerHTML = `<div class="head"></div><div class="body"><div class="scr"><div class="msgs"></div></div><button type="button" class="newm" data-a="bottom" hidden>${IC.down}<span>New messages</span></button></div><footer class="reply"></footer>`;
    $('.scr').addEventListener('scroll', () => {
      const s = $('.scr');
      C.stick = atEnd(s);
      if (C.stick && C.unseen) { C.unseen = 0; $('.newm').hidden = true; }
      if (s.scrollTop < 150 && C.more && !C.older) loadOlder();
    }, { passive: true });
    // A pane at the newest stays there when the room changes under it: a picture arrives, the box below grows,
    // the pane is resized, a phone's keyboard comes up.
    const ro = new ResizeObserver(() => { const s = $('.scr'); if (s && C.stick) s.scrollTop = s.scrollHeight; });
    ro.observe($('.scr')); ro.observe($('.msgs'));
  }
  const scr = $('.scr'), was = { top: scr.scrollTop, h: scr.scrollHeight };
  $('.head').innerHTML = top;
  drawReply();   // before the place is set: the box takes room from the messages
  const start = C.more ? `<div class="morel"><button type="button" data-a="older"${C.older ? ' disabled' : ''}>${C.older ? 'Loading…' : 'Load older messages'}</button></div>`
    : C.msgs.length ? `<div class="sep"><span>The beginning of ${esc(d.channel.label)}</span></div>` : '<div class="empty"><b>Nothing here yet</b><p class="dim">No message in this conversation.</p></div>';
  $('.msgs').innerHTML = start + C.msgs.map((m, i) => chanMsgHtml(m, C.msgs[i - 1])).join('');
  if (first || how === 'bottom' || (C.stick && how !== 'older')) { C.stick = true; scr.scrollTop = scr.scrollHeight; }
  else if (how === 'older') scr.scrollTop = was.top + (scr.scrollHeight - was.h);
  else scr.scrollTop = was.top;
  $('.newm').hidden = !C.unseen;
}
const addNames = (n) => { for (const k of ['users', 'channels', 'emoji']) if (n && n[k]) C.names[k] = { ...(C.names[k] || {}), ...n[k] }; };
// The newest page, as Slack has it now: what it says replaces what the pane had of it, and what is new shows.
function takeChannel(d, how) {
  const was = JSON.stringify([C.msgs, C.data && C.data.channel, C.names]), end = C.stick;
  const r = SL.mergeLatest(C.msgs, d, C.more);
  C.data = d; T.data = d; C.msgs = r.messages; C.more = r.more; C.err = null;
  addNames(d.names);
  const theirs = r.fresh.filter((m) => !m.mine).length;
  if (theirs && !end && how !== 'bottom') C.unseen += theirs;
  if (how === 'bottom') C.unseen = 0;
  if (how || was !== JSON.stringify([C.msgs, d.channel, C.names])) drawChannel(how);
}
// One ask at a time. `fresh`: Slack itself, not the page kept for a moment; it waits for an ask on its way and
// then asks again, and says when it failed.
function pollChannel(fresh, how) {
  if (C.job) return fresh ? C.job.then(() => pollChannel(fresh, how), () => pollChannel(fresh, how)) : C.job.catch(() => {});
  const began = Date.now();
  C.job = (async () => {
    try {
      const d = await A.get('/channel', { channel: C.channel, ...(fresh ? { fresh: 1 } : {}) });
      if (R.at > began) return;   // a reaction was put meanwhile: this answer is older than it
      const first = !C.data;
      takeChannel(d, first ? 'bottom' : how);
      if (!first) return;
      if (d.draft) { setText(d.draft.text, d.draft.by, d.draft.at); takeFiles(d.draft); }
      T.title = d.channel.label.slice(0, 80);
      A.setPane({ title: T.title, link: d.permalink || undefined }).catch(() => {});
      setInterval(() => { if (A.visible && !T.sending) pollChannel().catch(() => {}); }, d.every || 12000);
    } catch (e) { if (!C.data) { C.err = e; drawChannel(); } else if (fresh) throw e; }
  })().finally(() => { C.job = null; });
  return C.job;
}
async function loadOlder() {
  if (C.older || !C.more || !C.msgs.length) return;
  C.older = true;
  const b = $('[data-a=older]'); if (b) { b.disabled = true; b.textContent = 'Loading…'; }
  try {
    const d = await A.get('/channel', { channel: C.channel, before: C.msgs[0].ts });
    const have = new Set(C.msgs.map((m) => m.ts));
    C.msgs = [...d.messages.filter((m) => !have.has(m.ts)), ...C.msgs]; C.more = d.more;
    addNames(d.names);
    C.older = false; drawChannel('older');
  } catch (e) { C.older = false; drawChannel(); toast(e.message, true); }
}
async function channelClick(e) {
  const b = e.target.closest('[data-a]');
  if (!b || b.disabled) return;
  const a = b.dataset.a;
  if (a === 'retry') { if (!/^[CDG][A-Z0-9]{2,24}$/.test(C.channel)) return location.reload(); C.err = null; drawChannel(); return pollChannel(true); }
  if (!C.data) return;
  if (reactClick(b) || await replyClick(a, b)) return;
  if (a === 'refresh') { try { await pollChannel(true); toast('Up to date'); } catch (err) { toast(err.message, true); } return; }
  if (a === 'older') return loadOlder();
  if (a === 'bottom') { C.unseen = 0; C.stick = true; const s = $('.scr'); s.scrollTop = s.scrollHeight; $('.newm').hidden = true; return; }
  if (a === 'thread') return A.openPane('thread', { channel: C.channel, ts: pOf(b.dataset.ts) }).catch((err) => toast(err.message, true));
  if (a === 'investigate') { const m = C.msgs.find((x) => x.ts === b.dataset.ts); return investigate(b, (m && m.thread) || b.dataset.ts, 'channel'); }
}
async function startChannel() {
  C.channel = A.params.channel || ''; T.channel = C.channel; T.io = CHANNEL_IO;
  V.msgs = () => C.msgs; V.names = () => C.names; V.draw = () => drawChannel();
  app.addEventListener('click', channelClick);
  if (!C.channel) { app.innerHTML = '<div class="empty"><b>Which channel?</b><p class="dim">An agent opens one with <code>aimeros slack channel &lt;name&gt;</code>, and a click on a channel\'s name or on its link in Slack opens it here.</p></div>'; return; }
  // Back on screen: what was said meanwhile.
  A.on('visible', (v) => { if (v && C.data) pollChannel().catch(() => {}); });
  drawChannel();
  // Named, not by its id (an old address of Slack's): the id is asked first, and the pane is then that channel's.
  if (!/^[CDG][A-Z0-9]{2,24}$/.test(C.channel)) {
    try { C.channel = T.channel = (await A.get('/channel/id', { name: C.channel })).id; A.setPane({ params: { channel: C.channel } }).catch(() => {}); }
    catch (e) { C.err = e; return drawChannel(); }
  }
  pollChannel();
  // Often, and cheap: the server's own word on the draft (an agent may have left one). Slack is not asked.
  setInterval(async () => {
    if (!A.visible || !C.data || T.sending) return;
    try { const began = Date.now(); takeState(await A.get('/channel/state', { channel: C.channel }), began); } catch {}
  }, 4000);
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
  if (s.attach) T.lim = s.attach;
  if (A.view === 'channel') startChannel();
  else if (A.view === 'inbox') startInbox();
  else if (A.view === 'search') startSearch();
  else startThread();
}
A.ready.then(() => { document.body.classList.toggle('phone', !!A.phone); start(); }, (e) => { app.innerHTML = `<div class="empty"><p>${esc(e.message)}</p></div>`; });
