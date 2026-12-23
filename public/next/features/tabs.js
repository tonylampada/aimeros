import { runOf, runDot } from '/assets/features/schedules.js';
// The tab strip: herdr's tabs of the selected space, above the conversation. Pick one, open a new one in the
// same space, rename, reorder, close. Every change is a T3 route, so it lands in herdr's own document.
// Under 900 px the same strip is the chip row of the chat.

// Shows el over a scrim: under `anchor` on the desk, as a bottom sheet on the phone (tabs.css, .tpop).
// sidebar.js uses it for the new-space sheet.
export function popover(AM, el, anchor) {
  el.classList.add('tpop', 'dyn');
  AM.ui.sheet(el, { clear: !AM.ui.isPhone() });
  if (AM.ui.isPhone() || !anchor) return el;
  const r = anchor.getBoundingClientRect(), w = el.offsetWidth;
  el.style.top = `${Math.min(r.bottom + 6, innerHeight - el.offsetHeight - 8)}px`;
  el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
  return el;
}

export function mount(AM) {
  const { esc, icon } = AM.ui;
  const strip = document.querySelector('#tabstrip');
  strip.innerHTML = `<div class="htabs noscroll" role="tablist" data-reorder="tabs"></div><button class="ib sm" id="tab-add" aria-label="New tab">${icon('plus')}</button>`;
  const list = strip.querySelector('.htabs'), add = strip.querySelector('#tab-add');

  const convOf = (sp, address) => (address && sp.convs.find((c) => c.address === address)) || null;
  // The tab a conversation sits under: its own, or its root ancestor's when it is a child.
  function tabOf(sp, address) {
    const seen = new Set();
    for (let c = convOf(sp, address); c && !seen.has(c.address); c = convOf(sp, c.parent)) {
      seen.add(c.address);
      if (c.tab) return c.tab;
    }
    return null;
  }
  const kind = (c) => (c.agent === 'claude-code' ? 'claude' : c.agent === 'codex' ? 'codex' : c.agent === 'antigravity' ? 'agy' : 'shell');
  // The ring of a conversation that ended, or stopped to wait, unseen (lib/unseen.js); opening the tab clears it.
  const ring = (c) => (c && c.unseen ? ` data-unseen="${esc(c.unseen)}"` : '');
  const agentIcon = (c) => `<span class="aicon ${c ? kind(c) : 'shell'}"${ring(c)}>${icon(c && c.agent === 'codex' ? 'codex' : c && c.agent === 'antigravity' ? 'agy' : c && c.agent ? 'agent' : 'term')}${c ? `<span class="sd ${esc(c.status || '')}"></span>` : ''}</span>`;
  // A schedule's run: a clock, with the run's dot (red when it failed, until the tab is closed).
  const clockIcon = (found, c) => `<span class="aicon clock"${ring(c)}>${icon('clock')}<span class="sd ${runDot(found.run, c)}"></span></span>`;
  const titleOf = (tab, c, i) => (c ? c.title : tab.name) || `Tab ${i + 1}`;

  let saving = 0;   // requests out: the strip keeps what the gesture left on screen until they settle
  let after = null; // a terminal to select once a state carries it
  function render() {
    const sp = AM.space();
    strip.hidden = !sp;
    if (!sp || saving || AM.ui.busy(strip)) return;
    const on = tabOf(sp, AM.sel.conv), left = list.scrollLeft;
    list.innerHTML = sp.tabs.map((tab, i) => {
      const c = convOf(sp, tab.terminal), cur = tab.id === on, run = runOf(AM.state, tab.terminal);
      // herdr keeps one tab per space, so the last one has no close button.
      const close = cur ? `<button class="tx" data-close aria-label="Close tab">${icon('x')}</button>` : '';
      return `<div class="htab ${cur ? 'on' : ''} ${c ? '' : 'dead'}" role="tab" aria-selected="${cur}" tabindex="0" data-rid="${esc(tab.id)}" data-rn${run ? ' data-run' : ''}>${run ? clockIcon(run, c) : agentIcon(c)}<span class="tt" data-rename="tab:${esc(tab.id)}">${esc(titleOf(tab, c, i))}</span>${c && c.says ? `<span class="badge">${c.says}</span>` : ''}${close}</div>`;
    }).join('');
    list.scrollLeft = left;
    const cur = list.querySelector('.htab.on');
    if (cur) cur.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  // Hold the redraws while a save is out, then draw whatever the state says now.
  const save = (p) => { saving++; const end = () => { saving--; render(); }; p.then(end, end); return p; };

  function selectWhenThere() {
    if (!after || !AM.state.spaces.some((s) => s.convs.some((c) => c.address === after.conv))) return;
    const to = after; after = null;
    AM.select(to);
  }

  // ----- new tab -----
  const RUNS = [['shell', 'Shell', 'term'], ['claude', 'Claude', 'agent'], ['codex', 'Codex', 'codex'], ['agy', 'Antigravity', 'agy']];
  add.onclick = () => {
    const sp = AM.space();
    if (!sp) return;
    const m = document.createElement('div');
    m.className = 'tmenu'; m.setAttribute('role', 'menu');
    m.innerHTML = `<div class="grab"></div><div class="mh">New tab</div>${RUNS.map(([run, name, ic]) => `<button role="menuitem" data-run="${run}"><span class="aicon ${run}">${icon(ic)}</span>${name}</button>`).join('')}`;
    m.onclick = async (e) => {
      const b = e.target.closest('[data-run]');
      if (!b) return;
      AM.ui.closeOverlays();
      const run = b.dataset.run;
      const made = await AM.api('/api/tab/new', { space: sp.id, run }).catch(() => null);
      if (!made) return;
      // The state that carries the new terminal may be here already, or come next. A shell has no chat to show.
      after = { conv: made.terminal, mode: run === 'shell' ? 'term' : 'chat' };
      selectWhenThere();
    };
    popover(AM, m, add);
  };

  // ----- close -----
  function askClose(sp, tabId, anchor) {
    const d = document.createElement('div');
    d.className = 'tconfirm'; d.setAttribute('role', 'alertdialog');
    const last = sp.tabs.length < 2;
    const n = ((AM.state.schedules && AM.state.schedules.list) || []).filter((s) => s.space === sp.id).length;
    const paused = last && n ? ` This space has ${n} schedule${n > 1 ? 's' : ''}; they will pause.` : '';
    d.innerHTML = `<div class="grab"></div><p>${last ? 'Close the last tab? Its terminal ends and the space closes.' : 'Close this tab? Its terminal ends.'}${paused}</p><div class="tacts"><button class="tbtn" data-no>Cancel</button><button class="tbtn danger" data-yes>${last ? 'Close space' : 'Close tab'}</button></div>`;
    d.querySelector('[data-no]').onclick = AM.ui.closeOverlays;
    d.querySelector('[data-yes]').onclick = () => { AM.ui.closeOverlays(); closeTab(sp, tabId); };
    popover(AM, d, anchor);
    d.querySelector('[data-yes]').focus();
  }
  function closeTab(sp, tabId) {
    const i = sp.tabs.findIndex((t) => t.id === tabId), was = { ...AM.sel };
    // Move to the neighbour before the terminal dies: the nearest tab to the right that has one, else to the left.
    const live = (t) => convOf(sp, t.terminal);
    const next = sp.tabs.slice(i + 1).find(live) || sp.tabs.slice(0, i).reverse().find(live);
    if (next) AM.select({ conv: next.terminal });
    // The last tab takes the space with it: land on the neighbouring space.
    else {
      const all = AM.state.spaces, k = all.findIndex((s) => s.id === sp.id), other = all[k + 1] || all[k - 1];
      if (other) AM.select({ space: other.id });
    }
    AM.api('/api/tab/close', { space: sp.id, tab: tabId }).catch(() => AM.select({ conv: was.conv, mode: was.mode }));
  }

  list.addEventListener('click', (e) => {
    if (e.target.closest('.editing')) return;
    const h = e.target.closest('.htab'), sp = AM.space();
    if (!h || !sp) return;
    const tab = sp.tabs.find((t) => t.id === h.dataset.rid);
    if (!tab) return;
    if (e.target.closest('[data-close]')) return askClose(sp, tab.id, h);
    if (convOf(sp, tab.terminal)) AM.select({ conv: tab.terminal });
  });

  list.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.htab')) { e.preventDefault(); e.target.click(); } });

  // ----- rename and reorder -----
  AM.ui.rename.register('tab', {
    get(id) { const sp = AM.space(), i = sp ? sp.tabs.findIndex((t) => t.id === id) : -1; return i < 0 ? '' : (convOf(sp, sp.tabs[i].terminal) || {}).title || sp.tabs[i].name; },
    set: (id, name) => save(AM.api('/api/tab/rename', { space: AM.sel.space, tab: id, name })),
    to: 'to herdr',
  });
  AM.ui.reorder.register('tabs', {
    commit: (ids) => save(AM.api('/api/tab/order', { space: AM.sel.space, ids })),
    to: 'to herdr',
  });

  AM.on('state', () => { selectWhenThere(); render(); });
  AM.on('select', render);
  render();
}
