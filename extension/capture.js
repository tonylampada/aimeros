// What a frame can tell about the selection: its text, and on Slack the message's author and permalink.
// A content script (all frames). It only reads the DOM; test/e2e/extension.e2e.js runs it against a Slack fixture.
(function (root) {
  // Slack's markup: one message per [data-qa="message_container"] (older builds: .c-message_kit__message).
  const MESSAGE = '[data-qa="message_container"], .c-message_kit__message, .c-virtual_list__item';
  const SENDER = '[data-qa="message_sender_name"], .c-message__sender_button, .c-message__sender';
  const STAMP = 'a.c-timestamp, a[data-qa="timestamp"], a[href*="/archives/"][href*="/p"]';

  const elementOf = (node) => (node && node.nodeType === 1 ? node : node && node.parentElement) || null;

  // A message grouped under the one above it has no sender of its own: walk up the list to the one that does.
  function senderFor(msg) {
    for (let m = msg, i = 0; m && i < 40; i++) {
      const s = m.querySelector(SENDER);
      if (s && s.textContent.trim()) return s.textContent.trim();
      const item = m.closest('.c-virtual_list__item') || m;
      m = item.previousElementSibling;
    }
    return null;
  }

  function slack(doc, node) {
    const el = elementOf(node);
    const msg = el && el.closest(MESSAGE);
    if (!msg) return {};
    const out = {};
    const author = senderFor(msg);
    if (author) out.author = author;
    const a = msg.querySelector(STAMP);
    if (a && a.href) out.link = a.href;
    return out;
  }

  // The frame's selection, or nothing; `deep` reads Slack.
  function capture(win) {
    win = win || root;
    const doc = win.document;
    const sel = win.getSelection && win.getSelection();
    let text = sel ? String(sel).trim() : '';
    // A selection inside a text field is not in getSelection on every engine.
    const active = doc.activeElement;
    if (!text && active && /^(TEXTAREA|INPUT)$/.test(active.tagName) && typeof active.selectionStart === 'number') {
      text = active.value.slice(active.selectionStart, active.selectionEnd).trim();
    }
    const out = { text, url: win.location.href, title: doc.title };
    if (/(^|\.)slack\.com$/.test(win.location.hostname) && sel && sel.rangeCount) Object.assign(out, slack(doc, sel.getRangeAt(0).startContainer));
    return out;
  }

  root.AimerosCapture = { capture, slack };
})(typeof globalThis !== 'undefined' ? globalThis : this);
