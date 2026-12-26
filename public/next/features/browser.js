// The browser: a start page with an address field, and an editable address line on every web page pane.
// The start page is a built-in pane (kind 'browser', one per space). Going to an address turns that pane into an
// ordinary url pane, so the next Browser tile opens a fresh start page. A url pane's address line is an input
// (drawn by features/panes.js drawAddr): Enter sends the same pane to the new address. Both go through
// POST /api/pane/navigate (lib/routes/browser.js), which also keeps the space's recent addresses.
export function mount(AM) {
  const { esc, icon, isPhone } = AM.ui;
  const bare = (url) => String(url || '').replace(/^https?:\/\//i, '').replace(/\/$/, '');
  const spaceOfPane = (id) => (AM.state ? AM.state.spaces.find((s) => s.panes.some((p) => p.id === id)) : null);

  // The server reads what was typed (a host alone gets https://, localhost http://) and says when it is no address.
  const go = (paneId, text) => {
    const sp = spaceOfPane(paneId);
    if (!sp || !String(text || '').trim()) return Promise.resolve(false);
    return AM.api('/api/pane/navigate', { space: sp.id, pane: paneId, url: String(text).trim() }).then(() => true, () => false);
  };

  // ---------- the start page ----------
  function recentList(n, sp) {
    const list = n.querySelector('.brecent');
    AM.get(`/api/browser/recent?space=${encodeURIComponent(sp.id)}`).then(({ recent }) => {
      if (!recent.length) { list.innerHTML = ''; return; }
      list.innerHTML = `<h4>Recent</h4>${recent.map((r) =>
        `<button class="brow" data-url="${esc(r.url)}" title="${esc(r.url)}">${icon('globe')}<span>${esc(bare(r.url))}</span></button>`).join('')}`;
    }).catch(() => {});
  }
  function draw(n, pane, sp) {
    if (n.firstChild) return; // a state push: keep what is typed
    n.innerHTML = `<div class="bstart"><form class="bgo">${icon('globe')}<input name="u" placeholder="Type or paste an address" aria-label="Address" inputmode="url" enterkeyhint="go" autocapitalize="off" autocomplete="off" spellcheck="false"><button class="go" type="submit">Go</button></form>
      <p class="bhint">The page opens here. Sites that refuse to be shown inside another page get a card with a link instead.</p><div class="brecent"></div></div>`;
    const form = n.querySelector('form'), input = form.u;
    form.onsubmit = (e) => { e.preventDefault(); go(pane.id, input.value); };
    n.querySelector('.brecent').onclick = (e) => { const b = e.target.closest('[data-url]'); if (b) go(pane.id, b.dataset.url); };
    if (sp) recentList(n, sp);
    // A keyboard is right there on a desk; on a phone it would cover the page before it is asked for.
    if (!isPhone()) requestAnimationFrame(() => { if (n.classList.contains('on')) input.focus(); });
  }
  AM.paneKind('browser', {
    title: 'Web page', icon: 'globe', blurb: 'Open a web page beside the chat', order: 3,
    draw,
    reload(n, pane, sp) { if (sp && n.querySelector('.brecent')) recentList(n, sp); },
    addr: () => `<div class="src">${icon('globe')}<span>New page</span></div>`,
  });

  // ---------- a web page's address line ----------
  const addr = document.getElementById('addr');
  const reset = (input) => { const sp = spaceOfPane(input.dataset.nav), p = sp && sp.panes.find((x) => x.id === input.dataset.nav); if (p) input.value = p.url; };
  addr.addEventListener('keydown', (e) => {
    const input = e.target.closest('input[data-nav]');
    if (!input) return;
    if (e.key === 'Escape') { reset(input); input.blur(); }
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    go(input.dataset.nav, input.value).then((ok) => { if (ok) input.blur(); });
  });
  addr.addEventListener('focusin', (e) => { const input = e.target.closest('input[data-nav]'); if (input) input.select(); });
  // Leaving the field without going anywhere puts the page's address back.
  addr.addEventListener('focusout', (e) => { const input = e.target.closest('input[data-nav]'); if (input) setTimeout(() => { if (document.activeElement !== input) reset(input); }, 0); });
}
