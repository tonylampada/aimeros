// The extension's pure logic: no chrome.* and no DOM, so node tests it (test/extension.test.js).
// A classic script: the service worker loads it with importScripts, the pages with <script>, node with require.
(function (root) {
  // What the user typed in Settings → an origin ("http://127.0.0.1:7330"), or null.
  function normalizeBase(text) {
    let s = String(text || '').trim();
    if (!s) return null;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = (/^(localhost|\d+\.\d+\.\d+\.\d+|\[[0-9a-f:]+\])(:|\/|$)/i.test(s) ? 'http://' : 'https://') + s;
    let u;
    try { u = new URL(s); } catch { return null; }
    if (!/^https?:$/.test(u.protocol) || !u.hostname) return null;
    return u.origin;
  }

  // The permission pattern for an origin. Match patterns leave the port out: they cover every port of the host.
  const originPattern = (base) => { const u = new URL(base); return `${u.protocol}//${u.hostname}/*`; };

  // The domain a person means when a page refuses to be framed: its host, without "www.".
  function domainOf(url) {
    let u;
    try { u = new URL(url); } catch { return null; }
    if (!/^https?:$/.test(u.protocol) || !u.hostname) return null;
    return u.hostname.toLowerCase().replace(/^www\./, '');
  }
  // A domain covers itself and its subdomains.
  const covers = (domain, host) => { host = String(host || '').toLowerCase(); return host === domain || host.endsWith('.' + domain); };
  const unlockedFor = (domains, url) => { const u = domainOf(url); return !!u && (domains || []).some((d) => covers(d, u) || covers(d, 'www.' + u)); };

  // A domain as typed or sent by a page → a clean host name, or null.
  function cleanDomain(text) {
    const s = String(text || '').trim().toLowerCase().replace(/^\*\./, '');
    if (!s) return null;
    const d = domainOf(/^[a-z][a-z0-9+.-]*:\/\//.test(s) ? s : 'https://' + s);
    return d && /^[a-z0-9.-]+$/.test(d) && !d.startsWith('.') && !d.endsWith('.') ? d : null;
  }

  // declarativeNetRequest rules: drop the framing headers of the unlocked domains, only in frames aimeros opens.
  // requestDomains covers subdomains. initiatorDomains is the aimeros host (DNR has no port to match on), and the
  // unlocked domains themselves, so a link followed inside the frame still loads there.
  const RULE_BASE = 1000;
  function rulesFor(domains, base) {
    const list = [...new Set((domains || []).map(cleanDomain).filter(Boolean))].sort();
    if (!list.length || !base) return [];
    const host = new URL(base).hostname.replace(/^\[|\]$/g, '');
    return [{
      id: RULE_BASE, priority: 1,
      action: { type: 'modifyHeaders', responseHeaders: [
        { header: 'x-frame-options', operation: 'remove' },
        { header: 'content-security-policy', operation: 'remove' },
      ] },
      condition: { resourceTypes: ['sub_frame'], requestDomains: list, initiatorDomains: [host, ...list] },
    }];
  }

  // The message an agent receives: the prompt, then the quote, then where it came from.
  function buildMessage({ prompt, text, url, title, author, link, github } = {}) {
    const parts = [];
    const p = String(prompt || '').trim();
    if (p) parts.push(p);
    const q = String(text || '').replace(/\r\n?/g, '\n').trim();
    if (q) parts.push(q.split('\n').map((l) => (l ? '> ' + l : '>')).join('\n'));
    const src = [];
    if (title || url) src.push(`- Page: ${[title, url].filter(Boolean).join(' — ')}`);
    if (github) src.push(`- GitHub: ${github.kind === 'pull' ? 'PR' : 'issue'} #${github.number}${github.repo ? ' in ' + github.repo : ''}${github.title ? ' — ' + github.title : ''}`);
    if (author) src.push(`- Author: ${author}`);
    if (link && link !== url) src.push(`- Link: ${link}`);
    if (src.length) parts.push('Source:\n' + src.join('\n'));
    return parts.join('\n\n');
  }

  // GitHub issue or pull request, from the address and the tab title ("Fix x · Pull Request #12 · o/r · GitHub").
  function githubRef(url, title) {
    let u;
    try { u = new URL(url); } catch { return null; }
    if (u.hostname !== 'github.com') return null;
    const m = u.pathname.match(/^\/([^/]+\/[^/]+)\/(issues|pull)\/(\d+)/);
    if (!m) return null;
    const t = String(title || '').match(/^(.*?) · (?:Issue|Pull Request) #\d+ · /);
    return { repo: m[1], kind: m[2] === 'pull' ? 'pull' : 'issue', number: +m[3], title: t ? t[1].replace(/ by [^ ]+$/, '').trim() : '' };
  }

  // Where a capture can go: every live agent conversation, grouped by space, the most recent first.
  function destinations(state) {
    const spaces = ((state && state.spaces) || []).map((sp) => {
      const convs = (sp.convs || []).filter((c) => c.agent && c.state === 'live')
        .map((c) => ({ address: c.address, title: c.title || c.address, agent: c.agent, status: c.status, at: c.status_ms || 0 }))
        .sort((a, b) => b.at - a.at);
      return { id: sp.id, name: sp.name, convs, at: convs.length ? convs[0].at : 0 };
    });
    return spaces.sort((a, b) => b.at - a.at);
  }

  // Text to speech goes in pieces, so the first words play while the rest is made. Sentences, joined up to `max`.
  function speechChunks(text, max = 400) {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    if (!s) return [];
    const sentences = s.match(/[^.!?…]+[.!?…]+["')\]]*\s*|[^.!?…]+$/g) || [s];
    const out = [];
    let cur = '';
    for (let piece of sentences) {
      while (piece.length > max) { // one long run-on: cut at a space
        const cut = piece.lastIndexOf(' ', max) > 0 ? piece.lastIndexOf(' ', max) : max;
        if (cur) { out.push(cur.trim()); cur = ''; }
        out.push(piece.slice(0, cut).trim());
        piece = piece.slice(cut);
      }
      if ((cur + piece).length > max && cur) { out.push(cur.trim()); cur = ''; }
      cur += piece;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  const api = { normalizeBase, originPattern, domainOf, covers, unlockedFor, cleanDomain, rulesFor, RULE_BASE, buildMessage, githubRef, destinations, speechChunks };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AimerosShared = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
