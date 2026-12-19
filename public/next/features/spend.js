// Usage by space (docs/internals.md, "Usage by space"): the sheet the foot menu opens. All spaces: the total at
// API list price with its Claude/Codex split, a bar per day stacked by space in each space's own colour (tap one
// for that day), and the spaces ranked. One space: its bars, its tokens by kind, its conversations ranked with
// workers under their lead. Everything comes from GET /api/usage/spaces (lib/routes/spend.js).
import { THEMES } from '/assets/themes.js';

// For spaces that have no theme of their own, or share one with a space already drawn.
const SPARE = ['#f3a14a', '#8b9bff', '#d58bd9', '#4ade80', '#5ab4f0', '#f87171', '#fbbf24', '#5fd4e0', '#c49bff', '#a3be8c', '#ff79c6', '#e0af68'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const NONE = '_none';

export const money = (v) => (v >= 100 ? `$${Math.round(v).toLocaleString('en-US')}` : v >= 0.005 || !v ? `$${(v || 0).toFixed(2)}` : '<$0.01');
export function tokens(n) {
  const u = [[1e9, 'B'], [1e6, 'M'], [1e3, 'k']].find(([d]) => n >= d);
  if (!u) return String(Math.round(n));
  const v = n / u[0];
  return `${v >= 100 ? Math.round(v) : v >= 10 ? v.toFixed(0) : v.toFixed(1).replace(/\.0$/, '')}${u[1]}`;
}
// "claude-opus-5-5" → "Opus 5.5"; anything else as it is.
export function prettyModel(id) {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(id || '');
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] && m[3].length < 3 ? `.${m[3]}` : ''}` : id || '';
}
const dateOf = (d) => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd); };
const dayLabel = (d, n) => { const x = dateOf(d); return n <= 7 ? WD[x.getDay()] : `${MON[x.getMonth()]} ${x.getDate()}`; };
const longDay = (d) => { const x = dateOf(d); return `${WD[x.getDay()]} ${MON[x.getMonth()]} ${x.getDate()}`; };

// A colour per space: its theme's accent, else a spare one; never two spaces in one colour. Unassigned is grey.
export function colours(spaces) {
  const used = new Set(), out = {};
  let spare = 0;
  for (const s of spaces) {
    if (s.id === NONE) { out[s.id] = 'var(--fg-3)'; continue; }
    let c = s.theme && THEMES[s.theme] && THEMES[s.theme].acc;
    while (!c || used.has(c)) { c = SPARE[spare % SPARE.length]; spare++; if (spare > SPARE.length * 2) break; }
    used.add(c); out[s.id] = c;
  }
  return out;
}

export function mount(AM) {
  const { esc, icon, glyph, label } = AM.ui;
  let el = null, view = { days: 14, space: null, day: null }, data = null, colour = {}, retry = null, gen = 0;

  async function load() {
    const my = ++gen;
    clearTimeout(retry);
    const q = `/api/usage/spaces?days=${view.days}${view.space ? `&space=${encodeURIComponent(view.space)}` : ''}`;
    let r;
    try { r = await AM.get(q); } catch { r = { error: true }; }
    if (my !== gen || !el || !el.isConnected) return;
    data = r;
    if (r.indexing) retry = setTimeout(load, 2000);
    if (r.spaces) colour = colours(r.spaces);
    render();
  }

  const seg = () => `<div class="useg" role="tablist">${[7, 14, 30].map((d) => `<button role="tab" data-days="${d}" class="${view.days === d ? 'on' : ''}" aria-selected="${view.days === d}">${d}d</button>`).join('')}</div>`;
  const ticks = (days) => days.map((d, i) => { const n = days.length, every = n <= 7 ? 1 : n <= 14 ? 2 : 5; return `<span>${(n - 1 - i) % every ? '' : esc(dayLabel(d, n))}</span>`; }).join('');
  function grid(max) {
    // Two dashed lines at round figures, so a bar's height reads as money.
    const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((s) => s * 3 >= max) || Math.ceil(max / 3);
    return [step, step * 2].filter((v) => v < max).map((v) => `<div class="ugrid" style="bottom:${(v / max) * 100}%"><span>$${v}</span></div>`).join('');
  }
  // All spaces: one bar per day, a segment per space, the biggest at the bottom.
  function bars(d) {
    const tot = d.total.byDay, max = Math.max(...tot, 0.01);
    const cols = d.days.map((day, i) => {
      const segs = d.spaces.map((s) => [s, s.byDay[i]]).filter(([, v]) => v > 0)
        .map(([s, v]) => `<i style="height:${(v / max) * 100}%;background:${colour[s.id]}"></i>`).join('');
      return `<button class="ubarc ${view.day === day ? 'sel' : ''}" data-day="${day}" aria-label="${esc(`${longDay(day)} ${money(tot[i])}`)}"><span class="ustack" style="height:${(tot[i] / max) * 100}%">${segs}</span></button>`;
    }).join('');
    return `<div class="uchart"><div class="ucols">${grid(max)}${cols}${tip(d)}</div><div class="udays">${ticks(d.days)}</div></div>`;
  }
  function tip(d) {
    const i = view.day ? d.days.indexOf(view.day) : -1;
    if (i < 0) return '';
    const rows = d.spaces.map((s) => [s, s.byDay[i]]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    return `<div class="utip" data-day-tip><b>${esc(longDay(view.day))} · ${money(d.total.byDay[i])}</b>${rows.slice(0, 6).map(([s, v]) => `<div><span style="color:${colour[s.id]}">●</span> ${esc(label(s.name) || s.name)} <em>${money(v)}</em></div>`).join('')}${rows.length > 6 ? `<div class="umore">+${rows.length - 6} more</div>` : ''}${rows.length ? '' : '<div class="umore">Nothing that day</div>'}</div>`;
  }
  const split = (o) => `<div class="usplit"><span><i style="background:var(--claude)"></i>Claude ${money(o.claude)}</span><span><i style="background:var(--codex)"></i>Codex ${money(o.codex)}</span><span class="ut">${tokens(o.tokens)} tokens</span></div>`
    + (o.unpriced ? `<div class="unote">${tokens(o.unpriced)} tokens from models with no known price are not in the total.</div>` : '');
  const tile = (s) => `<span class="utile ${s.id === NONE ? 'none' : ''}" style="border-color:${colour[s.id] || 'var(--fg-3)'}">${s.id === NONE ? '?' : esc(glyph(s.name))}</span>`;
  function spaceRow(s, best, all) {
    const share = all ? Math.round((s.usd / all) * 100) : 0;
    const cl = s.usd ? (s.claude / s.usd) * 100 : 0;
    return `<button class="urow ${s.id === NONE ? 'none' : ''}" data-space="${esc(s.id)}">${tile(s)}<span class="unm">${esc(label(s.name) || s.name)}${s.closed ? '<small>closed</small>' : ''}</span><span class="uamt">${s.usd || !s.unpriced ? money(s.usd) : tokens(s.tokens)}</span>`
      + `<span class="utrack" style="width:${best ? Math.max(2, (s.usd / best) * 100) : 0}%"><i style="width:${cl}%;background:var(--claude)"></i><i style="flex:1;background:var(--codex)"></i></span><span class="upct">${share}%</span></button>`;
  }
  function allView(d) {
    const best = Math.max(0, ...d.spaces.map((s) => s.usd));
    return `${seg()}<div class="utot"><span class="uv">${money(d.total.usd)}</span><span class="ul">API-price equivalent · ${view.days} days</span></div>${split(d.total)}
      ${d.total.tokens ? bars(d) : ''}
      <div class="uh2"><span>Spaces</span><span>share</span></div>
      <div class="ulist">${d.spaces.length ? d.spaces.map((s) => spaceRow(s, best, d.total.usd)).join('') : '<div class="unone">No Claude or Codex use in these days.</div>'}</div>
      <div class="ufoot">Cost is an estimate at API list prices; on a subscription it shows weight, not a bill.</div>`;
  }

  // One space.
  function convRow(c, kid) {
    const kind = c.agent === 'codex' ? 'codex' : 'claude';
    const title = c.title || (c.cwd ? c.cwd.split('/').pop() : '') || 'Conversation';
    const bits = [prettyModel(c.model), kid ? 'worker' : c.requests ? `${c.requests} request${c.requests === 1 ? '' : 's'}` : '', c.ended ? 'ended' : ''].filter(Boolean);
    const amt = c.usd || !c.unpriced ? money(c.usd) : `${tokens(c.tokens)} tok`;
    return `<div class="uconv ${kid ? 'kid' : ''}"><span class="aicon ${kind}">${icon(kind === 'codex' ? 'codex' : 'agent')}</span><span class="ct">${kid ? '↳ ' : ''}${esc(title)}</span><span class="ca">${amt}</span><span class="cs">${esc(bits.join(' · '))}</span></div>`;
  }
  const KIDS = 4;
  function convTree(c) {
    const kids = c.kids || [];
    const rest = kids.slice(KIDS);
    const restUsd = rest.reduce(function sum(a, k) { return a + k.usd + (k.kids || []).reduce(sum, 0); }, 0);
    return convRow(c, false) + kids.slice(0, KIDS).map((k) => convRow(k, true)).join('')
      + (rest.length ? `<div class="uconv kid more"><span class="aicon"></span><span class="ct">↳ ${rest.length} more worker${rest.length > 1 ? 's' : ''}</span><span class="ca">${money(restUsd)}</span><span class="cs">${rest.every((k) => k.ended) ? 'ended' : ''}</span></div>` : '');
  }
  function spaceView(d) {
    const s = d.space, c = colour[s.id] || (s.theme && THEMES[s.theme] && THEMES[s.theme].acc) || 'var(--acc)';
    const max = Math.max(...d.byDay, 0.01);
    const cols = d.days.map((day, i) => `<span class="ubarc" title="${esc(`${longDay(day)} ${money(d.byDay[i])}`)}"><span class="ustack" style="height:${(d.byDay[i] / max) * 100}%"><i style="height:100%;background:${c}"></i></span></span>`).join('');
    const t = d.tokens;
    return `${seg()}<div class="utot"><span class="uv">${money(s.usd)}</span><span class="ul">${view.days} days</span></div>${split(s)}
      <div class="uchart small"><div class="ucols">${grid(max)}${cols}</div><div class="udays">${ticks(d.days)}</div></div>
      <div class="utok"><div><b>${tokens(t.in)}</b><span>input</span></div><div><b>${tokens(t.out)}</b><span>output</span></div><div><b>${tokens(t.w)}</b><span>cache write</span></div><div><b>${tokens(t.r)}</b><span>cache read</span></div></div>
      <div class="uh2"><span>Conversations</span><span>${view.days}d</span></div>
      <div class="uconvs">${d.convs.length ? d.convs.map(convTree).join('') : '<div class="unone">Nothing in these days.</div>'}</div>
      <div class="ufoot">Workers count in their lead's space. Cost is an estimate at API list prices; on a subscription it shows weight, not a bill.</div>`;
  }

  function render() {
    if (!el || !el.isConnected) return;
    const sp = view.space && data && data.space;
    const head = view.space
      ? `<button class="ib sm uback" data-back aria-label="All spaces">${icon('left')}</button><span class="grow">${sp ? `${sp.id === NONE ? '' : esc(glyph(sp.name)) + ' '}${esc(label(sp.name) || sp.name)}` : ''}</span>`
      : '<span class="grow">Usage by space</span>';
    const body = !data ? '<div class="unone">Loading…</div>'
      : data.indexing ? '<div class="unone">Indexing transcripts… the first time reads every Claude and Codex transcript of the last month.</div>'
        : data.error ? '<div class="unone">Could not load the usage.</div>'
          : view.space ? (data.space ? spaceView(data) : '<div class="unone">Loading…</div>') : allView(data);
    const top = el.querySelector('.mb') ? el.querySelector('.mb').scrollTop : 0;
    el.innerHTML = `<div class="grab"></div><div class="mh">${head}<button class="ib sm" data-dismiss aria-label="Close">${icon('x')}</button></div><div class="mb">${body}</div>`;
    el.querySelector('.mb').scrollTop = top;
  }

  function onClick(e) {
    if (e.target.closest('[data-dismiss]')) return AM.ui.closeOverlays();
    const days = e.target.closest('[data-days]');
    if (days) { view.days = +days.dataset.days; view.day = null; data = view.space ? { ...data, space: null } : data; return load(); }
    if (e.target.closest('[data-back]')) { view.space = null; data = null; render(); return load(); }
    const day = e.target.closest('[data-day]');
    if (day) { view.day = view.day === day.dataset.day ? null : day.dataset.day; return render(); }
    if (e.target.closest('[data-day-tip]')) { view.day = null; return render(); }
    const row = e.target.closest('[data-space]');
    if (row) { view.space = row.dataset.space; view.day = null; data = null; render(); return load(); }
  }

  AM.on('spend.open', () => {
    el = document.createElement('div');
    el.id = 'spend'; el.className = 'msheet dyn';
    el.onclick = onClick;
    AM.ui.sheet(el, { clear: true });
    view = { days: view.days, space: null, day: null };
    data = null;
    render();
    load();
  });
}
