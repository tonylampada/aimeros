// The sidebar's foot (docs/internals.md, "Details: the foot menu"): one Menu button carrying the usage limits as
// tiny bars (per agent: 5 hours on top, the week below) and the failed-schedules badge. It opens a menu upward:
// the limits in full, then Schedules, Usage by space (with a 14-day sparkline) and Settings. Esc or a press outside closes it.
// The limits come from GET /api/usage and the live `usage` message (lib/usage.js).

const AGENTS = [['claude', 'Claude', 'agent'], ['codex', 'Codex', 'codex']];
const WINDOWS = [['five', '5 h'], ['week', 'Week']];
// green under 80%, amber from 80, red from 95
export const level = (pct) => (pct >= 95 ? 'bad' : pct >= 80 ? 'warn' : 'ok');
const pad = (n) => String(n).padStart(2, '0');
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// "in 1h12", "in 3d 4h", "in 8 min"
export function until(ms) {
  const m = Math.max(1, Math.round(ms / 60e3)), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d ? `in ${d}d ${h % 24}h` : h ? `in ${h}h${pad(m % 60)}` : `in ${m} min`;
}
// "resets 14:30 (in 1h12)"; with the weekday when that is not within a day
export function resetsText(resets, now) {
  if (!resets || resets <= now) return '';
  const d = new Date(resets), hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `resets ${resets - now < 86400e3 ? hm : `${DAYS[d.getDay()]} ${hm}`} (${until(resets - now)})`;
}
export function ago(at, now) {
  const m = Math.floor((now - at) / 60e3), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return m < 1 ? 'updated just now' : h < 1 ? `updated ${m} min ago` : d < 1 ? `updated ${h} h ago` : `updated ${d} d ago`;
}

// `done()` runs when an item is picked: the sidebar closes its drawer.
export function mountFoot(AM, foot, done = () => {}) {
  const { esc, icon } = AM.ui;
  foot.innerHTML = `<div id="sidemenu" role="menu" hidden><div class="usage"></div><div class="msep"></div>`
    + `<button id="sched-btn" role="menuitem">${icon('clock')}Schedules<span class="badge bad" hidden></span></button>`
    + `<button id="spend-btn" role="menuitem">${icon('chart')}Usage by space<span class="uspark" aria-hidden="true"></span></button>`
    + `<button id="settings-btn" role="menuitem">${icon('sliders')}Settings</button></div>`
    + `<button id="menu-btn" aria-haspopup="menu" aria-expanded="false" title="Menu">${icon('menu')}<span class="ml">Menu</span><span class="umini"></span><span class="badge bad" hidden></span></button>`;
  const $ = (s) => foot.querySelector(s);
  const menu = $('#sidemenu'), btn = $('#menu-btn'), mini = $('.umini'), detail = $('.usage');

  let usage = null;
  // A window past its reset says nothing any more; the server drops it too, at its next reading.
  const win = (a, w, now) => (a && a[w] && !(a[w].resets && a[w].resets <= now) ? a[w] : null);
  const fill = (w) => `<b class="${level(w.pct)}" style="width:${Math.max(0, Math.min(100, w.pct))}%"></b>`;
  const pct = (w) => `${Math.floor(w.pct)}%`;

  function render() {
    const now = Date.now();
    const rows = AGENTS.map(([key, name, ic]) => ({ key, name, ic, a: usage && usage[key], wins: WINDOWS.map(([w, label]) => ({ w, label, v: win(usage && usage[key], w, now) })) }))
      .filter((r) => r.wins.some((x) => x.v));
    // A window with nothing to show keeps its place empty, so the top bar is always the 5 hours.
    mini.innerHTML = rows.map((r) => `<span class="uag ${r.key}" data-agent="${r.key}" title="${esc(`${r.name} · ${r.wins.filter((x) => x.v).map((x) => `${x.label} ${pct(x.v)}`).join(' · ')}`)}">${icon(r.ic)}<span class="ubars">`
      + r.wins.map((x) => `<span class="ubar${x.v ? '' : ' none'}" data-win="${x.w}">${x.v ? fill(x.v) : ''}</span>`).join('') + '</span></span>').join('');
    detail.innerHTML = rows.map((r) => `<div class="uh" data-agent="${r.key}"><span class="aicon ${r.key}">${icon(r.ic)}</span>${r.name}<small>${esc(ago(r.a.at, now))}</small></div>`
      + r.wins.filter((x) => x.v).map((x) => `<div class="uln" data-agent="${r.key}" data-win="${x.w}"><span class="ul">${x.label}</span><span class="ubig">${fill(x.v)}</span><span class="up">${pct(x.v)}</span><span class="ur">${esc(resetsText(x.v.resets, now))}</span></div>`).join('')).join('');
    detail.hidden = $('.msep').hidden = !rows.length;
  }
  const take = (r) => { if (r && r.usage) { usage = r.usage; render(); } };
  // The server pushes every change, in order. An answer that was asked for before a push and lands after it
  // has nothing newer than the push, and may be older: it is dropped, or the figures would go back.
  let pushes = 0;
  const load = (fresh) => { const was = pushes; return AM.get('/api/usage' + (fresh ? '?fresh=1' : '')).then((r) => { if (was === pushes) take(r); }).catch(() => {}); };

  // Failed runs nobody has looked at yet (lib/runner.js).
  function badge() {
    const n = (AM.state && AM.state.schedules && AM.state.schedules.failures) || 0;
    for (const b of foot.querySelectorAll('.badge')) { b.hidden = !n; b.textContent = n || ''; }
    btn.title = n ? `Menu · ${n} schedule${n > 1 ? 's' : ''} failed` : 'Menu';
  }

  let tick = null;
  function open(on) {
    if (on === !menu.hidden) return;
    menu.hidden = !on;
    btn.classList.toggle('open', on);
    btn.setAttribute('aria-expanded', String(on));
    clearInterval(tick);
    if (on) { render(); load(true); loadSpark(); tick = setInterval(render, 30000); }
  }
  btn.onclick = () => open(menu.hidden);
  $('#sched-btn').onclick = () => { open(false); done(); AM.emit('schedules.open'); };
  $('#spend-btn').onclick = () => { open(false); done(); AM.emit('spend.open'); };
  // The item's sparkline: what the last 14 days cost, from GET /api/usage/spaces (features/spend.js).
  const spark = (r) => {
    const by = r && r.total && r.total.byDay;
    const max = by ? Math.max(...by) : 0;
    $('#spend-btn .uspark').innerHTML = max > 0 ? by.map((v) => `<i style="height:${Math.max(1, (v / max) * 16)}px"></i>`).join('') : '';
  };
  const loadSpark = () => AM.get('/api/usage/spaces?days=14').then(spark).catch(() => {});
  $('#settings-btn').onclick = () => { open(false); done(); AM.emit('settings.open'); };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') open(false); });
  document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !foot.contains(e.target)) open(false); }, true);

  AM.on('state', badge);
  AM.on('live', (m) => { if (m.type === 'usage') { pushes++; take(m); } });
  AM.on('conn', (up) => { if (up) load(); });
  // The bars carry no clock, but a window that reset has to go.
  setInterval(() => { if (menu.hidden) render(); }, 60000);
  render(); badge(); load();
}
