import { mountMic } from './chat/mic.js';
import { mountSheet, followViewport } from './chat/sheet.js';
import { initVoice, voiceFor, spaceQuery, speech, speaks, unspoken } from './voice.js';
// The left half: the selected conversation as chat, or as a live terminal. Ported from the first UI
// (git show 2d53fd2:public/app.js) with its element ids kept. What the shell owns is gone from here: the
// drawer list, the router, the home screen and the socket. `cur` follows AM.sel, the terminal list is
// AM.terminals, socket messages come in on AM.on('live'), and `watch` goes out through AM.send.
import { SPRITE, HEAD, BODY, OVER } from '/assets/features/chat/dom.js';
import { termTheme } from '/assets/themes.js';
import { urlsIn } from '/assets/links.js';
import { show } from '/assets/features/lightbox.js';
import { save } from '/assets/save.js';

export function mount(AM) {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Icons come from the sprite below, not AM.ui.icon: the chat uses a dozen the shell's set does not have.
  const icon = (n, cls = '') => `<svg class="${cls}"><use href="#i-${n}"/></svg>`;
  const toast = AM.ui.toast;
  const AGENTS = ['claude-code', 'codex', 'antigravity'];
  // An agent's icon in the sprite, its .aicon class, and what it is called.
  const AGENT = { 'claude-code': ['agent', 'claude', 'Claude Code', 'Claude'], codex: ['codex', 'codex', 'Codex', 'Codex'], antigravity: ['agy', 'agy', 'Antigravity', 'Antigravity'] };
  const fine = matchMedia('(pointer:fine)').matches;
  let cur = null; // {t, mode}, from AM.sel: the terminal address and "chat" or "term"
  let chat = blankChat(null);
  // rev and boot: the transcript rev this copy holds and the server run that counted it. box: its .msgs element,
  // #msgs while it is the one on screen. keyed: the blocks drawn in the box. at: where it was scrolled when it was
  // left, null for the bottom.
  function blankChat(t) { return { t, items: [], byId: new Map(), says: [], meta: null, map: null, local: [], rev: 0, boot: null, box: null, keyed: new Map(), at: null }; }
  // The chats opened in this page, the newest last, in memory only. Each keeps its box in the page, hidden with
  // its layout held (chat.css, .msgs.away), so coming back to one shows it at once, and the watch asks the server
  // only for what changed since (see watch()).
  const KEEP = 15;
  const kept = new Map(); // terminal -> chat
  let showing = null; // the terminal whose chat is on screen, null in terminal mode or with nothing selected

  // ---------- the DOM ----------
  // #lhead and #lbody are this feature's slots. The sprite, #menu and #sheet sit in #overlays for good:
  // AM.ui.closeOverlays() only takes back what AM.ui.sheet() put up, so it leaves them alone.
  $('#lhead').innerHTML = HEAD;
  $('#lbody').innerHTML = BODY;
  $('#overlays').insertAdjacentHTML('beforeend', SPRITE + OVER);
  $('#empty .logo').outerHTML = AM.ui.logo().replace('class="logo"', 'class="logo big"');
  chat.box = $('#msgs');

  followViewport({ vv: window.visualViewport, root: document.documentElement, body: document.body, win: window });
  initVoice(AM);
  // ---------- live socket ----------
  AM.on('live', (m) => {
    if (m.type === 'terminals') { renderHeader(); renderWorking(); }
    else if (m.type === 'chat' && cur && m.t === cur.t) loadChat(m);
    else if (m.type === 'items' && cur && m.t === cur.t) {
      for (const item of m.items) {
        if (item.role === 'assistant' && !chat.byId.has(item.id)) autoRead('a:' + item.id, item.text);
        upsert(item);
      }
      holds();
      renderChat();
    } else if (m.type === 'meta' && cur && m.t === cur.t) { chat.meta = m.meta; renderMeta(); renderHeader(); }
    else if (m.type === 'say' && cur && m.say.to === cur.t) {
      const i = chat.says.findIndex((s) => s.id === m.say.id);
      if (i < 0) autoRead('s:' + m.say.id, m.say.text);
      i < 0 ? chat.says.push(m.say) : (chat.says[i] = m.say);
      renderChat(); renderPins();
    }
  });
  // A watch names the copy of the chat this page holds: its transcript, the rev it has and the server run that
  // counted it. The server then answers with only what is newer (a `chat` message with `since`), and with the
  // whole chat when the page holds none, or one of another transcript or another run of the server.
  // AM.send keeps this very object to say again after a reconnect, so holds() keeps it at what the page has.
  let watching = null;
  function watch() {
    watching = { type: 'watch', t: cur && cur.mode === 'chat' ? cur.t : null };
    holds();
    AM.send(watching);
  }
  function holds() {
    if (watching && watching.t && watching.t === chat.t && chat.boot) Object.assign(watching, { path: chat.map && chat.map.path, rev: chat.rev, boot: chat.boot });
  }

  // ---------- helpers ----------
  const home = (p) => (p || '').replace(/^\/home\/[^/]+/, '~');
  const findT = (a) => AM.terminals.find((x) => x.address === a || x.name === a);
  const isAgent = (t) => t && AGENTS.includes(t.agent);
  // Shell titles like "user@host: ~/dir" only repeat the cwd: show the program instead.
  const label = (t) => t.name || (t.title && !/^\S+@\S+:/.test(t.title) ? t.title : null) || (isAgent(t) ? AGENT[t.agent][2] : t.fg) || t.address;
  // The state's title for a terminal (tab name, aimeros.title, …), else what the terminal list alone can say.
  function titleOf(a) {
    const st = AM.state;
    if (st) for (const c of [...st.spaces.flatMap((s) => s.convs), ...st.loose]) if (c.address === a) return c.title;
    const t = findT(a);
    return t ? label(t) : a;
  }
  function agentIcon(t) {
    const a = t && AGENT[t.agent];
    return { cls: a ? a[1] : 'shell', html: icon(a ? a[0] : 'prompt') }; // the shell's .aicon kinds
  }
  const hhmm = (ts) => (ts ? new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
  const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {
      const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = 0; document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy'); ta.remove(); return ok;
    }
  }

  // ---------- markdown ----------
  // A marked and a DOMPurify of the chat's own: the renderer and the hook below must not reach other features.
  const mk = new marked.Marked({
    gfm: true,
    renderer: {
      code({ text, lang }) {
        const l = (lang || '').split(/\s/)[0];
        return `<div class="cb"><div class="cbh"><span>${esc(l || 'text')}</span><button data-copycode>${icon('copy')}Copy</button></div><pre><code>${esc(text)}</code></pre></div>`;
      },
      table(tok) { return `<div class="tbl">${marked.Renderer.prototype.table.call(this, tok)}</div>`; },
    },
  });
  const purify = DOMPurify(window);
  purify.addHook('afterSanitizeAttributes', (n) => { if (n.tagName === 'A') { n.setAttribute('target', '_blank'); n.setAttribute('rel', 'noopener'); } });
  const mdCache = new Map();
  function md(text) {
    let h = mdCache.get(text);
    if (h == null) {
      h = purify.sanitize(mk.parse(String(text || '')), { ADD_ATTR: ['data-copycode', 'target'] });
      h = h.replace(/<button data-copycode="">/g, `<button data-copycode="">${icon('copy')}`); // DOMPurify drops <use>; add the icon after
      if (mdCache.size > 3000) mdCache.clear();
      mdCache.set(text, h);
    }
    return h;
  }
  const plain = (s) => String(s || '').replace(/```[\s\S]*?```/g, ' ').replace(/[*_`#>]+/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
  const linkify = (s) => esc(s).replace(/(https?:\/\/[^\s<)]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');

  // ---------- selection ----------
  function onSelect() {
    closeMenu(); $('#sheet').hidden = true;
    const s = AM.sel, was = cur && cur.t;
    if (showing) { const sc = $('#scroller'); chat.at = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80 ? null : sc.scrollTop; }
    if (s.conv !== was || s.mode !== cur?.mode || cur?.space !== s.space) {
      mic.reset(); terminalMic.reset(); composer.reset(); speech.stop();
    }
    cur = s.conv ? { t: s.conv, space: s.space, mode: s.mode === 'term' ? 'term' : 'chat' } : null;
    if ((cur && cur.t) !== was) noteSticky = false;
    $('#lhead').classList.toggle('noconv', !cur);
    syncVoice(); renderHeader(); showMode(cur ? cur.mode : null);
  }
  AM.on('select', onSelect);
  AM.on('state', () => renderHeader()); // a rename changes the title

  function renderHeader() {
    if (!cur) { document.title = 'AimerOS'; return; }
    const t = findT(cur.t) || { address: cur.t, agent: '?' };
    const c = AM.conv();
    const ic = agentIcon(t);
    $('#hicon').className = 'aicon ' + ic.cls; $('#hicon').innerHTML = ic.html;
    // The state's title, as the sidebar and the tab strip show it. When that is only the agent's kind, the
    // transcript's own title says more.
    let title = c ? c.title : label(t);
    if (['Claude Code', 'Codex', 'Antigravity'].includes(title) && chat.meta && chat.meta.title && cur.t === chat.t) title = chat.meta.title;
    $('#ttl').textContent = title;
    $('#sub').textContent = c && c.parent ? `child of ${titleOf(c.parent)}` : '';
    document.title = `${title} · AimerOS`;
    const toTerm = cur.mode === 'chat';
    $('#toggle').innerHTML = icon(toTerm ? 'term' : 'chat');
    $('#toggle').setAttribute('aria-label', toTerm ? 'Terminal' : 'Chat');
    updateNote(t);
  }
  $('#toggle').onclick = () => { if (cur) AM.select({ mode: cur.mode === 'chat' ? 'term' : 'chat' }); };

  function showMode(mode) {
    for (const id of ['chat', 'term', 'empty']) $('#' + id).classList.toggle('on', id === (mode || 'empty'));
    if (mode === 'term') openTerm(cur.t); else closeTerm();
    if (mode === 'chat') openChat(cur.t); else showing = null;
    renderPins();
    watch();
  }

  // ---------- chat ----------
  function openChat(t) {
    if (chat.t !== t) {
      // The chat that leaves keeps its box. A block that was appended must not fade in again, and a shell's sent
      // bubbles, which no transcript will settle, go as they always did.
      const old = chat;
      for (const k of old.keyed.values()) k.el.classList.remove('fadein');
      old.local = old.local.filter((l) => l.state !== 'sent');
      chat = kept.get(t) || blankChat(t);
      kept.delete(t); kept.set(t, chat);
      for (const [key, c] of kept) { if (kept.size <= KEEP) break; kept.delete(key); c.box.remove(); }
      old.box.removeAttribute('id'); old.box.classList.add('away');
      if (!kept.has(old.t)) old.box.remove(); // the empty one the page starts with
      if (!chat.box) { chat.box = document.createElement('div'); chat.box.className = 'msgs'; $('#working').before(chat.box); }
      chat.box.classList.remove('away'); chat.box.id = 'msgs';
      // Drawn again all the same: what is open, read aloud or titled may have changed while it was away.
      renderChat(true, true); renderPins(); renderMeta(); renderHeader();
    }
    // Back on screen: at the bottom, or where it was left.
    if (showing !== t) {
      showing = t;
      if (chat.at == null) stickBottom(true); else { $('#scroller').scrollTop = chat.at; $('#newpill').hidden = true; }
    }
    const k = findT(t);
    $('#input').placeholder = k && AGENT[k.agent] ? `Message ${AGENT[k.agent][3]}…` : 'Send to terminal…';
    $('#input').value = drafts.get(t) || ''; autosize(); renderAtts();
  }
  function loadChat(m) {
    if (chat.t !== m.t) return; // in chat mode the chat on screen is the selected one's
    if (m.since != null) {
      // Only what changed since the copy held here: nothing is read aloud, as when a whole chat loads. If the
      // copy here is not the one the server answered for, it is dropped and asked for whole.
      if (chat.boot !== m.boot || chat.rev < m.since) { chat.boot = null; return watch(); }
      Object.assign(chat, { says: m.says || [], meta: m.meta, map: m.map });
      m.items.forEach(upsert);
      chat.rev = Math.max(chat.rev, m.rev);
      renderChat();
    } else {
      chat = { ...blankChat(m.t), says: m.says || [], meta: m.meta, map: m.map, local: chat.local, box: chat.box, keyed: chat.keyed, rev: m.rev || 0, boot: m.boot || null };
      kept.set(m.t, chat);
      m.items.forEach(upsert);
      renderChat(true);
    }
    renderPins(); renderMeta(); renderHeader();
    if (m.since == null) stickBottom(true);
    holds();
  }
  function upsert(i) {
    if (i.rev > chat.rev) chat.rev = i.rev;
    if (chat.byId.has(i.id)) Object.assign(chat.byId.get(i.id), i);
    else {
      chat.byId.set(i.id, i); chat.items.push(i);
      // A transcript user message settles the optimistic bubble with the same text.
      if (i.role === 'user') { const n = norm(i.text); const k = chat.local.findIndex((l) => norm(l.text) === n && (l.files || []).length === ((i.files || []).length || i.images || 0) + (i.refs || []).length); if (k >= 0) chat.local.splice(k, 1); }
    }
  }
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

  const TOOLKIND = (n) => (/^(Bash|shell|exec_command|local_shell_call|BashOutput)$/i.test(n) ? 'cmd' : /^(Read|view|NotebookRead)$/i.test(n) ? 'read' : /^(Edit|Write|MultiEdit|NotebookEdit|apply_patch)$/i.test(n) ? 'edit' : /^(Grep|Glob|LS|search)$/i.test(n) ? 'search' : /^(WebFetch|WebSearch)$/i.test(n) ? 'web' : 'tool');
  const KINDICON = { cmd: 'prompt', read: 'file', edit: 'edit', search: 'search', web: 'globe', tool: 'tool' };
  function groupTitle(tools) {
    const c = {};
    for (const t of tools) c[TOOLKIND(t.name)] = (c[TOOLKIND(t.name)] || 0) + 1;
    const p = (n, one, many) => `${n} ${n > 1 ? many : one}`;
    const parts = [];
    if (c.cmd) parts.push(`ran ${p(c.cmd, 'command', 'commands')}`);
    if (c.read) parts.push(`read ${p(c.read, 'file', 'files')}`);
    if (c.edit) parts.push(`edited ${p(c.edit, 'file', 'files')}`);
    if (c.search) parts.push(`searched ${p(c.search, 'time', 'times')}`);
    if (c.web) parts.push(`browsed ${p(c.web, 'page', 'pages')}`);
    if (c.tool) parts.push(`used ${p(c.tool, 'tool', 'tools')}`);
    const s = parts.join(', ');
    return s[0].toUpperCase() + s.slice(1);
  }
  const openSet = new Set();
  const isOpen = (k) => (openSet.has(k) ? 'open' : '');
  function toolLine(i) {
    const k = 'tl:' + i.id;
    return `<details class="tl ${i.error ? 'err' : ''}" data-k="${esc(k)}" ${isOpen(k)}><summary>${icon(KINDICON[TOOLKIND(i.name)])}<span class="tn">${esc(i.name)}</span><span class="ta">${esc(i.summary)}</span>${i.output == null ? '<span class="run"></span>' : ''}${icon('chev', 'chev')}</summary>
      ${openSet.has(k) ? `<pre>${esc(i.input)}</pre>${i.output != null ? `<pre class="out">${esc(i.output)}</pre>` : ''}` : ''}</details>`;
  }
  function fromLabel(addr) { const a = addr.split(' ')[0]; return findT(a) ? `${titleOf(a)} · ${addr}` : addr; }

  // Visible blocks, each {key, html}: consecutive tool calls fold into one group.
  function blocks() {
    const said = chat.says.filter((s) => !s.pinned).map((s) => ({ ...s, role: 'said' }));
    const all = [...chat.items];
    for (const s of said) { // place each SAID by time among transcript items
      const at = all.findIndex((x) => x.ts && x.ts > s.ts);
      at < 0 ? all.push(s) : all.splice(at, 0, s);
    }
    const out = [];
    for (let n = 0; n < all.length; n++) {
      const i = all[n];
      if (i.role === 'tool') {
        const run = [i];
        while (all[n + 1] && (all[n + 1].role === 'tool' || (all[n + 1].role === 'thinking' && !showThinking))) { n++; if (all[n].role === 'tool') run.push(all[n]); }
        if (run.length === 1) { out.push({ key: 'tl:' + i.id, html: toolLine(i) }); continue; }
        const k = 'tg:' + run[0].id;
        const running = run.some((r) => r.output == null);
        out.push({ key: k, html: `<details class="tg" data-k="${esc(k)}" ${isOpen(k)}><summary>${icon(KINDICON[TOOLKIND(run[run.length - 1].name)])}<span>${esc(groupTitle(run))}</span>${running ? '<span class="run tl"></span>' : ''}${icon('chev', 'chev')}</summary>${openSet.has(k) ? `<div class="gbody">${run.map(toolLine).join('')}</div>` : ''}</details>` });
      } else if (i.role === 'assistant') {
        // The copy row closes a run of assistant output (before the next user message or event).
        let j = n + 1;
        while (all[j] && ['tool', 'thinking', 'meta'].includes(all[j].role)) j++;
        const last = !all[j] || all[j].role !== 'assistant';
        out.push({ key: 'a:' + i.id, html: `<div class="a" data-id="${esc(i.id)}">${md(i.text)}</div>` });
        if (last || tts) out.push({ key: 'af:' + i.id, html: `<div class="afoot">${speakButton('a:' + i.id)}${last ? `<button data-copy="md" data-id="${esc(i.id)}">${icon('copy')}MD</button><button data-copy="txt" data-id="${esc(i.id)}">${icon('copy')}TXT</button><time>${hhmm(i.ts)}</time>` : ''}</div>` });
      } else if (i.role === 'user') {
        const long = i.text.length > 600 && !openSet.has('u:' + i.id);
        const files = (i.files || []).map((p) => ({ src: '/api/file?p=' + encodeURIComponent(p), name: p.split('/').pop().replace(/^[a-z0-9]+-/, ''), img: isImgName(p) }));
        // A pasted image the TUI got without a path: no file to show, only that it was there.
        for (let n = files.filter((f) => f.img).length; n < (i.images || 0); n++) files.push({ name: 'image', img: false });
        for (const r of i.refs || []) files.push({ ref: r });
        out.push({ key: 'u:' + i.id + ':' + (i.files || []).length + ':' + (i.refs || []).length, html: `<div class="u ${i.from ? 'agentmsg' : ''}">${i.from ? `<div class="from">from <b>${esc(fromLabel(i.from))}</b></div>` : ''}${thumbs(files)}${i.text ? `<div class="bubble ${long ? 'clamp' : ''}" data-expand="u:${esc(i.id)}">${linkify(i.text)}</div>` : ''}</div>` });
      } else if (i.role === 'event') {
        if (i.kind === 'compact') {
          const k = 'ev:' + i.id;
          out.push({ key: k, html: `<div class="divider"><span>Conversation compacted · ${hhmm(i.ts)}${i.summary ? ` <button data-toggle="${esc(k)}">${openSet.has(k) ? 'Hide' : 'Show'} summary</button>` : ''}</span></div>` });
          if (openSet.has(k) && i.summary) out.push({ key: k + ':s', html: `<div class="sumbox"><div class="a">${md(i.summary)}</div></div>` });
        } else out.push({ key: 'ev:' + i.id, html: `<div class="notice ${i.kind}"><span>${esc(i.text)} · ${hhmm(i.ts)}</span></div>` });
      } else if (i.role === 'said') {
        out.push({ key: 's:' + i.id + (i.pinned ? 'p' : ''), html: sayHtml(i) });
      } else if (i.role === 'thinking') {
        const k = 'th:' + i.id;
        out.push({ key: k, html: `<details class="th tl" data-k="${esc(k)}" ${isOpen(k)}><summary>${icon('brain')}<span class="tn">Thinking</span>${icon('chev', 'chev')}</summary><div class="a">${md(i.text)}</div></details>` });
      } else if (i.role === 'meta') {
        out.push({ key: 'm:' + i.id, html: `<div class="meta">${esc(i.text)}</div>` });
      }
    }
    for (const l of chat.local) {
      const st = l.state === 'failed' ? `<div class="ust failed">Not delivered · <button data-retry="${l.id}">Retry</button></div>` : l.state === 'queued' ? `<div class="ust queued">${icon('chevup')}Queued · delivers after this turn</div>` : l.state === 'sent' ? '<div class="ust">Sent to the terminal</div>' : `<div class="ust">Sending…</div>`;
      out.push({ key: 'l:' + l.id + l.state, html: `<div class="u">${thumbs((l.files || []).map((a) => (a.ref ? { ref: a.ref } : { src: a.url, name: a.file.name, img: a.img })))}${l.text ? `<div class="bubble">${linkify(l.text)}</div>` : ''}${st}</div>` });
    }
    return out;
  }
  function thumbs(files) {
    if (!files.length) return '';
    return `<div class="thumbs">${files.map((f) => (f.ref ? refChip(f.ref, 'th-doc th-ref') : f.img && f.src ? `<a href="${esc(f.src)}" target="_blank" class="th-img" data-show="${esc(f.name)}"><img src="${esc(f.src)}" alt="${esc(f.name)}" loading="lazy"></a>` : `<${f.src ? `a href="${esc(f.src)}" target="_blank" data-${isVideoName(f.name) ? 'video data-show' : 'save'}="${esc(f.name)}"` : 'span'} class="th-doc">${icon('file')}<span>${esc(f.name)}</span></${f.src ? 'a' : 'span'}>`)).join('')}</div>`;
  }
  function sayHtml(s) {
    return `<div class="said"><div class="sl">${speakButton('s:' + s.id)}Said <time>${hhmm(s.ts)}</time><button data-pin="${esc(s.id)}">${icon('pin')}${s.pinned ? 'Unpin' : 'Pin'}</button></div><div class="a">${md(s.text)}</div></div>`;
  }

  // chat.keyed: key -> {html, el}, the blocks drawn for this chat. They stay with it while another chat shows.
  // initial: nothing fades in. stay: the caller places the scroll.
  function renderChat(initial, stay) {
    const keyed = chat.keyed;
    const box = chat.box;
    const sc = $('#scroller');
    const atBottom = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80;
    const bs = blocks();
    const seen = new Set();
    let prev = null;
    let appended = false;
    for (const b of bs) {
      seen.add(b.key);
      let k = keyed.get(b.key);
      if (!k || k.html !== b.html) {
        const tmp = document.createElement('div');
        tmp.innerHTML = b.html;
        const el = tmp.firstElementChild;
        if (k) k.el.replaceWith(el);
        else { if (!initial) el.classList.add('fadein'); appended = true; }
        k = { html: b.html, el };
        keyed.set(b.key, k);
      }
      const want = prev ? prev.nextElementSibling : box.firstElementChild;
      if (want !== k.el) prev ? prev.after(k.el) : box.prepend(k.el);
      prev = k.el;
    }
    for (const [key, k] of keyed) if (!seen.has(key)) { k.el.remove(); keyed.delete(key); }
    speech.paint();
    renderWorking();
    if (stay) return;
    if (initial || atBottom) stickBottom(initial);
    else if (appended) $('#newpill').hidden = false;
  }
  // The frame after belongs to the chat that asked: another one may be on screen by then, placed where it was left.
  function stickBottom(now) { const sc = $('#scroller'), who = chat.t; if (now) sc.scrollTop = sc.scrollHeight; requestAnimationFrame(() => { if (chat.t === who) sc.scrollTop = sc.scrollHeight; }); $('#newpill').hidden = true; }
  $('#scroller').addEventListener('scroll', () => { const sc = $('#scroller'); if (sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80) $('#newpill').hidden = true; }, { passive: true });
  $('#newpill').onclick = () => { const sc = $('#scroller'); sc.scrollTo({ top: sc.scrollHeight, behavior: 'smooth' }); $('#newpill').hidden = true; };

  function renderWorking() {
    const t = cur && findT(cur.t);
    const on = !!(t && cur.mode === 'chat' && t.state === 'live' && t.status === 'working');
    const w = $('#working');
    if (on !== !w.hidden) {
      const sc = $('#scroller');
      const atBottom = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80;
      w.hidden = !on;
      if (atBottom) stickBottom();
    }
    if (on) $('#welapsed').textContent = t.status_ms ? clock(Date.now() - t.status_ms) : '';
  }
  setInterval(renderWorking, 1000);

  // clicks inside the transcript
  document.addEventListener('toggle', (e) => {
    const d = e.target;
    if (!d.matches || !d.matches('details[data-k]')) return;
    const k = d.dataset.k;
    if (d.open === openSet.has(k)) return;
    d.open ? openSet.add(k) : openSet.delete(k);
    if (d.closest('#msgs')) renderChat();
  }, true);
  // A picture or a video opens over the conversation (lightbox.js), not as a page of its own: an attachment,
  // and a picture in what the agent wrote. Any other attachment is saved (save.js). A click with a modifier
  // still follows the link.
  $('#scroller').addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || !e.target.closest('#msgs')) return;
    const a = e.target.closest('a'), img = e.target.closest('.a img');
    if (a && a.dataset.show != null) show(a.getAttribute('href'), a.dataset.show, a.dataset.video != null);
    else if (a && a.dataset.save != null) save(a.getAttribute('href'), a.dataset.save);
    else if (img && !a) show(img.src, (/^https?:/.test(img.src) && decodeURIComponent(new URL(img.src).pathname.split('/').pop())) || img.alt || 'image');
    else return;
    e.preventDefault();
  });
  $('#scroller').addEventListener('click', async (e) => {
    const b = e.target.closest('button, .bubble.clamp');
    if (!b || !b.closest('#msgs')) return;
    if (b.dataset.copy) {
      const i = chat.byId.get(b.dataset.id);
      const el = $(`#msgs .a[data-id="${CSS.escape(b.dataset.id)}"]`);
      if (await copy(b.dataset.copy === 'md' ? i.text : el.innerText)) { b.classList.add('done'); b.innerHTML = icon('check') + b.dataset.copy.toUpperCase(); setTimeout(() => { b.classList.remove('done'); b.innerHTML = icon('copy') + b.dataset.copy.toUpperCase(); }, 1200); }
    } else if (b.dataset.copycode != null) {
      if (await copy(b.closest('.cb').querySelector('code').innerText)) { b.innerHTML = icon('check') + 'Copied'; setTimeout(() => { b.innerHTML = icon('copy') + 'Copy'; }, 1200); }
    } else if (b.dataset.toggle) { openSet.has(b.dataset.toggle) ? openSet.delete(b.dataset.toggle) : openSet.add(b.dataset.toggle); renderChat(); }
    else if (b.dataset.expand) { openSet.add(b.dataset.expand); renderChat(); }
    else if (b.dataset.retry) { const l = chat.local.find((x) => x.id === b.dataset.retry); if (l) { chat.local.splice(chat.local.indexOf(l), 1); send(l.text, l); } }
  });
  $('#lbody').addEventListener('click', e => {
    const b = e.target.closest('[data-speak]');
    if (b) {
      const key = b.dataset.speak, id = key.slice(2);
      const msg = key.startsWith('s:') ? chat.says.find(s => String(s.id) === id) : chat.items.find(i => String(i.id) === id);
      if (msg) speech.toggle(key, msg.text, AM.sel.space);
    }
  });
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-pin]');
    if (!b) return;
    const s = chat.says.find((x) => x.id === b.dataset.pin);
    if (s) await fetch('/api/pin', { method: 'POST', body: JSON.stringify({ id: s.id, pinned: !s.pinned }) });
  });

  // pinned SAID: one slim bar under the header, never duplicated inline
  function renderPins() {
    const p = chat.says.filter((s) => s.pinned);
    const bar = $('#pinbar');
    bar.hidden = !p.length || !cur || cur.mode !== 'chat';
    if (!p.length) return;
    const s = p[p.length - 1];
    bar.innerHTML = `<div class="pb">${icon('pin')}<span class="pt">${esc(plain(s.text))}</span>${p.length > 1 ? `<span class="cnt">+${p.length - 1}</span>` : ''}${icon('chevdown', 'chev')}</div>
      <div class="pfull">${p.map((x) => `<div class="a">${md(x.text)}</div><div class="pact">${speakButton('s:' + x.id)}<time>${hhmm(x.ts)}</time><button data-pin="${esc(x.id)}">Unpin</button></div>`).join('')}</div>`;
    speech.paint();
  }
  $('#pinbar').addEventListener('click', (e) => { if (e.target.closest('.pb')) $('#pinbar').classList.toggle('open'); });

  // model chip + context ring
  function renderMeta() {
    const m = chat.meta;
    $('#chip').hidden = !(m && m.model);
    $('#ring').hidden = !(m && m.pct != null);
    if (!m) return;
    $('#chip').className = m.kind || '';
    $('#chip').innerHTML = `${icon((AGENT[m.kind] || AGENT['claude-code'])[0])}<span>${esc(m.model || '')}</span>${m.effort ? `<span class="eff">${esc(m.effort)}</span>` : ''}`;
    if (m.pct != null) {
      $('#ringval').style.strokeDashoffset = 50.27 * (1 - Math.min(m.pct, 100) / 100);
      $('#ring').className = `ib sm ${m.pct >= 90 ? 'hi' : m.pct >= 70 ? 'mid' : ''}`;
      $('#ring').title = `${m.pct}% of context used`;
    }
    if (!$('#tip').hidden) showTip();
  }
  const kfmt = (n) => (n >= 1e6 ? (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + 'M' : n >= 1000 ? Math.round(n / 1000) + 'k' : String(n));
  function showTip() { const m = chat.meta; $('#tip').innerHTML = `${m.pct}% context used<small>${kfmt(m.tokens)} of ${kfmt(m.window)} tokens</small>`; $('#tip').hidden = false; }
  $('#ring').onclick = (e) => { e.stopPropagation(); $('#tip').hidden ? showTip() : ($('#tip').hidden = true); };
  document.addEventListener('click', (e) => { if (!e.target.closest('#ring')) $('#tip').hidden = true; });

  // ---------- composer ----------
  const input = $('#input');
  const drafts = new Map();
  input.addEventListener('input', () => { autosize(); if (cur) drafts.set(cur.t, input.value); });
  function autosize() { syncSend(); dockHeight(); }
  function syncSend() {
    composer.sync();
    $('#send').disabled = !['rec', 'failed'].includes($('#chat').dataset.mic) && !input.value.trim() && !attsOf().length;
  }
  function dockHeight() { document.documentElement.style.setProperty('--dockh', $('#dock').offsetHeight + 'px'); }
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && fine) { e.preventDefault(); send(); } });
  $('#send').onclick = () => mic.active() ? mic.send() : send();
  function note(text, cls = '', action) {
    const n = $('#note');
    if (!text) { n.hidden = true; dockHeight(); return; }
    n.hidden = false; n.className = cls;
    n.innerHTML = `<span>${esc(text)}</span>`;
    if (action) { const b = document.createElement('button'); b.textContent = action.label; b.onclick = action.run; n.appendChild(b); }
    dockHeight();
  }
  let noteSticky = false;
  function updateNote(t) {
    if (noteSticky) return;
    if (t.state && t.state !== 'live') note('This terminal has finished.', 'bad');
    else if (t.status === 'blocked') note('Waiting on a dialog or menu.', 'warn', { label: 'Open terminal', run: () => AM.select({ mode: 'term' }) });
    else note(null);
  }
  // ---------- attachments ----------
  // Picked/pasted files wait in the tray; on send each is uploaded (the server `hc put`s it beside the
  // agent) and the message goes out as the text followed by the landed paths, one per line.
  const isImgName = (n) => /\.(png|jpe?g|gif|webp|heic|avif)$/i.test(n || '');
  const isVideoName = (n) => /\.(mp4|m4v|mov|webm)$/i.test(n || '');
  const atts = new Map(); // terminal -> [{id, file, url, img}] or [{id, ref}]
  let aid = 0;
  const attsOf = () => (cur ? atts.get(cur.t) || [] : []);
  function addFiles(files) {
    if (!cur) return;
    const list = attsOf();
    for (const f of files) {
      if (f.size > 20 * 1024 * 1024) { note(`${f.name || 'File'} is over 20 MB.`, 'bad'); continue; }
      const img = /^image\//.test(f.type) || isImgName(f.name);
      list.push({ id: ++aid, file: f, img, url: img ? URL.createObjectURL(f) : null });
    }
    atts.set(cur.t, list);
    renderAtts();
  }
  function renderAtts() {
    const list = attsOf();
    const box = $('#atts');
    box.hidden = !list.length;
    box.innerHTML = list.map((a) => a.ref ? `<div class="att doc ref" title="${esc(refTitle(a.ref))}">${icon('target')}${refFace(a.ref)}<button data-unatt="${a.id}" aria-label="Remove">${icon('x')}</button></div>` : `<div class="att ${a.img ? 'img' : 'doc'}">${a.img ? `<img src="${a.url}" alt="">` : `${icon('file')}<span>${esc(a.file.name || 'file')}</span>`}<button data-unatt="${a.id}" aria-label="Remove">${icon('x')}</button></div>`).join('');
    syncSend(); dockHeight();
  }
  $('#atts').addEventListener('click', (e) => {
    const b = e.target.closest('[data-unatt]');
    if (!b) return;
    const list = attsOf(); const k = list.findIndex((a) => a.id === +b.dataset.unatt);
    if (k >= 0) { if (list[k].url) URL.revokeObjectURL(list[k].url); list.splice(k, 1); }
    renderAtts();
  });
  // ---------- references from the target picker (panes.js) ----------
  // A thing pointed at on the right half waits in the tray like a file. It goes out as one <pane-ref> line,
  // which the agent reads as is and the transcript lifts back into the same chip (lib/transcript.js).
  // A thing in a plugin's view comes with a label of its own ("PR #7 · src/a.js · line 12 (+)") and maybe a url.
  const refWhat = (r) => r.label || `${r.kind}${r.line ? ' ' + r.line : ''}${r.page ? ' ' + r.page : ''}`;
  const refLabel = (r) => [r.pane, r.at, refWhat(r)].filter(Boolean).join(' › ');
  const refTitle = (r) => [refLabel(r), r.text].filter(Boolean).join('\n');
  const attr = (v) => String(v).replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' }[c]));
  const refLine = (r) => `<pane-ref${['pane', 'src', 'at', 'kind', 'label', 'line', 'page', 'id', 'url'].filter((k) => r[k]).map((k) => ` ${k}="${attr(r[k])}"`).join('')}>${String(r.text || '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</pane-ref>`;
  // Two lines: what it says, then where it is (the last heading is enough on a chip; the title has it all).
  const refFace = (r) => `<span class="rf"><b>${esc(r.text || r.label || r.pane)}</b><small>${esc(r.label && r.text ? r.label : [r.pane, (r.at || '').split(' › ').pop(), r.label ? r.kind : refWhat(r)].filter(Boolean).join(' › '))}</small></span>`;
  const refChip = (r, cls) => `<span class="${cls}" title="${esc(refTitle(r))}">${icon('target')}${refFace(r)}</span>`;
  // Words for the composer from elsewhere (a plugin's view, features/plugins.js): added to the draft, never sent.
  AM.on('chat.insert', (text) => {
    if (!cur || !text) return;
    input.value = input.value ? `${input.value.replace(/\s+$/, '')}\n${text}` : String(text);
    drafts.set(cur.t, input.value);
    autosize();
    if (AM.state && cur.mode !== 'chat') AM.select({ mode: 'chat' });
    input.focus();
  });
  AM.on('pane.ref', (r) => {
    if (!cur || !r) return;
    const list = attsOf();
    list.push({ id: ++aid, ref: r });
    atts.set(cur.t, list);
    renderAtts();
    if (AM.state && cur.mode !== 'chat') AM.select({ mode: 'chat' });
    input.focus();
  });
  for (const id of ['fphoto', 'fcam', 'ffile']) $('#' + id).addEventListener('change', (e) => { addFiles([...e.target.files]); e.target.value = ''; });
  $('#attach').onclick = (e) => {
    e.stopPropagation();
    const m = $('#menu');
    if (!m.hidden) return closeMenu();
    m.innerHTML = `<button data-pick="fphoto">${icon('image')}Photo library</button><button data-pick="fcam">${icon('camera')}Camera</button><button data-pick="ffile">${icon('file')}Files</button>`;
    const r = $('#attach').getBoundingClientRect();
    m.style.top = 'auto'; m.style.right = 'auto';
    m.style.left = Math.max(8, r.left) + 'px';
    m.style.bottom = innerHeight - r.top + 6 + 'px';
    m.classList.add('up');
    m.hidden = false;
  };
  // Files dragged from the desktop onto the chat land in the tray, the same as picked ones.
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  const drop = $('#chat');
  let dragDepth = 0;
  drop.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); if (++dragDepth === 1) drop.classList.add('dropping'); });
  drop.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  drop.addEventListener('dragleave', (e) => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; drop.classList.remove('dropping'); } });
  drop.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0; drop.classList.remove('dropping');
    addFiles([...e.dataTransfer.files]);
    input.focus();
  });
  // Desktop paste and the iOS paste menu both arrive as a paste event carrying files.
  input.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); addFiles(files); }
  });
  async function upload(t, a) {
    const r = await fetch(`/api/upload?t=${encodeURIComponent(t)}&name=${encodeURIComponent(a.file.name || (a.img ? 'image.png' : 'file'))}`, { method: 'POST', body: a.file });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(out.message || out.error || 'upload failed');
    return out.path;
  }

  let lid = 0;
  async function send(text = input.value, retry = null) {
    text = text.trim();
    const files = retry ? retry.files : attsOf().slice();
    if ((!text && !files.length) || !cur) return;
    const t = findT(cur.t) || {};
    const l = { id: 'l' + ++lid, text, files, state: t.status === 'working' ? 'queued' : 'sending' };
    chat.local.push(l);
    if (text === input.value.trim()) { input.value = ''; drafts.delete(cur.t); autosize(); }
    if (!retry) { mic.reset(); composer.reset(); atts.delete(cur.t); renderAtts(); }
    renderChat(); stickBottom();
    const tt = cur.t;
    try {
      let msg = text;
      if (files.length) {
        const paths = [];
        for (const a of files) paths.push(a.ref ? refLine(a.ref) : a.path || (a.path = await upload(tt, a)));
        msg = [text, paths.join('\n')].filter(Boolean).join('\n\n');
      }
      const r = await fetch('/api/send', { method: 'POST', body: JSON.stringify({ t: tt, text: msg }) });
      const out = await r.json();
      if (!r.ok) throw new Error(out.message || out.error || 'send failed');
      if (out.queued) l.state = 'queued';
      // A transcript message settles an agent's bubble. A shell has no transcript, so the reply does.
      else if (!isAgent(findT(tt))) l.state = 'sent';
      noteSticky = false;
    } catch (e) {
      l.state = 'failed';
      noteSticky = true; note(e.message, 'bad', { label: 'Dismiss', run: () => { noteSticky = false; note(null); } });
    }
    renderChat();
    return l.state !== 'failed';
  }

  // ---------- voice ----------
  const panel = $('#chat');
  const composer = mountSheet({
    panel, sheet: $('#dock'), grab: $('.sheet-grab'), pctEl: $('.sheet-pct'), input,
    state: () => ({ atts: attsOf().length, cansend: input.value.trim() || attsOf().length }),
  });
  new ResizeObserver(dockHeight).observe($('#dock'));
  const stt = () => spaceQuery(AM.sel.space);
  const mic = mountMic({
    shell: $('#composer'), field: $('.sheet-field'), input, panel, errEl: $('#chat-mic-err'),
    stt, hideEnds: true, onSend: send, onChange: syncSend,
  });
  // The terminal line shares capture and recovery, but only inserts on stop.
  const termShell = document.createElement('div');
  const termError = document.createElement('div');
  termShell.append(termError);
  const terminalMic = mountMic({
    shell: termShell, input: $('#tinput'), errEl: termError, stt, hideEnds: true, doneMs: 0,
    onChange: state => {
      $('#tmic').classList.toggle('on', state !== 'idle');
      $('#tmic').setAttribute('aria-label', state === 'idle' ? 'Dictate' : 'Stop and edit');
    },
  });
  new MutationObserver(() => { if (termError.textContent) toast(termError.textContent); })
    .observe(termError, { childList: true });
  $('#tmic').onclick = () => terminalMic.btn.click();
  let tts = false;
  function syncVoice() {
    const v = voiceFor(AM.space());
    mic.btn.hidden = $('#tmic').hidden = !v.stt.url;
    // Read-aloud is there with a speech server, or with the browser's own voice where this browser has one.
    $('#autoread').hidden = !speaks(v);
    paintAuto();
    if (!v.stt.url) { mic.reset(); terminalMic.reset(); }
    if (tts !== speaks(v)) {
      tts = speaks(v);
      if (!tts) speech.stop();
      renderChat(); renderPins();
    }
  }
  // Auto-read is this device's (localStorage.autoRead), and of the moment: it is switched here, beside the mic.
  // The tap is the gesture that unlocks audio (speech.auto's setter primes it).
  const paintAuto = () => $('#autoread').setAttribute('aria-pressed', String(speech.auto));
  $('#autoread').onclick = () => {
    speech.auto = !speech.auto;
    paintAuto();
    toast(speech.auto ? '🔊 Reading new replies aloud' : 'Auto-read off');
  };
  window.addEventListener('storage', e => { if (e.key === 'autoRead') paintAuto(); });
  AM.on('voice', syncVoice);
  AM.on('state', syncVoice);
  function speakButton(key) {
    return tts ? `<button data-speak="${esc(key)}" aria-label="Read aloud">🔊</button>` : '';
  }
  function autoRead(key, text) {
    AM.emit('chat.reply', { key, text }); // a new reply or say, read aloud or not (the voice island's caption)
    if (tts && cur.mode === 'chat' && speech.auto) speech.enqueue(key, text, cur.space);
  }


  // ---------- ⋯ menu ----------
  let showThinking = localStorage.thinking === '1';
  document.body.classList.toggle('show-thinking', showThinking);
  function closeMenu() { $('#menu').hidden = true; $('#menu').classList.remove('up'); }
  $('#more').onclick = (e) => {
    e.stopPropagation();
    const m = $('#menu');
    if (!m.hidden) return closeMenu();
    const items = [];
    if (cur && cur.mode === 'chat') {
      items.push(`<button data-act="thinking">${icon('brain')}Show thinking<span class="sw ${showThinking ? 'on' : ''}"></span></button>`);
    } else if (cur && cur.mode === 'term') {
      items.push(`<button data-act="select">${icon('select')}Select text</button>`);
    }
    // A copy of this conversation in a new tab (features/tabs.js), in either mode.
    const forks = cur && AM.tabs && AM.tabs.offersFork(AM.conv());
    if (forks) items.push(`<button data-act="fork">${icon('branch')}<span class="mtxt">Fork conversation<small hidden></small></span></button>`);
    items.push('<hr>');
    items.push(`<button data-act="details">${icon('info')}Details</button>`);
    m.innerHTML = items.join('');
    if (forks) AM.tabs.forkItem(m.querySelector('[data-act="fork"]'), cur.t);
    const r = $('#more').getBoundingClientRect();
    m.style.top = r.bottom + 4 + 'px'; m.style.left = 'auto'; m.style.bottom = 'auto';
    m.style.right = Math.max(8, innerWidth - r.right) + 'px';
    m.hidden = false;
  };
  document.addEventListener('click', (e) => { if (!e.target.closest('#menu')) closeMenu(); });
  $('#menu').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.pick) { closeMenu(); return $('#' + b.dataset.pick).click(); }
    const a = b.dataset.act;
    if (a === 'thinking') { showThinking = !showThinking; localStorage.thinking = showThinking ? '1' : '0'; document.body.classList.toggle('show-thinking', showThinking); b.querySelector('.sw').classList.toggle('on', showThinking); renderChat(); return; }
    closeMenu(); $('#sheet').hidden = true;
    if (a === 'fork') AM.tabs.fork(cur.t);
    if (a === 'details') details();
    if (a === 'select') selectText();
  });
  function sheet(title, html) { msel = null; $('#sheetttl').textContent = title; $('#sheetbody').innerHTML = html; $('#sheet').hidden = false; }
  $('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet' || e.target.closest('[data-close]')) $('#sheet').hidden = true; });
  function details() {
    const t = findT(cur.t) || {};
    const mp = chat.map || {};
    const m = chat.meta || {};
    const row = (k, v, cls = '') => (v ? `<dt>${k}</dt><dd class="${cls}">${esc(v)}</dd>` : '');
    sheet('Details', `<dl>${row('Terminal', t.address)}${row('Agent', t.agent)}${row('Workspace', t.where)}${row('cwd', home(t.cwd))}${row('Size', t.cols && `${t.cols}×${t.rows}`)}
      ${row('Transcript', mp.path ? (mp.exact ? '' : '⚠ guessed · ') + home(mp.path) : mp.how, mp.exact === false ? 'warn' : '')}${row('Mapping', mp.path ? mp.how : '')}
      ${row('Model', m.model && `${m.model}${m.effort ? ' · ' + m.effort : ''}`)}${row('Context', m.pct != null && `${m.pct}% · ${kfmt(m.tokens)} / ${kfmt(m.window)}`)}</dl>`);
  }

  // ---------- model switch ----------
  // The chip opens a sheet; the switch is typed into the agent's TUI by the server, and the chip
  // changes only when the transcript says the model changed.
  const EFF = { xhigh: 'Extra high' };
  const effName = (e) => EFF[e] || e[0].toUpperCase() + e.slice(1);
  let msel = null;
  async function modelSheet() {
    if (!cur || !isAgent(findT(cur.t))) return;
    sheet('Model', '<div class="mlist muted">Loading…</div>');
    const r = await fetch('/api/models?t=' + encodeURIComponent(cur.t)).then((x) => x.json()).catch(() => null);
    if (!r || !r.models || !r.models.length) return sheet('Model', '<div class="muted">Could not load models.</div>');
    const c = r.current || {};
    const curId = r.models.find((m) => m.id === c.model || m.label === c.model)?.id;
    msel = { t: cur.t, kind: r.kind, models: r.models, model: curId || r.models[0].id, effort: (c.effort || '').toLowerCase(), curId, curEff: (c.effort || '').toLowerCase() };
    drawModelSheet();
  }
  function drawModelSheet(status = '') {
    const m = msel.models.find((x) => x.id === msel.model);
    if (!m.efforts.includes(msel.effort)) msel.effort = m.def && m.efforts.includes(m.def) ? m.def : m.efforts.includes('medium') ? 'medium' : m.efforts[0];
    const same = msel.model === msel.curId && msel.effort === msel.curEff;
    $('#sheetbody').innerHTML = `<div class="mlist">${msel.models.map((x) => `<button data-model="${esc(x.id)}" class="${x.id === msel.model ? 'on' : ''}">${icon((AGENT[msel.kind] || AGENT['claude-code'])[0])}<span>${esc(x.label)}</span>${x.id === msel.curId ? '<small>current</small>' : ''}${x.id === msel.model ? icon('check', 'ck') : ''}</button>`).join('')}</div>
      <div class="msec">Effort</div><div class="effs">${m.efforts.map((e) => `<button data-eff="${esc(e)}" class="${e === msel.effort ? 'on' : ''}">${esc(effName(e))}</button>`).join('')}</div>
      <div class="mfoot"><span class="mstat">${status}</span><button id="mgo" class="primary" ${same || msel.busy ? 'disabled' : ''}>${msel.busy ? 'Switching…' : 'Switch'}</button></div>`;
    $('#sheetttl').textContent = `${(AGENT[msel.kind] || AGENT['claude-code'])[3]} model`;
  }
  $('#sheetbody').addEventListener('click', async (e) => {
    if (!msel) return;
    const bm = e.target.closest('[data-model]'), be = e.target.closest('[data-eff]');
    if (msel.busy) return;
    if (bm) { msel.model = bm.dataset.model; return drawModelSheet(); }
    if (be) { msel.effort = be.dataset.eff; return drawModelSheet(); }
    if (e.target.closest('#mgo')) {
      msel.busy = true; drawModelSheet('Typing into the terminal…');
      const r = await fetch('/api/model', { method: 'POST', body: JSON.stringify({ t: msel.t, model: msel.model === msel.curId ? null : msel.model, effort: msel.effort }) }).catch(() => null);
      const out = r && (await r.json().catch(() => ({})));
      msel.busy = false;
      if (r && r.ok) $('#sheet').hidden = true;
      else drawModelSheet(`<span class="err">${esc((out && out.message) || 'Switch failed')}</span>`);
    }
  });
  $('#chip').addEventListener('click', (e) => { e.stopPropagation(); modelSheet(); });

  // ---------- terminal ----------
  let term = null, fit = null, pws = null, termT = null, ro = null;
  // Colours follow the window's theme: themes.js maps the entry (foreground, cursor, selection, the 16 ANSI
  // colours). The background is bg2, the darker one, as #term's own is, where termTheme alone would give bg.
  let theme = AM.ui.theme();
  const xtermTheme = () => ({ ...termTheme(theme), background: theme.bg2, cursorAccent: theme.bg2 });
  AM.on('theme', (th) => { theme = th; if (term) term.options.theme = xtermTheme(); });
  // The text size (Settings → Appearance): xterm draws its own cells, so it is told, and fitted again.
  const termFont = () => Math.round((innerWidth < 600 ? 12.5 : 14) * AM.ui.textScale() * 2) / 2;
  AM.on('textScale', () => { if (term) { term.options.fontSize = termFont(); refit(); } });
  function openTerm(t) {
    renderPins();
    if (termT === t && pws && pws.readyState <= 1) { setTimeout(refit, 0); return; }
    closeTerm();
    termT = t;
    term = new Terminal({ fontSize: termFont(), lineHeight: 1.12, fontFamily: 'ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace', cursorBlink: true, scrollback: 5000, theme: xtermTheme(), allowProposedApi: true, macOptionIsMeta: true });
    fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    term.open($('#xterm'));
    fit.fit();
    // An address on the screen is a link. A click opens it: as a plugin's view in a pane when a plugin that is
    // on takes it, else in the browser; Cmd or Ctrl+click always in the browser.
    const openAddress = (e, url) => { if ((e && (e.metaKey || e.ctrlKey)) || !AM.plugins.linkFor(url)) window.open(url, '_blank', 'noopener'); else AM.plugins.openLink(url); };
    term.options.linkHandler = { activate: openAddress }; // the ones a program marks itself (OSC 8)
    const screen = term;
    term.registerLinkProvider({
      provideLinks(y, done) {
        // The row with the rows it wrapped from and into: an address may run over the edge.
        const buf = screen.buffer.active, cols = screen.cols;
        let a = y - 1, b = y - 1;
        while (a > 0 && buf.getLine(a) && buf.getLine(a).isWrapped) a--;
        while (buf.getLine(b + 1) && buf.getLine(b + 1).isWrapped) b++;
        let text = '';
        for (let r = a; r <= b; r++) { const l = buf.getLine(r); text += l ? l.translateToString(r === b) : ''; }
        const at = (i) => ({ x: (i % cols) + 1, y: a + Math.floor(i / cols) + 1 });
        const found = urlsIn(text).map((u) => ({ range: { start: at(u.start), end: at(u.end - 1) }, text: u.url, activate: openAddress })).filter((l) => l.range.start.y <= y && l.range.end.y >= y);
        done(found.length ? found : undefined);
      },
    });
    pws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + `/pty?t=${encodeURIComponent(t)}&cols=${term.cols}&rows=${term.rows}`);
    pws.onmessage = (e) => term.write(e.data);
    // Keys typed while it connects (right after a shortcut brought the terminal up) wait for it, in order.
    const sock = pws;
    sock.early = [];
    sock.onopen = () => { for (const d of sock.early.splice(0)) sock.send(JSON.stringify({ type: 'in', data: d })); };
    pws.onclose = () => term && term.write('\r\n\x1b[2m[detached]\x1b[0m\r\n');
    term.onData((d) => tx(applyMods(d)));
    // Shift+Enter is a new line, not a send: xterm gives a bare CR for both, so it goes as ESC CR,
    // which agents' prompts (Claude Code, Codex) read as a line break.
    term.attachCustomKeyEventHandler((e) => {
      if (e.key !== 'Enter' || !e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return true;
      if (e.type === 'keydown') tx('\x1b\r');
      return false;
    });
    term.onResize(({ cols, rows }) => pws.readyState === 1 && pws.send(JSON.stringify({ type: 'resize', cols, rows })));
    // The container changes size with the divider, the layout modes, the key bar and the phone's keyboard:
    // one observer covers them all.
    ro = new ResizeObserver(() => refitSoon());
    ro.observe($('#xterm'));
    // Soft keyboard: don't pop it on a mere scroll; the ⌨ key or a tap opens it.
    if (!fine) term.textarea.setAttribute('inputmode', 'text');
  }
  let refitTimer;
  function refitSoon() { clearTimeout(refitTimer); refitTimer = setTimeout(refit, 60); }
  function refit() { const el = $('#xterm'); if (!term || !el.clientWidth || !el.clientHeight) return; try { fit.fit(); term.scrollToBottom(); } catch {} } // hidden: keep the size it had
  function closeTerm() {
    if (ro) ro.disconnect();
    if (pws) { pws.onclose = null; pws.close(); }
    if (term) term.dispose();
    term = fit = pws = termT = ro = null;
    $('#xterm').innerHTML = '';
  }
  const tx = (d) => {
    if (!pws) return;
    if (pws.readyState === 1) pws.send(JSON.stringify({ type: 'in', data: d }));
    else if (pws.readyState === 0 && pws.early.length < 256) pws.early.push(d);
  };

  // Touch scrolling: scrollback in the normal buffer, wheel events when the app tracks the mouse.
  (() => {
    const el = $('#xterm');
    let y0 = null, acc = 0, moved = false;
    el.addEventListener('touchstart', (e) => { if (e.touches.length === 1) { y0 = e.touches[0].clientY; acc = 0; moved = false; } }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (y0 == null || !term) return;
      const y = e.touches[0].clientY;
      acc += y0 - y; y0 = y;
      const ch = term._core && term._core._renderService ? term._core._renderService.dimensions.css.cell.height : 16;
      const lines = Math.trunc(acc / ch);
      if (!lines) return;
      acc -= lines * ch; moved = true;
      e.preventDefault();
      if (term.buffer.active.type === 'normal') term.scrollLines(lines);
      else if (term.modes.mouseTrackingMode !== 'none') { const b = lines < 0 ? 64 : 65; tx(`\x1b[<${b};1;1M`.repeat(Math.min(Math.abs(lines), 5))); }
      else tx((lines < 0 ? '\x1b[A' : '\x1b[B').repeat(Math.min(Math.abs(lines), 5)));
    }, { passive: false });
    el.addEventListener('touchend', (e) => { if (moved) e.preventDefault(); y0 = null; }, { passive: false });
  })();

  // Extra keys, after Ovis: sticky Ctrl/Alt/Shift (tap = once, double-tap = lock), a second row on demand.
  const mods = { ctrl: 0, alt: 0, shift: 0 }; // 0 off, 1 once, 2 locked
  let moreKeys = localStorage.moreKeys === '1';
  const K = {
    kbd: { ic: 'kbd', label: 'Show keyboard' }, paste: { ic: 'paste', label: 'Paste into the input line' }, line: { ic: 'line', label: 'Input line' },
    esc: { t: 'Esc', d: '\x1b' }, tab: { t: 'Tab', d: '\t' }, ctrlc: { t: '^C', d: '\x03' }, enter: { ic: 'enter', d: '\r', label: 'Enter' },
    ctrl: { t: 'Ctrl', mod: 1 }, alt: { t: 'Alt', mod: 1 }, shift: { t: 'Shift', mod: 1 },
    pipe: { t: '|', d: '|' }, tilde: { t: '~', d: '~' }, slash: { t: '/', d: '/' }, dash: { t: '-', d: '-' },
    up: { ic: 'up', arrow: 'A', label: 'Up' }, down: { ic: 'down', arrow: 'B', label: 'Down' }, right: { ic: 'chev', arrow: 'C', label: 'Right' }, left: { ic: 'left', arrow: 'D', label: 'Left' },
    more: { ic: 'chevup', label: 'More keys' }, less: { ic: 'chevdown', label: 'Fewer keys' },
  };
  function keyBtn(id) {
    const k = K[id];
    const st = k.mod ? (mods[id] === 2 ? 'locked' : mods[id] === 1 ? 'armed' : '') : id === 'line' && !$('#tline').hidden ? 'on' : '';
    return `<button class="key ${st}" data-key="${id}" aria-label="${esc(k.label || k.t)}">${k.ic ? icon(k.ic) : esc(k.t)}</button>`;
  }
  function renderKeys() {
    const row = (scroll, fixed) => `<div class="krow"><div class="kscroll">${scroll.map(keyBtn).join('')}</div><div class="kfix">${fixed.map(keyBtn).join('')}</div></div>`;
    $('#keys').innerHTML = moreKeys
      ? row(['esc', 'tab', 'pipe', 'tilde', 'slash', 'dash', 'alt', 'shift'], ['up', 'less']) + row(['kbd', 'paste', 'line', 'ctrlc', 'ctrl', 'enter'], ['left', 'down', 'right'])
      : row(['kbd', 'paste', 'line', 'esc', 'tab', 'ctrlc', 'ctrl', 'alt', 'shift', 'enter', 'left', 'up', 'down', 'right'], ['more']);
  }
  renderKeys();
  function applyMods(d) {
    if (!mods.ctrl && !mods.alt && !mods.shift) return d;
    if (d.length === 1) {
      if (mods.shift) d = d.toUpperCase();
      if (mods.ctrl) { const c = d.toUpperCase().charCodeAt(0); if (c >= 64 && c <= 95) d = String.fromCharCode(c - 64); else if (d === ' ') d = '\x00'; }
      if (mods.alt) d = '\x1b' + d;
    }
    for (const m in mods) if (mods[m] === 1) mods[m] = 0;
    renderKeys();
    return d;
  }
  function arrow(a) {
    const m = 1 + (mods.shift ? 1 : 0) + (mods.alt ? 2 : 0) + (mods.ctrl ? 4 : 0);
    const d = m > 1 ? `\x1b[1;${m}${a}` : (term && term.modes.applicationCursorKeysMode ? '\x1bO' : '\x1b[') + a;
    for (const k in mods) if (mods[k] === 1) mods[k] = 0;
    return d;
  }
  const lastTap = {};
  $('#keys').addEventListener('pointerdown', (e) => { if (e.target.closest('.key')) e.preventDefault(); }); // keep the soft keyboard where it is
  $('#keys').addEventListener('click', async (e) => {
    const b = e.target.closest('.key');
    if (!b || !term) return;
    const id = b.dataset.key;
    const k = K[id];
    if (navigator.vibrate) navigator.vibrate(8);
    if (k.mod) {
      const now = Date.now();
      mods[id] = mods[id] ? (now - (lastTap[id] || 0) < 350 && mods[id] === 1 ? 2 : 0) : 1;
      lastTap[id] = now;
      return renderKeys();
    }
    if (id === 'kbd') { term.focus(); return; }
    if (id === 'more' || id === 'less') { moreKeys = id === 'more'; localStorage.moreKeys = moreKeys ? '1' : '0'; renderKeys(); return; }
    if (id === 'line') { terminalMic.reset(); $('#tline').hidden = !$('#tline').hidden; renderKeys(); if (!$('#tline').hidden) $('#tinput').focus(); return; }
    if (id === 'paste') {
      $('#tline').hidden = false; renderKeys();
      try { const t = await navigator.clipboard.readText(); $('#tinput').value += t; } catch { toast('Paste with the keyboard into the line'); }
      $('#tinput').focus(); return;
    }
    if (k.arrow) tx(arrow(k.arrow));
    else tx(k.d.length === 1 && id !== 'enter' && id !== 'ctrlc' && id !== 'esc' && id !== 'tab' ? applyMods(k.d) : (() => { for (const m in mods) if (mods[m] === 1) mods[m] = 0; return mods.alt ? '\x1b' + k.d : k.d; })());
    renderKeys();
    b.classList.add('hit'); setTimeout(() => b.classList.remove('hit'), 120);
  });
  // Input line: type with autocorrect and dictation, then insert or insert+Enter.
  function lineSend(enter) {
    const v = $('#tinput').value;
    if (!v && !enter) return;
    tx(v.includes('\n') ? `\x1b[200~${v}\x1b[201~` : v);
    if (enter) setTimeout(() => tx('\r'), 30);
    $('#tinput').value = '';
  }
  $('#tins').onclick = () => lineSend(false);
  $('#tenter').onclick = () => lineSend(true);
  $('#tinput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); lineSend(true); } });
  function selectText() {
    if (!term) return;
    const b = term.buffer.active;
    const lines = [];
    for (let i = 0; i < b.length; i++) lines.push(b.getLine(i).translateToString(true));
    while (lines.length && !lines[lines.length - 1]) lines.pop();
    const text = lines.join('\n');
    sheet('Select text', `<div class="sheetact"><button id="copyall">Copy all</button></div><pre class="sel">${esc(text)}</pre>`);
    const body = $('#sheetbody'); body.scrollTop = body.scrollHeight;
    $('#copyall').onclick = async () => { if (await copy(text)) toast('Copied'); };
  }

  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeMenu(); $('#sheet').hidden = true; } });

  // ---------- shortcuts (keys.js; the bindings are in Settings → Keyboard) ----------
  const shortcuts = AM.keys;
  // Push-to-talk: the mic of what is on screen, the composer's in chat and the input line's in the terminal,
  // held open by the key. Not there without a dictation server, nor while the blocked card has the composer's place.
  let ptt = null;
  shortcuts.handle('voice.ptt', {
    there: () => !!voiceFor(AM.space()).stt.url,
    when: () => !!cur && (cur.mode === 'term' || !$('#chat').classList.contains('blk')),
    start() {
      const m = cur.mode === 'term' ? terminalMic : mic;
      if (m.active()) return; // a take the button started stays the button's
      if (m === terminalMic && $('#tline').hidden) { $('#tline').hidden = false; renderKeys(); }
      ptt = m;
      m.begin();
    },
    stop() { const m = ptt; ptt = null; if (m) m.stop(); },
  });
  // Esc, in this order: a take being recorded is discarded, a reply being read aloud stops, the agent is
  // interrupted. One thing per press. Anything else that owns the key (a sheet, a menu, another field, the
  // terminal) keeps it: the handler says "not mine".
  const elsewhere = () => {
    if ([...$('#overlays').children].some((el) => el.getClientRects().length)) return true;
    if (document.querySelector('#sidemenu:not([hidden])') || document.body.classList.contains('picking')) return true;
    const a = document.activeElement;
    return !!a && a !== document.body && a !== input && (a.matches('input, textarea, select, .editing') || a.isContentEditable);
  };
  const stopped = new Map(); // terminal -> when its interrupt went: a second Esc right after must not reach the agent's prompt
  async function interrupt(t) {
    if (Date.now() - (stopped.get(t) || 0) < 1500) return;
    stopped.set(t, Date.now());
    try {
      const r = await fetch('/api/interrupt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ t }) });
      const out = await r.json().catch(() => ({}));
      toast(r.ok ? 'Interrupted' : out.error || 'Could not interrupt');
    } catch { toast('Could not interrupt'); }
  }
  shortcuts.handle('chat.interrupt', () => {
    for (const m of [mic, terminalMic]) if (m.active()) { m.discard(); return; }
    if (!cur || cur.mode !== 'chat' || elsewhere()) return false;
    if (speech.active) { speech.stop(); return; }
    const t = findT(cur.t);
    if (!t || t.state !== 'live' || t.status !== 'working') return false;
    interrupt(cur.t);
  });
  shortcuts.handle('chat.focus', () => {
    if (!cur) return false;
    const f = cur.mode === 'term' ? term : $('#chat').classList.contains('blk') ? document.querySelector('#blocked textarea') : input;
    if (!f) return false;
    f.focus();
  });
  shortcuts.handle('view.toggle', () => {
    if (!cur) return false;
    AM.select({ mode: cur.mode === 'chat' ? 'term' : 'chat' });
    // The keyboard goes with it: into the terminal, or back to the composer.
    if (cur.mode === 'term') { if (term) term.focus(); } else if (!$('#chat').classList.contains('blk')) input.focus();
  });
  shortcuts.handle('voice.read', () => {
    if (!cur || cur.mode !== 'chat') return false;
    if (!tts) { toast(unspoken(voiceFor(AM.space()))); return; }
    const last = chat.items.findLast((i) => i.role === 'assistant' && i.text);
    if (!last) { toast('No reply to read yet'); return; }
    speech.toggle('a:' + last.id, last.text, AM.sel.space);
  });
  shortcuts.handle('voice.auto', () => {
    if (!cur) return false;
    if (!tts) { toast(unspoken(voiceFor(AM.space()))); return; }
    $('#autoread').click();
  });
  // What the voice island (features/island.js) borrows, so that it sends and stops the way the composer does:
  // send(text, refs) is the composer's send with those references in place of the tray's, true when it went.
  AM.chat = {
    send: (text, refs = []) => (cur ? send(text, { files: refs.map((ref) => ({ ref })) }) : Promise.resolve(false)),
    interrupt: () => { if (cur) interrupt(cur.t); },
    refLine, // a reference as the line the agent reads
    who: () => { const t = cur && findT(cur.t); return !t ? '' : AGENT[t.agent] ? AGENT[t.agent][3] : label(t); },
  };
  syncSend(); dockHeight();
  onSelect();
}
