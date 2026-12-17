// The per-site rules, in one place: how Slack, WhatsApp Web and GitHub mark up a message or a comment, what a
// selection inside one tells (author, link, chat, time, file and lines), and where the "Send to aimeros" button goes.
// A content script, loaded after lib/shared.js. It only reads the page, and adds the button where a site has room
// for it. When a site changes its markup, a selector stops matching: the extra fields are left out and no button
// is added, but nothing breaks. test/e2e/extension.e2e.js runs it against made-up fixtures in test/fixtures/extension/.
(function (root) {
  const S = root.AimerosShared;
  const elementOf = (node) => (node && node.nodeType === 1 ? node : node && node.parentElement) || null;
  const textOf = (el) => (el ? String(el.innerText != null && el.isConnected ? el.innerText : el.textContent) : '').replace(/ /g, ' ').trim();
  // The aimeros mark (public/logo/full-draw/mark.svg), in the site's own icon colour, or aimeros gold (GOLD).
  const GOLD = '#f3bf60';
  const MARK = '<svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true" style="fill:currentColor;display:block"><path fill="none" stroke="currentColor" stroke-width=".72" d="M4 .6L1 8L4 15.4"/><path fill-rule="evenodd" d="M3 0Q16 8 3 16Q11 8 3 0"/><path fill-rule="evenodd" d="M0 7H11L10 4.5L16 8L10 11.5L11 9H0Z"/><path fill-rule="evenodd" transform="translate(13.5 2) scale(.45)" d="M0 -4Q.6 -.6 4 0Q.6 .6 0 4Q-.6 .6 -4 0Q-.6 -.6 0 -4"/></svg>';

  // Calls `scan` once per frame while the page changes (sites build their hover toolbars on the fly), and when a
  // site is turned on or off; never while the site is off.
  // After the extension is reloaded or updated, the scripts left in an open tab lose chrome.* (chrome.runtime.id goes
  // away): they stop watching, and a click on one of their buttons removes it; the new scripts add fresh ones.
  const alive = () => !root.chrome || !!(root.chrome.runtime && root.chrome.runtime.id);
  function watch(doc, scan) {
    let queued = false;
    const run = () => { queued = false; if (!alive()) { mo.disconnect(); return; } if (!on(doc)) return; try { scan(); } catch {} };
    const queue = () => { if (!queued) { queued = true; (root.requestAnimationFrame || setTimeout)(run); } };
    const mo = new MutationObserver(queue);
    mo.observe(doc.documentElement, { childList: true, subtree: true });
    changed.push(queue); // a site turned back on: scan again
    run();
  }
  function button(doc, cls, onClick, color) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.title = 'Send to AimerOS';
    b.setAttribute('aria-label', 'Send to AimerOS');
    b.dataset.aimeros = 'send';
    b.innerHTML = MARK;
    if (color) b.firstChild.style.color = color;
    // mousedown would move focus and close the toolbar under the pointer on some sites
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); if (!alive()) { b.remove(); return; } onClick(); });
    return b;
  }

  // ---------- Slack ----------
  // One message per [data-qa="message_container"] (older builds: .c-message_kit__message). On hover Slack puts a
  // toolbar in it: [data-qa="message-actions"], buttons .c-message_actions__button, the last one "more actions".
  const slack = {
    MESSAGE: '[data-qa="message_container"], .c-message_kit__message, .c-virtual_list__item',
    SENDER: '[data-qa="message_sender_name"], .c-message__sender_button, .c-message__sender',
    STAMP: 'a.c-timestamp, a[data-qa="timestamp"], a[href*="/archives/"][href*="/p"]',
    TEXT: '[data-qa="message-text"], .c-message_kit__blocks, .c-message__message_blocks, .c-message__body',
    TOOLBAR: '[data-qa="message-actions"], .c-message_actions__container',
    BUTTON: '.c-message_actions__button, button',
    MORE: '[data-qa="more_message_actions"]',
    THREAD: '[data-qa="threads_flexpane"], .p-threads_flexpane, [data-qa="thread_view"], .p-thread_view',
    CHANNEL: '[data-qa="channel_name"], .p-view_header__channel_title, [data-qa="channel_header_title"]',

    // A message grouped under the one above it has no sender of its own: walk up the list to the one that does.
    senderFor(msg) {
      for (let m = msg, i = 0; m && i < 40; i++) {
        const s = m.querySelector(slack.SENDER);
        if (s && s.textContent.trim()) return s.textContent.trim();
        const item = m.closest('.c-virtual_list__item') || m;
        m = item.previousElementSibling;
      }
      return null;
    },
    chat(doc) {
      const el = doc.querySelector(slack.CHANNEL);
      const name = textOf(el);
      return S.slackChat(doc.title) || name || null;
    },
    // Author, permalink (with thread_ts in a thread), the time as shown, the channel or DM.
    meta(msg, doc) {
      const out = {};
      const author = slack.senderFor(msg);
      if (author) out.author = author;
      const a = msg.querySelector(slack.STAMP);
      if (a && a.href) {
        const pane = msg.closest(slack.THREAD);
        const first = pane && pane.querySelector(slack.STAMP);
        out.link = S.slackThreadLink(a.href, first && S.slackTs(first.href));
        out.shown = textOf(a);
      }
      const chat = slack.chat(doc);
      if (chat) out.chat = chat;
      return out;
    },
    messageOf: (node) => { const el = elementOf(node); return el && el.closest(slack.MESSAGE); },
    // The whole message, from the button: its text without the sender's name and the time.
    fromMessage(msg, doc) {
      const { shown, ...meta } = slack.meta(msg, doc);
      let text = textOf(msg.querySelector(slack.TEXT));
      if (!text) {
        const c = msg.cloneNode(true);
        c.querySelectorAll(`${slack.SENDER}, ${slack.STAMP}, ${slack.TOOLBAR}`).forEach((e) => e.remove());
        text = S.stripHeader(textOf(c), [meta.author, shown]);
      }
      return { site: 'slack', text: text.replace(/\s*\(edited\)$/, ''), ...meta };
    },
    // A selection inside a message: its author and link, and the quote without the header line it may have taken in.
    fromSelection(range, text, doc) {
      const msg = slack.messageOf(range.startContainer);
      if (!msg) return { text };
      const { shown, ...meta } = slack.meta(msg, doc);
      return { site: 'slack', ...meta, text: S.stripHeader(text, [meta.author, shown]) };
    },
    buttons(doc, send) {
      watch(doc, () => {
        for (const tb of doc.querySelectorAll(slack.TOOLBAR)) {
          if (tb.querySelector('[data-aimeros]')) continue;
          const msg = tb.closest(slack.MESSAGE);
          const more = tb.querySelector(slack.MORE);
          const native = more || tb.querySelector(slack.BUTTON);
          if (!msg || !native || !native.parentNode) continue;
          // Slack's own classes give it the same size and hover as its neighbours; the mark itself is aimeros gold.
          const b = button(doc, `${native.className} aimeros-action`, () => send(slack.fromMessage(msg, doc)), GOLD);
          native.parentNode.insertBefore(b, more || null);
        }
      });
    },
  };

  // ---------- WhatsApp Web ----------
  // Each message's text carries its time and sender: [data-pre-plain-text="[10:41, 3/12/2025] Ana Souza: "].
  // The chat's name is in the conversation header (#main header). WhatsApp has no permalinks.
  // Its hover menu (the bubble's ⌄) is built from obfuscated classes and opens a React portal, so the button is
  // not put in it: a floating button of our own, outside WhatsApp's DOM, shows next to the hovered message.
  const whatsapp = {
    PRE: '[data-pre-plain-text]',
    ROW: '[role="row"], .message-in, .message-out, [data-id]',
    TEXT: '.selectable-text, .copyable-text',
    HEADER: '#main header',
    chat(doc) {
      const h = doc.querySelector(whatsapp.HEADER);
      if (!h) return null;
      const t = h.querySelector('[title]:not(img)');
      return (t && t.getAttribute('title').trim()) || textOf(h.querySelector('span[dir="auto"]')) || null;
    },
    messageOf(node) {
      const el = elementOf(node);
      if (!el) return null;
      const pre = el.closest(whatsapp.PRE);
      if (pre) return pre;
      const row = el.closest(whatsapp.ROW);
      return row && row.querySelector(whatsapp.PRE);
    },
    meta(pre, doc) {
      const out = { site: 'whatsapp', nolink: true };
      const m = S.whatsappMeta(pre && pre.getAttribute('data-pre-plain-text'));
      if (m) { out.author = m.author; out.time = `${m.time}, ${m.date}`; }
      const chat = whatsapp.chat(doc);
      if (chat) out.chat = chat;
      return out;
    },
    fromMessage(pre, doc) {
      const t = pre.querySelector(whatsapp.TEXT);
      return { ...whatsapp.meta(pre, doc), text: textOf(t || pre) };
    },
    fromSelection(range, text, doc) {
      const pre = whatsapp.messageOf(range.startContainer);
      if (!pre) { const chat = whatsapp.chat(doc); return chat ? { site: 'whatsapp', nolink: true, chat, text } : { text }; }
      return { ...whatsapp.meta(pre, doc), text };
    },
    buttons(doc, send) {
      let cur = null, hideT = 0;
      // aimeros's own bubble, not one of WhatsApp's buttons: gold on dark, as the app's mark.
      const b = button(doc, 'aimeros-float', () => { if (cur && cur.isConnected) send(whatsapp.fromMessage(cur, doc)); hide(); }, GOLD);
      b.style.cssText = 'position:fixed;z-index:2147483646;display:none;width:30px;height:30px;border-radius:50%;border:0;padding:6px;cursor:pointer;'
        + 'background:rgba(32,44,51,.92);color:#e9edef;box-shadow:0 1px 4px rgba(0,0,0,.35);';
      b.addEventListener('mouseenter', () => clearTimeout(hideT));
      b.addEventListener('mouseleave', () => { hideT = setTimeout(hide, 250); });
      const hide = () => { b.style.display = 'none'; cur = null; };
      (doc.body || doc.documentElement).append(b);
      doc.addEventListener('mouseover', (e) => {
        if (e.target === b || b.contains(e.target) || !on(doc)) return;
        const pre = whatsapp.messageOf(e.target);
        if (!pre) { if (cur) { clearTimeout(hideT); hideT = setTimeout(hide, 250); } return; }
        clearTimeout(hideT);
        if (pre === cur) return;
        cur = pre;
        const bubble = pre.closest('.message-in, .message-out') || pre;
        const r = bubble.getBoundingClientRect();
        // WhatsApp's own react (and forward) button sits just beside the bubble, ~6-36px out: ours goes past it.
        const right = r.left + r.width / 2 > (root.innerWidth || 0) / 2; // an outgoing bubble sits right: the button goes left of it
        b.style.top = `${Math.max(4, r.top + 2)}px`;
        b.style.left = `${right ? r.left - 76 : r.right + 46}px`;
        b.style.display = 'block';
      }, true);
    },
  };

  // ---------- GitHub ----------
  // Comments: the classic timeline (.timeline-comment, .review-comment) and the React issue view
  // ([data-testid="comment-viewer-outer-box"]). Code: a diff's file (.file[data-tagsearch-path], [data-path]) with
  // its line numbers ([data-line-number]), or a file view (the URL, and the selection in its text area).
  const github = {
    COMMENT: '.timeline-comment, .review-comment, [data-testid="comment-viewer-outer-box"], .react-issue-comment',
    LINK: 'a[href*="#issuecomment-"], a[href*="#discussion_r"], a[href*="#pullrequestreview-"], a.js-timestamp',
    AUTHOR: 'a.author, [data-testid="avatar-link"], a[data-hovercard-type="user"]',
    BODY: '.comment-body, .js-comment-body, [data-testid="markdown-body"], .markdown-body',
    MENU: 'details.timeline-comment-action, button[aria-label*="comment actions" i]',
    FILE: '.file[data-tagsearch-path], [data-path], [data-file-path]',
    LINE: '[data-line-number]',
    BLOB_TEXT: '#read-only-cursor-text-area',

    comment(el) {
      const c = el && el.closest(github.COMMENT);
      if (!c) return null;
      const out = { site: 'github' };
      for (const a of c.querySelectorAll(github.AUTHOR)) {
        const name = textOf(a) || (a.getAttribute('href') || '').replace(/^.*\//, '');
        if (name) { out.author = name.replace(/^@/, ''); break; }
      }
      const l = c.querySelector(github.LINK);
      if (l && l.href) out.link = l.href;
      return { el: c, meta: out };
    },
    fromComment(c) {
      const body = c.el.querySelector(github.BODY);
      return { ...c.meta, text: textOf(body) };
    },
    // The new side's number when a diff row has both.
    lineOf(node) {
      const row = elementOf(node) && elementOf(node).closest('tr, [data-line-number]');
      if (!row) return null;
      const nums = row.matches(github.LINE) ? [row] : [...row.querySelectorAll(github.LINE)];
      const n = nums.length ? +nums[nums.length - 1].getAttribute('data-line-number') : NaN;
      return Number.isFinite(n) && n > 0 ? n : null;
    },
    code(range, doc, url) {
      const start = elementOf(range.startContainer);
      const file = start && start.closest(github.FILE);
      if (file) {
        const path = file.getAttribute('data-tagsearch-path') || file.getAttribute('data-path') || file.getAttribute('data-file-path');
        const a = github.lineOf(range.startContainer), b = github.lineOf(range.endContainer) || a;
        const out = { path };
        if (a) out.lines = [Math.min(a, b), Math.max(a, b)];
        const sha = doc.querySelector('input[name="commit_id"], input[name="comparison_end_oid"]');
        if (sha && sha.value) out.ref = sha.value;
        return out;
      }
      return null;
    },
    fromSelection(range, text, doc, win) {
      const el = elementOf(range.startContainer);
      const c = github.comment(el);
      if (c) return { ...c.meta, text };
      const code = github.code(range, doc, win.location.href);
      if (code) {
        const repo = (win.location.pathname.match(/^\/([^/]+\/[^/]+)/) || [])[1];
        const out = { site: 'github', text, code };
        if (repo && code.ref) out.link = S.githubBlobLink({ repo, ...code });
        return out;
      }
      return { text };
    },
    // A file view: the selection is in its read-only text area; the lines come from where it starts and ends.
    fromBlob(win, ta) {
      const f = S.githubCode(win.location.href);
      if (!f) return null;
      const before = ta.value.slice(0, ta.selectionStart);
      const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
      const a = before.split('\n').length;
      const b = a + sel.replace(/\n$/, '').split('\n').length - 1;
      const code = { path: f.path, ref: f.ref, lines: [a, b] };
      return { site: 'github', text: sel.trim(), code, link: S.githubBlobLink({ repo: f.repo, ...code }) };
    },
    buttons(doc, send) {
      watch(doc, () => {
        for (const menu of doc.querySelectorAll(github.MENU)) {
          const holder = menu.parentNode;
          if (!holder || holder.querySelector(':scope > [data-aimeros]')) continue;
          const c = github.comment(menu);
          if (!c) continue;
          const b = button(doc, 'timeline-comment-action Link--secondary btn-link aimeros-action', () => send(github.fromComment(github.comment(menu) || c)));
          b.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:0;background:none;color:var(--fgColor-muted,#59636e);cursor:pointer;border-radius:6px;vertical-align:middle;';
          b.querySelector('svg').setAttribute('width', '16'); b.querySelector('svg').setAttribute('height', '16');
          holder.insertBefore(b, menu);
        }
      });
    },
  };

  const SITES = [
    { name: 'slack', host: /(^|\.)slack\.com$/, rules: slack },
    { name: 'whatsapp', host: /^web\.whatsapp\.com$/, rules: whatsapp },
    { name: 'github', host: /^github\.com$/, rules: github },
  ];
  // Each site can be turned off in AimerOS (Settings → Extension). The setting is the server's; the background keeps
  // the last one it read in chrome.storage.local "sites" ({slack: false, …}; missing is on), which is what is read
  // here, so it holds while AimerOS is away. Off: no button and no site-specific capture; forHost answers null for
  // it, so a selection there is captured as on any page.
  const off = new Set(), changed = [];
  const siteOf = (host) => SITES.find((x) => x.host.test(String(host || ''))) || null;
  const forHost = (host) => { const s = siteOf(host); return s && !off.has(s.name) ? s.rules : null; };
  const nameFor = (host) => { const s = siteOf(host); return s ? s.name : null; };
  function on(doc) { try { return !!forHost(doc.location.hostname); } catch { return true; } }
  function setSites(v) {
    off.clear();
    for (const [k, yes] of Object.entries(v || {})) if (yes === false) off.add(k);
    for (const f of changed) { try { f(); } catch {} }
  }
  let ready = Promise.resolve();
  const store = root.chrome && root.chrome.storage && root.chrome.storage.local;
  if (store) {
    ready = store.get('sites').then((r) => setSites(r.sites)).catch(() => {});
    root.chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.sites) setSites(c.sites.newValue); });
  }
  const NAMES = SITES.map((s) => s.name);

  root.AimerosSites = { alive, slack, whatsapp, github, forHost, nameFor, setSites, onChange: (f) => changed.push(f), ready, NAMES, MARK, GOLD };
})(typeof globalThis !== 'undefined' ? globalThis : this);
