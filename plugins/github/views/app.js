// The GitHub views' state and what happens on a click or a key. S is what the user is looking at, D what
// GitHub said (through the plugin's backend, the only thing a view can reach). draw.js turns both into HTML;
// render() puts it on the page, replacing only the parts that changed.
/* global GH, view, ic, esc, plain, sideOf, inSel */
const A = window.aimeros;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
let DEV = 'desk', WIDE = false;

const S = {
  tab: 'conv', sub: 'list', file: 0,
  fopen: {}, exp: {}, loaded: {}, more: {}, fview: 'tree', ffilter: 'all', dview: 'unified',
  sel: null, compose: null, draft: '', cdraft: '', reply: null, open: {}, focus: null,
  rv: null, mg: null, submitted: null, sheet: null, pathf: 0, toast: null, toastWarn: false, slide: '', ck: {}, bot: {},
  lseg: 'req', lscope: 'all', lq: '', lmore: null, goto: null, busy: false, loading: false, expanding: null,
};
const D = {
  kind: 'pr', repo: '', n: 0, viewer: null, err: null, at: 0, origin: 'https://github.com', want: null,
  pr: null, pre: [], files: [], threads: [], local: { viewed: {}, drafts: [] }, texts: {}, checks: {}, diffAt: null, diffErr: null,
  issue: null, list: null,
};
const Q = () => ({ repo: D.repo, n: D.n });

/* ---------- what the drawing asks ---------- */
const isViewed = (fi) => { const f = D.files[fi]; return !!f && D.local.viewed[f.p] === f.sig; };
const isOpen = (fi) => (fi in S.fopen ? S.fopen[fi] : !isViewed(fi));
const threadsOf = (fi) => D.threads.filter((t) => t.f === fi);
const pendCount = () => D.local.drafts.length;
const canReview = () => !!(D.pr && D.viewer && (D.pr.state === 'open' || D.pr.state === 'draft'));
const checkKey = (c) => String(c.id || `${c.workflow || ''}/${c.name}`);
// The merge sheet was opened for one thing (S.mg.mode), on one head commit (S.mg.sha): does GitHub still say
// that is what can be done, of the commits the user saw? A push since then and the sheet's button waits.
const mergeFits = () => { const st = D.pr && GH.mergeState(D.pr); return !!(S.mg && st && st.act === S.mg.mode && D.pr.headSha === S.mg.sha); };

/* ---------- the theme: always the app's, as the bridge hands it over ---------- */
function applyTheme(t) {
  if (!t) return;
  const r = document.documentElement.style, a = t.ansi || [], l = !!t.light;
  const set = (k, v) => { if (v) r.setProperty(k, v); };
  // Code is painted with the theme's terminal colours: magenta, green, yellow, blue, cyan.
  set('--syn-kw', a[5]); set('--syn-str', a[2]); set('--syn-num', a[3]); set('--syn-fn', a[4]); set('--syn-ty', a[6]); set('--merged', a[5]);
  r.setProperty('--scrim', l ? 'rgba(20,24,32,.28)' : 'rgba(0,0,0,.45)');
  r.setProperty('--shadow', l ? 'rgba(20,24,32,.16)' : 'rgba(0,0,0,.45)');
}

/* ---------- files and threads, worked out from what was loaded ---------- */
function kindOpts() { const s = A.settings || {}; return { patterns: GH.globs(s.generated), large: Number(s.largeLines) || 400, hide: s.hideGenerated !== false }; }
function kindFor(f, o) { const k = GH.kindOf(f, o); return k === 'large' || o.hide ? k : f.add + f.del > o.large ? 'large' : null; }
// The files written by hand first, in the diff's order; lock files, generated and large ones after them.
function order(files) { const o = kindOpts(); for (const f of files) f.kind = kindFor(f, o); return [...files.filter((f) => !f.kind), ...files.filter((f) => f.kind)]; }
function buildThreads() {
  const idx = new Map(D.files.map((f, i) => [f.p, i])), out = [], at = (p) => (idx.has(p) ? idx.get(p) : -1);
  for (const t of (D.pr ? D.pr.threads : [])) {
    if (!t.comments.length) continue;
    const w = GH.place(t) || { s: 'n', a: null, n: null };
    out.push({ id: t.id, src: t, path: t.path, f: at(t.path), s: w.s, a: w.a, n: w.n, loose: t.line == null, state: GH.stateOf(t), by: t.resolvedBy, sha: t.sha, old: t.outdated ? GH.hunkLine(t.hunk) : '',
      rid: t.comments[0].review, canResolve: t.canResolve, canUnresolve: t.canUnresolve, canReply: t.canReply, comments: t.comments.map((c) => ({ who: c.author, at: c.at, html: c.html, text: c.text, dbId: c.dbId })) });
  }
  // The comments that wait for the review: a thread of their own, or one more answer in a thread.
  D.local.drafts.forEach((d, di) => {
    const c = { who: { login: D.viewer || 'you' }, at: new Date(d.at).toISOString(), html: GH.draftHtml(d.body), text: d.body, pend: 1, di };
    if (d.to != null) { const t = out.find((x) => x.id === d.thread); if (t) t.comments.push(c); return; }
    out.push({ id: `d${d.at}`, path: d.path, f: at(d.path), s: d.side === 'LEFT' ? 'o' : 'n', a: d.startLine || d.line, n: d.line, state: 'open', comments: [c], canReply: false });
  });
  D.threads = out;
}

/* ---------- what the user points at ----------
   The app's target asks about the element under the pointer (docs/plugins.md, "What the user points at"):
   a line of the diff, a comment of a thread, a check, a file, a commit, a comment, a pull request in a list.
   The answer names it in full (lib.js, `point`) and says what to outline. Nothing back: the app describes
   the block of text itself. */
A.refFor = (el) => {
  if (!(el instanceof Element)) return null;
  const up = (sel) => el.closest(sel), one = D.pr || D.issue, txt = (x) => (x ? x.textContent.replace(/\s+/g, ' ').trim() : '');
  const at = one ? { kind: D.kind === 'issue' ? 'issue' : 'pr', repo: one.repo, n: one.n, url: one.url } : null;
  const anchor = (f) => { const m = D.pr && D.pr.files.find((x) => x.path === f.p); return m && m.anchor; };
  let x;
  if (D.pr && (x = up('[data-thread], .tref[data-t]'))) {
    const t = D.threads.find((y) => y.id === (x.dataset.thread || x.dataset.t)); if (!t) return null;
    const tc = up('.tc'), i = tc ? Math.max(0, $$('.tc', x).indexOf(tc)) : 0, c = t.comments[i] || t.comments[0], src = t.src && !c.pend ? t.src.comments[i] : null;
    return { el: tc || x, ...GH.point.thread(at, t, { who: c.who.login, text: c.text || plain(c.html) }, (src && src.url) || (t.src && t.src.url)) };
  }
  if (D.pr && (x = up('.ln[data-n], .half[data-n]'))) {
    const f = D.files[x.dataset.f]; if (!f) return null;
    return { el: x, ...GH.point.line(at, f, x.dataset.s, Number(x.dataset.n), x.classList.contains('add') ? '+' : x.classList.contains('del') ? '-' : '', $('.cd', x) ? $('.cd', x).textContent : '', anchor(f)) };
  }
  if (D.pr && (x = up('.ck'))) {
    const key = ($('.ckr', x) || {}).dataset, c = key && D.pr.checks.items.find((y) => checkKey(y) === key.id);
    return c ? { el: x, ...GH.point.check(at, c, D.checks[key.id]) } : null;
  }
  if (D.pr && (x = up('.fr[data-f], .dfh[data-f], .pfh .hd[data-f]'))) { const f = D.files[x.dataset.f]; return f ? { el: x, ...GH.point.file(at, f, anchor(f)) } : null; }
  if (D.pr && (x = up('.cm'))) return { el: x, ...GH.point.commit(at, D.origin, txt($('code', x)), txt($('span', x))) };
  if ((x = up('[data-a="open-pr"][data-repo], [data-a="open-issue"][data-repo]'))) return { el: x, ...GH.point.item(D.origin, x.dataset.a === 'open-issue' ? 'issue' : 'pr', x.dataset.repo, x.dataset.n, txt($('.t', x)) || (x.classList.contains('linked') ? txt($('.grow', x)).replace(/\s*#\d+.*$/, '') : '')) };
  if (!at) return null;
  if ((x = up('.ti[data-cid]'))) {
    const t = one.timeline.find((y) => String(y.dbId) === x.dataset.cid); if (!t) return null;
    const what = t.type === 'review' ? `review${{ approved: ' (approved)', changes_requested: ' (changes requested)' }[t.state] || ''}` : 'comment';
    return { el: x, ...GH.point.comment(at, t.author.login, plain(t.html), t.url, what) };
  }
  if ((x = up('.card.desc'))) return { el: x, ...GH.point.comment(at, one.author.login, plain(one.html), one.url, 'description') };
  if ((x = up('.ph h1'))) return { el: x, ...GH.point.item(D.origin, at.kind, at.repo, at.n, one.title) };
  return null;
};

/* ---------- the address that brought the user here ----------
   A link to github.com opened this pane (contributes.links): …/pull/7/files#diff-<file>R12 lands on that line,
   #discussion_r… on that thread, #issuecomment-… on that comment. It waits for what it points at to load. */
function applyLink() {
  const url = D.want; if (!url) return;
  let u; try { u = new URL(url); } catch { D.want = null; return; }
  const hash = u.hash.slice(1), tail = u.pathname.split('/').slice(5).join('/'), done = () => { D.want = null; };
  let m;
  if (D.kind === 'issue') { if (!D.issue) return; done(); if ((m = /^issuecomment-(\d+)$/.exec(hash))) { S.goto = { cid: m[1] }; render(); } return; }
  if (D.kind !== 'pr') return done();
  if (!D.pr) return;
  const diffing = !D.diffAt && !D.diffErr;
  if ((m = /^discussion_r(\d+)$/.exec(hash))) {
    const t = D.threads.find((x) => x.comments.some((c) => c.dbId === Number(m[1])));
    if (t && t.f < 0 && diffing) { S.tab = 'files'; return render(); }
    done();
    if (t && t.f >= 0) ACT['jump-thread']({ t: t.id }); else { S.tab = 'conv'; say('That comment is not in this diff any more', 1); }
    return render();
  }
  if ((m = /^(?:issuecomment-|pullrequestreview-)(\d+)$/.exec(hash))) { done(); Object.assign(S, { tab: 'conv', goto: { cid: m[1] } }); return render(); }
  if (/^(files|changes)(\/|$)/.test(tail) || /^diff-/.test(hash)) {
    S.tab = 'files';
    if (diffing) return render();
    done();
    m = /^diff-([0-9a-f]{64})(?:([LR])(\d+))?/.exec(hash);
    const named = m && D.pr.files.find((x) => x.anchor === m[1]), fi = named ? D.files.findIndex((x) => x.p === named.path) : -1;
    if (fi < 0) S.sub = 'list';
    else { Object.assign(S, { sub: 'diff', file: fi, goto: m[3] ? { file: fi, line: Number(m[3]), side: m[2] === 'L' ? 'o' : 'n' } : { file: fi } }); S.fopen[fi] = true; S.loaded[fi] = true; }
    return render();
  }
  done();
  if (/^checks(\/|$)/.test(tail)) { S.tab = 'checks'; render(true); } else if (/^commits(\/|$)/.test(tail)) { S.tab = 'conv'; render(true); }
}

/* ---------- loading ---------- */
let mergeT = null, mergeAsks = 0;
async function loadPr(fresh) {
  S.loading = true;
  try {
    const [pr, local] = await Promise.all([A.get('/pr', { ...Q(), fresh: fresh ? 1 : '' }), D.diffAt ? D.local : A.get('/pr/local', Q()).catch(() => D.local)]);
    Object.assign(D, { pr, local, viewer: pr.viewer.login, err: null, at: Date.now() });
    const o = kindOpts();
    D.pre = pr.files.map((f) => { const x = { p: f.path, add: f.additions, del: f.deletions }; x.kind = kindFor(x, o); return x; });
    A.setPane({ title: `PR #${pr.n}`, link: pr.url }).catch(() => {});
    // The first failing check is open when the Checks tab is: that is what the user came for.
    const bad = pr.checks.items.find((c) => c.state === 'fail');
    if (bad && !Object.keys(S.ck).length) S.ck[checkKey(bad)] = true;
    buildThreads(); S.loading = false; render(); applyLink();
    // GitHub works out whether a pull request can merge when it is first asked, and answers "unknown" meanwhile:
    // it is asked again a few times, a little later each.
    const st = GH.mergeState(pr);
    clearTimeout(mergeT);
    if (st && st.kind === 'checking' && mergeAsks < 5) mergeT = setTimeout(() => { mergeAsks++; if (!S.busy && !S.mg && !S.rv) loadPr(true); }, 2000 + mergeAsks * 1500);
    else if (!st || st.kind !== 'checking') mergeAsks = 0;
    const at = `${pr.headSha}..${pr.baseSha}`;
    if (D.diffAt !== at) await loadDiff(at);
  } catch (e) { S.loading = false; if (D.pr) say(e.message, 1); else D.err = e; render(); }
}
async function loadDiff(at) {
  D.diffErr = null;
  try {
    const d = await A.get('/pr/diff', { ...Q(), sha: D.pr.headSha, base: D.pr.baseSha });
    // A new head: the lines moved, so what was unfolded, selected or half-written about them is gone.
    Object.assign(D, { files: order(GH.parseDiff(d.diff)), diffAt: at, texts: {} });
    Object.assign(S, { exp: {}, more: {}, loaded: {}, sel: null, compose: null, file: Math.min(S.file, Math.max(0, D.files.length - 1)) });
  } catch (e) { D.diffErr = e.message; }
  buildThreads(); render(); applyLink();
}
async function loadIssue(fresh) {
  try {
    const i = await A.get('/issue', { ...Q(), fresh: fresh ? 1 : '' });
    // The number is a pull request's: this pane shows it as one.
    if (i.pull) { D.kind = 'pr'; return loadPr(); }
    Object.assign(D, { issue: i, viewer: i.viewer.login, err: null, at: Date.now() });
    A.setPane({ title: `Issue #${i.n}`, link: i.url }).catch(() => {});
  } catch (e) { if (D.issue) say(e.message, 1); else D.err = e; }
  render(); applyLink();
}
// The lists are searches: what is typed in the field (S.lq) goes with them, and so does the scope, so that the
// totals GitHub gives are of what is shown. Only the answer to the last one asked is drawn.
let listSeq = 0, lqAsked = '', lqT = null;
async function loadList(fresh) {
  const seq = ++listSeq, was = D.list ? D.list.q || '' : null, q = (lqAsked = S.lq.trim());
  clearTimeout(lqT);
  S.loading = true; if (D.list) render();
  try {
    const l = await A.get('/prs', { repo: A.params.repo, space: A.space && A.space.id, q, scope: S.lscope === 'repo' ? 'repo' : '', fresh: fresh ? 1 : '' });
    if (seq !== listSeq) return;
    Object.assign(D, { list: l, viewer: l.viewer, err: null, at: Date.now() });
    A.setPane({ title: 'Pull requests' }).catch(() => {});
    // The search is the pane's own (its `q`): a page loaded again, or the app opened elsewhere, finds the list on it.
    if ((A.params.q || '') !== q) A.setPane({ params: { repo: A.params.repo, q } }).catch(() => {});
  } catch (e) { if (seq !== listSeq) return; if (D.list) say(e.message, 1); else D.err = e; }
  S.loading = false; S.lmore = null; render(was != null && was !== q); // other words: the answer is read from its top
}
// The field is asked of GitHub once the typing pauses, or at once on Enter.
const searchNow = () => { clearTimeout(lqT); if (D.kind === 'prs' && D.list && S.lq.trim() !== lqAsked) loadList(); };
// The next page of one list goes under what is there.
function loadMore(k) {
  const L = D.list, pg = L && L.pages && L.pages[k], seq = listSeq;
  if (!pg || !pg.cursor || S.lmore) return;
  S.lmore = k;
  A.get('/prs/page', { list: k, repo: L.repo, q: L.q, scope: L.scope === 'repo' ? 'repo' : '', after: pg.cursor }).then((p) => {
    if (seq !== listSeq) return;
    const have = new Set(L[k].map((x) => `${x.repo}#${x.n}`));
    L[k].push(...p.rows.filter((x) => !have.has(`${x.repo}#${x.n}`)));
    L.pages[k] = { total: p.total, cursor: p.cursor };
  }, (e) => { if (seq === listSeq) say(e.message, 1); }).finally(() => { if (seq === listSeq) { S.lmore = null; render(); } });
}
const load = (fresh) => (D.kind === 'pr' ? loadPr(fresh) : D.kind === 'issue' ? loadIssue(fresh) : loadList(fresh));
async function loadCheck(c) {
  const key = checkKey(c);
  if (!c.id || D.checks[key]) return;
  D.checks[key] = { loading: true };
  try { D.checks[key] = await A.get('/pr/check', { repo: D.repo, n: D.n, id: c.id }); } catch (e) { D.checks[key] = { error: e.message }; }
  render();
}
const saveLocal = (patch) => A.post('/pr/local', { ...Q(), ...patch }).catch((e) => say(`Not saved: ${e.message}`, 1));
const saveDrafts = () => saveLocal({ drafts: D.local.drafts });

/* ---------- render: the same slots as last time are patched, anything else is drawn whole ---------- */
let last = null;
const slotHtml = (v) => v.slots.map(([id, h]) => `<div class="slot" data-slot="${id}">${h}</div>`).join('');
function render(reset) {
  const root = $('#app'), v = view(DEV), act = document.activeElement;
  const keep = act && act.matches && act.matches('textarea[data-a], input[data-a]') ? { a: act.dataset.a, s: act.selectionStart, e: act.selectionEnd } : null;
  let scr = $('.scr', root);
  const same = !!last && !!scr && last.key === v.key && last.slots.length === v.slots.length && last.slots.every((s, i) => s[0] === v.slots[i][0]) && !!last.grid === !!v.grid && (!v.grid || last.grid.cards.length === v.grid.cards.length);
  const top = scr ? scr.scrollTop : 0;
  if (!same) {
    root.innerHTML = `<div class="body"><div class="scr${v.wide ? ' wide' : ''}${v.swipe ? ' swipe' : ''}">${slotHtml(v)}${v.grid ? `<div class="dgrid"><aside class="rail">${v.grid.rail}</aside><div class="dfiles">${v.grid.cards.join('')}</div></div>` : ''}</div><div class="foot"${v.foot ? '' : ' hidden'}>${v.foot}</div><div class="ovl">${v.ovl}</div><div class="ovl tst">${v.toast}</div></div>`;
    scr = $('.scr', root);
  } else {
    v.slots.forEach(([id, h], i) => { if (last.slots[i][1] !== h) $(`.slot[data-slot="${id}"]`, scr).innerHTML = h; });
    if (v.grid) {
      if (last.grid.rail !== v.grid.rail) $('.rail', scr).innerHTML = v.grid.rail;
      v.grid.cards.forEach((h, i) => { if (last.grid.cards[i] !== h) $(`.df[data-file="${i}"]`, scr).outerHTML = h; });
    }
    if (last.foot !== v.foot) { const f = $('.foot', root); f.innerHTML = v.foot; f.hidden = !v.foot; }
    if (last.ovl !== v.ovl) {
      const o = $('.ovl', root), had = !!$('.sheet', o);
      o.innerHTML = v.ovl;
      if (had) $$('.sheet, .scrim', o).forEach((e) => { e.style.animation = 'none'; }); // it was already up: no second entrance
    }
    if (last.toast !== v.toast) $('.ovl.tst', root).innerHTML = v.toast;
  }
  last = v;
  const lq = $('input[data-a="lq"]', root); if (lq && lq.value !== S.lq) lq.value = S.lq; // the field is drawn empty: what was typed is put back
  fitAll();
  scr.style.scrollBehavior = 'auto';
  scr.scrollTop = reset ? 0 : top;
  scr.style.setProperty('--scrh', scr.clientHeight + 'px');
  $$('.df', scr).forEach((c) => c.classList.toggle('cur', +c.dataset.file === S.file));
  if (S.goto) {
    const g = S.goto, el = g.cid ? $(`[data-cid="${g.cid}"]`, scr) : g.thread ? $(`[data-thread="${CSS.escape(g.thread)}"]`, scr) : g.line ? $(`[data-f="${g.file}"]${g.side ? `[data-s="${g.side}"]` : ''}[data-n="${g.line}"]`, scr) : DEV === 'desk' ? $(`[data-file="${g.file}"]`, scr) : null;
    if (el) el.scrollIntoView({ block: g.cid || g.thread || g.line ? 'center' : 'start', behavior: 'instant' }); else if (DEV === 'phone' && !g.cid) scr.scrollTop = 0;
  }
  scr.style.scrollBehavior = '';
  S.goto = null; S.slide = '';
  if (keep) { const ta = $(`textarea[data-a="${keep.a}"], input[data-a="${keep.a}"]`, root); if (ta && ta !== document.activeElement) { ta.focus(); try { ta.setSelectionRange(keep.s, keep.e); } catch {} } }
  // An open failing check reads its log the first time it shows.
  if (D.kind === 'pr' && D.pr && S.tab === 'checks') for (const c of D.pr.checks.items) if (c.state === 'fail' && S.ck[checkKey(c)]) loadCheck(c);
}
let toastT;
function say(msg, warn) {
  S.toast = msg; S.toastWarn = !!warn; clearTimeout(toastT);
  toastT = setTimeout(() => { S.toast = null; const t = $('.ovl.tst'); if (t) t.innerHTML = ''; if (last) last.toast = ''; }, warn ? 4200 : 2400);
}
// Which screen, and whether the diff has room for two columns. Both come from the pane's width, so a phone on
// its side and a tablet get the split diff, and dragging the pane's edge changes it as it goes. The diff's room
// is the pane, less the files rail (from 1000px) and the cards' own edges on the desktop.
function layout() {
  const dev = innerWidth < 600 || A.phone ? 'phone' : 'desk';
  const wide = (dev === 'phone' ? innerWidth : innerWidth - (innerWidth >= 1000 ? 268 : 0) - 30) >= 760;
  const changed = dev !== DEV || wide !== WIDE;
  document.body.className = `dev ${dev}`;
  if (dev !== DEV) { DEV = dev; Object.assign(S, { sel: null, compose: null, sheet: null }); }
  WIDE = wide;
  if (changed && last) render(); else fitAll();
  $$('.scr').forEach((s) => s.style.setProperty('--scrh', s.clientHeight + 'px'));
}

/* ---------- a path on one line that does not fit ----------
   The folder gives way first, from its start; then the name, in its middle, so that its end stays (".test.tsx").
   It is measured: the text is drawn whole, then cut until the line holds it. Done again when the width or the
   font changes, and kept per text and width so a redraw costs nothing. */
let fitGen = 0;
const fitC = new Map();
function fitAll() {
  const todo = $$('.fit').map((b) => [b, `${b.parentElement.clientWidth}|${fitGen}`]).filter(([b, k]) => b.dataset.fit !== k);
  if (!todo.length) return;
  const els = (b) => [$('[data-dir]', b), $('[data-name]', b)];
  const put = (b, d, n) => { const [de, ne] = els(b); if (de && de.textContent !== d) de.textContent = d; if (ne && ne.textContent !== n) ne.textContent = n; };
  for (const [b] of todo) { const [de, ne] = els(b); put(b, de ? de.dataset.dir : '', ne ? ne.dataset.name : ''); }
  for (const [b, k] of todo) {
    const [de, ne] = els(b), dir = de ? de.dataset.dir : '', name = ne ? ne.dataset.name : '', ok = () => b.scrollWidth <= b.clientWidth;
    b.dataset.fit = k;
    if (ok()) continue;
    const key = `${dir}\n${name}\n${b.clientWidth}`;
    let hit = fitC.get(key);
    if (!hit) {
      const most = (len, cut, draw) => { let lo = 1, hi = len - 1, best = 1; while (lo <= hi) { const m = (lo + hi) >> 1; draw(cut(m)); if (ok()) { best = m; lo = m + 1; } else hi = m - 1; } return cut(best); };
      let d = dir, n = name;
      if (de) { d = most(dir.length, (m) => GH.startCut(dir, m), (x) => put(b, x, name)); put(b, d, name); }
      if (ne && !ok()) n = most(name.length, (m) => GH.midCut(name, m), (x) => put(b, d, x));
      fitC.set(key, (hit = [d, n]));
    }
    put(b, hit[0], hit[1]);
  }
}
const refit = () => { fitGen++; fitC.clear(); fitAll(); };

/* ---------- actions ---------- */
function setFile(fi, dir) { S.file = Math.max(0, Math.min(D.files.length - 1, fi)); S.sel = null; S.slide = dir > 0 ? 'slideL' : dir < 0 ? 'slideR' : ''; S.goto = { file: S.file }; }
const openUrl = (url) => { if (/^https?:\/\//.test(url || '')) window.open(url, '_blank', 'noopener'); };
// The pane is a sandbox, where the page's own copy works and the Clipboard API is refused: that one is the way
// only when the first did not take.
async function copy(text) {
  const t = document.createElement('textarea'); t.value = text; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.append(t); t.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {} finally { t.remove(); }
  if (!ok) { try { await navigator.clipboard.writeText(text); } catch {} }
}
// One write to GitHub at a time, with the buttons that would send it twice held meanwhile.
async function send(fn, done) {
  if (S.busy) return;
  S.busy = true; render();
  try { await fn(); S.busy = false; if (done) done(); } catch (e) { S.busy = false; say(e.message, 1); }
  render();
}
function addComment(pending) {
  const body = S.draft.trim(), c = S.compose; if (!body) return say('Write something first', 1);
  const at = { path: D.files[c.f].p, line: c.b, side: c.s === 'o' ? 'LEFT' : 'RIGHT', ...(c.a < c.b ? { startLine: c.a } : {}) };
  const clear = () => Object.assign(S, { compose: null, sel: null, draft: '' });
  if (pending) {
    const d = { ...at, body, at: Date.now() };
    D.local.drafts.push(d); clear(); buildThreads(); S.goto = { thread: `d${d.at}` }; say('Added to your pending review'); saveDrafts();
    return;
  }
  send(async () => { await A.post('/pr/comment', { ...Q(), commit: D.pr.headSha, ...at, body }); clear(); await loadPr(true); }, () => say('Comment posted'));
}
function addReply(tid, pending) {
  const body = S.draft.trim(), t = D.threads.find((x) => x.id === tid); if (!body) return say('Write something first', 1);
  const to = t && t.comments.find((c) => c.dbId); if (!to) return say('This thread cannot be answered from here', 1);
  const clear = () => Object.assign(S, { reply: null, draft: '' });
  if (pending) { D.local.drafts.push({ to: to.dbId, thread: t.id, body, at: Date.now() }); clear(); buildThreads(); say('Added to your pending review'); saveDrafts(); return; }
  send(async () => { await A.post('/pr/reply', { ...Q(), to: to.dbId, body }); clear(); await loadPr(true); }, () => say('Reply posted'));
}
function dropDraft(di) { D.local.drafts.splice(di, 1); buildThreads(); say('Pending comment deleted'); saveDrafts(); }
function submitReview() {
  const r = S.rv, drafts = D.local.drafts;
  send(async () => {
    const out = await A.post('/pr/review', { ...Q(), event: { comment: 'COMMENT', approve: 'APPROVE', changes: 'REQUEST_CHANGES' }[r.kind], body: r.body.trim(), commit: D.pr.headSha, confirm: true,
      comments: drafts.filter((d) => d.to == null).map((d) => ({ path: d.path, line: d.line, side: d.side, startLine: d.startLine, body: d.body })),
      replies: drafts.filter((d) => d.to != null).map((d) => ({ to: d.to, body: d.body })) });
    const unsent = out.unsent || [];
    D.local.drafts = drafts.filter((d) => d.to != null && unsent.some((u) => u.to === d.to));
    S.submitted = { kind: r.kind }; S.rv = null;
    say(unsent.length ? `Review submitted, but ${GH.plural(unsent.length, 'reply', 'replies')} did not go: ${unsent[0].error}` : `Review submitted: ${RK[r.kind][3]}`, unsent.length);
    await loadPr(true);
  });
}
// The merge sheet: what it is opened for is what GitHub says can be done now (lib.js, mergeState).
function openMerge(mode) {
  const p = D.pr, st = p && GH.mergeState(p), m = p && p.merge;
  if (!st || st.act !== mode || !D.viewer) return;
  const texts = { squash: { ...m.texts.squash }, merge: { ...m.texts.merge } };
  S.mg = { mode, step: 1, method: (m.auto && m.auto.method) || m.method, texts, del: m.deletes, sha: p.headSha, error: null };
  S.rv = null; S.sheet = null;
}
// Only here is anything merged, made ready or set to merge by itself: the last button of the sheet, after the
// user read what it does. The head commit the sheet was opened on goes with it: a push since then and GitHub
// refuses, and the sheet does not offer to merge commits the user has not seen.
function submitMerge() {
  const g = S.mg, p = D.pr; if (!g || !mergeFits()) return;
  const w = g.method === 'rebase' ? {} : { title: g.texts[g.method].title.trim(), body: g.texts[g.method].body.trim() };
  g.error = null;
  send(async () => {
    let said, warn = false;
    try {
      if (g.mode === 'ready') { await A.post('/pr/ready', { ...Q(), confirm: true }); said = 'Ready for review'; }
      else if (g.mode === 'auto-off') { await A.post('/pr/automerge', { ...Q(), enabled: false, confirm: true }); said = 'Auto-merge is off'; }
      else if (g.mode === 'auto') { await A.post('/pr/automerge', { ...Q(), enabled: true, method: g.method, ...w, sha: g.sha, confirm: true }); said = 'Auto-merge is on'; }
      else {
        const out = await A.post('/pr/merge', { ...Q(), method: g.method, ...w, sha: g.sha, deleteBranch: !!(g.del && !p.merge.deletes && p.merge.branch), confirm: true });
        warn = !!out.kept;
        said = out.kept ? `Merged. The branch stayed: ${out.kept}` : out.deleted || p.merge.deletes ? 'Merged, and the branch is deleted' : `Merged into ${p.base}`;
      }
    } catch (e) {
      // What GitHub said stays in the sheet, and the pull request is read again: its state may be why.
      g.error = e.message; S.busy = false; render();
      await loadPr(true).catch(() => {});
      return;
    }
    S.mg = null; S.submitted = null; say(said, warn);
    await loadPr(true);
  });
}
function toggleViewed(fi, dev) {
  const f = D.files[fi];
  if (isViewed(fi)) { delete D.local.viewed[f.p]; S.fopen[fi] = true; saveLocal({ viewed: { [f.p]: null } }); return; }
  D.local.viewed[f.p] = f.sig; S.fopen[fi] = false; saveLocal({ viewed: { [f.p]: f.sig } });
  // On the phone, the file being read gives way to the next one that is not viewed.
  if (dev === 'phone' && S.sub === 'diff' && !S.sheet && fi === S.file) {
    const nx = GH.nextTodo(D.files, isViewed, fi);
    if (nx >= 0) { setFile(nx, 1); say(`Viewed. Next: ${D.files[nx].name}`); } else say(`All ${GH.plural(D.files.length, 'file')} viewed`);
  }
}
function expand(k, d = 'all') {
  const fi = +k.split(':')[0], f = D.files[fi];
  const open = () => {
    const was = S.exp[k] && typeof S.exp[k] === 'object' ? S.exp[k] : { a: 0, b: 0 };
    S.exp[k] = d === 'all' ? 'all' : d === 'up' ? { ...was, b: was.b + 20 } : { ...was, a: was.a + 20 };
  };
  if (D.texts[fi] != null) return open();
  S.expanding = k;
  A.get('/pr/file', { repo: D.repo, n: D.n, ref: D.pr.headSha, path: f.p }).then((r) => { D.texts[fi] = r.text; open(); }, (e) => say(e.message, 1)).finally(() => { S.expanding = null; render(); });
}
function sendThread(tid) {
  const t = D.threads.find((x) => x.id === tid), f = D.files[t.f] || { p: t.path, name: t.path.split('/').pop(), items: [] };
  const code = t.loose ? (t.old ? [t.old] : []) : f.items.filter((x) => { if (x.t === '@') return false; const [s, n] = sideOf(x); return s === t.s && n >= t.a && n <= t.n; }).map((x) => x.s);
  const people = t.comments.filter((c) => !c.pend).map((c) => ({ who: c.who.login, text: c.text || plain(c.html) }));
  A.sendToConversation(GH.chatThread({ repo: D.repo, n: D.n, url: D.pr.url }, f, t.src, code, people));
  say('Sent the thread and its code to the chat');
}
const pane = (v, d) => { A.openPane(v, d && d.repo ? { repo: d.repo, n: d.n } : D.repo ? { repo: D.repo } : {}).catch((e) => say(e.message, 1)); };
const ACT = {
  tab: (d) => { S.tab = d.t; if (d.t === 'files') S.sub = 'list'; return true; },
  'open-list': () => pane('prs'), 'open-pr': (d) => pane('pr', d), 'open-issue': (d) => pane('issue', d),
  'open-file': (d) => { S.sheet = null; S.sub = 'diff'; setFile(+d.f, 0); S.fopen[+d.f] = true; },
  tolist: () => { S.sub = 'list'; S.sel = null; S.compose = null; S.sheet = null; return true; },
  viewed: (d, e, dev) => toggleViewed(+d.f, dev),
  fold: (d) => { S.fopen[+d.f] = !isOpen(+d.f); S.file = +d.f; },
  fview: (d) => { S.fview = d.v; }, ffilter: (d) => { S.ffilter = d.v; }, dview: (d) => { S.dview = d.v; },
  expand: (d) => expand(d.k, d.d), load: (d) => { S.loaded[+d.f] = true; }, more: (d) => { const f = D.files[+d.f]; S.more[+d.f] = (S.more[+d.f] || (f.kind ? 200 : 1500)) + 200; },
  line: (d) => {
    const f = +d.f, s = d.s, n = +d.n, h = d.h, x = S.sel;
    if (x && x.f === f && x.s === s && x.h === h && !(x.a === n && x.b === n)) S.sel = { f, s, h, a: Math.min(x.a, n), b: Math.max(x.b, n) };
    else if (x && x.f === f && x.s === s && x.a === n && x.b === n) S.sel = null;
    else S.sel = { f, s, h, a: n, b: n };
  },
  'sel-cancel': () => { S.sel = null; }, 'sel-comment': () => { S.compose = { ...S.sel }; S.draft = ''; },
  'comp-cancel': () => { S.compose = null; S.sel = null; S.draft = ''; }, 'comp-add': () => addComment(true), 'comp-now': () => addComment(false),
  reply: (d) => { S.reply = d.t; S.draft = ''; S.compose = null; }, 'reply-cancel': () => { S.reply = null; S.draft = ''; }, 'reply-add': (d) => addReply(d.t, true), 'reply-now': (d) => addReply(d.t, false),
  resolve: (d) => {
    const t = D.threads.find((x) => x.id === d.t), to = t.state !== 'resolved';
    send(async () => { await A.post('/pr/thread', { ...Q(), thread: t.id, resolved: to }); S.open[t.id] = !to; await loadPr(true); }, () => say(to ? 'Thread resolved' : 'Thread reopened'));
  },
  'toggle-thread': (d) => { S.open[d.t] = !S.open[d.t]; },
  'del-thread': (d) => { const t = D.threads.find((x) => x.id === d.t); if (t) dropDraft(t.comments[0].di); },
  'del-comment': (d) => dropDraft(+d.d),
  'send-thread': (d) => sendThread(d.t),
  'jump-thread': (d) => {
    const t = D.threads.find((x) => x.id === d.t);
    if (!t || t.f < 0) return say(D.files.length ? 'That file is not in the diff any more' : 'The diff is still loading', 1);
    Object.assign(S, { tab: 'files', sub: 'diff', file: t.f, focus: t.id, goto: { thread: t.id } }); S.fopen[t.f] = true; S.loaded[t.f] = true; S.open[t.id] = true;
  },
  'jump-line': (d) => { const f = +d.f, n = +d.n; Object.assign(S, { tab: 'files', sub: 'diff', file: f, sel: null, goto: { file: f, line: n } }); S.fopen[f] = true; S.loaded[f] = true; },
  review: () => { if (canReview()) { S.rv = { step: 1, kind: 'comment', body: '' }; S.sheet = null; } }, 'rv-close': () => { if (!S.busy) S.rv = null; }, 'rv-kind': (d) => { S.rv.kind = d.v; },
  'rv-next': () => {
    if (S.rv.kind === 'changes' && !S.rv.body.trim()) return say('Say what has to change first', 1);
    if (S.rv.kind === 'comment' && !S.rv.body.trim() && !pendCount()) return say('Write a summary or comment on a line first', 1);
    S.rv.step = 2;
  },
  'rv-back': () => { S.rv.step = 1; }, 'rv-submit': () => submitReview(),
  merge: (d) => openMerge(d.m), 'mg-close': () => { if (!S.busy) S.mg = null; },
  'mg-method': (d) => { if (D.pr.merge.methods.includes(d.v)) S.mg.method = d.v; }, 'mg-del': () => { S.mg.del = !S.mg.del; },
  'mg-next': () => {
    const g = S.mg, w = g.method !== 'rebase' && g.texts[g.method];
    if (w && w.title.trim().length > 256) return say('The title is over 256 characters', 1);
    g.step = 2; g.error = null;
  },
  'mg-back': () => { if (!S.busy) { S.mg.step = 1; S.mg.error = null; } }, 'mg-submit': () => submitMerge(),
  'sheet-files': () => { S.sheet = 'files'; }, 'sheet-close': () => { S.sheet = null; },
  path: (d) => { S.sheet = 'path'; S.pathf = +d.f; },
  'path-copy': (d) => { copy(d.text); S.sheet = null; say(`${d.what} copied`); },
  'path-open': (d) => { S.sheet = null; openUrl(d.url); },
  prev: () => setFile(S.file - 1, -1), next: () => setFile(S.file + 1, 1),
  ck: (d) => { S.ck[d.id] = !S.ck[d.id]; }, bot: (d) => { S.bot[d.id] = !S.bot[d.id]; },
  'ck-chat': (d) => { const c = D.pr.checks.items.find((x) => checkKey(x) === d.id); A.sendToConversation(GH.chatCheck({ repo: D.repo, n: D.n }, c, D.checks[d.id])); say('Sent the failing log to the chat'); },
  lseg: (d) => { S.lseg = d.v; }, lscope: (d) => { if (S.lscope !== d.v) { S.lscope = d.v; loadList(); } },
  lmore: (d) => loadMore(d.l), 'lq-clear': () => { S.lq = ''; loadList(); },
  // A label of a row: the search keeps to it too.
  llabel: (d) => { const q = GH.withLabel(S.lq, d.l); if (q !== S.lq.trim()) { S.lq = q; loadList(); } },
  'post-comment': () => {
    const body = S.cdraft.trim(); if (!body) return say('Write something first', 1);
    send(async () => { await A.post('/issue/comment', { ...Q(), body }); S.cdraft = ''; await load(true); }, () => say(`Comment posted to #${D.n}`));
  },
  ext: (d) => openUrl(d.url), copy: (d) => { copy(d.text); say(`Copied: ${d.text}`); },
  refresh: () => { load(true); }, retry: () => { D.err = null; load(true); }, 'retry-diff': () => { loadDiff(`${D.pr.headSha}..${D.pr.baseSha}`); },
};

let swiped = false, dragged = false;
document.addEventListener('click', (e) => {
  if (swiped || dragged) { swiped = dragged = false; return; }
  const el = e.target.closest('[data-a]');
  if (!el || !ACT[el.dataset.a]) {
    // The bridge already took a link that is some plugin's view (another pull request, an issue): it opened as
    // a pane. Any other one, and every Cmd or Ctrl+click, goes to the browser.
    const a = e.target.closest('a[href]'); if (!a || e.defaultPrevented) return;
    e.preventDefault();
    if (!(a.getAttribute('href') || '').startsWith('#')) openUrl(a.href);
    return;
  }
  if (el.tagName === 'A') e.preventDefault();
  const a = el.dataset.a, reset = ACT[a](el.dataset, e, DEV);
  render(reset === true);
  if (DEV === 'desk' && /^(reply|review)$/.test(a)) { const ta = $('.ovl textarea, .th .comp textarea'); if (ta) ta.focus(); }
});
document.addEventListener('input', (e) => {
  const a = e.target.dataset && e.target.dataset.a;
  if (a === 'draft') S.draft = e.target.value; else if (a === 'cdraft') S.cdraft = e.target.value; else if (a === 'rv-body' && S.rv) S.rv.body = e.target.value;
  else if ((a === 'mg-title' || a === 'mg-body') && S.mg && S.mg.texts[S.mg.method]) S.mg.texts[S.mg.method][a === 'mg-title' ? 'title' : 'body'] = e.target.value;
  else if (a === 'lq') { S.lq = e.target.value; clearTimeout(lqT); lqT = setTimeout(searchNow, 400); }
});
document.addEventListener('keydown', (e) => {
  const a = e.key === 'Enter' && e.target.dataset && e.target.dataset.a;
  if (a === 'lq') { e.preventDefault(); searchNow(); }
  else if (a === 'mg-title') e.preventDefault(); // a title is one line; Enter never merges
});
// A broken avatar gives way to the initials under it.
document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG' && e.target.closest('.av')) e.target.remove(); }, true);

/* desktop: click a line number to comment, drag over numbers for a range (inside one hunk, on one side) */
let drag = null;
const paintSel = () => $$('.desk .ln[data-n], .desk .half[data-n]').forEach((r) => r.classList.toggle('sel', !!inSel(+r.dataset.f, r.dataset.s, +r.dataset.n)));
document.addEventListener('mousedown', (e) => {
  const g = e.target.closest('.desk [data-gut]'); if (!g || e.button) return;
  const r = g.closest('[data-n]'); e.preventDefault();
  drag = { f: +r.dataset.f, s: r.dataset.s, n: +r.dataset.n, h: r.dataset.h };
  S.sel = { f: drag.f, s: drag.s, h: drag.h, a: drag.n, b: drag.n }; S.compose = null; paintSel();
});
document.addEventListener('mouseover', (e) => {
  if (!drag) return;
  const r = e.target.closest('.desk [data-n]'); if (!r || +r.dataset.f !== drag.f || r.dataset.s !== drag.s || r.dataset.h !== drag.h) return;
  const n = +r.dataset.n; S.sel = { ...S.sel, a: Math.min(drag.n, n), b: Math.max(drag.n, n) }; paintSel();
});
document.addEventListener('mouseup', () => {
  if (!drag) return;
  drag = null; dragged = true; S.compose = { ...S.sel }; S.draft = ''; S.reply = null; render();
  const ta = $('.desk .inl textarea'); if (ta) ta.focus();
  setTimeout(() => { dragged = false; }, 0);
});

/* phone: swipe between files */
let sw = null;
document.addEventListener('pointerdown', (e) => { if (e.target.closest('.phone .scr.swipe') && !e.target.closest('.th')) sw = { x: e.clientX, y: e.clientY }; });
document.addEventListener('pointerup', (e) => {
  if (!sw) return;
  const dx = e.clientX - sw.x, dy = e.clientY - sw.y; sw = null;
  if (Math.abs(dx) < 64 || Math.abs(dx) < Math.abs(dy) * 1.8) return;
  const to = S.file + (dx < 0 ? 1 : -1); if (to < 0 || to >= D.files.length) return;
  swiped = true; setTimeout(() => { swiped = false; }, 50); setFile(to, dx < 0 ? 1 : -1); render();
});
document.addEventListener('pointercancel', () => { sw = null; });

/* keys */
document.addEventListener('keydown', (e) => {
  if (e.target.matches('textarea, input, select') || e.metaKey || e.ctrlKey || e.altKey) { if (e.key === 'Escape') e.target.blur(); return; }
  if (e.key === 'Escape') { if (S.busy) return; Object.assign(S, { rv: null, mg: null, compose: null, sel: null, sheet: null, reply: null }); return render(); }
  if (D.kind !== 'pr' || !D.pr || S.rv || S.mg) return;
  const k = e.key, diff = S.tab === 'files' && S.sub === 'diff' && D.files.length > 0;
  if (k === 'r' && canReview()) { e.preventDefault(); ACT.review(); render(); const ta = $('.ovl textarea'); if (ta && DEV === 'desk') ta.focus(); return; }
  if (!diff) return;
  if (k === 'j' || k === 'k') { setFile(S.file + (k === 'j' ? 1 : -1), k === 'j' ? 1 : -1); render(); }
  else if (k === 'n' || k === 'p') {
    const ids = $$('.th').map((t) => t.dataset.thread); if (!ids.length) return;
    let i = ids.indexOf(S.focus); i = i < 0 ? (k === 'n' ? 0 : ids.length - 1) : (i + (k === 'n' ? 1 : -1) + ids.length) % ids.length;
    S.focus = ids[i]; S.goto = { thread: ids[i] }; render();
  } else if (k === 'v') { toggleViewed(S.file, DEV); render(); }
  else if (k === 'u' || k === 's') { S.dview = k === 'u' ? 'unified' : 'split'; render(); }
});
/* the current file follows the scroll on the desktop */
document.addEventListener('scroll', (e) => {
  const scr = e.target; if (DEV !== 'desk' || !scr.classList || !scr.classList.contains('scr')) return;
  const cards = $$('.df', scr); if (!cards.length) return;
  const top = scr.getBoundingClientRect().top + 140; let cur = 0;
  cards.forEach((c, i) => { if (c.getBoundingClientRect().top <= top) cur = i; });
  if (cur !== S.file) { S.file = cur; cards.forEach((c, i) => c.classList.toggle('cur', i === cur)); $$('.rail .fr', scr).forEach((r) => r.classList.toggle('cur', +r.dataset.f === cur)); }
}, true);
addEventListener('resize', layout);

/* ---------- start ---------- */
(async () => {
  await A.ready;
  applyTheme(A.theme); A.on('theme', applyTheme);
  A.on('textScale', refit); // a name cut to its line is measured: measure it again at the new size
  const p = A.params || {};
  Object.assign(D, { kind: A.view === 'issue' ? 'issue' : A.view === 'prs' ? 'prs' : 'pr', repo: p.repo || '', n: Number(p.n) || 0 });
  S.dview = (A.settings || {}).layout === 'split' ? 'split' : 'unified';
  if (D.kind === 'prs' && p.repo) S.lscope = 'repo';
  // Opened on a search (aimeros gh prs --search "…"): the field says it, and the list is what it finds.
  if (D.kind === 'prs' && p.q) { S.lq = String(p.q); S.lseg = 'found'; }
  D.origin = `https://${String((A.settings || {}).host || 'github.com').trim() || 'github.com'}`;
  D.want = A.link || null;
  A.on('link', (d) => { D.want = d && d.url; applyLink(); });
  if (document.fonts) { document.fonts.ready.then(refit); if (document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', refit); }
  // The plugin's settings changed: what counts as generated or large may have, and so the order of the files.
  A.on('settings', () => {
    S.dview = (A.settings || {}).layout === 'split' ? 'split' : 'unified';
    if (D.files.length) { D.files = order(D.files); Object.assign(S, { file: 0, sel: null, compose: null, exp: {}, more: {}, loaded: {}, fopen: {} }); D.texts = {}; buildThreads(); }
    if (last) render();
  });
  layout();
  if (D.kind !== 'prs' && !(D.repo && D.n)) { D.err = Object.assign(new Error('This pane names no pull request or issue. Open one with aimeros gh pr <url | owner/repo#n | n>.'), { status: 400 }); return render(); }
  render();
  await load();
  // Checks that are still running are asked again while the pane is the one showing and nobody is writing.
  // Not either while a list has more than its first page on screen or is being searched: a refresh starts it over.
  const paged = () => D.kind === 'prs' && D.list && (S.lmore || ['mine', 'asked', 'here', 'found'].some((k) => D.list.pages && D.list.pages[k] && D.list[k].length > 50));
  const idle = () => !S.busy && !S.rv && !S.mg && !S.compose && !S.reply && !S.sel && !drag && !paged() && !(document.activeElement && document.activeElement.matches('textarea, input'));
  setInterval(() => { if (A.visible !== false && D.kind === 'pr' && D.pr && D.pr.checks.pending && idle()) loadPr(true); }, 30000);
  A.on('visible', (v) => {
    if (!v || !D.at || !idle()) return;
    if (Date.now() - D.at > 60000) return load();
    // A list shown again: a pull request merged or made ready from its own pane since is no longer what it says.
    if (D.kind === 'prs' && D.list) A.get('/changed').then((c) => { if (D.list && c.stamp !== D.list.stamp && idle()) load(true); }, () => {});
  });
})();
