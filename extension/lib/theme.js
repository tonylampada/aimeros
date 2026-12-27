// The extension's pages wear the user's aimeros theme: the one kept in chrome.storage ("themeCache") at once,
// then the server's, fetched and kept for next time. Before the first connection: aimeros's default dark theme.
// A page script, after lib/shared.js.
(function (root) {
  const S = root.AimerosShared;
  const apply = (el, t) => { for (const [k, v] of Object.entries(S.themeVars(t))) el.style.setProperty(k, v); };
  let cache = null;
  const Theme = {
    get cache() { return cache; },
    apply,
    // The kept theme, drawn now.
    async load() {
      cache = (await chrome.storage.local.get('themeCache')).themeCache || null;
      apply(document.documentElement, S.themeFor(cache));
      return cache;
    },
    // The server's theme and the whole state (the send panel lists it); kept for the next page.
    async refresh(base) {
      const headers = S.authHeaders((await chrome.storage.local.get('keys')).keys, base);
      const { state, ...fresh } = await S.fetchThemes(base, (u) => fetch(u, { headers }), cache);
      cache = fresh;
      await chrome.storage.local.set({ themeCache: fresh });
      apply(document.documentElement, S.themeFor(cache));
      return state;
    },
    // aimeros's own type, from the server; until it loads (or without one), the system's.
    font(base) {
      if (!base || !root.FontFace) return;
      const f = new FontFace('InterV', `url(${base}/inter.woff2)`, { weight: '100 900' });
      f.load().then(() => document.fonts.add(f)).catch(() => {});
    },
    // The aimeros mark, in its gold (--brand).
    mark: '<svg class="logo" viewBox="0 0 16 16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width=".72" d="M4 .6L1 8L4 15.4"/><path fill-rule="evenodd" d="M3 0Q16 8 3 16Q11 8 3 0"/><path fill-rule="evenodd" d="M0 7H11L10 4.5L16 8L10 11.5L11 9H0Z"/><path fill-rule="evenodd" transform="translate(13.5 2) scale(.45)" d="M0 -4Q.6 -.6 4 0Q.6 .6 0 4Q-.6 .6 -4 0Q-.6 -.6 0 -4"/></svg>',
  };
  root.AimerosTheme = Theme;
  for (const el of document.querySelectorAll('[data-mark]')) el.innerHTML = Theme.mark;
})(globalThis);
