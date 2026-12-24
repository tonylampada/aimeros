// Keyboard shortcuts that belong to the window, not to one feature (docs/internals.md, "Keyboard shortcuts"):
// going between conversations and spaces, the quick switcher, the sidebar, a new conversation, and the "?" list.
// The registry is AM.keys (keys.js); the chat, the blocked card and the editor give their own actions theirs.
// Styles: css/keys.css.
import { step, needing, search } from '/assets/keymap.js';

export function mount(AM) {
  const K = AM.keys;
  const { esc, icon, label: bare, toast } = AM.ui;
  const $ = (s) => document.querySelector(s);

  // After a jump made from the keyboard the next key is for the place landed on, not for the tab or the row that
  // had the focus. A field keeps it: a jump does not take the words being typed away.
  const settle = () => {
    const a = document.activeElement;
    if (a && a !== document.body && !a.matches('input, textarea, select') && !a.isContentEditable) a.blur();
  };
  const go = (to) => { AM.ui.closeOverlays(); AM.select(to); settle(); };

  // ---------- tabs and spaces ----------
  // A space's tabs that have a live terminal, in the strip's order; outside a space, the other terminals.
  const convOf = (sp, address) => (address && sp.convs.find((c) => c.address === address)) || null;
  function tabRoot(sp, address) { // the tab's own terminal a conversation sits under
    const seen = new Set();
    for (let c = convOf(sp, address); c && !seen.has(c.address); c = convOf(sp, c.parent)) { seen.add(c.address); if (c.tab) return c.address; }
    return address;
  }
  function tab(dir) {
    const sp = AM.space();
    const ids = sp ? sp.tabs.map((t) => t.terminal).filter((t) => convOf(sp, t)) : AM.state.loose.map((c) => c.address);
    const to = step(ids, sp ? tabRoot(sp, AM.sel.conv) : AM.sel.conv, dir);
    if (!to) return false;
    go({ conv: to });
  }
  function space(dir) {
    const to = step(AM.state.spaces.map((s) => s.id), AM.sel.space, dir);
    if (!to) return false;
    go({ space: to });
  }
  K.handle('nav.prev', () => tab(-1));
  K.handle('nav.next', () => tab(1));
  K.handle('space.prev', () => space(-1));
  K.handle('space.next', () => space(1));
  K.handle('nav.needs', () => {
    const to = needing(AM.state, AM.sel.conv);
    if (to) go({ conv: to, mode: 'chat' }); else toast('Nothing else needs you');
  });

  // ---------- sidebar, new conversation ----------
  K.handle('view.sidebar', () => {
    if (AM.ui.isPhone()) document.body.classList.toggle('drawer'); else $('#side-fold').click();
  });
  K.handle('conv.new', () => {
    if (!AM.space()) return false;
    AM.ui.closeOverlays();
    $('#tab-add').click();
    const first = $('#overlays .tmenu [data-run]');
    if (first) first.focus();
  });
  // In a menu of buttons the arrows move, as Tab does.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const menu = e.target.closest && e.target.closest('#overlays .tmenu');
    if (!menu) return;
    const items = [...menu.querySelectorAll('button')], i = items.indexOf(document.activeElement);
    e.preventDefault();
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
  });

  // ---------- the quick switcher ----------
  const KIND = { 'claude-code': ['claude', 'agent'], codex: ['codex', 'codex'], antigravity: ['agy', 'agy'] };
  const convIcon = (c) => { const k = KIND[c.agent] || ['shell', 'term']; return `<span class="aicon ${k[0]}"${c.unseen ? ` data-unseen="${esc(c.unseen)}"` : ''}>${icon(k[1])}<span class="sd ${esc(c.status || '')}"></span></span>`; };
  function everyConv() {
    const st = AM.state, out = [];
    // The space you are in first, then the others as the sidebar has them, then the terminals in no space.
    const spaces = [...st.spaces].sort((a, b) => (b.id === AM.sel.space) - (a.id === AM.sel.space));
    for (const sp of spaces) for (const c of sp.convs) out.push({ c, where: bare(sp.name) || 'Untitled', text: `${c.title} ${bare(sp.name)}` });
    for (const c of st.loose) out.push({ c, where: 'Other terminals', text: c.title });
    return out;
  }
  K.handle('nav.switcher', () => {
    if ($('#switcher')) return void AM.ui.closeOverlays();
    const el = document.createElement('div');
    el.id = 'switcher'; el.className = 'dyn';
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Go to a conversation');
    el.innerHTML = `<div class="swin">${icon('search')}<input type="text" placeholder="Go to a conversation…" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Conversation name" role="combobox" aria-expanded="true" aria-controls="switcher-list"></div><div class="swlist" id="switcher-list" role="listbox"></div>`;
    const input = el.querySelector('input'), list = el.querySelector('.swlist');
    let rows = [], at = 0;
    const draw = () => {
      rows = search(everyConv(), input.value);
      at = Math.max(0, Math.min(at, rows.length - 1));
      list.innerHTML = rows.map((r, i) => `<div class="swrow${i === at ? ' act' : ''}${r.c.address === AM.sel.conv ? ' cur' : ''}" role="option" aria-selected="${i === at}" data-conv="${esc(r.c.address)}" style="--d:${r.c.depth || 0}">${convIcon(r.c)}<span class="swt">${esc(r.c.title)}</span>${r.c.status === 'blocked' ? '<span class="stl blocked">blocked</span>' : r.c.unseen ? '<span class="stl new">new</span>' : ''}<span class="sww">${esc(r.where)}</span></div>`).join('')
        || '<div class="swnone">No conversation by that name</div>';
      const act = list.querySelector('.act');
      if (act) act.scrollIntoView({ block: 'nearest' });
    };
    const pick = (address) => { if (address) go({ conv: address }); };
    input.oninput = () => { at = 0; draw(); };
    input.onkeydown = (e) => {
      const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (d) { e.preventDefault(); at = rows.length ? (at + d + rows.length) % rows.length : 0; draw(); }
      else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); pick(rows[at] && rows[at].c.address); }
    };
    list.onclick = (e) => { const r = e.target.closest('[data-conv]'); if (r) pick(r.dataset.conv); };
    AM.ui.sheet(el);
    draw();
    input.focus();
  });

  // ---------- the "?" list ----------
  // Every shortcut that does something on this device now: on, bound, and its feature there (push-to-talk is
  // not listed without a dictation server).
  function listHtml() {
    const groups = [];
    for (const a of K.actions) {
      if (!K.active(a.id)) continue;
      let g = groups.find((x) => x.name === a.group);
      if (!g) groups.push(g = { name: a.group, rows: [] });
      g.rows.push(`<div class="kr" data-key="${a.id}"><span class="kl">${esc(a.label)}</span><kbd>${a.hold ? '<i>hold</i> ' : ''}${esc(K.label(a.id))}</kbd></div>`);
    }
    return groups.map((g) => `<section><h4>${esc(g.name)}</h4>${g.rows.join('')}</section>`).join('');
  }
  K.handle('help.keys', () => {
    const el = document.createElement('div');
    el.id = 'keyhelp'; el.className = 'dyn';
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Keyboard shortcuts');
    el.innerHTML = `<header><b>Keyboard shortcuts</b><span class="grow"></span><button type="button" class="kset">Change…</button><button type="button" class="ib sm" data-x aria-label="Close">${icon('x')}</button></header><div class="kcols">${listHtml()}</div>`;
    el.querySelector('[data-x]').onclick = AM.ui.closeOverlays;
    el.querySelector('.kset').onclick = () => { AM.ui.closeOverlays(); AM.emit('settings.open', { section: 'keyboard' }); };
    AM.ui.sheet(el);
  });
}
