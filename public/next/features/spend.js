// Usage by space (docs/internals.md, "Usage by space"): the sheet the foot menu opens. All spaces: the total at
// API list price with its Claude/Codex split and what schedules took, a bar per day stacked by space in each
// space's own colour, its schedules' share lighter (tap one for that day), and the spaces ranked. One space: its
// bars, its tokens by kind, its conversations (one per terminal, workers under their lead), its schedules with
// their runs, and what no terminal explains; each list shows its top rows and folds the rest into "N more".
// Everything comes from GET /api/usage/spaces (lib/routes/spend.js).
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
  let el = null, view = { days: 14, space: null, day: null, open: new Set() }, data = null, colour = {}, retry = null, gen = 0;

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
      const segs = d.spaces.filter((s) => s.byDay[i] > 0).map((s) => seg2(s.byDay[i], (s.schedByDay || [])[i] || 0, tot[i], colour[s.id])).join('');
      return `<button class="ubarc ${view.day === day ? 'sel' : ''}" data-day="${day}" aria-label="${esc(`${longDay(day)} ${money(tot[i])}`)}"><span class="ustack" style="height:${(tot[i] / max) * 100}%">${segs}</span></button>`;
    }).join('');
    return `<div class="uchart"><div class="ucols">${grid(max)}${cols}${tip(d)}</div><div class="udays">${ticks(d.days)}</div></div>`;
  }
  // A space's part of a bar: its conversations, then its schedules lighter on top. Heights are shares of `of`.
  const seg2 = (v, sch, of, c) => `<i style="height:${((v - sch) / of) * 100}%;background:${c}"></i>${sch > 0 ? `<i class="sch" style="height:${(sch / of) * 100}%;background:${c}"></i>` : ''}`;
  function tip(d) {
    const i = view.day ? d.days.indexOf(view.day) : -1;
    if (i < 0) return '';
    const rows = d.spaces.map((s) => [s, s.byDay[i]]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    return `<div class="utip" data-day-tip><b>${esc(longDay(view.day))} · ${money(d.total.byDay[i])}</b>${rows.slice(0, 6).map(([s, v]) => `<div><span style="color:${colour[s.id]}">●</span> ${esc(label(s.name) || s.name)} <em>${money(v)}</em></div>`).join('')}${rows.length > 6 ? `<div class="umore">+${rows.length - 6} more</div>` : ''}${rows.length ? '' : '<div class="umore">Nothing that day</div>'}</div>`;
  }
  const split = (o) => `<div class="usplit"><span><i style="background:var(--claude)"></i>Claude ${money(o.claude)}</span><span><i style="background:var(--codex)"></i>Codex ${money(o.codex)}</span><span class="ut">${tokens(o.tokens)} tokens</span></div>`
    + (o.sched > 0 ? `<div class="usplit usch"><span><i class="sch"></i>Schedules ${money(o.sched)}</span><span><i class="cv"></i>Conversations ${money(o.usd - o.sched)}</span></div>` : '')
    + (o.unpriced ? `<div class="unote">${tokens(o.unpriced)} tokens from models with no known price are not in the total.</div>` : '');
  const tile = (s) => `<span class="utile ${s.id === NONE ? 'none' : ''}" style="border-color:${colour[s.id] || 'var(--fg-3)'}">${s.id === NONE ? '?' : esc(glyph(s.name))}</span>`;
  function spaceRow(s, best, all) {
    const share = all ? Math.round((s.usd / all) * 100) : 0;
    const cl = s.usd ? (s.claude / s.usd) * 100 : 0;
    return `<button class="urow ${s.id === NONE ? 'none' : ''}" data-space="${esc(s.id)}">${tile(s)}<span class="unm">${esc(label(s.name) || s.name)}${s.closed ? '<small>closed</small>' : ''}${s.sched > 0 ? `<small class="usc">${money(s.sched)} schedules</small>` : ''}</span><span class="uamt">${s.usd || !s.unpriced ? money(s.usd) : tokens(s.tokens)}</span>`
      + `<span class="utrack" style="width:${best ? Math.max(2, (s.usd / best) * 100) : 0}%"><i style="width:${cl}%;background:var(--claude)"></i><i style="flex:1;background:var(--codex)"></i></span><span class="upct">${share}%</span></button>`;
  }
  function allView(d) {
    const best = Math.max(0, ...d.spaces.map((s) => s.usd));
    return `${seg()}<div class="utot"><span class="uv">${money(d.total.usd)}</span><span class="ul">API-price equivalent · ${view.days} days${d.total.sched > 0 ? ` · ${money(d.total.sched)} schedules` : ''}</span></div>${split(d.total)}
      ${d.total.tokens ? bars(d) : ''}
      <div class="uh2"><span>Spaces</span><span>share</span></div>
      <div class="ulist">${d.spaces.length ? d.spaces.map((s) => spaceRow(s, best, d.total.usd)).join('') : '<div class="unone">No Claude or Codex use in these days.</div>'}</div>
      <div class="ufoot">Cost is an estimate at API list prices; on a subscription it shows weight, not a bill.</div>`;
  }

  // One space. Each list shows its first TOP rows; the rest is one "N more · $X" row that opens them all.
  const TOP = 6, KIDS = 4;
  const amt = (c) => (c.usd || !c.unpriced ? money(c.usd) : `${tokens(c.tokens)} tok`);
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const sumUsd = (xs) => xs.reduce(function add(a, k) { return a + k.usd + (k.kids || []).reduce(add, 0); }, 0);
  const chev = (key) => `<span class="uchev">${view.open.has(key) ? '▾' : '▸'}</span>`;
  function capped(rows, key, draw, n = TOP) {
    if (rows.length <= n + 1 || view.open.has(`more:${key}`)) return rows.map(draw).join('');
    const rest = rows.slice(n);
    return rows.slice(0, n).map(draw).join('')
      + `<button class="uconv more" data-open="more:${esc(key)}"><span class="aicon"></span><span class="ct">${rest.length} more</span><span class="ca">${money(sumUsd(rest))}</span><span class="cs">tap to show</span></button>`;
  }
  // A conversation: one terminal, all its transcripts. Its parts (sessions, claude -p it ran) open under it.
  function convRow(c, kid) {
    const kind = c.agent === 'codex' ? 'codex' : 'claude';
    const title = c.title || (c.cwd ? c.cwd.split('/').pop() : '') || 'Conversation';
    const n = (c.sessions || 0) + (c.headless || 0);
    const bits = [prettyModel(c.model), kid ? 'worker' : '', c.sessions > 1 ? plural(c.sessions, 'session') : '', c.headless ? `${c.headless} claude -p` : '',
      !c.sessions && !c.headless || n === 1 ? (c.requests ? plural(c.requests, 'request') : '') : '', c.ended ? 'ended' : ''].filter(Boolean);
    const can = c.parts && c.parts.length > 1;
    const tag = can ? 'button' : 'div';
    return `<${tag} class="uconv ${kid ? 'kid' : ''}"${can ? ` data-open="${esc(c.key)}"` : ''}><span class="aicon ${kind}">${icon(kind === 'codex' ? 'codex' : 'agent')}</span><span class="ct">${kid ? '↳ ' : ''}${esc(title)}${n > 1 ? `<small> · ${plural(n, 'session')}</small>` : ''}</span><span class="ca">${amt(c)}${can ? chev(c.key) : ''}</span><span class="cs">${esc(bits.join(' · '))}</span></${tag}>`
      + (can && view.open.has(c.key) ? `<div class="uparts">${capped(c.parts, c.key, partRow)}</div>` : '');
  }
  // A group of transcripts asked the same thing (dates aside), or one session.
  const partRow = (p) => `<div class="uconv part"><span class="aicon"></span><span class="ct">${esc(p.title || 'Session with no prompt')}</span><span class="ca">${amt(p)}</span><span class="cs">${esc([p.n > 1 ? `×${p.n}` : '', p.headless ? 'claude -p' : 'session'].filter(Boolean).join(' · '))}</span></div>`;
  function convTree(c) {
    const kids = c.kids || [];
    const rest = kids.slice(KIDS);
    return convRow(c, false) + kids.slice(0, KIDS).map((k) => convRow(k, true)).join('')
      + (rest.length ? `<div class="uconv kid more"><span class="aicon"></span><span class="ct">↳ ${rest.length} more worker${rest.length > 1 ? 's' : ''}</span><span class="ca">${money(sumUsd(rest))}</span><span class="cs">${rest.every((k) => k.ended) ? 'ended' : ''}</span></div>` : '');
  }
  const when = (ms) => { if (!ms) return ''; const x = new Date(ms); return `${WD[x.getDay()]} ${MON[x.getMonth()]} ${x.getDate()} ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`; };
  function schedRow(s) {
    const key = `s:${s.id}`;
    const bits = [plural(s.runs.length, 'run'), prettyModel(s.model), s.runs[0] && s.runs[0].started ? `last ${when(s.runs[0].started)}` : ''].filter(Boolean);
    return `<button class="uconv sched" data-open="${esc(key)}"><span class="aicon clock">${icon('clock')}</span><span class="ct">${esc(s.name)}</span><span class="ca">${amt(s)}${chev(key)}</span><span class="cs">${esc(bits.join(' · '))}</span></button>`
      + (view.open.has(key) ? `<div class="uparts">${capped(s.runs, key, runRow)}</div>` : '');
  }
  const runRow = (r) => `<div class="uconv part run"><span class="aicon"></span><span class="ct">${esc(when(r.started) || r.id)}</span><span class="ca">${amt(r)}</span><span class="cs">${esc([r.result, r.n > 1 ? `${r.n} transcripts` : ''].filter(Boolean).join(' · '))}</span></div>`;
  function otherRow(o) {
    const key = 'other';
    const bits = [plural(o.n, 'transcript'), o.headless ? `${o.headless} claude -p` : '', 'no terminal known'].filter(Boolean);
    return `<button class="uconv other" data-open="${key}"><span class="aicon">${icon('term')}</span><span class="ct">Other sessions in this folder</span><span class="ca">${amt(o)}${chev(key)}</span><span class="cs">${esc(bits.join(' · '))}</span></button>`
      + (view.open.has(key) ? `<div class="uparts">${capped(o.groups, key, partRow)}</div>` : '');
  }
  function spaceView(d) {
    const s = d.space, c = colour[s.id] || (s.theme && THEMES[s.theme] && THEMES[s.theme].acc) || 'var(--acc)';
    const max = Math.max(...d.byDay, 0.01);
    const sch = d.schedByDay || [];
    const cols = d.days.map((day, i) => `<span class="ubarc" title="${esc(`${longDay(day)} ${money(d.byDay[i])}${sch[i] ? ` (${money(sch[i])} schedules)` : ''}`)}"><span class="ustack" style="height:${(d.byDay[i] / max) * 100}%">${d.byDay[i] > 0 ? seg2(d.byDay[i], sch[i] || 0, d.byDay[i], c) : ''}</span></span>`).join('');
    const t = d.tokens;
    const convs = d.convs || [], scheds = d.schedules || [];
    const convUsd = sumUsd(convs);
    return `${seg()}<div class="utot"><span class="uv">${money(s.usd)}</span><span class="ul">${view.days} days${s.sched > 0 ? ` · ${money(s.sched)} schedules` : ''}</span></div>${split(s)}
      <div class="uchart small"><div class="ucols">${grid(max)}${cols}</div><div class="udays">${ticks(d.days)}</div></div>
      <div class="utok"><div><b>${tokens(t.in)}</b><span>input</span></div><div><b>${tokens(t.out)}</b><span>output</span></div><div><b>${tokens(t.w)}</b><span>cache write</span></div><div><b>${tokens(t.r)}</b><span>cache read</span></div></div>
      <div class="uh2" data-sec="convs"><span>Conversations</span><span>${money(convUsd)}</span></div>
      <div class="uconvs">${convs.length ? capped(convs, 'convs', convTree) : '<div class="unone">No conversations in these days.</div>'}</div>
      ${scheds.length ? `<div class="uh2" data-sec="schedules"><span>Schedules</span><span>${money(s.sched)}</span></div><div class="uconvs">${capped(scheds, 'schedules', schedRow)}</div>` : ''}
      ${d.other ? `<div class="uh2" data-sec="other"><span>Other</span><span>${money(d.other.usd)}</span></div><div class="uconvs">${otherRow(d.other)}</div>` : ''}
      <div class="ufoot">A conversation is one terminal: its sessions and the claude -p it ran. Workers count in their lead's space. Cost is an estimate at API list prices; on a subscription it shows weight, not a bill.</div>`;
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
    const open = e.target.closest('[data-open]');
    if (open) { const k = open.dataset.open; if (view.open.has(k)) view.open.delete(k); else view.open.add(k); return render(); }
    const row = e.target.closest('[data-space]');
    if (row) { view.space = row.dataset.space; view.day = null; view.open = new Set(); data = null; render(); return load(); }
  }

  AM.on('spend.open', () => {
    el = document.createElement('div');
    el.id = 'spend'; el.className = 'msheet dyn';
    el.onclick = onClick;
    AM.ui.sheet(el, { clear: true });
    view = { days: view.days, space: null, day: null, open: new Set() };
    data = null;
    render();
    load();
  });
}
