// Usage by space (docs/internals.md, "Usage by space"): the sheet the foot menu opens. All spaces: the total at
// API list price with its Claude/Codex split in words, a bar per day stacked by space, and the spaces ranked. Each
// of the top six spaces has one colour, distinct from the others', in its bar segments, its row's bar and the swatch
// by its name: the list is the chart's legend; the rest and Unassigned are one grey Others. Schedules are the same
// colour hatched. Tapping a segment or a row picks that space out in both. One space: its bars, its tokens by kind,
// its conversations (one per terminal, workers under their lead), its schedules with their runs, and what no
// terminal explains; each list shows its top rows and folds the rest into "N more".
// Everything comes from GET /api/usage/spaces (lib/routes/spend.js).
import { THEMES } from '/assets/themes.js';

// Colours for a space whose theme colour is missing or too close to one already drawn: the dataviz reference
// palette's categorical slots, then three that differ from them in lightness; dark steps on a dark theme, light
// on a light one. GREY is Others, a fixed neutral the colours keep clear of. Picked so that six spaces and Others
// always stand at least 16 OKLab×100 apart on dark and 19 on light, over 300 random mixes of the themes' accents.
const SLOTS = {
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263', '#fbdf4a', '#ff9ecd', '#80ffd0'],
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647', '#7a4a1a', '#b0006e', '#3d2a8c'],
};
export const GREY = { dark: '#5c5f6a', light: '#9aa0a8' };
export const SHOWN = 6; // spaces in colour; the rest, and Unassigned, are one grey "Others"
const OTHERS = '_others';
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

// OKLab ×100 of a #rrggbb colour, and the distance of two: under ~15 two colours read as one.
function oklab(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [100 * (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s), 100 * (1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s), 100 * (0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s)];
}
const dist = (x, y) => Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
const FAR = 20; // a theme colour is kept when this far from every colour already drawn (any two segments can touch)

// A colour per space among the first SHOWN (the list comes ranked, Unassigned last): its theme's accent when that
// stands apart from those already given, else the palette colour farthest from them (the first, on a tie).
export function colours(spaces, light = false, themes = {}) {
  const mode = light ? 'light' : 'dark', out = {}, used = [oklab(GREY[mode])];
  const near = (c) => { const p = oklab(c); return Math.min(...used.map((u) => dist(u, p))); };
  for (const s of spaces.filter((x) => !x.none).slice(0, SHOWN)) {
    const own = s.theme && themes[s.theme] && themes[s.theme].acc;
    const ok = own && /^#[0-9a-f]{6}$/i.test(own) && near(own) >= FAR;
    const c = ok ? own : SLOTS[mode].reduce((best, x) => (near(x) > near(best) ? x : best));
    used.push(oklab(c));
    out[s.id] = c;
  }
  return out;
}

// What the overview draws: the spaces in colour, then one grey "Others" holding the rest (one space alone keeps its
// own name and opens like the others).
function groups(spaces, colour, grey) {
  const shown = spaces.filter((s) => colour[s.id]), rest = spaces.filter((s) => !colour[s.id]);
  const g = shown.map((s) => ({ ...s, key: s.id, c: colour[s.id], members: null }));
  if (rest.length === 1) g.push({ ...rest[0], key: rest[0].id, c: grey, members: null, grey: true });
  else if (rest.length) {
    const sum = (f) => rest.reduce((a, s) => a + (s[f] || 0), 0);
    const byDay = (f) => (rest[0][f] || []).map((_, i) => rest.reduce((a, s) => a + ((s[f] || [])[i] || 0), 0));
    g.push({ key: OTHERS, id: OTHERS, name: `${rest.length} others`, c: grey, grey: true, members: rest,
      usd: sum('usd'), sched: sum('sched'), tokens: sum('tokens'), unpriced: sum('unpriced'), byDay: byDay('byDay'), schedByDay: byDay('schedByDay') });
  }
  return g;
}

export function mount(AM) {
  const { esc, icon, glyph, label } = AM.ui;
  let el = null, view = { days: 14, space: null, day: null, hl: null, open: new Set() }, data = null, colour = {}, retry = null, gen = 0;
  const isLight = () => getComputedStyle(document.documentElement).colorScheme === 'light';

  async function load() {
    const my = ++gen;
    clearTimeout(retry);
    const q = `/api/usage/spaces?days=${view.days}${view.space ? `&space=${encodeURIComponent(view.space)}` : ''}`;
    let r;
    try { r = await AM.get(q); } catch { r = { error: true }; }
    if (my !== gen || !el || !el.isConnected) return;
    data = r;
    if (r.indexing) retry = setTimeout(load, 2000);
    if (r.spaces) colour = colours(r.spaces, isLight(), THEMES);
    render();
  }

  const seg = () => `<div class="useg" role="tablist">${[7, 14, 30].map((d) => `<button role="tab" data-days="${d}" class="${view.days === d ? 'on' : ''}" aria-selected="${view.days === d}">${d}d</button>`).join('')}</div>`;
  const ticks = (days) => days.map((d, i) => { const n = days.length, every = n <= 7 ? 1 : n <= 14 ? 2 : 5; return `<span>${(n - 1 - i) % every ? '' : esc(dayLabel(d, n))}</span>`; }).join('');
  function grid(max) {
    // Two dashed lines at round figures, so a bar's height reads as money.
    const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((s) => s * 3 >= max) || Math.ceil(max / 3);
    return [step, step * 2].filter((v) => v < max).map((v) => `<div class="ugrid" style="bottom:${(v / max) * 100}%"><span>$${v}</span></div>`).join('');
  }
  // All spaces: one bar per day, a segment per space in its colour (the biggest at the bottom, Others on top).
  function bars(d, gs) {
    const tot = d.total.byDay, max = Math.max(...tot, 0.01);
    const cols = d.days.map((day, i) => {
      const segs = gs.filter((g) => g.byDay[i] > 0).map((g) => seg2(g.byDay[i], (g.schedByDay || [])[i] || 0, tot[i], g.c, g.key)).join('');
      return `<button class="ubarc ${view.day === day ? 'sel' : ''}" data-day="${day}" aria-label="${esc(`${longDay(day)} ${money(tot[i])}`)}"><span class="ustack" style="height:${(tot[i] / max) * 100}%">${segs}</span></button>`;
    }).join('');
    return `<div class="uchart${view.hl ? ' hl' : ''}"><div class="ucols">${grid(max)}${cols}${tip(d, gs)}</div><div class="udays">${ticks(d.days)}</div></div>`;
  }
  // A space's part of a bar: its conversations solid, then its schedules hatched on top. Heights are shares of `of`.
  const seg2 = (v, sch, of, c, k = '') => {
    const on = view.hl && view.hl === k ? ' on' : '';
    return `${v - sch > 0 ? `<i data-k="${esc(k)}" class="${on}" style="height:${((v - sch) / of) * 100}%;background-color:${c}"></i>` : ''}${sch > 0 ? `<i data-k="${esc(k)}" class="sch${on}" style="height:${(sch / of) * 100}%;background-color:${c}"></i>` : ''}`;
  };
  const sw = (c, sch) => `<i class="usw${sch ? ' sch' : ''}" style="background-color:${c}"></i>`;
  const nameOf = (g) => (g.id === OTHERS ? 'Others' : label(g.name) || g.name);
  function tip(d, gs) {
    const i = view.day ? d.days.indexOf(view.day) : -1;
    if (i < 0) return '';
    const rows = gs.filter((g) => g.byDay[i] > 0);
    return `<div class="utip${i >= d.days.length / 2 ? ' l' : ''}" data-day-tip><b>${esc(longDay(view.day))} · ${money(d.total.byDay[i])}</b>${rows.map((g) => { const sch = (g.schedByDay || [])[i] || 0; return `<div class="${view.hl === g.key ? 'on' : ''}">${sw(g.c)} ${esc(nameOf(g))} <em>${money(g.byDay[i])}${sch ? ` · ${money(sch)} sched.` : ''}</em></div>`; }).join('')}${rows.length ? '' : '<div class="umore">Nothing that day</div>'}</div>`;
  }
  // Claude/Codex in words only: the colours on this sheet are the spaces'.
  const split = (o) => `<div class="usplit"><span>Claude ${money(o.claude)}</span><span>Codex ${money(o.codex)}</span><span class="ut">${tokens(o.tokens)} tokens</span></div>`
    + (o.unpriced ? `<div class="unote">${tokens(o.unpriced)} tokens from models with no known price are not in the total.</div>` : '');
  // The key to the hatch: one line, drawn with the hatch itself.
  const hatchKey = (o) => (o.sched > 0 ? `<div class="ukey">${sw('var(--fg-2)', true)}<span>hatched = schedules ${money(o.sched)}</span><span class="ut">· solid = conversations ${money(o.usd - o.sched)}</span></div>` : '');
  const tile = (s, c) => `<span class="utile ${s.id === NONE ? 'none' : ''}" style="border-color:${c || 'var(--fg-3)'}">${s.id === NONE ? '?' : s.id === OTHERS ? '⋯' : esc(glyph(s.name))}</span>`;
  // A row of the overview: the space's swatch and its bar in the chart's colour (hatched part: schedules), its share.
  // Tap: highlight it in the chart; tap again (or "open"): the space. Others opens to its spaces.
  function spaceRow(g, best, all) {
    const share = all ? Math.round((g.usd / all) * 100) : 0;
    const sp = g.usd ? Math.min(100, (g.sched / g.usd) * 100) : 0;
    const hl = view.hl === g.key, dim = view.hl && !hl;
    const sub = [g.closed ? 'closed' : '', g.sched > 0 ? `${money(g.sched)} schedules` : ''].filter(Boolean).join(' · ');
    const row = `<button class="urow ${g.grey ? 'none' : ''}${hl ? ' on' : ''}${dim ? ' dim' : ''}" data-row="${esc(g.key)}">${tile(g, g.c)}<span class="unm">${sw(g.c)}${esc(nameOf(g))}${sub ? `<small>${esc(sub)}</small>` : ''}</span><span class="uamt">${g.usd || !g.unpriced ? money(g.usd) : tokens(g.tokens)}</span>`
      + `<span class="utrack" style="width:${best ? Math.max(2, (g.usd / best) * 100) : 0}%"><i style="flex:1;background-color:${g.c}"></i>${sp ? `<i class="sch" style="width:${sp}%;background-color:${g.c}"></i>` : ''}</span><span class="upct">${hl && !g.members ? '<span class="uopen">open ›</span>' : `${share}%`}</span></button>`;
    if (!g.members || !hl) return row;
    return row + `<div class="umembers">${g.members.map((s) => `<button class="urow sub none" data-space="${esc(s.id)}">${tile(s)}<span class="unm">${esc(label(s.name) || s.name)}${s.closed ? '<small>closed</small>' : ''}</span><span class="uamt">${s.usd || !s.unpriced ? money(s.usd) : tokens(s.tokens)}</span><span class="cs">${all ? Math.round((s.usd / all) * 100) : 0}% · open ›</span></button>`).join('')}</div>`;
  }
  function allView(d) {
    const gs = groups(d.spaces, colour, GREY[isLight() ? 'light' : 'dark']);
    const best = Math.max(0, ...gs.map((s) => s.usd));
    return `${seg()}<div class="utot"><span class="uv">${money(d.total.usd)}</span><span class="ul">API-price equivalent · ${view.days} days</span></div>${split(d.total)}
      ${d.total.tokens ? bars(d, gs) + hatchKey(d.total) : ''}
      <div class="uh2"><span>Spaces</span><span>share</span></div>
      <div class="ulist">${gs.length ? gs.map((g) => spaceRow(g, best, d.total.usd)).join('') : '<div class="unone">No Claude or Codex use in these days.</div>'}</div>
      <div class="ufoot">Each space has one colour, in the bars and in its row. Tap a bar or a row to pick a space out. Cost is an estimate at API list prices; on a subscription it shows weight, not a bill.</div>`;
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
    const s = d.space, c = colour[s.id] || (Object.keys(colour).length ? GREY[isLight() ? 'light' : 'dark'] : (s.theme && THEMES[s.theme] && THEMES[s.theme].acc) || 'var(--acc)');
    const max = Math.max(...d.byDay, 0.01);
    const sch = d.schedByDay || [];
    const cols = d.days.map((day, i) => `<span class="ubarc" title="${esc(`${longDay(day)} ${money(d.byDay[i])}${sch[i] ? ` (${money(sch[i])} schedules)` : ''}`)}"><span class="ustack" style="height:${(d.byDay[i] / max) * 100}%">${d.byDay[i] > 0 ? seg2(d.byDay[i], sch[i] || 0, d.byDay[i], c) : ''}</span></span>`).join('');
    const t = d.tokens;
    const convs = d.convs || [], scheds = d.schedules || [];
    const convUsd = sumUsd(convs);
    return `${seg()}<div class="utot"><span class="uv">${money(s.usd)}</span><span class="ul">${view.days} days${s.sched > 0 ? ` · ${money(s.sched)} schedules` : ''}</span></div>${split(s)}
      <div class="uchart small"><div class="ucols">${grid(max)}${cols}</div><div class="udays">${ticks(d.days)}</div></div>${hatchKey(s)}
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
    if (e.target.closest('[data-back]')) { view.space = null; view.hl = null; data = null; render(); return load(); }
    // A segment: its space picked out (rows too) and that day's breakdown; tap it again to let go.
    const part = e.target.closest('.ustack i[data-k]'), day = e.target.closest('[data-day]');
    if (part && day) {
      const same = view.hl === part.dataset.k && view.day === day.dataset.day;
      view.hl = same ? null : part.dataset.k; view.day = same ? null : day.dataset.day;
      return render();
    }
    if (day) { view.day = view.day === day.dataset.day ? null : day.dataset.day; return render(); }
    if (e.target.closest('[data-day-tip]')) { view.day = null; view.hl = null; return render(); }
    const open = e.target.closest('[data-open]');
    if (open) { const k = open.dataset.open; if (view.open.has(k)) view.open.delete(k); else view.open.add(k); return render(); }
    // A row: picked out in the chart; tapped again, a space opens and Others closes.
    const pick = e.target.closest('[data-row]');
    if (pick) {
      const k = pick.dataset.row;
      if (view.hl !== k) { view.hl = k; return render(); }
      if (k === OTHERS) { view.hl = null; return render(); }
      view.space = k; view.hl = null; view.day = null; view.open = new Set(); data = null; render(); return load();
    }
    const row = e.target.closest('[data-space]');
    if (row) { view.space = row.dataset.space; view.day = null; view.open = new Set(); data = null; render(); return load(); }
  }

  AM.on('spend.open', () => {
    el = document.createElement('div');
    el.id = 'spend'; el.className = 'msheet dyn';
    el.onclick = onClick;
    AM.ui.sheet(el, { clear: true });
    view = { days: view.days, space: null, day: null, hl: null, open: new Set() };
    data = null;
    render();
    load();
  });
}
