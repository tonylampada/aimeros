// The state → HTML. Every function here reads S (what the user is looking at) and D (what GitHub said), both
// declared in app.js, and returns a string; nothing here touches the DOM or the network. Text that came from
// GitHub goes through esc(); the bodies of comments arrive as HTML GitHub already rendered and cleaned.
/* global S, D, DEV, WIDE, isViewed, isOpen, threadsOf, pendCount, canReview, checkKey, mergeFits, mergeAsks */
const { esc, nf, plural, ago, rangeLabel } = GH;

/* ---------- icons (the app's stroke style) ---------- */
const I = {
  pr: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M6 8.5v7M18 15.5V10a3 3 0 0 0-3-3h-3.5m2.5-2.5L11.5 7 14 9.5"/>',
  issue: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  commit: '<circle cx="12" cy="12" r="3.2"/><path d="M3 12h5.8M15.2 12H21"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  chevR: '<path d="M9.5 5.5L16 12l-6.5 6.5"/>', chevL: '<path d="M14.5 5.5L8 12l6.5 6.5"/>', chevD: '<path d="M5.5 9.5L12 16l6.5-6.5"/>',
  file: '<path d="M13.5 3.5H7A1.5 1.5 0 0 0 5.5 5v14A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V8.5z"/><path d="M13.5 3.5v5h5"/>',
  files: '<path d="M4 6.5h16M4 12h16M4 17.5h10"/>',
  comment: '<path d="M5 5h14a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 16h-7l-4.5 3.5V16H5a1.5 1.5 0 0 1-1.5-1.5v-8A1.5 1.5 0 0 1 5 5z"/>',
  ext: '<path d="M13.5 4.5h6v6M19.5 4.5L11 13M17.5 14v4a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 18V8A1.5 1.5 0 0 1 6 6.5h4"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  unfold: '<path d="M8 8.5l4-4 4 4M8 15.5l4 4 4-4"/>',
  warn: '<path d="M12 4l9 15.5H3z"/><path d="M12 10v4.5M12 17.1v.4"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>',
  spin: '<path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  chat: '<path d="M4.5 12a7.5 7.5 0 1 1 3.3 6.2L4 19.5l1.2-3.6A7.4 7.4 0 0 1 4.5 12z"/>',
  cols: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M12 5v14"/>',
  rows: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M7 10h10M7 14h7"/>',
  trash: '<path d="M5 7h14M9.5 7V5h5v2M7 7l.8 12.5h8.4L17 7"/>',
  lock: '<rect x="5.5" y="10.5" width="13" height="9" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.1 2.1M15.9 15.9L18 18M18 6l-2.1 2.1M8.1 15.9L6 18"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  tree: '<path d="M6 4.5v11.5a2 2 0 0 0 2 2h3M6 9.5h5"/><path d="M14 9.5h5M14 18h5"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  merge: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="12" r="2.5"/><path d="M6 8.5v7M6 8.5c0 3 3 3.5 9.5 3.5"/>',
};
const ic = (n, cls = '') => `<svg viewBox="0 0 24 24"${cls ? ` class="${cls}"` : ''}>${I[n] || ''}</svg>`;

/* ---------- shared bits ---------- */
const isMe = (p) => !!(p && D.viewer && p.login === D.viewer);
const who = (p) => (isMe(p) ? 'You' : esc(p ? p.login : 'ghost'));
function av(p, cls = '', st = '') {
  p = p || { login: 'ghost' };
  const src = p.avatar ? `${p.avatar}${p.avatar.includes('?') ? '&' : '?'}s=64` : '';
  return `<span class="av ${cls}${p.bot ? ' bot' : ''}" style="--c:${isMe(p) ? 'var(--acc)' : `hsl(${GH.hue(p.login)} 52% 60%)`}" title="${esc(p.login)}">${esc(GH.initials(p.login))}${src ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}${st ? `<i class="st ${st}">${ic(st === 'ok' ? 'check' : st === 'bad' ? 'x' : 'clock')}</i>` : ''}</span>`;
}
// A comment's words on one line, still safe to put in the page (tags gone, entities kept).
const plain = (html) => String(html || '').replace(/<(style|script)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const FL = () => (D.files.length ? D.files : D.pre);
// A path that wraps where it reads well: a folder after a "/", a name at a ".", "-", "_" or a capital.
const dirHtml = (dir) => GH.dirParts(dir).map((x) => `<span class="ps">${esc(x)}</span>`).join('<wbr>');
const nameHtml = (name) => GH.nameParts(name).map(esc).join('<wbr>');
const pathHtml = (f) => `${f.dir ? `<span class="dir">${dirHtml(f.dir + '/')}</span><wbr>` : ''}<b>${nameHtml(f.name)}</b>`;
// The diff is in two columns when the user asked for it and the pane has the room (app.js, layout).
const isSplit = () => S.dview === 'split' && WIDE;
const KIND = { lock: ['Lock file', 'lock'], gen: ['Generated', 'gear'], large: ['Large', 'file'] };
const short = (repo) => String(repo || '').split('/').pop();
// A label in GitHub's own colour, as a tint of it: it reads on a dark theme and on a light one.
const lab = (l, more = '') => `<span class="lb" style="--c:#${/^[0-9a-f]{6}$/i.test(l.color) ? l.color : '999999'}"${more}>${esc(l.name)}</span>`;
const pm = (f) => `<span class="pm num"><span class="a">+${nf(f.add)}</span><span class="d">−${nf(f.del)}</span></span>`;
function bars5(f) { const tot = f.add + f.del, a = tot ? Math.round((f.add / tot) * 5) : 0; return `<span class="bars5">${[0, 1, 2, 3, 4].map((i) => `<i class="${i < a ? 'a' : tot ? 'd' : ''}"></i>`).join('')}</span>`; }
const vbox = (fi) => `<button class="vw${isViewed(fi) ? ' on' : ''}" data-a="viewed" data-f="${fi}" title="Viewed" aria-label="Viewed" aria-pressed="${isViewed(fi)}"><i>${ic('check')}</i></button>`;
function progress(cls = '') { const N = D.files.length, n = D.files.filter((f, i) => isViewed(i)).length; return `<span class="prog ${cls}"><span class="pb"><i style="width:${N ? (n / N) * 100 : 0}%"></i></span><span class="num"><b>${n}</b> of ${N} viewed</span></span>`; }
function reviewBtn(dev) {
  if (!canReview()) return '';
  const n = pendCount();
  if (n) return `<button class="btn pri rv" data-a="review">${dev === 'phone' ? 'Review' : 'Finish review'}<span class="n num">${n}</span></button>`;
  return `<button class="btn rv" data-a="review">${S.submitted ? ic('check') : ''}${S.submitted ? 'Reviewed' : 'Review'}</button>`;
}
const RK = { approve: ['Approve', 'check', 'ok', 'approved'], changes: ['Request changes', 'x', 'bad', 'requested changes'], comment: ['Comment', 'comment', 'acc', 'commented'] };
const waiting = (text) => `<div class="empty wait"><span class="spinner"></span>${esc(text)}</div>`;

/* ---------- something to act on: gh is not logged in, GitHub said no ---------- */
function oops(e) {
  const login = e.status === 401, nogh = e.status === 503, hint = (e.body && e.body.hint) || (login ? 'gh auth login' : '');
  const title = login ? 'gh is not logged in on this machine' : nogh ? 'gh, the GitHub CLI, is not installed on this machine' : 'GitHub did not answer that';
  const text = login ? "The plugin uses the GitHub CLI's login. Nothing is stored in AimerOS. Run this in a terminal on the server, then try again."
    : nogh ? 'Install it on the server from cli.github.com, log in with gh auth login, then try again.' : esc(e.message);
  return `<div class="oops"><div class="warnbox"><div class="wh">${ic('warn')}<div><b>${title}</b><span>${text}</span></div></div>
    ${login ? `<div class="cmd"><span class="p">$</span><code>${esc(hint)}</code><button class="btn ghost" data-a="copy" data-text="${esc(hint)}">${ic('copy')}Copy</button></div>` : ''}
    <div class="acts"><button class="btn pri" data-a="retry">${login || nogh ? 'Check again' : 'Try again'}</button></div></div></div>`;
}

/* ---------- PR header + tabs ---------- */
const PILL = { open: ['open', 'pr', 'Open'], draft: ['draft', 'pr', 'Draft'], merged: ['merged', 'pr', 'Merged'], closed: ['closed', 'x', 'Closed'] };
const pill = (state, icon) => { const p = PILL[state] || PILL.open; return `<span class="pill ${p[0]}">${ic(icon || p[1])}${p[2]}</span>`; };
function reviewers() {
  const r = D.pr.review, asked = new Set(r.requested), list = [];
  for (const p of r.reviewers) { if (p.state === 'pending') continue; list.push([p, asked.has(p.login) ? 'wait' : p.state === 'approved' ? 'ok' : p.state === 'changes_requested' ? 'bad' : '']); asked.delete(p.login); }
  for (const login of asked) list.push([{ login }, 'wait']);
  const mine = r.reviewers.find((p) => isMe(p) && p.state !== 'pending'), word = { approved: 'approved', changes_requested: 'requested changes', commented: 'commented', dismissed: 'reviewed' };
  const text = D.viewer && r.requested.includes(D.viewer) ? 'Your review is requested' : mine ? `You ${word[mine.state] || 'reviewed'} ${ago(mine.at)}`
    : { approved: 'Approved', changes_requested: 'Changes requested', review_required: 'Review required' }[r.decision] || '';
  return { html: list.length ? `<span class="avs">${list.slice(0, 6).map(([p, st]) => av(p, 'lg', st)).join('')}</span>` : '', line: GH.reviewLine(r.reviewers) || (list.length ? 'Waiting for review' : 'No reviews yet'), text };
}
function checkBar(c) { return `<span class="cbar">${c.items.slice(0, 60).map((x) => `<i class="${x.state === 'fail' ? 'bad' : x.state === 'pending' ? 'run' : ''}"></i>`).join('')}</span>`; }
// Where the pull request stands with merging, and the one thing to do about it. The button only opens the
// sheet that asks: nothing is merged, made ready or set to merge by itself before the user confirms there.
const MG_ICON = { ready: 'check', unstable: 'warn', draft: 'pr', auto: 'clock', conflicts: 'x', checks: 'x', changes: 'x', review: 'eye', running: 'clock', behind: 'warn', blocked: 'lock', checking: 'spin', queue: 'clock' };
const MG_BTN = { merge: ['okb', 'Merge…'], ready: ['pri', 'Ready for review…'], auto: ['', 'Enable auto-merge…'], 'auto-off': ['', 'Disable auto-merge…'], github: ['', 'Open on GitHub'] };
function mergeTile() {
  const st = GH.mergeState(D.pr);
  if (!st || !D.viewer) return '';
  const b = MG_BTN[st.act];
  const btn = !b ? '' : st.act === 'github' ? `<button class="btn" data-a="ext" data-url="${esc(D.pr.url)}">${ic('ext')}${b[1]}</button>` : `<button class="btn ${b[0]}" data-a="merge" data-m="${st.act}">${st.act === 'merge' ? ic('merge') : ''}${b[1]}</button>`;
  return `<div class="tile mg ${st.tone}" data-mg="${st.kind}"><span class="tl1">Merge</span><span class="mgr"><span class="mgi${st.kind === 'checking' && mergeAsks < 5 ? ' spinning' : ''}">${ic(MG_ICON[st.kind] || 'merge')}</span><span class="mgt"><b>${esc(st.title)}</b><small>${esc(st.text)}</small></span>${btn}</span></div>`;
}
function prHeader(dev) {
  const p = D.pr, r = reviewers(), c = p.checks, all = FL(), code = all.filter((f) => !f.kind), bulk = all.length - code.length;
  const sum = (k) => code.reduce((s, f) => s + f[k], 0);
  const chips = `${c.failed ? `<span class="chip bad">${ic('x')}${c.failed} failing</span>` : ''}${c.pending ? `<span class="chip warn">${ic('clock')}${c.pending} running</span>` : ''}${c.passed ? `<span class="chip ok">${ic('check')}${c.passed} passed</span>` : ''}`;
  return `<header class="ph"><div class="wrap">
    <div class="crumb"><button class="back" data-a="open-list">${ic('chevL')}Pull requests</button><span class="rp grow">${esc(p.repo)}</span><button class="ib" data-a="ext" data-url="${esc(p.url)}" title="Open on GitHub" aria-label="Open on GitHub">${ic('ext')}</button></div>
    <h1>${esc(p.title)} <span class="hn">#${p.n}</span></h1>
    <div class="meta">${pill(p.state)}${av(p.author)}<b>${esc(p.author.login)}</b><span class="brs"><span class="br">${esc(p.head)}</span><span class="arr">→</span><span class="br base">${esc(p.base)}</span></span>
      <span class="pm num"><span class="a">+${nf(sum('add'))}</span><span class="d">−${nf(sum('del'))}</span></span><span class="sep xs-hide">in ${plural(code.length, 'file')}${bulk ? `, plus ${bulk} generated or large` : ''}</span></div>
    ${p.labels.length ? `<div class="labs">${p.labels.map((l) => lab(l)).join('')}</div>` : ''}
    <div class="tiles">
      <button class="tile" data-a="tab" data-t="checks"><span class="tl1">Checks</span><span class="tl2">${chips || '<span>No checks on this commit</span>'}</span>${c.total ? checkBar(c) : ''}</button>
      <div class="tile"><span class="tl1">Reviews</span><span class="tl2">${r.html}<span>${r.line}</span></span>${r.text ? `<span class="tl3">${r.text}</span>` : ''}</div>
      ${mergeTile()}
    </div></div></header>`;
}
function tabs(dev) {
  const c = D.pr.checks, t = (id, label, extra = '') => `<button class="tab${S.tab === id ? ' on' : ''}" data-a="tab" data-t="${id}">${label}${extra}</button>`;
  return `<nav class="tabs"><div class="wrap">${t('conv', 'Conversation')}${t('files', 'Files', `<span class="c num">${FL().length || D.pr.changedFiles}</span>`)}${t('checks', 'Checks', c.failed ? `<span class="dot" title="${c.failed} failing"></span>` : '')}${reviewBtn(dev)}</div></nav>`;
}

/* ---------- conversation ---------- */
function tref(t) {
  const f = D.files[t.f], nm = f ? f.name : short(t.path);
  return `<button class="tref" data-a="jump-thread" data-t="${esc(t.id)}"><code>${esc(nm)}${t.n ? ':' + t.n : ''}</code><span>${plain(t.comments[0].html)}</span>${t.state === 'open' ? '' : `<span class="chip" style="flex:none">${t.state === 'resolved' ? 'Resolved' : 'Outdated'}</span>`}${ic('chevR')}</button>`;
}
const evRow = (icon, cls, html) => `<div class="ti"><span class="ico ${cls}">${ic(icon)}</span><div class="ev">${html}</div></div>`;
const when = (at) => (at ? `<time>· ${ago(at)}</time>` : '');
function commentCard(t, tag = '') {
  if (t.author.bot) {
    const open = !!S.bot[t.id];
    return `<div class="ti" data-cid="${t.dbId}"><span class="ico">${ic('gear')}</span><div class="ev"><div class="botline">${av(t.author)}<span><b>${esc(t.author.login)}</b> · ${plain(t.html).slice(0, 120)}</span><button data-a="bot" data-id="${esc(t.id)}">${open ? 'Hide' : 'Show'}</button></div>${open ? `<div class="card" style="margin-top:8px"><div class="md">${t.html}</div></div>` : ''}</div></div>`;
  }
  return `<div class="ti" data-cid="${t.dbId}"><span class="ico">${ic('comment')}</span><div class="card"><div class="by">${av(t.author)}<span class="grow"><b>${who(t.author)}</b> commented</span>${tag}<time>${ago(t.at)}</time></div><div class="md">${t.html}</div></div></div>`;
}
function composer0(placeholder) {
  if (!D.viewer) return '';
  return `<div class="sec" style="padding-bottom:40px"><div class="comp"><textarea data-a="cdraft" placeholder="${placeholder}">${esc(S.cdraft)}</textarea><div class="cbar2"><span class="hint">Markdown works</span><button class="btn pri" data-a="post-comment"${S.busy ? ' disabled' : ''}>Comment</button></div></div></div>`;
}
function conv() {
  const p = D.pr, tl = p.timeline, out = [];
  const commit = (c) => `<div class="cm"><code>${esc(c.short)}</code><span>${esc(c.message)}</span>${c.checks === 'success' || c.checks === 'failure' || c.checks === 'error' ? `<i class="dotc${c.checks === 'success' ? '' : ' bad'}" title="${c.checks === 'success' ? 'Checks passed' : 'Checks failing'}"></i>` : ''}</div>`;
  for (let i = 0; i < tl.length; i++) {
    const t = tl[i], a = t.actor;
    if (t.type === 'commit') {
      const run = [t]; while (tl[i + 1] && tl[i + 1].type === 'commit' && tl[i + 1].author.login === t.author.login) run.push(tl[++i]);
      out.push(evRow('commit', '', `<b>${esc(t.author.login)}</b> pushed ${plural(run.length, 'commit')} ${when(run[run.length - 1].at)}<div class="commits">${run.map(commit).join('')}</div>`));
    } else if (t.type === 'comment') out.push(commentCard(t));
    else if (t.type === 'review') {
      if (t.state === 'pending') continue;
      const refs = D.threads.filter((x) => x.rid === t.id), k = { approved: ['check', 'ok', 'approved'], changes_requested: ['x', 'bad', 'requested changes'], dismissed: ['comment', '', 'reviewed, then it was dismissed'] }[t.state];
      if (!k && !t.html && !refs.length) continue; // a reply in a thread comes as a review of its own: the thread shows it
      out.push(`<div class="ti" data-cid="${t.dbId}"><span class="ico ${k ? k[1] : ''}">${ic(k ? k[0] : 'comment')}</span><div class="card"><div class="by">${av(t.author)}<span class="grow"><b>${who(t.author)}</b> ${k ? `<span class="rvk ${k[1]}">${k[2]}</span>` : 'commented'}</span><time>${ago(t.at)}</time></div>${t.html ? `<div class="md">${t.html}</div>` : ''}${refs.map(tref).join('')}${!refs.length && t.comments ? `<div class="botline">${plural(t.comments, 'inline comment')} with this review</div>` : ''}</div></div>`);
    } else if (t.type === 'merged') out.push(evRow('pr', 'acc', `<b>${who(a)}</b> merged this${t.into ? ` into <code>${esc(t.into)}</code>` : ''} ${when(t.at)}`));
    else if (t.type === 'closed') out.push(evRow('x', 'bad', `<b>${who(a)}</b> closed this ${when(t.at)}`));
    else if (t.type === 'reopened') out.push(evRow('pr', 'ok', `<b>${who(a)}</b> reopened this ${when(t.at)}`));
    else if (t.type === 'ready') out.push(evRow('eye', '', `<b>${who(a)}</b> marked this ready for review ${when(t.at)}`));
    else if (t.type === 'force_push') out.push(evRow('commit', '', `<b>${who(a)}</b> force-pushed the branch ${when(t.at)}`));
    else if (t.type === 'review_requested') out.push(evRow('eye', 'acc', `<b>${who(a)}</b> asked ${t.reviewer && t.reviewer === D.viewer ? 'for your review' : t.reviewer ? `<b>${esc(t.reviewer)}</b> for a review` : 'for a review'} ${when(t.at)}`));
  }
  return `<div class="wrap"><div class="sec"><div class="card desc"><div class="by">${av(p.author)}<span class="grow"><b>${who(p.author)}</b> opened this ${ago(p.createdAt)}</span></div><div class="md">${p.html || '<p style="color:var(--fg-3)">No description.</p>'}</div></div></div>
  <div class="tl">${out.join('')}</div>${composer0('Add a comment to the conversation') || '<div style="height:40px"></div>'}</div>`;
}

/* ---------- files list ---------- */
function fileRow(fi, flat) {
  const f = D.files[fi], th = threadsOf(fi), nc = th.reduce((s, t) => s + t.comments.length, 0), pend = th.some((t) => t.comments.some((c) => c.pend));
  return `<div class="fr${isViewed(fi) ? ' viewed' : ''}${fi === S.file && S.sub === 'diff' ? ' cur' : ''}" data-a="open-file" data-f="${fi}" role="button" tabindex="0" title="${esc(f.p)}"><span class="gst ${f.st}">${f.st}</span>
    <span class="fn">${flat ? pathHtml(f) : `<b>${nameHtml(f.name)}</b>`}</span>${f.kind ? `<span class="tagk">${KIND[f.kind][0]}</span>` : ''}
    ${nc ? `<span class="cc${pend ? ' pend' : ''}" title="${plural(nc, 'comment')}${pend ? ', some pending' : ''}">${ic('comment')}${nc}</span>` : ''}${pm(f)}${bars5(f)}${vbox(fi)}</div>`;
}
function fileGroups(compact) {
  const keep = (fi) => S.ffilter === 'all' || compact || (S.ffilter === 'todo' ? !isViewed(fi) : threadsOf(fi).length > 0);
  const idx = D.files.map((f, i) => i), code = idx.filter((i) => !D.files[i].kind && keep(i)), bulk = idx.filter((i) => D.files[i].kind && keep(i));
  let h = '';
  if (S.fview === 'tree' || compact) {
    const dirs = []; for (const i of code) { const d = D.files[i].dir; let g = dirs.find((x) => x.d === d); if (!g) dirs.push((g = { d, list: [] })); g.list.push(i); }
    h += dirs.map((g) => `<div class="flh">${dirHtml(g.d + '/')}</div><div class="flist">${g.list.map((i) => fileRow(i, false)).join('')}</div>`).join('');
  } else if (code.length) h += `<div class="flist" style="margin-top:4px">${code.map((i) => fileRow(i, true)).join('')}</div>`;
  if (bulk.length) h += `<div class="genl"><div class="flh gen">${compact ? 'Generated and large' : 'Generated, lock and large files'} · ${bulk.length}</div><div class="flist">${bulk.map((i) => fileRow(i, true)).join('')}</div></div>`;
  return h || `<div class="empty">${S.ffilter === 'cm' ? 'No file has comments.' : 'Nothing left here. Every file is viewed.'}</div>`;
}
function diffPending() {
  if (D.diffErr) return `<div class="wrap"><div class="note">${ic('warn')}<span>The diff did not load: ${esc(D.diffErr)}</span><button class="lk" data-a="retry-diff">Try again</button></div></div>`;
  if (D.diffAt && !D.files.length) return '<div class="wrap"><div class="empty">This pull request changes no files.</div></div>';
  return `<div class="wrap">${waiting('Loading the diff…')}</div>`;
}
function filesList() {
  if (!D.files.length) return diffPending();
  const N = D.files.length, todo = D.files.filter((f, i) => !isViewed(i)).length, wc = D.files.filter((f, i) => threadsOf(i).length).length;
  const fb = (id, label, n) => `<button class="${S.ffilter === id ? 'on' : ''}" data-a="ffilter" data-v="${id}">${label} <span class="c num">${n}</span></button>`;
  return `<div class="wrap" style="padding-bottom:50px"><div class="fltop">${progress()}<span class="grow"></span>
    <span class="seg fseg">${fb('all', 'All', N)}${fb('todo', 'To review', todo)}${fb('cm', 'Comments', wc)}</span>
    <span class="seg vseg"><button class="${S.fview === 'tree' ? 'on' : ''}" data-a="fview" data-v="tree" title="Group by folder">${ic('tree')}</button><button class="${S.fview === 'flat' ? 'on' : ''}" data-a="fview" data-v="flat" title="Flat list">${ic('files')}</button></span></div>
    ${fileGroups(false)}</div>`;
}

/* ---------- diff ---------- */
const inSel = (fi, s, n) => S.sel && S.sel.f === fi && S.sel.s === s && n >= S.sel.a && n <= S.sel.b;
const sideOf = (it) => (it.t === '-' ? ['o', it.o] : ['n', it.n]);
const PAGE = 200, GAP_ALL = 40, GAP_STEP = 20;
function gapRow(g, dev) {
  if (g.band) return `<div class="gap">${ic('unfold')}<span class="gl">Starts at line ${g.at}</span><span class="ctx">${esc(g.label)}</span></div>`;
  const busy = S.expanding === g.id, verb = dev === 'phone' ? 'Show' : 'Expand';
  const ctx = `<span class="ctx">${esc(g.label)}</span>`, off = busy ? ' disabled' : '';
  // A short gap opens whole. A long one opens a step at a time, from either end: what is wanted is the code around the change.
  if (g.n == null || g.n <= GAP_ALL) return `<button class="gap" data-a="expand" data-k="${g.id}" data-d="${g.n == null ? 'down' : 'all'}"${off}>${ic('unfold')}<span class="gl">${busy ? 'Loading…' : g.n == null ? `${verb} the lines below` : `${verb} ${plural(g.n, 'unchanged line')}`}</span>${ctx}</button>`;
  const b = (d, text, title) => `<button data-a="expand" data-k="${g.id}" data-d="${d}" title="${title}"${off}>${text}</button>`;
  return `<div class="gap parts">${ic('unfold')}<span class="gl">${busy ? 'Loading…' : plural(g.n, 'unchanged line')}</span>${g.head ? '' : b('down', `↓ ${GAP_STEP}`, `Show ${GAP_STEP} more lines under the code above`)}${g.tail ? '' : b('up', `↑ ${GAP_STEP}`, `Show ${GAP_STEP} more lines over the code below`)}${b('all', 'All', 'Show all of them')}${ctx}</div>`;
}
const hold = (icon, title, text, btn = '') => `<div class="hold">${ic(icon)}<span class="grow"><b>${title}</b><small>${text}</small></span>${btn}</div>`;
function fileBody(fi, dev) {
  const f = D.files[fi];
  if (f.binary) return hold('file', 'Binary file', 'There are no lines to show.');
  if (!f.items.length) return hold('file', f.st === 'R' ? 'Renamed' : 'No changed lines', f.st === 'R' ? `From ${esc(f.old)}, with nothing changed inside.` : 'The diff has no lines for this file.');
  if (f.kind && !S.loaded[fi]) {
    const m = { lock: ['Lock file', 'Lock files are hidden until you ask. Nobody reviews these line by line.'], gen: ['Generated file', 'It is built from other files. Review the source, not the output.'], large: ['Large diff', `${nf(f.add + f.del)} changed lines. It loads in pages so the pane stays fast.`] }[f.kind];
    return hold(KIND[f.kind][1], m[0], m[1], `<button class="btn" data-a="load" data-f="${fi}">Load diff</button>`);
  }
  const all = GH.nodes(f, S.exp, D.texts[fi] == null ? null : D.texts[fi], String(fi)), limit = S.more[fi] || (f.kind ? PAGE : 1500), list = all.slice(0, limit);
  const split = isSplit(), tmap = {}, mine = threadsOf(fi), put = new Set(), can = !!D.viewer;
  for (const t of mine) if (t.n && !t.loose) (tmap[t.s + t.n] = tmap[t.s + t.n] || []).push(t);
  const after = (s, n) => (tmap[s + n] || []).map((t) => { put.add(t.id); return thread(t, dev); }).join('') + (dev === 'desk' && S.compose && S.compose.f === fi && S.compose.s === s && S.compose.b === n ? composer() : '');
  let h = '';
  if (!split) {
    for (const it of list) {
      if (it.gap || it.band) { h += gapRow(it, dev); continue; }
      const [s, n] = sideOf(it), ok = can && !it.ex, cls = (it.t === '+' ? ' add' : it.t === '-' ? ' del' : it.ex ? ' ex' : '') + (inSel(fi, s, n) ? ' sel' : ''), sg = it.t === '+' ? '+' : it.t === '-' ? '−' : '';
      const code = `<span class="cd" style="--i:${GH.indent(it.s)}">${GH.paint(it.s, f.lang, it.hi)}</span>`, at = `data-f="${fi}" data-s="${s}" data-n="${n}"${it.ex ? '' : ` data-h="${it.h}"`}`, gut = ok ? ' data-gut' : '';
      h += dev === 'phone'
        ? `<div class="ln${cls}"${ok ? ' data-a="line"' : ''} ${at}><span class="no num">${n}</span><span class="sg">${sg}</span>${code}</div>`
        : `<div class="ln${cls}" ${at}><span class="no num"${gut}>${it.o && it.t !== '+' ? it.o : ''}</span><span class="no num"${gut}>${it.n && it.t !== '-' ? it.n : ''}</span><span class="sg">${sg}</span>${code}${ok ? `<button class="addc" data-gut title="Comment on this line. Drag for a range.">${ic('plus')}</button>` : ''}</div>`;
      if (!it.ex || it.t === ' ') h += after(s, n);
    }
  } else {
    const half = (it, side) => {
      if (!it) return '<div class="half none"></div>';
      const n = side === 'o' ? it.o : it.n, s = it.t === ' ' ? 'n' : side, sn = it.t === ' ' ? it.n : n, ok = can && !it.ex;
      return `<div class="half${it.t === '+' ? ' add' : it.t === '-' ? ' del' : ''}${inSel(fi, s, sn) ? ' sel' : ''}"${dev === 'phone' && ok ? ' data-a="line"' : ''} data-f="${fi}" data-s="${s}" data-n="${sn}"${it.ex ? '' : ` data-h="${it.h}"`}><span class="no num"${ok ? ' data-gut' : ''}>${n}</span><span class="cd" style="--i:${GH.indent(it.s)}">${GH.paint(it.s, f.lang, it.hi)}</span></div>`;
    };
    for (const r of GH.pairs(list)) {
      if (r.gap || r.band) { h += gapRow(r, dev); continue; }
      h += `<div class="ln2">${half(r.L, 'o')}${half(r.R, 'n')}</div>`;
      if (r.L && r.L.t === '-') h += after('o', r.L.o);
      if (r.R) h += after('n', r.R.n);
    }
  }
  if (all.length > limit) h += `<button class="more" data-a="more" data-f="${fi}">Showing ${nf(limit)} of ${nf(all.length)} lines · Load ${PAGE} more</button>`;
  // A thread whose line the diff no longer has (the code moved on), or that sits below what is loaded.
  h += mine.filter((t) => !put.has(t.id)).map((t) => thread(t, dev)).join('');
  return `<div class="dif">${h}</div>`;
}
function composer() {
  const c = S.compose;
  return `<div class="inl"><div class="comp"><div class="cl">Comment on <b>${rangeLabel(c.a, c.b)}</b></div><textarea data-a="draft" placeholder="Leave a comment. Markdown works.">${esc(S.draft)}</textarea>
    <div class="cbar2"><span class="hint">Stays in your pending review until you submit</span><button class="btn ghost" data-a="comp-cancel">Cancel</button><button class="btn" data-a="comp-now"${S.busy ? ' disabled' : ''}>Comment now</button><button class="btn pri" data-a="comp-add">Add to review</button></div></div></div>`;
}
function thread(t, dev) {
  const onlyPend = t.comments.every((c) => c.pend), shut = t.state !== 'open' && !S.open[t.id], id = esc(t.id);
  const first = plain(t.comments[0].html), where = t.n ? rangeLabel(t.a, t.n, 1) : 'This file', by = t.comments[0].who;
  let head;
  if (onlyPend) head = `<span class="chip warn">Pending</span><span class="grow">${where} · only you see this until you submit</span><button class="lk" data-a="del-thread" data-t="${id}">Delete</button>`;
  else if (t.state === 'resolved') head = `<span class="chip ok">${ic('check')}Resolved</span><span class="grow">${shut ? `${who(by)}: ${first}` : `${where}${t.by ? ` · by ${t.by === D.viewer ? 'you' : esc(t.by)}` : ''}`}</span><button class="lk" data-a="toggle-thread" data-t="${id}">${shut ? 'Show' : 'Hide'}</button>${shut || !t.canUnresolve ? '' : `<button class="lk" data-a="resolve" data-t="${id}">Reopen</button>`}`;
  else if (t.state === 'outdated') head = `<span class="chip">${ic('clock')}Outdated</span><span class="grow">${shut ? `${who(by)}: ${first}` : `The code changed since${t.sha ? ` ${esc(t.sha)}` : ' this was written'}`}</span><button class="lk" data-a="toggle-thread" data-t="${id}">${shut ? 'Show' : 'Hide'}</button>`;
  else head = `${ic('comment')}<span class="grow"><b>${where}</b> · ${plural(t.comments.length, 'comment')}</span><button class="lk" data-a="send-thread" data-t="${id}" title="Hand this thread to the agent in this space">Send to chat</button>${t.canResolve ? `<button class="lk" data-a="resolve" data-t="${id}">Resolve</button>` : ''}`;
  let body = '';
  if (!shut) {
    if (t.state === 'outdated' && t.old) body += `<div class="outd">${esc(t.old)}</div>`;
    body += t.comments.map((c) => `<div class="tc${c.pend ? ' pend' : ''}">${av(c.who)}<div><div class="who"><b>${who(c.who)}</b>${c.who.login === D.pr.author.login ? '<span class="chip">Author</span>' : ''}${c.pend ? '<span class="chip warn">Pending</span>' : `<time>${ago(c.at)}</time>`}${c.pend && !onlyPend ? `<span class="grow"></span><button class="lk dl" style="font-size:calc(12px * var(--ts));color:var(--fg-3)" data-a="del-comment" data-d="${c.di}">Delete</button>` : ''}</div><div class="md">${c.html}</div></div></div>`).join('');
    if (S.reply === t.id) body += `<div class="comp"><textarea data-a="draft" placeholder="Reply to ${esc(by.login)}">${esc(S.draft)}</textarea><div class="cbar2"><span class="hint"></span><button class="btn ghost" data-a="reply-cancel">Cancel</button><button class="btn" data-a="reply-now" data-t="${id}"${S.busy ? ' disabled' : ''}>Reply now</button><button class="btn pri" data-a="reply-add" data-t="${id}">Add to review</button></div></div>`;
    else if (!onlyPend && t.canReply && D.viewer) body += `<div class="thf"><button class="rin" data-a="reply" data-t="${id}">Reply…</button></div>`;
  }
  return `<div class="th ${t.state}${onlyPend ? ' pending' : ''}${shut ? ' shut' : ''}${S.focus === t.id ? ' focus' : ''}" data-thread="${id}"><div class="thh"${shut ? ` data-a="toggle-thread" data-t="${id}"` : ''}>${head}</div>${body}</div>`;
}
// A file's path on one line. It is drawn whole; app.js cuts what does not fit (the folder at its start, then
// the name in its middle) and a click shows all of it.
function fitPath(fi, cls) {
  const f = D.files[fi];
  return `<span class="${cls} fit" data-a="path" data-f="${fi}" role="button" title="${esc(f.p)}">${f.dir ? `<span class="dir" data-dir="${esc(f.dir)}/">${esc(f.dir)}/</span>` : ''}<b data-name="${esc(f.name)}">${esc(f.name)}</b></span>`;
}
const staleTag = (fi) => { const f = D.files[fi], m = D.local.viewed[f.p]; return m && m !== f.sig ? '<span class="stale">Changed since you viewed it</span>' : ''; };
function fileCard(fi) {
  const f = D.files[fi], open = isOpen(fi), nc = threadsOf(fi).reduce((s, t) => s + t.comments.length, 0);
  return `<section class="df${open ? '' : ' shut'}${f.kind ? ' gen' : ''}" data-file="${fi}">
    <div class="dfh" data-a="fold" data-f="${fi}">${ic('chevD', 'chev')}<span class="gst ${f.st}">${f.st}</span>${fitPath(fi, 'fn')}<span class="grow"></span>${f.kind ? `<span class="chip">${KIND[f.kind][0]}</span>` : ''}${staleTag(fi)}${nc ? `<span class="chip">${ic('comment')}${nc}</span>` : ''}${pm(f)}
    <span class="vlab" data-a="viewed" data-f="${fi}" role="button">Viewed${vbox(fi)}</span></div>${open ? `<div class="dfb">${fileBody(fi, 'desk')}</div>` : ''}</section>`;
}
const dbar = () => `<div class="dbar"><div class="wrap"><button class="btn ghost allf" data-a="tolist">${ic('chevL')}All files</button>${progress()}<span class="grow"></span>
    <span class="seg"><button class="${isSplit() ? '' : 'on'}" data-a="dview" data-v="unified">${ic('rows')}Unified</button><button class="${isSplit() ? 'on' : ''}" data-a="dview" data-v="split"${WIDE ? '' : ' disabled title="This pane is too narrow for two columns"'}>${ic('cols')}Split</button></span></div></div>`;
const KEYS = '<div class="keys"><span><kbd>j</kbd><kbd>k</kbd> file</span><span><kbd>n</kbd><kbd>p</kbd> comment</span><span><kbd>v</kbd> viewed</span><span><kbd>u</kbd><kbd>s</kbd> unified, split</span><span><kbd>r</kbd> review</span><span class="grow"></span><span>Click a line number to comment, drag for a range</span></div>';
function phoneDiff() {
  const fi = S.file, f = D.files[fi], N = D.files.length;
  // Always two lines, so the code under it does not move from file to file: the folder with the status and the
  // counts, then the name alone. A tap shows the whole path.
  return `<div class="pfh"><div class="hd" data-a="path" data-f="${fi}" role="button" tabindex="0" aria-label="${esc(f.p)}. Show the full path">
      <div class="r1"><span class="pth fit">${f.dir ? `<span data-dir="${esc(f.dir)}/">${esc(f.dir)}/</span>` : 'repository root'}</span><span class="gst ${f.st}">${f.st}</span>${pm(f)}</div>
      <div class="pnm fit"><b data-name="${esc(f.name)}">${esc(f.name)}</b></div></div>
    <div class="segs">${D.files.map((x, i) => `<i class="${i === fi ? 'cur' : isViewed(i) ? 'v' : ''}"></i>`).join('')}</div></div>
    <div class="pbody ${S.slide}" data-swipe>${fileBody(fi, 'phone')}<div class="empty" style="padding:22px 16px 30px">${fi === N - 1 ? `End of ${esc(f.name)}, the last file.` : `End of ${esc(f.name)}. Swipe left for the next file.`}</div></div>`;
}
function phoneFoot() {
  const fi = S.file, N = D.files.length, n = pendCount();
  if (S.sel && !S.compose) return `<div class="selbar"><span class="grow"><b>${rangeLabel(S.sel.a, S.sel.b, 1)}</b><small>Tap another line to select a range</small></span><button class="btn ghost" data-a="sel-cancel">Cancel</button><button class="btn pri" data-a="sel-comment">${ic('comment')}Comment</button></div>`;
  return `<div class="pnav"><button class="ar" data-a="prev" ${fi === 0 ? 'disabled' : ''} aria-label="Previous file">${ic('chevL')}</button>
    <button data-a="sheet-files" aria-label="Files, ${fi + 1} of ${N}">${ic('files')}Files <small class="num">${fi + 1}/${N}</small></button>
    <button class="vbtn${isViewed(fi) ? ' on' : ''}" data-a="viewed" data-f="${fi}" aria-pressed="${isViewed(fi)}">${ic('check')}Viewed</button>
    ${canReview() ? `<button class="rvb" data-a="review">Review${n ? `<span class="n num">${n}</span>` : ''}</button>` : ''}
    <button class="ar" data-a="next" ${fi === N - 1 ? 'disabled' : ''} aria-label="Next file">${ic('chevR')}</button></div>`;
}

/* ---------- checks ---------- */
function checkDetail(c) {
  const key = checkKey(c), d = D.checks[key], sha = `<code>${esc(((d && d.sha) || D.pr.headSha || '').slice(0, 7))}</code>`;
  const open = c.url ? `<button class="btn" data-a="ext" data-url="${esc(c.url)}">${ic('ext')}${c.state === 'fail' ? 'Full log on GitHub' : 'Open on GitHub'}</button>` : '';
  if (c.state !== 'fail') {
    const t = c.state === 'pending' ? (c.startedAt ? `Started ${ago(c.startedAt)}` : 'Waiting to start') : c.completedAt ? `Finished ${ago(c.completedAt)}` : 'Finished';
    return `<div class="ckd"><div class="st">${t} on ${sha}${d && d.runner ? ` · ${esc(d.runner)}` : ''}${c.workflow ? ` · workflow <b>${esc(c.workflow)}</b>` : ''}</div><div class="acts">${open}</div></div>`;
  }
  if (c.id && (!d || d.loading)) return `<div class="ckd"><div class="st">Reading the log…</div><div class="acts">${open}</div></div>`;
  const log = d && d.log, lines = [];
  let go = null;
  const link = (parts) => parts.map((p) => { if (p.length === 1) return esc(p[0]); if (!go) go = p; return `<a data-a="jump-line" data-f="${p[1]}" data-n="${p[2]}">${esc(p[0])}</a>`; }).join('');
  for (const a of (d && d.annotations) || []) lines.push(`<span class="e">${link(GH.logParts(`${a.path}:${a.line}`, D.files))} ${esc(a.message)}</span>`);
  for (const l of (log && log.lines) || []) { const h = link(GH.logParts(l, D.files)); lines.push(/\b(error|fail(ed|ure)?|panic|exception)\b/i.test(l) ? `<span class="e">${h}</span>` : /^\s*(at |❯|→|\^|\|)/.test(l) ? `<span class="dim">${h}</span>` : h); }
  if (log && log.error) lines.push(`<span class="e">${esc(log.error)}</span>`);
  const step = d && d.failed ? `<b>Step ${d.failed.n} of ${d.failed.of} failed:</b> <code>${esc((log && log.command) || d.failed.name)}</code>${log && log.exit != null ? ` · exit code ${log.exit}` : ''} · on ${sha}`
    : `<b>Failed</b>${c.title ? `: ${esc(c.title)}` : c.detail && c.detail !== 'failure' ? `: ${esc(c.detail)}` : ''} · on ${sha}`;
  return `<div class="ckd"><div class="st">${step}</div>${lines.length ? `<pre class="log">${lines.join('\n')}</pre>` : d && d.summary ? `<pre class="log">${esc(d.summary.slice(0, 2000))}</pre>` : ''}
    <div class="acts">${open}${go ? `<button class="btn" data-a="jump-line" data-f="${go[1]}" data-n="${go[2]}">${ic('file')}Go to ${esc(D.files[go[1]].name)}:${go[2]}</button>` : ''}<button class="btn" data-a="ck-chat" data-id="${esc(key)}">${ic('chat')}Send to chat</button></div></div>`;
}
function checks() {
  const c = D.pr.checks;
  if (!c.total) return '<div class="wrap"><div class="empty">No checks ran on this commit.</div></div>';
  const row = (x) => {
    const key = checkKey(x), open = !!S.ck[key], m = /^(.*?)\s*\((.+)\)$/.exec(x.name), nm = m ? m[1] : x.name, v = m ? m[2] : !x.actions && x.state !== 'fail' ? (x.title || (/^(success|completed|neutral|skipped|queued|in_progress)$/.test(x.detail || '') ? '' : x.detail)) : '';
    const run = x.state === 'pending', took = run ? (x.startedAt ? GH.dur(Math.max(0, Math.round((Date.now() - Date.parse(x.startedAt)) / 1000))) : '') : GH.dur(x.seconds);
    return `<div class="ck${open ? ' open' : ''}${x.state === 'fail' ? ' fail' : ''}"><button class="ckr" data-a="ck" data-id="${esc(key)}"><span class="cki ${x.state === 'fail' ? 'bad' : run ? 'run' : 'ok'}">${ic(x.state === 'fail' ? 'x' : run ? 'spin' : 'check')}</span><span class="nm">${x.workflow ? `${esc(x.workflow)} / ` : ''}${esc(nm)}${v ? `<small>${esc(v)}</small>` : ''}</span><span class="du num">${run && took ? 'running ' : ''}${took}</span>${ic('chevR', 'chev')}</button>${open ? checkDetail(x) : ''}</div>`;
  };
  const grp = (label, cls, states) => { const l = c.items.filter((x) => states.includes(x.state)); return l.length ? `<div class="lgh"><i class="${cls}"></i>${label} · ${l.length}</div><div class="card ckg">${l.map(row).join('')}</div>` : ''; };
  return `<div class="wrap" style="padding-bottom:50px"><div class="cksum"><span class="h">${GH.checkLine(c)}</span>${checkBar(c)}</div>
    ${grp('Failing', 'bad', ['fail'])}${grp('Running', '', ['pending'])}${grp('Passed', 'ok', ['pass'])}${grp('Skipped', '', ['skipped', 'neutral'])}</div>`;
}

/* ---------- issue ---------- */
function linkedCard(r, note) {
  return `<button class="card linked" data-a="open-${r.kind === 'issue' ? 'issue' : 'pr'}" data-repo="${esc(r.repo)}" data-n="${r.n}">${pill(r.state, r.kind === 'issue' ? 'issue' : 'pr')}<span class="grow">${esc(r.title)} <small>#${r.n}${note}</small></span>${ic('chevR')}</button>`;
}
function issue() {
  const p = D.issue, n = p.commentsTotal, out = [];
  for (const t of p.timeline) {
    if (t.type === 'comment') out.push(commentCard(t, p.assignees.some((a) => a.login === t.author.login) ? '<span class="chip">Assignee</span>' : ''));
    else if (t.type === 'mention') out.push(evRow(t.source.kind === 'pr' ? 'pr' : 'issue', 'acc', `<b>${who(t.actor)}</b> ${t.closes ? 'linked' : 'mentioned this in'} <a data-a="open-${t.source.kind === 'issue' ? 'issue' : 'pr'}" data-repo="${esc(t.source.repo)}" data-n="${t.source.n}">${t.source.repo === p.repo ? '' : esc(t.source.repo)}#${t.source.n}</a> ${when(t.at)}`));
    else if (t.type === 'closed') out.push(evRow('check', 'ok', `<b>${who(t.actor)}</b> closed this ${when(t.at)}`));
    else if (t.type === 'reopened') out.push(evRow('issue', '', `<b>${who(t.actor)}</b> reopened this ${when(t.at)}`));
  }
  const labs = p.labels.map((l) => lab(l, l.description ? ` title="${esc(l.description)}"` : '')).join('');
  return `<header class="ph"><div class="wrap"><div class="crumb"><button class="back" data-a="open-list">${ic('chevL')}Pull requests</button><span class="rp grow">${esc(p.repo)}</span><button class="ib" data-a="ext" data-url="${esc(p.url)}" title="Open on GitHub" aria-label="Open on GitHub">${ic('ext')}</button></div>
    <h1>${esc(p.title)} <span class="hn">#${p.n}</span></h1>
    <div class="meta">${pill(p.state, p.state === 'closed' ? 'check' : 'issue')}${av(p.author)}<b>${esc(p.author.login)}</b><span class="sep">opened ${ago(p.createdAt)} · ${plural(n, 'comment')}</span></div>
    ${labs || p.assignees.length ? `<div class="labs">${labs}${p.assignees.length ? `<span class="sep" style="color:var(--fg-3);font-size:calc(12.5px * var(--ts))">Assigned to</span>${p.assignees.map((a) => av(a)).join('')}` : ''}</div>` : ''}
    ${p.linked.map((r) => linkedCard(r, r.state === 'merged' ? ' fixed this' : ' fixes this')).join('')}</div></header>
  <div class="wrap"><div class="sec"><div class="card desc"><div class="by">${av(p.author)}<span class="grow"><b>${who(p.author)}</b> opened this ${ago(p.createdAt)}</span></div><div class="md">${p.html || '<p style="color:var(--fg-3)">No description.</p>'}</div></div></div>
  <div class="tl">${out.join('')}</div>${composer0('Add a comment') || '<div style="height:40px"></div>'}</div>`;
}

/* ---------- PR list ---------- */
// Each list is a search on GitHub, a page at a time: D.list.pages says how many it has in all and whether there
// is a next page. What is typed in the field is added to that search, so it finds what is not loaded too.
// The field is a slot of its own, drawn once: it keeps what is being typed while the rows under it change.
function listHead() {
  const L = D.list;
  return `<div class="wrap"><div class="lhead"><h1>Pull requests</h1>
    ${L.repo ? `<span class="seg"><button class="${S.lscope === 'repo' ? 'on' : ''}" data-a="lscope" data-v="repo">${esc(short(L.repo))}</button><button class="${S.lscope === 'all' ? 'on' : ''}" data-a="lscope" data-v="all">All repos</button></span>` : ''}
    <button class="ib" data-a="ext" data-url="${esc(`${D.origin}${L.repo && S.lscope === 'repo' ? `/${L.repo}` : ''}/pulls`)}" title="Open on GitHub" aria-label="Open on GitHub">${ic('ext')}</button></div>
    <label class="lsearch">${ic('search')}<input type="search" data-a="lq" placeholder="Search GitHub: words, org:name, author:name, label:bug" aria-label="Search the open pull requests on GitHub" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="search"></label></div>`;
}
function list() {
  const L = D.list, P = L.pages || {}, total = (k) => (P[k] ? P[k].total : (L[k] || []).length);
  // The third list is everyone's: the repository's open ones when the lists keep to it, else what the search
  // finds on GitHub, in any repository (`found`: there is one only when something is searched for).
  const third = L.repo && S.lscope === 'repo' ? 'here' : L.q ? 'found' : null;
  const seg = S.lseg === 'here' || S.lseg === 'found' ? third || 'req' : S.lseg, key = { req: 'asked', mine: 'mine', here: 'here', found: 'found' }[seg];
  const rows = L[key] || [], all = total(key), part = rows.length < all, of = part ? `${nf(rows.length)} of ${nf(all)}` : nf(rows.length);
  const sets = seg === 'req' ? [['Needs your review', 'acc', rows]] : seg === 'mine' ? GH.mineGroups(rows) : seg === 'found' ? [['Everything that matches', '', rows]] : [[`Open in ${esc(short(L.repo))}`, '', rows]];
  // Across repositories each row says whose it is, owner and all; in one repository its name is enough.
  const many = new Set(rows.map((p) => p.repo)).size > 1;
  const groups = sets.map(([g, cls, items]) => (items.length ? `<div class="lgh"><i class="${cls}"></i>${g} · ${sets.length === 1 ? of : items.length}</div><div class="card">${items.map((p) => {
    const ci = GH.checkWord(p.checks), rv = GH.reviewWord(p);
    const labs = (p.labels || []).map((l) => lab(l, ` data-a="llabel" data-l="${esc(l.name)}" title="Search for label:${esc(l.name)} too"`)).join('');
    return `<button class="pr" data-a="open-pr" data-repo="${esc(p.repo)}" data-n="${p.n}">
      ${av(p.author, 'lg')}<span class="t">${esc(p.title)}</span><time>${GH.agoShort(p.updatedAt)}</time><span class="sub"><code>${esc(many ? p.repo : short(p.repo))}#${p.n}</code><span>${isMe(p.author) ? 'you' : esc(p.author.login)}</span></span>
      <span class="chips">${ci ? `<span class="chip ${ci[0]}">${ic(ci[1])}${ci[2]}</span>` : ''}<span class="chip ${rv[0]}">${rv[0] ? ic(rv[0] === 'ok' ? 'check' : 'x') : ''}${rv[1]}</span><span class="pm num"><span class="a">+${nf(p.additions)}</span><span class="d">−${nf(p.deletions)}</span></span></span>${labs ? `<span class="labs">${labs}</span>` : ''}</button>`;
  }).join('')}</div>` : '')).join('');
  const sb = (id, label, n) => `<button class="grow${seg === id ? ' on' : ''}" style="justify-content:center" data-a="lseg" data-v="${id}">${label} <span class="c num">${nf(n)}</span></button>`;
  const failed = Object.entries(L.failed || {}), asking = S.loading && S.lq.trim() !== (L.q || '');
  const more = P[key] && P[key].cursor ? `<button class="lmore" data-a="lmore" data-l="${key}"${S.lmore ? ' disabled' : ''}>${S.lmore === key ? 'Loading…' : `Showing ${of} · Load ${nf(Math.min(50, Math.max(1, all - rows.length)))} more`}</button>` : '';
  return `<div class="wrap" style="padding-bottom:50px">
    <span class="seg" style="display:flex">${sb('req', 'Review requests', total('asked'))}${sb('mine', 'Yours', total('mine'))}${third ? sb(third, third === 'here' ? 'Open' : 'All', total(third)) : ''}</span>
    ${asking ? `<div class="lfilter"><span class="spinner"></span><span>Searching GitHub for <code>${esc(S.lq.trim())}</code></span></div>` : L.q ? `<div class="lfilter">${ic('search')}<span>Only what matches <code>${esc(L.q)}</code> on GitHub</span><button class="lk" data-a="lq-clear">Clear</button></div>` : ''}
    ${failed.length ? `<div class="note">${ic('warn')}<span>${failed.length === 1 ? 'One list' : 'Some lists'} did not load: ${esc(failed[0][1])}</span><button class="lk" data-a="refresh">Try again</button></div>` : ''}
    ${seg === 'mine' && part && sets.length > 1 ? `<div class="lgh">Yours · ${of}</div>` : ''}
    ${groups || `<div class="empty">${seg === 'found' ? 'No pull request on GitHub matches that.' : L.q ? 'No open pull request matches that here.' : seg === 'req' ? 'Nobody is waiting for your review.' : seg === 'mine' ? 'You have no open pull requests here.' : 'No open pull requests.'}</div>`}${more}
    <div class="empty" style="font-size:calc(12.5px * var(--ts));padding-top:22px">Opened with <code>aimeros gh prs</code> · <button class="lk" data-a="refresh" style="text-decoration:underline">${S.loading ? 'refreshing…' : `refreshed ${ago(new Date(D.at).toISOString())}`}</button></div></div>`;
}

/* ---------- overlays ---------- */
const toast = () => `<div class="toast${S.toastWarn ? ' tw' : ''}">${ic(S.toastWarn ? 'warn' : 'check')}${esc(S.toast)}</div>`;
function pendingList() {
  const out = [];
  for (const t of D.threads) t.comments.forEach((c) => { if (c.pend) out.push({ t, c }); });
  return out;
}
function reviewSheet() {
  const r = S.rv, pend = pendingList(), k = RK[r.kind], p = D.pr;
  if (r.step === 2) return `<div class="sheet" role="dialog" aria-label="Confirm your review"><div class="shh"><h2>Confirm your review</h2><button class="ib" data-a="rv-close" aria-label="Close">${ic('x')}</button></div>
    <div class="shb"><div class="confirm" style="--kc:var(--${k[2]})"><div class="big"><span class="ki">${ic(k[1])}</span><div><b>${k[0]}: ${esc(short(p.repo))} #${p.n}</b><span>${esc(p.title)}</span></div></div>
      <ul><li>${ic('eye')}<span>Posts as <b>${esc(D.viewer)}</b>, visible to everyone on ${esc(p.repo)}</span></li><li>${ic('comment')}<span><b>${plural(pend.length, 'inline comment')}</b> ${pend.length === 1 ? 'goes' : 'go'} out with it</span></li><li>${ic('warn')}<span>A submitted review cannot be unsent. You can dismiss it later on GitHub.</span></li></ul>
      ${r.body.trim() ? `<div class="qt">${esc(r.body.trim())}</div>` : '<div class="qt" style="color:var(--fg-3)">No summary</div>'}</div></div>
    <div class="shf"><button class="btn" data-a="rv-back"${S.busy ? ' disabled' : ''}>Back</button><button class="btn ${r.kind === 'approve' ? 'okb' : r.kind === 'changes' ? 'badb' : 'pri'}" data-a="rv-submit" style="flex:1.6"${S.busy ? ' disabled' : ''}>${S.busy ? 'Submitting…' : `Submit: ${k[0].toLowerCase()}`}</button></div></div>`;
  const own = p.viewer.isAuthor;
  const kind = (id, d, off) => `<button class="kind ${id}${r.kind === id ? ' on' : ''}" data-a="rv-kind" data-v="${id}" role="radio" aria-checked="${r.kind === id}"${off ? ' disabled' : ''}><span class="ki">${ic(RK[id][1])}</span><span><b>${RK[id][0]}</b><small>${off ? 'Not on your own pull request' : d}</small></span><span class="rd"></span></button>`;
  return `<div class="sheet" role="dialog" aria-label="Finish your review"><div class="shh"><h2>Finish your review</h2><button class="ib" data-a="rv-close" aria-label="Close">${ic('x')}</button></div>
    <div class="shb"><div class="kinds" role="radiogroup">${kind('comment', 'Feedback only, no verdict')}${kind('approve', 'Good to merge as it is', own)}${kind('changes', 'Must be fixed before it merges', own)}</div>
      <div><div class="lab" style="margin-bottom:6px">Summary</div><div class="comp"><textarea data-a="rv-body" placeholder="${r.kind === 'changes' ? 'Say what has to change' : 'Optional'}" style="min-height:84px">${esc(r.body)}</textarea></div></div>
      <div><div class="lab" style="margin-bottom:6px">Pending comments · ${pend.length}</div><div class="pendl">${pend.map((x) => `<div class="pc"><code>${esc(D.files[x.t.f] ? D.files[x.t.f].name : short(x.t.path))}${x.t.n ? ':' + x.t.n : ''}</code><p>${plain(x.c.html)}</p><button class="ib" data-a="del-comment" data-d="${x.c.di}" title="Delete this comment" aria-label="Delete">${ic('trash')}</button></div>`).join('') || '<div class="empty" style="padding:10px">No inline comments. The review is only the summary.</div>'}</div></div>
      <div class="progline" style="font-size:calc(12.5px * var(--ts));color:var(--fg-3)">You have viewed ${D.files.filter((f, i) => isViewed(i)).length} of ${plural(D.files.length, 'file')}.</div></div>
    <div class="shf"><button class="btn" data-a="rv-close">Keep reviewing</button><button class="btn pri" data-a="rv-next" style="flex:1.6">Continue ${ic('chevR')}</button></div></div>`;
}
// The merge, asked before it is done, in the review's own two steps: what to merge with (the method, the
// commit's words, the branch), then what will happen, said in full, with the button that does it. A draft made
// ready and auto-merge turned on or off are asked the same way. mergeFits (app.js): GitHub still says what the
// sheet was opened for; when it does not, the sheet says what changed and its button waits.
const MG = {
  merge: { head: 'Merge pull request', kc: 'ok', icon: 'merge', btn: 'okb', go: 'Merge pull request', busy: 'Merging…' },
  auto: { head: 'Enable auto-merge', kc: 'acc', icon: 'clock', btn: 'pri', go: 'Enable auto-merge', busy: 'Enabling…' },
  ready: { head: 'Ready for review', kc: 'acc', icon: 'eye', btn: 'pri', go: 'Mark ready for review', busy: 'Marking…' },
  'auto-off': { head: 'Disable auto-merge', kc: 'warn', icon: 'x', btn: 'pri', go: 'Disable auto-merge', busy: 'Disabling…' },
};
function mergeSheet() {
  const g = S.mg, p = D.pr, m = p.merge, k = MG[g.mode], name = `${esc(short(p.repo))} #${p.n}`, words = g.method !== 'rebase' && g.texts[g.method];
  const shell = (title, body, foot) => `<div class="sheet mgs" role="dialog" aria-label="${title}"><div class="shh"><h2>${title}</h2><button class="ib" data-a="mg-close" aria-label="Close">${ic('x')}</button></div><div class="shb">${body}</div><div class="shf">${foot}</div></div>`;
  const li = (icon, html) => `<li>${ic(icon)}<span>${html}</span></li>`;
  const fits = mergeFits(), st = GH.mergeState(p);
  // GitHub refused, or what the sheet was opened for is no longer so: said here, where the user is looking.
  const moved = p.headSha !== g.sha, why = [g.error ? `GitHub refused: ${esc(g.error)}` : '', moved ? 'New commits were pushed since you opened this. Close it and look at them first.' : !fits ? `This changed on GitHub${st ? `: ${esc(st.title.toLowerCase())}` : ''}. Close this and look again.` : ''].filter(Boolean);
  const note = why.length ? `<div class="note">${ic('warn')}<span>${why.join(' ')}</span></div>` : '';
  const go = `<button class="btn ${k.btn}" data-a="mg-submit" style="flex:1.6"${S.busy || !fits ? ' disabled' : ''}>${S.busy ? k.busy : k.go}</button>`;
  if (g.mode === 'ready' || g.mode === 'auto-off') {
    const asked = p.review.requested, lines = g.mode === 'ready'
      ? li('eye', `Marks it as <b>${esc(D.viewer)}</b>: it stops being a draft, for everyone on ${esc(p.repo)}`) + li('comment', asked.length ? `<b>${esc(asked.slice(0, 4).join(', '))}</b>${asked.length > 4 ? ` and ${asked.length - 4} more` : ''} ${asked.length === 1 ? 'is' : 'are'} told it waits for review` : 'Whoever is asked to review it is told') + li('warn', 'Nothing is merged. It can be made a draft again on GitHub.')
      : li('eye', `Turns it off as <b>${esc(D.viewer)}</b>${m.auto && m.auto.by && m.auto.by !== D.viewer ? `: it was set by ${esc(m.auto.by)}` : ''}`) + li('clock', 'It no longer merges by itself once its checks and reviews are in') + li('warn', 'Nothing is merged. It can be turned on again.');
    return shell(k.head, `<div class="confirm" style="--kc:var(--${k.kc})"><div class="big"><span class="ki">${ic(k.icon)}</span><div><b>${k.head}: ${name}</b><span>${esc(p.title)}</span></div></div><ul>${lines}</ul>${note}</div>`,
      `<button class="btn" data-a="mg-close"${S.busy ? ' disabled' : ''}>Cancel</button>${go}`);
  }
  const auto = g.mode === 'auto', del = !auto && (m.deletes || (g.del && m.branch));
  if (g.step === 2) {
    const failing = p.checks.failed + p.checks.pending;
    return shell(`Confirm: ${k.head.toLowerCase()}`, `<div class="confirm" style="--kc:var(--${k.kc})"><div class="big"><span class="ki">${ic(k.icon)}</span><div><b>${auto ? 'Auto-merge' : GH.methodName(g.method)}: ${name}</b><span>${esc(p.title)}</span></div></div>
      <ul>${auto ? li('clock', `GitHub merges it as <b>${esc(D.viewer)}</b> into <b>${esc(p.base)}</b> by itself, once its reviews and required checks are in. Not now.`) + li('merge', `${GH.methodName(g.method)}: ${esc(GH.methodHint(g.method, m.commits, p.base).toLowerCase())}`)
        : li('eye', `Merges as <b>${esc(D.viewer)}</b> into <b>${esc(p.base)}</b> of ${esc(p.repo)}, now`) + li('merge', esc(GH.methodHint(g.method, m.commits, p.base)))}
        ${auto ? '' : li('trash', del ? `The branch <b>${esc(m.branch || p.head)}</b> is deleted${m.deletes ? ': the repository does it after every merge' : ''}` : `The branch <b>${esc(p.head)}</b> stays`)}
        ${!auto && failing ? li('warn', `<b>${plural(failing, 'check')}</b> ${failing === 1 ? 'is' : 'are'} not passing. ${esc(p.base)} does not require ${failing === 1 ? 'it' : 'them'}.`) : ''}
        ${li('warn', auto ? 'You can turn it off until it merges. Once merged it cannot be undone from here.' : 'A merge cannot be undone from here. It can be reverted on GitHub.')}</ul>
      ${words ? `<div class="qt"><b>${esc(words.title.trim()) || '<span style="color:var(--fg-3)">GitHub\'s own title</span>'}</b>${words.body.trim() ? `\n\n${esc(words.body.trim())}` : ''}</div>` : '<div class="qt" style="color:var(--fg-3)">The commits keep their own messages</div>'}${note}</div>`,
      `<button class="btn" data-a="mg-back"${S.busy ? ' disabled' : ''}>Back</button>${go}`);
  }
  const kind = (id) => `<button class="kind${g.method === id ? ' on' : ''}" data-a="mg-method" data-v="${id}" role="radio" aria-checked="${g.method === id}"><span class="ki">${ic('merge')}</span><span><b>${GH.methodName(id)}</b><small>${esc(GH.methodHint(id, m.commits, p.base))}</small></span><span class="rd"></span></button>`;
  return shell(k.head, `${auto ? `<div class="mgsay">GitHub merges <b>${name}</b> by itself once its reviews and required checks are in. You choose now how.</div>` : ''}
    <div><div class="lab" style="margin-bottom:6px">${m.methods.length > 1 ? 'How' : `How · the only way ${esc(short(p.repo))} allows`}</div><div class="kinds" role="radiogroup" style="--kc:var(--${k.kc})">${m.methods.map(kind).join('')}</div></div>
    ${words ? `<div><div class="lab" style="margin-bottom:6px">Commit</div><div class="comp"><input class="ct" data-a="mg-title" value="${esc(words.title)}" placeholder="Title" aria-label="Commit title" autocomplete="off" spellcheck="false"><textarea data-a="mg-body" placeholder="No message" aria-label="Commit message" style="min-height:96px">${esc(words.body)}</textarea></div></div>` : '<div class="mgsay">A rebase keeps each commit with its own message: there is nothing to write.</div>'}
    ${auto ? '' : m.deletes ? `<div class="opt on off">${'<i>' + ic('check') + '</i>'}<span><b>Delete the branch</b><small>${esc(short(p.repo))} deletes ${esc(m.branch || p.head)} after every merge</small></span></div>`
      : m.branch ? `<button class="opt${g.del ? ' on' : ''}" data-a="mg-del" role="checkbox" aria-checked="${!!g.del}"><i>${ic('check')}</i><span><b>Delete the branch</b><small>${esc(m.branch)}, after the merge</small></span></button>`
      : `<div class="mgsay">The branch ${esc(p.head)} is in a fork: it stays.</div>`}`,
    `<button class="btn" data-a="mg-close">Cancel</button><button class="btn pri" data-a="mg-next" style="flex:1.6">Continue ${ic('chevR')}</button>`);
}
function overlays(dev) {
  let h = '';
  if (S.mg && D.pr) h += `<div class="scrim" data-a="mg-close"></div>${mergeSheet()}`;
  else if (S.rv) h += `<div class="scrim" data-a="rv-close"></div>${reviewSheet()}`;
  else if (dev === 'phone' && S.compose) {
    const c = S.compose, f = D.files[c.f], lines = f.items.filter((x) => { if (x.t === '@') return false; const [s, n] = sideOf(x); return s === c.s && n >= c.a && n <= c.b; }).map((x) => x.s);
    const ind = Math.min(...lines.map((l) => (l.trim() ? l.length - l.trimStart().length : 99))), quote = lines.slice(0, 3).map((l) => `<div>${esc(l.slice(Math.min(ind, l.length))) || '&nbsp;'}</div>`).join('') + (lines.length > 3 ? `<small>and ${plural(lines.length - 3, 'more line')}</small>` : '');
    h += `<div class="scrim" data-a="comp-cancel"></div><div class="sheet"><div class="shh"><h2>Comment on ${rangeLabel(c.a, c.b)}</h2><button class="ib" data-a="comp-cancel" aria-label="Close">${ic('x')}</button></div>
      <div class="shb"><div class="comp"><div class="quote">${quote}</div><textarea data-a="draft" placeholder="Leave a comment. Markdown works." style="min-height:110px">${esc(S.draft)}</textarea></div><div style="font-size:calc(12.5px * var(--ts));color:var(--fg-3)">${esc(f.name)} · stays in your pending review until you submit</div></div>
      <div class="shf"><button class="btn" data-a="comp-now"${S.busy ? ' disabled' : ''}>Comment now</button><button class="btn pri" data-a="comp-add" style="flex:1.4">Add to review</button></div></div>`;
  } else if (dev === 'phone' && S.sheet === 'files') {
    h += `<div class="scrim" data-a="sheet-close"></div><div class="sheet"><div class="shh"><h2>Files</h2>${progress()}<button class="ib" data-a="sheet-close" aria-label="Close">${ic('x')}</button></div><div class="shb" style="padding:0 12px 16px;display:block"><button class="btn ghost topr" data-a="tolist">${ic('chevL')}Pull request</button>${fileGroups(true)}</div></div>`;
  } else if (S.sheet === 'path' && D.files[S.pathf]) {
    const f = D.files[S.pathf], meta = D.pr.files.find((x) => x.path === f.p), url = `${D.pr.url}/files${meta && meta.anchor ? `#diff-${meta.anchor}` : ''}`;
    h += `<div class="scrim" data-a="sheet-close"></div><div class="sheet pathsh" role="dialog" aria-label="File path"><div class="shh"><h2>File path</h2><button class="ib" data-a="sheet-close" aria-label="Close">${ic('x')}</button></div>
      <div class="shb"><div class="full">${pathHtml(f)}</div>${f.st === 'R' && f.old && f.old !== f.p ? `<div class="was">Renamed from ${esc(f.old)}</div>` : ''}</div>
      <div class="shf"><button class="btn" data-a="path-copy" data-text="${esc(f.p)}" data-what="Path">Copy path</button><button class="btn" data-a="path-copy" data-text="${esc(f.name)}" data-what="Name">Copy name</button><button class="btn" data-a="path-open" data-url="${esc(url)}">Open on GitHub</button></div></div>`;
  }
  return h;
}

/* ---------- the screen: slots of HTML, so a redraw replaces only what changed ---------- */
function view(dev) {
  const v = { key: D.kind, slots: [], foot: '', wide: false, swipe: false, ovl: '', toast: S.toast ? toast() : '' };
  if (D.err) { v.slots.push(['oops', oops(D.err)]); return v; }
  if (D.kind === 'pr') {
    if (!D.pr) { v.slots.push(['wait', waiting('Loading the pull request…')]); return v; }
    const diff = S.tab === 'files' && S.sub === 'diff' && D.files.length > 0;
    v.ovl = overlays(dev);
    if (diff && dev === 'phone') { v.key = 'pr:pdiff'; v.slots.push(['pdiff', phoneDiff()]); v.foot = phoneFoot(); v.swipe = true; return v; }
    v.key = `pr:${S.tab}:${diff ? 'diff' : S.tab === 'files' ? 'list' : ''}`;
    v.slots.push(['head', prHeader(dev) + tabs(dev)]);
    if (S.tab === 'conv') v.slots.push(['conv', conv()]);
    else if (S.tab === 'checks') v.slots.push(['checks', checks()]);
    else if (!diff) v.slots.push(['files', filesList()]);
    else { v.slots.push(['dbar', dbar()]); v.grid = { rail: fileGroups(true), cards: D.files.map((f, i) => fileCard(i)) }; v.foot = KEYS; v.wide = true; }
  } else if (D.kind === 'issue') v.slots.push(D.issue ? ['issue', issue()] : ['wait', waiting('Loading the issue…')]);
  else if (D.list) v.slots.push(['lhead', listHead()], ['list', list()]);
  else v.slots.push(['wait', waiting('Loading pull requests…')]);
  return v;
}
