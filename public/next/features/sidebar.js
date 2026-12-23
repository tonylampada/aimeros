import { runOf, runDot } from '/assets/features/schedules.js';
// The sidebar: every space in its own theme with its tabs as small read-only icons, the current one open on
// the conversation families (a tab with children), the terminals
// that belong to no space, and the Menu button in the foot (features/menu.js). On the phone it is the drawer.
// Spaces rename and reorder, a conversation renames, and `+` in the head makes a space: all saved to herdr
// through the T3 routes. Rows carry data-rid / data-rename for the gesture engine.
import { popover } from '/assets/features/tabs.js';
import { mountFoot } from '/assets/features/menu.js';

export function mount(AM) {
  const { esc, icon, glyph, label, themeVars, themeOf } = AM.ui;
  const $ = (s) => document.querySelector(s);
  const tree = $('#tree'), loose = $('#loose'), side = $('#side');

  // aimeros keeps no status of its own: a space reads as blocked or working when herdr says one of its conversations is.
  const stateOf = (sp) => (sp.convs.some((c) => c.status === 'blocked') ? 'blocked' : sp.convs.some((c) => c.status === 'working') ? 'working' : 'idle');
  // Unseen (lib/unseen.js): what ended, or stopped to wait, while nobody had it open. A space shows the most urgent.
  const URGENT = ['error', 'blocked', 'done'];
  const unseenOf = (sp) => { const all = sp.convs.filter((c) => c.unseen).map((c) => c.unseen); return { n: all.length, kind: URGENT.find((k) => all.includes(k)) || null }; };
  const ring = (c) => (c.unseen ? ` data-unseen="${esc(c.unseen)}"` : '');
  // A space the user is not in says how many are new, in place of its status.
  const pill = (sp) => {
    const un = unseenOf(sp), st = stateOf(sp);
    if (un.n && sp.id !== AM.sel.space) return `<span class="stl new" data-unseen="${un.kind}">${un.n} new</span>`;
    return st === 'idle' ? '' : `<span class="stl ${st}">${st}</span>`;
  };
  const tile = (sp) => { const un = unseenOf(sp); return `<span class="stile"><span class="sg">${esc(glyph(sp.name))}</span><i class="sd ${stateOf(sp)}"></i>${un.n ? `<i class="un" data-unseen="${un.kind}"></i>` : ''}</span>`; };
  const spaceRow = (sp) => `<div class="sprow ${stateOf(sp)} ${sp.id === AM.sel.space ? 'cur' : ''}" role="button" tabindex="0" data-space="${esc(sp.id)}" title="${esc(label(sp.name) || 'Untitled')}" data-rn style="${themeVars(themeOf(sp))}">${tile(sp)}<div class="grow"><div class="at" data-rename="space:${esc(sp.id)}">${esc(label(sp.name) || 'Untitled')}</div>${minis(sp)}</div>${pill(sp)}</div>`;

  const kind = (c) => (c.agent === 'claude-code' ? 'claude' : c.agent === 'codex' ? 'codex' : c.agent === 'antigravity' ? 'agy' : 'shell');
  const agentIcon = (c) => `<span class="aicon ${kind(c)}"${ring(c)}>${icon(c.agent === 'codex' ? 'codex' : c.agent === 'antigravity' ? 'agy' : c.agent ? 'agent' : 'term')}<span class="sd ${esc(c.status || '')}"></span></span>`;
  const right = (c) => (c.says ? `<span class="badge">${c.says}</span>` : '')
    + (c.status === 'working' ? '<span class="pulse"><i></i><i></i><i></i></span>' : c.status === 'blocked' ? '<span class="stl blocked">blocked</span>' : c.status === 'error' ? '<span class="stl error">error</span>' : '');
  const convRow = (c) => `<div class="crow ${c.depth ? '' : 'root'} ${c.address === AM.sel.conv ? 'sel' : ''}" role="button" tabindex="0" data-conv="${esc(c.address)}" data-depth="${c.depth}" data-rn style="--d:${c.depth}">${agentIcon(c)}<span class="ct" data-rename="conv:${esc(c.address)}">${esc(c.title)}</span><span class="cr">${right(c)}</span></div>`;
  // The space's tabs at a glance, read only: what runs, and a dot only when it wants attention. The tab
  // strip is where you pick them, so the tree below keeps only conversations that spawned children.
  const LOUD = ['working', 'blocked', 'error'];
  const NEW = { done: 'finished, not seen yet', blocked: 'blocked, not seen yet', error: 'error, not seen yet' };
  const tip = (c) => esc(c.title) + (c.unseen ? ` · ${NEW[c.unseen]}` : LOUD.includes(c.status) ? ` · ${c.status}` : '');
  const mini = (c) => { const run = runOf(AM.state, c.address); return run ? `<span class="aicon mini clock ${c.address === AM.sel.conv ? 'on' : ''}"${ring(c)} title="${tip(c)}">${icon('clock')}<span class="sd ${runDot(run.run, c)}"></span></span>` : agentMini(c); };
  const agentMini = (c) => `<span class="aicon mini ${kind(c)} ${c.address === AM.sel.conv ? 'on' : ''}"${ring(c)} title="${tip(c)}">${icon(c.agent === 'codex' ? 'codex' : c.agent === 'antigravity' ? 'agy' : c.agent ? 'agent' : 'term')}${LOUD.includes(c.status) ? `<span class="sd ${c.status}"></span>` : ''}</span>`;
  function minis(sp) { const roots = sp.convs.filter((c) => !c.depth); return roots.length ? `<div class="minis">${roots.map(mini).join('')}</div>` : ''; }
  // Only the families: a tab with children, and its descendants. A lone tab is already in the strip.
  function families(convs) {
    const out = []; let fam = [];
    const flush = () => { if (fam.length > 1) out.push(...fam); fam = []; };
    for (const c of convs) { if (!c.depth) flush(); fam.push(c); }
    flush();
    return out;
  }

  let saving = 0;   // requests out: the sidebar keeps what the gesture left on screen until they settle
  let after = null; // a space to select once a state carries it
  function render() {
    const st = AM.state;
    if (!st || saving || AM.ui.busy(side)) return;
    const top = side.querySelector('.sidescroll').scrollTop;
    tree.dataset.reorder = 'spaces';
    tree.innerHTML = st.spaces.map((sp) => {
      const cur = sp.id === AM.sel.space;
      const fam = cur ? families(sp.convs) : [];
      const kids = fam.length ? `<div class="kids" data-nodrag>${fam.map(convRow).join('')}</div>` : '';
      return `<div class="spblk ${cur ? 'cur' : ''}" data-rid="${esc(sp.id)}">${spaceRow(sp)}${kids}</div>`;
    }).join('') || '<div class="none">No spaces in herdr yet</div>';
    loose.innerHTML = st.loose.length ? `<div class="sec">Other terminals</div><div class="kids flat">${st.loose.map(convRow).join('')}</div>` : '';
    side.querySelector('.sidescroll').scrollTop = top;
  }

  // The foot is built once, so nothing in it is redrawn under a click: the Menu button, with the usage limits
  // and the failed-schedules badge, opening on Schedules and Settings (features/menu.js).
  mountFoot(AM, $('#sidefoot'), () => drawer(false));

  // ----- the drawer (phone) -----
  const drawer = (open) => document.body.classList.toggle('drawer', open);
  $('#hamb').onclick = () => drawer(true);
  $('#sscrim').onclick = $('#dclose').onclick = () => drawer(false);
  // A pick closes the drawer and lands on the chat, whichever of the two the phone was showing.
  const picked = () => { drawer(false); if (AM.ui.isPhone()) AM.phone('chat'); };

  side.addEventListener('click', (e) => {
    if (e.target.closest('.editing')) return;
    const cv = e.target.closest('[data-conv]');
    if (cv) { AM.select({ conv: cv.dataset.conv }); return picked(); }
    const sp = e.target.closest('[data-space]');
    if (sp) { AM.select({ space: sp.dataset.space }); return picked(); }
  });

  // ----- rename and reorder -----
  // Hold the redraws while a save is out, then draw whatever the state says now.
  const save = (p) => { saving++; const end = () => { saving--; render(); }; p.then(end, end); return p; };
  const convs = () => AM.state.spaces.flatMap((s) => s.convs).concat(AM.state.loose);
  AM.ui.rename.register('space', {
    get: (id) => (AM.state.spaces.find((s) => s.id === id) || {}).name || '', // the whole name, its emoji included
    set: (id, name) => save(AM.api('/api/space/rename', { space: id, name })),
    to: 'to herdr',
  });
  AM.ui.reorder.register('spaces', {
    commit: (ids) => save(AM.api('/api/space/order', { ids })),
    to: 'to herdr',
  });
  // A tab's own terminal is renamed as the tab, a child gets a label on its terminal: the server tells them apart.
  AM.ui.rename.register('conv', {
    get: (address) => (convs().find((c) => c.address === address) || {}).title || '',
    set: (address, title) => save(AM.api('/api/conv/rename', { terminal: address, title })),
    to: 'to herdr',
  });

  // ----- new space -----
  const tools = $('#sidetools');
  tools.innerHTML = `<button class="ib sm" id="space-add" aria-label="New space">${icon('plus')}</button><button class="ib sm" id="side-fold" aria-label="Collapse the sidebar">${icon('left')}</button>`;
  // ----- the fold (desk): the sidebar shrinks to a rail of space tiles. Per browser, like the split. -----
  const FOLD = 'aimeros.sidefold';
  const fold = (on) => {
    document.body.classList.toggle('sidefold', on);
    $('#side-fold').setAttribute('aria-label', on ? 'Expand the sidebar' : 'Collapse the sidebar');
    try { localStorage.setItem(FOLD, on ? '1' : ''); } catch {}
    window.dispatchEvent(new Event('resize')); // the terminal refits to the room it gained
  };
  let folded = false;
  try { folded = localStorage.getItem(FOLD) === '1'; } catch {}
  fold(folded);
  $('#side-fold').onclick = () => fold(!document.body.classList.contains('sidefold'));
  function selectWhenThere() {
    if (!after || !AM.state.spaces.some((s) => s.id === after)) return;
    const id = after; after = null;
    AM.select({ space: id });
    picked();
  }
  $('#space-add').onclick = () => {
    const f = document.createElement('form');
    f.className = 'tform'; f.autocomplete = 'off';
    f.innerHTML = `<div class="grab"></div><div class="mh">New space</div>
      <label class="tfield"><span>Name</span><input name="name" placeholder="e.g. 📦 Export" maxlength="80" enterkeyhint="next"></label>
      <label class="tfield"><span>Folder</span><input name="folder" placeholder="~/repos/…" autocapitalize="off" spellcheck="false" enterkeyhint="go"></label>
      <div class="tacts"><button type="button" class="tbtn" data-no>Cancel</button><button class="tbtn primary">Create</button></div>`;
    const name = f.querySelector('[name=name]'), folder = f.querySelector('[name=folder]');
    folder.value = (AM.space() || {}).folder || '';
    f.querySelector('[data-no]').onclick = AM.ui.closeOverlays;
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (!name.value.trim()) return name.focus();
      const go = f.querySelector('.primary');
      go.disabled = true;
      // A refusal (a folder that is not there) is toasted by AM.api, and the sheet stays for another try.
      const made = await AM.api('/api/space/new', { name: name.value, folder: folder.value }).catch(() => null);
      go.disabled = false;
      if (!made) return;
      AM.ui.closeOverlays();
      after = made.id;
      selectWhenThere();
    };
    popover(AM, f, $('#space-add'));
    name.focus();
  };

  AM.on('state', () => { selectWhenThere(); render(); });
  AM.on('select', render);
  render();
}
