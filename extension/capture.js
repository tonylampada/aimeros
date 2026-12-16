// What a frame can tell about the selection: its text, and on the sites lib/sites.js knows (Slack, WhatsApp Web,
// GitHub) who wrote it, where it was, and its link. A content script (all frames), loaded after lib/shared.js and
// sites.js. It only reads the DOM; test/e2e/extension.e2e.js runs it against fixtures.
(function (root) {
  const sites = () => root.AimerosSites;

  // Slack's author and permalink for a node (kept for callers that ask only that).
  function slack(doc, node) {
    const msg = sites().slack.messageOf(node);
    if (!msg) return {};
    const { author, link } = sites().slack.meta(msg, doc);
    const out = {};
    if (author) out.author = author;
    if (link) out.link = link;
    return out;
  }

  // The frame's selection, or nothing; on a known site, what the site tells about it.
  function capture(win) {
    win = win || root;
    const doc = win.document;
    const sel = win.getSelection && win.getSelection();
    let text = sel ? String(sel).trim() : '';
    const out = { text, url: win.location.href, title: doc.title };
    const site = sites() && sites().forHost(win.location.hostname);
    // A selection inside a text field: its value says it on every engine.
    const active = doc.activeElement;
    if (active && /^(TEXTAREA|INPUT)$/.test(active.tagName) && typeof active.selectionStart === 'number' && active.selectionEnd > active.selectionStart) {
      out.text = active.value.slice(active.selectionStart, active.selectionEnd).trim();
      // GitHub's file view keeps the code in a read-only text area: the selection there gives the lines.
      if (out.text && site === sites().github && active.matches(site.BLOB_TEXT)) Object.assign(out, site.fromBlob(win, active) || {});
      return out;
    }
    if (site && text && sel.rangeCount) {
      try { Object.assign(out, site.fromSelection(sel.getRangeAt(0), text, doc, win)); } catch {}
    }
    return out;
  }

  root.AimerosCapture = { capture, slack };
})(typeof globalThis !== 'undefined' ? globalThis : this);
