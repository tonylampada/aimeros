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
  // The key this extension holds for an AimerOS (chrome.storage.local "keys": { <address>: <key> }), as the header
  // every request to it carries. An AimerOS opens only for paired devices, and the extension is one of its own:
  // a browser's cookie does not travel with an extension's requests.
  const authHeaders = (keys, base) => (keys && base && typeof keys[base] === 'string' && keys[base] ? { authorization: `Bearer ${keys[base]}` } : {});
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

  // ---------- the settings kept on the server ----------
  // Sites on or off and the unlocked domains live in AimerOS (GET /api/extension → settings), shared by every
  // connected browser; chrome.storage.local keeps the last ones read ("sites", "unlocked") for when it is away.
  const SITES = ['slack', 'whatsapp', 'github'];
  // The sites turned off: missing is on, in the browser's own {slack: false} as in the server's full map.
  const sitesOff = (sites) => SITES.filter((s) => !!sites && sites[s] === false);
  const sameList = (a, b) => JSON.stringify([...(a || [])].sort()) === JSON.stringify([...(b || [])].sort());
  // Did this browser set anything of its own before the settings moved to the server? Only then is there something to bring up.
  const ownSettings = ({ sites, unlocked } = {}) => sitesOff(sites).length > 0 || (Array.isArray(unlocked) && unlocked.length > 0);
  // What to write in chrome.storage.local so it holds the server's settings: only the keys that differ.
  function settingsDiff(mine, theirs) {
    const out = {};
    if (!theirs) return out;
    if (theirs.sites && !sameList(sitesOff(mine && mine.sites), sitesOff(theirs.sites))) out.sites = Object.fromEntries(SITES.map((s) => [s, theirs.sites[s] !== false]));
    if (Array.isArray(theirs.unlocked) && !sameList(mine && mine.unlocked, theirs.unlocked)) out.unlocked = [...theirs.unlocked].sort();
    return out;
  }

  // The message an agent receives: the prompt, then the quote, then where it came from.
  // `chat` is the Slack channel or DM, or the WhatsApp chat; `nolink` says the site has no permalinks (WhatsApp),
  // so the chat name stands in for one. `code` is a GitHub file and line range.
  function buildMessage({ prompt, text, url, title, author, link, github, site, chat, time, nolink, code } = {}) {
    const parts = [];
    const p = String(prompt || '').trim();
    if (p) parts.push(p);
    const q = String(text || '').replace(/\r\n?/g, '\n').trim();
    if (q) parts.push(q.split('\n').map((l) => (l ? '> ' + l : '>')).join('\n'));
    const src = [];
    if (title || url) src.push(`- Page: ${[title, url].filter(Boolean).join(' — ')}`);
    if (github) src.push(`- GitHub: ${github.kind === 'pull' ? 'PR' : 'issue'} #${github.number}${github.repo ? ' in ' + github.repo : ''}${github.title ? ' — ' + github.title : ''}`);
    if (code && code.path) src.push(`- Code: ${code.path}${code.lines ? (code.lines[0] === code.lines[1] ? ` line ${code.lines[0]}` : ` lines ${code.lines[0]}–${code.lines[1]}`) : ''}${code.ref ? ' at ' + code.ref : ''}`);
    if (chat) src.push(`- ${SITE_NAMES[site] || 'Chat'}: ${chat}${nolink ? ' (no permalinks there: the chat name stands in for one)' : ''}`);
    if (author) src.push(`- Author: ${author}`);
    if (time) src.push(`- Time: ${time}`);
    if (link && link !== url) src.push(`- Link: ${link}`);
    if (src.length) parts.push('Source:\n' + src.join('\n'));
    return parts.join('\n\n');
  }
  const SITE_NAMES = { slack: 'Slack', whatsapp: 'WhatsApp chat' };

  // A selection that took in the message's header (the sender's name and the time) starts with it: the author
  // and time fields carry those, so the quote drops them. Only leading lines that are exactly a header part go.
  function stripHeader(text, parts) {
    const heads = (parts || []).map((x) => String(x || '').trim()).filter(Boolean);
    if (!heads.length) return String(text || '');
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    let i = 0;
    const isHead = (l) => {
      let rest = l.trim();
      if (!rest) return true;
      // "Ana Souza  10:41 AM" on one line: take the parts off the front, in any order, until nothing is left.
      for (let changed = true; rest && changed;) {
        changed = false;
        for (const h of heads) if (rest.startsWith(h)) { rest = rest.slice(h.length).trim(); changed = true; }
      }
      return !rest;
    };
    while (i < lines.length && i < 4 && isHead(lines[i])) i++;
    return i < lines.length ? lines.slice(i).join('\n').trim() : String(text || '').trim();
  }

  // Slack's message timestamp in a link (".../p1712345678000100") → "1712345678.000100".
  const slackTs = (href) => { const m = String(href || '').match(/\/p(\d{10})(\d{6})(?:[?#]|$)/); return m ? `${m[1]}.${m[2]}` : null; };
  // A message in a thread: its link names the thread (thread_ts), as Slack's own "Copy link" does. The parent keeps its plain link.
  function slackThreadLink(href, parentTs) {
    if (!href) return href;
    let u;
    try { u = new URL(href); } catch { return href; }
    if (u.searchParams.has('thread_ts') || !parentTs || slackTs(href) === parentTs) return href;
    u.searchParams.set('thread_ts', parentTs);
    const ch = u.pathname.match(/\/archives\/([A-Z0-9]+)\//);
    if (ch && !u.searchParams.has('cid')) u.searchParams.set('cid', ch[1]);
    return u.toString();
  }
  // Slack's tab title → the channel or DM: "general (Channel) - Example - Slack", "! Ana Souza (DM) - Example - Slack".
  function slackChat(title) {
    const t = String(title || '').replace(/^[!*]\s*/, '');
    const m = t.match(/^(.*?) \((Channel|Private channel|DM|Group DM|Thread)[^)]*\)/i);
    if (m) return m[2].toLowerCase().includes('channel') ? '#' + m[1].replace(/^#/, '') : m[1];
    const parts = t.split(' - ');
    return parts.length > 2 && /slack/i.test(parts[parts.length - 1]) ? parts[0] : null;
  }

  // WhatsApp Web puts a message's time and sender on its text: data-pre-plain-text="[10:41, 3/12/2025] Ana Souza: ".
  function whatsappMeta(pre) {
    const m = String(pre || '').match(/^\[([^,\]]+),\s*([^\]]+)\]\s*(.*?):\s*$/);
    return m ? { time: m[1].trim(), date: m[2].trim(), author: m[3].trim() } : null;
  }

  // A GitHub file view: "github.com/o/r/blob/<ref>/<path>#L10-L20" → its repo, ref, path and lines.
  // A ref with a slash in it cannot be told from the path here: the first segment is taken as the ref.
  function githubCode(url) {
    let u;
    try { u = new URL(url); } catch { return null; }
    if (u.hostname !== 'github.com') return null;
    const m = u.pathname.match(/^\/([^/]+\/[^/]+)\/blob\/([^/]+)\/(.+)$/);
    if (!m) return null;
    const out = { repo: m[1], ref: decodeURIComponent(m[2]), path: decodeURIComponent(m[3]) };
    const l = u.hash.match(/^#L(\d+)(?:C\d+)?(?:-L(\d+))?/);
    if (l) out.lines = [+l[1], +(l[2] || l[1])];
    return out;
  }
  const githubBlobLink = ({ repo, ref, path, lines }) => `https://github.com/${repo}/blob/${ref}/${path.split('/').map(encodeURIComponent).join('/')}${lines ? `#L${lines[0]}${lines[1] !== lines[0] ? '-L' + lines[1] : ''}` : ''}`;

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

  // A leading emoji in a space's name is its glyph; without one, its first letter (as public/next/core.js).
  const EMO = /^((?:\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]{2})(?:\uFE0F|\u200D\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*)\s*/u;
  const glyph = (name) => { const m = String(name || '').match(EMO); return m ? m[1] : (String(name || '').trim()[0] || '·').toUpperCase(); };
  const label = (name) => { const s = String(name || ''), m = s.match(EMO); return (m && s.slice(m[0].length).trim()) || s; };

  // Where a capture can go: every live top-level agent conversation (not a sub-agent), grouped by space, the most
  // recent first. A space with none is left out.
  function destinations(state) {
    const spaces = ((state && state.spaces) || []).map((sp) => {
      const convs = (sp.convs || []).filter((c) => c.agent && c.state === 'live' && !c.depth)
        .map((c) => ({ address: c.address, title: c.title || c.address, agent: c.agent, status: c.status, at: c.status_ms || 0 }))
        .sort((a, b) => b.at - a.at);
      return { id: sp.id, name: sp.name, glyph: glyph(sp.name), label: label(sp.name), theme: sp.theme || null, convs, at: convs.length ? convs[0].at : 0 };
    });
    return spaces.filter((sp) => sp.convs.length).sort((a, b) => b.at - a.at);
  }

  // ---------- themes ----------
  // aimeros's colours live in public/next/themes.js (served at /assets/themes.js), an ES module the extension cannot
  // import from another origin. Its entries are one per line, "key: { name: '…', bg: '#…', … light: 1 …", so the
  // colours are read out of the text. AIMEROS is the default dark theme, for before the first connection.
  const AIMEROS = { name: 'AimerOS', bg: '#111216', bg2: '#0c0d10', s1: '#1a1b21', s2: '#23252d', s3: '#2c2f39', fg: '#ececf1', fg2: '#a6a9b6', fg3: '#6e717d', acc: '#8b9bff', ink: '#0d0f1a', ok: '#4ade80', warn: '#fbbf24', bad: '#f87171' };
  const THEME_KEYS = Object.keys(AIMEROS).filter((k) => k !== 'name');
  function parseThemes(src) {
    const out = {};
    const entry = /^\s*'?([a-z0-9-]+)'?\s*:\s*\{\s*name\s*:\s*'([^']*)'(.*)$/gm;
    for (let m; (m = entry.exec(String(src || '')));) {
      const t = { name: m[2] };
      for (const [, k, hex, flag] of m[3].matchAll(/(\w+)\s*:\s*(?:'(#[0-9a-fA-F]{3,8})'|(\d))/g)) {
        if (hex && THEME_KEYS.includes(k)) t[k] = hex;
        else if (k === 'light' && flag) t.light = +flag;
      }
      if (THEME_KEYS.every((k) => t[k])) out[m[1]] = t;
    }
    return out;
  }
  const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
  // The same tokens as the app's themeVars (public/next/themes.js), as a map for style.setProperty.
  function themeVars(t) {
    t = t && t.bg ? t : AIMEROS;
    const l = !!t.light;
    return {
      '--bg': t.bg, '--bg-2': t.bg2, '--surface': t.s1, '--surface-2': t.s2, '--surface-3': t.s3, '--fg': t.fg, '--fg-2': t.fg2, '--fg-3': t.fg3,
      '--hi': l ? '#000' : '#fff', '--acc': t.acc, '--acc-ink': t.ink, '--acc-soft': rgba(t.acc, 0.14), '--acc-line': rgba(t.acc, 0.45),
      '--ok': t.ok, '--warn': t.warn, '--bad': t.bad, '--brand': l ? '#996114' : '#f3bf60',
      '--line': l ? 'rgba(0,0,0,.09)' : 'rgba(255,255,255,.07)', '--line-2': l ? 'rgba(0,0,0,.17)' : 'rgba(255,255,255,.12)', 'color-scheme': l ? 'light' : 'dark',
    };
  }
  // What the extension keeps (chrome.storage.local "themeCache"): the table, the global key, each space's own key.
  // The table comes from the server when it answers; without it, the last one kept; without that, just the default.
  async function fetchThemes(base, fetchFn, cache) {
    const get = async (path, how) => { const r = await fetchFn(base + path); if (!r.ok) throw Object.assign(new Error(r.status === 401 ? 'it asks for a pairing code' : `AimerOS answered ${r.status}`), { status: r.status }); return r[how](); };
    const [state, src] = await Promise.all([get('/api/state', 'json'), get('/assets/themes.js', 'text').catch(() => '')]);
    const parsed = parseThemes(src);
    const themes = Object.keys(parsed).length ? parsed : (cache && cache.themes) || { aimeros: AIMEROS };
    return { themes, theme: state.theme || 'aimeros', spaces: Object.fromEntries((state.spaces || []).map((s) => [s.id, s.theme || null])), at: Date.now(), state };
  }
  // The theme to draw with: the space's own, else the global one, else the default. A key the table lacks falls back.
  function themeFor(cache, spaceId) {
    const c = cache || {};
    const themes = c.themes || {};
    const key = (spaceId && c.spaces && c.spaces[spaceId]) || c.theme || 'aimeros';
    return themes[key] ? { key, ...themes[key] } : { key: 'aimeros', ...(themes.aimeros || AIMEROS) };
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

  const api = {
    normalizeBase, originPattern, authHeaders, domainOf, covers, unlockedFor, cleanDomain, rulesFor, RULE_BASE, buildMessage, githubRef, destinations, speechChunks,
    stripHeader, slackTs, slackThreadLink, slackChat, whatsappMeta, githubCode, githubBlobLink, glyph, label,
    AIMEROS, parseThemes, themeVars, fetchThemes, themeFor, SITES, sitesOff, sameList, ownSettings, settingsDiff,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AimerosShared = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
