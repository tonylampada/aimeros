// Web addresses the app meets: which of them is a view of a plugin that is on (lib/plugins.js compiles the
// patterns of contributes.links and state.plugins carries them), and where they sit in a line of text.
// Pure: the page uses it for clicks, the tests import it.

// url → { id, view, params } of the first plugin link it matches, or null.
export function matchLink(plugins, url) {
  for (const pl of plugins || []) {
    if (pl.error) continue;
    for (const l of pl.links || []) {
      let m = null;
      try { m = new RegExp(l.re, 'i').exec(String(url)); } catch {}
      if (!m) continue;
      const g = m.groups || {}, val = (k) => { try { return decodeURIComponent(g[k] || ''); } catch { return g[k] || ''; } };
      const params = {};
      if (l.params) for (const [k, t] of Object.entries(l.params)) params[k] = String(t).replace(/:([A-Za-z_]\w*)/g, (x, n) => (n in g ? val(n) : x));
      else for (const k of Object.keys(g)) if (k !== 'rest') params[k] = val(k);
      return { id: pl.id, view: l.view, params };
    }
  }
  return null;
}

// The addresses in a line of text → [{ url, start, end }] (end is past the last character). What closes a
// sentence or a bracket after an address is not part of it.
export function urlsIn(text) {
  const out = [], re = /https?:\/\/[^\s"'<>`\u2500-\u257f]+/g;
  let m;
  while ((m = re.exec(String(text)))) {
    let url = m[0];
    for (;;) {
      const cut = url.replace(/[.,;:!?'"]+$/, '');
      // A closing bracket belongs to the address only when its opening one is inside it.
      const last = cut[cut.length - 1], open = { ')': '(', ']': '[', '}': '{' }[last];
      const trimmed = open && cut.split(last).length > cut.split(open).length ? cut.slice(0, -1) : cut;
      if (trimmed === url) break;
      url = trimmed;
    }
    if (url.length > 'https://'.length) out.push({ url, start: m.index, end: m.index + url.length });
  }
  return out;
}
