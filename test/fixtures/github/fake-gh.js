#!/usr/bin/env node
// A stand-in for the gh CLI (plugins/github, AIMEROS_GH): it answers `gh api …` from the made-up files beside
// it and never touches the network. FAKE_GH_LOG: a file each call is appended to, one JSON line, with what was
// on stdin. FAKE_GH_OUT: a file that says "logged-out" to answer as a gh nobody logged in to.
// Two made-up stories: acme/rocket (small, never changes) and kestrel-labs/courier (courier/: the pull request
// the views are drawn against). What is posted to courier is kept in FAKE_GH_STATE, a JSON file, and shows in
// the next answer, so a test sees its reply, its resolved thread and its review. FAKE_GH_STORY=courier makes
// the lists courier's. A list is a search: the words the user added filter it, and it comes a page at a time
// (kestrel-labs/depot, made here, has 120 open pull requests). A search that names no repository and is not
// about the viewer is answered from the organization "acme": 64 pull requests a bot (app/acme-bot) opened across
// four repositories, labelled by kind, and a few a person opened.
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const here = (f) => path.join(__dirname, f);
const read = (f) => fs.readFileSync(here(f), 'utf8');
const stdin = () => { try { return fs.readFileSync(0, 'utf8'); } catch { return ''; } };
const flag = (name) => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
const fields = () => { const o = {}; args.forEach((a, i) => { if (a === '-f' || a === '-F') { const v = args[i + 1], eq = v.indexOf('='); o[v.slice(0, eq)] = v.slice(eq + 1); } }); return o; };
const input = args.includes('--input') ? stdin() : '';
if (process.env.FAKE_GH_LOG) fs.appendFileSync(process.env.FAKE_GH_LOG, JSON.stringify({ args, input: input ? JSON.parse(input) : null }) + '\n');
const die = (code, err, out = '') => { process.stdout.write(out); process.stderr.write(err + '\n'); process.exit(code); };

let mode = '';
try { mode = fs.readFileSync(process.env.FAKE_GH_OUT || '', 'utf8').trim(); } catch {}
if (mode === 'logged-out') die(4, 'To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.');
if (args[0] !== 'api') die(1, `fake gh: only "api" is answered, not ${args[0]}`);

const accept = (args.find((a) => a.startsWith('Accept: ')) || '').slice(8);
const method = flag('-X') || 'GET';
const route = args.filter((a, i) => i > 0 && !a.startsWith('-') && !['-X', '-H', '-f', '-F', '--jq', '--input', '--hostname'].includes(args[i - 1])).pop();

// ---- the courier story ----
const CR = 'repos/kestrel-labs/courier';
const ME = { __typename: 'User', login: 'octo-tester', avatarUrl: null };
const STATE = process.env.FAKE_GH_STATE || '';
const state = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; } };
const keep = (fn) => { if (!STATE) return; const s = state(); fn(s); fs.writeFileSync(STATE, JSON.stringify(s)); };
// "@-5h", "@-2d", "@-5h+123": a time that far before now (plus seconds), so "5 hours ago" stays true.
const timed = (text) => text.replace(/"@-(\d+)([mhd])(?:\+(\d+))?"/g, (m, n, u, plus) => JSON.stringify(new Date(Date.now() - n * { m: 60, h: 3600, d: 86400 }[u] * 1000 + (plus || 0) * 1000).toISOString()));
const story = (f) => JSON.parse(timed(read(`courier/${f}`)));
const html = (text) => `<p>${String(text).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\n/g, '<br>')}</p>`;
const now = () => new Date().toISOString();
function courierPr() {
  const d = story('pr-482.json'), pr = d.data.repository.pullRequest, s = state();
  const said = (c, review) => ({ id: `C_${c.id}`, databaseId: c.id, author: ME, bodyHTML: html(c.body), body: c.body, createdAt: c.at, url: `${pr.url}#discussion_r${c.id}`, diffHunk: '@@', pullRequestReview: { id: review || `R_${c.id}` }, originalCommit: { abbreviatedOid: '7be44d0' } });
  const thread = (c, review) => ({ id: `T_${c.id}`, isResolved: false, isOutdated: false, path: c.path, line: c.line, originalLine: c.line, startLine: c.start_line || null, originalStartLine: c.start_line || null, diffSide: c.side || 'RIGHT',
    viewerCanResolve: true, viewerCanUnresolve: true, viewerCanReply: true, resolvedBy: null, comments: { nodes: [said(c, review)] } });
  for (const c of s.comments || []) pr.reviewThreads.nodes.push(thread(c));
  for (const r of s.reviews || []) {
    pr.timelineItems.nodes.push({ __typename: 'PullRequestReview', id: `R_${r.id}`, databaseId: r.id, author: ME, state: { APPROVE: 'APPROVED', REQUEST_CHANGES: 'CHANGES_REQUESTED', COMMENT: 'COMMENTED' }[r.event], bodyHTML: r.body ? html(r.body) : '', submittedAt: r.at, createdAt: r.at, url: `${pr.url}#pullrequestreview-${r.id}`, comments: { totalCount: r.comments.length } });
    r.comments.forEach((c) => pr.reviewThreads.nodes.push(thread(c, `R_${r.id}`)));
    pr.latestReviews.nodes = pr.latestReviews.nodes.filter((x) => x.author.login !== ME.login).concat({ author: ME, state: { APPROVE: 'APPROVED', REQUEST_CHANGES: 'CHANGES_REQUESTED', COMMENT: 'COMMENTED' }[r.event], submittedAt: r.at });
    pr.reviewRequests.nodes = pr.reviewRequests.nodes.filter((x) => x.requestedReviewer.login !== ME.login);
  }
  for (const c of s.replies || []) { const t = pr.reviewThreads.nodes.find((x) => x.comments.nodes.some((y) => y.databaseId === c.to)); if (t) t.comments.nodes.push(said(c)); }
  for (const t of pr.reviewThreads.nodes) if (s.resolved && t.id in s.resolved) { t.isResolved = s.resolved[t.id]; t.resolvedBy = t.isResolved ? { login: ME.login } : null; }
  for (const c of (s.said || []).filter((x) => x.n === 482)) pr.timelineItems.nodes.push({ __typename: 'IssueComment', id: `IC_${c.id}`, databaseId: c.id, author: ME, bodyHTML: html(c.body), createdAt: c.at, url: `${pr.url}#issuecomment-${c.id}` });
  return d;
}
function courierIssue() {
  const d = story('issue-467.json'), i = d.data.repository.issueOrPullRequest;
  for (const c of (state().said || []).filter((x) => x.n === 467)) { const node = { __typename: 'IssueComment', id: `IC_${c.id}`, databaseId: c.id, author: ME, bodyHTML: html(c.body), createdAt: c.at, url: `${i.url}#issuecomment-${c.id}` }; i.comments.nodes.push(node); i.comments.totalCount++; i.timelineItems.nodes.push(node); }
  return d;
}
// ---- a search, as GitHub answers it: what the words and the qualifiers leave, a page at a time ----
// The words after the list's own (is:, archived:, sort:, repo:, author:@me, review-requested:@me) are the user's:
// author: (app/<name> is a bot), org:, label: (in quotes when it has a space), draft: and free text, which is
// looked for in the title. The cursor is where the page starts. A label comes with its colour, as GitHub has it.
const COLORS = { bug: 'd73a4a', 'bot-flaky-tests': 'd93f0b', 'bot-deps': '0e8a16', 'bot-dead-code': '5319e7', automerge: 'fbca04', 'needs a human': 'ededed' };
function found(nodes, f) {
  const mine = (String(f.q || '').match(/(?:[^\s"]+|"[^"]*")+/g) || []).filter((w) => !/^(is:|archived:|sort:|repo:|author:@me$|review-requested:@me$)/.test(w));
  const keep = (p) => mine.every((w) => {
    const m = /^(author|label|draft|org):(.+)$/.exec(w), v = m && m[2].replace(/"/g, '');
    if (!m) return String(p.title || '').toLowerCase().includes(w.toLowerCase());
    if (m[1] === 'org') return p.repository.nameWithOwner.startsWith(`${v}/`);
    if (m[1] === 'author') return !!p.author && (v.startsWith('app/') ? p.author.__typename === 'Bot' && p.author.login === v.slice(4) : p.author.login === v);
    return m[1] === 'draft' ? String(!!p.isDraft) === v : (p.labels || []).includes(v);
  });
  const all = mine.length ? nodes.filter((p) => p.number && keep(p)) : nodes, from = /^c(\d+)$/.test(f.after || '') ? Number(f.after.slice(1)) : 0, to = from + Number(f.first || 50);
  return { issueCount: all.filter((p) => p.number).length, pageInfo: { hasNextPage: to < all.length, endCursor: all.length ? `c${Math.min(to, all.length)}` : null },
    nodes: all.slice(from, to).map(({ labels, ...p }) => (p.number ? { ...p, labels: { nodes: (labels || []).map((name) => ({ name, color: COLORS[name] || 'ededed' })) } } : p)) };
}
// The organization "acme", for a search across repositories: what its bot opened (64, of three kinds, each kind
// a label), and six pull requests of a person's.
function acme(f) {
  const REPOS = ['acme/rocket', 'acme/launchpad', 'acme/telemetry', 'acme/docs-site'], KINDS = [['bot-flaky-tests', 'Quarantine a flaky test'], ['bot-deps', 'Bump a dependency'], ['bot-dead-code', 'Remove dead code']];
  const pr = (i, repo, number, title, author, labels) => ({ number, title, url: `https://github.com/${repo}/pull/${number}`, isDraft: false, state: 'OPEN', updatedAt: new Date(Date.now() - (i + 1) * 1800e3).toISOString(), additions: 4 + i, deletions: i % 6,
    reviewDecision: [null, 'APPROVED', 'REVIEW_REQUIRED'][i % 3], author, repository: { nameWithOwner: repo }, comments: { totalCount: i % 3 }, commits: { nodes: [{ commit: { statusCheckRollup: { state: ['SUCCESS', 'FAILURE', 'PENDING'][i % 3] } } }] }, labels });
  const bot = Array.from({ length: 64 }, (x, i) => pr(i, REPOS[i % 4], 2000 - i, `${KINDS[i % 3][1]} (${i + 1})`, { __typename: 'Bot', login: 'acme-bot', avatarUrl: null }, [KINDS[i % 3][0], ...(i % 4 === 0 ? ['automerge'] : []), ...(i === 2 ? ['needs a human'] : [])]));
  const people = Array.from({ length: 6 }, (x, i) => pr(64 + i, 'acme/rocket', 300 - i, `Nozzle: pass ${i + 1}`, { __typename: 'User', login: 'mona-test', avatarUrl: null }, ['bug']));
  return found([...bot, ...people], f);
}
// kestrel-labs/depot: a made-up repository with 120 open pull requests, more than a page holds.
function depot(which, f) {
  const WHO = ['maya-okafor', 'tomas-lind', 'octo-tester', 'ines-duarte'], WHAT = ['Retry', 'Cache', 'Index', 'Ledger', 'Queue', 'Shelf'], HOW = ['warm-up', 'eviction', 'compaction', 'metrics', 'timeouts'];
  const all = Array.from({ length: 120 }, (x, i) => ({ number: 900 - i, title: `${WHAT[i % 6]}: ${HOW[i % 5]} for bay ${i + 1}`, url: `https://github.com/kestrel-labs/depot/pull/${900 - i}`, isDraft: i % 7 === 3, state: 'OPEN',
    updatedAt: new Date(Date.now() - (i + 1) * 3600e3).toISOString(), additions: 10 + i, deletions: i % 9, reviewDecision: [null, 'APPROVED', 'REVIEW_REQUIRED'][i % 3], author: { __typename: 'User', login: WHO[i % 4], avatarUrl: null },
    repository: { nameWithOwner: 'kestrel-labs/depot' }, comments: { totalCount: i % 4 }, commits: { nodes: [{ commit: { statusCheckRollup: { state: ['SUCCESS', 'FAILURE', 'PENDING'][i % 3] } } }] }, labels: i % 10 === 0 ? ['bug'] : [], asked: i % 15 === 1 }));
  return found(all.filter((p) => (which === 'mine' ? p.author.login === 'octo-tester' : which === 'asked' ? p.asked : true)).map(({ asked, ...p }) => p), f);
}
// A search of the user's own words alone: no repository named, and not the viewer's lists.
const anywhere = (q) => !/(^|\s)(repo:|author:@me|review-requested:@me)/.test(q);
const made = (id) => process.stdout.write(JSON.stringify({ id, html_url: `https://github.com/kestrel-labs/courier/pull/482#made-up-${id}` }));
const nextId = (s) => { s.seq = (s.seq || 6000) + 1; return s.seq; };

if (route === 'graphql') {
  const f = fields(), q = f.query || '';
  if (/resolveReviewThread/.test(q)) {
    const on = !/unresolveReviewThread/.test(q);
    keep((s) => { (s.resolved = s.resolved || {})[f.id] = on; });
    process.stdout.write(JSON.stringify({ data: { [on ? 'resolveReviewThread' : 'unresolveReviewThread']: { thread: { id: f.id, isResolved: on } } } }));
  } else if (f.owner === 'kestrel-labs' && f.name === 'courier' && q.includes('pullRequest(number') && f.n === '482') process.stdout.write(JSON.stringify(courierPr()));
  else if (f.owner === 'kestrel-labs' && f.name === 'courier' && q.includes('issueOrPullRequest') && f.n === '467') process.stdout.write(JSON.stringify(courierIssue()));
  else if (f.owner === 'kestrel-labs' && f.name === 'courier' && q.includes('issueOrPullRequest') && f.n === '482') process.stdout.write(JSON.stringify({ data: { viewer: { login: 'octo-tester' }, repository: { nameWithOwner: 'kestrel-labs/courier', issueOrPullRequest: { __typename: 'PullRequest', number: 482 } } } }));
  else if (q.includes('search(') && process.env.FAKE_GH_STORY === 'courier') {
    const which = /author:@me/.test(f.q) ? 'mine' : /review-requested:@me/.test(f.q) ? 'asked' : 'here';
    process.stdout.write(JSON.stringify({ data: { search: /repo:kestrel-labs\/depot/.test(f.q) ? depot(which, f) : anywhere(f.q) ? acme(f) : found(story('list.json').data[which].nodes, f) } }));
  } else if (q.includes('pullRequest(number')) {
    if (f.name === 'nowhere') die(1, "gh: Could not resolve to a Repository with the name 'acme/nowhere'.", JSON.stringify({ data: { repository: null }, errors: [{ type: 'NOT_FOUND', message: "Could not resolve to a Repository with the name 'acme/nowhere'." }] }));
    else if (f.owner === 'acme' && f.name === 'rocket' && ['12', '31', '99'].includes(f.n)) process.stdout.write(read('pr-12.json').replace(/"number": 12/, `"number": ${f.n}`));
    else die(1, `gh: Could not resolve to a PullRequest with the number of ${f.n}.`, JSON.stringify({ data: { repository: { pullRequest: null } }, errors: [{ type: 'NOT_FOUND', message: `Could not resolve to a PullRequest with the number of ${f.n}.` }] }));
  } else if (q.includes('issueOrPullRequest')) {
    if (f.n === '7') process.stdout.write(read('issue-7.json'));
    else if (f.n === '12') process.stdout.write(JSON.stringify({ data: { viewer: { login: 'octo-tester' }, repository: { nameWithOwner: 'acme/rocket', issueOrPullRequest: { __typename: 'PullRequest', number: 12 } } } }));
    else die(1, 'gh: Could not resolve to an issue or pull request with the number of ' + f.n + '.', JSON.stringify({ data: { repository: { issueOrPullRequest: null } }, errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to an issue or pull request.' }] }));
  } else if (q.includes('search(')) {
    const which = /author:@me/.test(f.q) ? 'mine' : /review-requested:@me/.test(f.q) ? 'asked' : 'here';
    if (/repo:acme\/broken/.test(f.q)) die(1, 'gh: HTTP 502', '<html><body>502 Bad Gateway</body></html>');
    process.stdout.write(JSON.stringify({ data: { search: /repo:kestrel-labs\/depot/.test(f.q) ? depot(which, f) : anywhere(f.q) ? acme(f) : found(JSON.parse(read('list.json')).data[which].nodes, f) } }));
  } else die(1, 'fake gh: a query it has no answer for');
} else if (route === 'user') process.stdout.write('octo-tester\n');
else if (route === `${CR}/pulls/482` && /diff/.test(accept)) {
  // The one large file is written here: 1,840 lines of made-up jobs would be dead weight in the repository.
  process.stdout.write(read('courier/pr-482.diff').replace(/^\+%%MORE (\d+)%%$/m, (m, k) => Array.from({ length: +k }, (x, i) => `+    { "id": "job_01HV3M${String(i).padStart(4, '0')}", "kind": "${['email.send', 'thumb.render', 'ledger.post'][i % 3]}", "attempts": ${i % 5}, "payload": { "ref": ${1000 + i} } },`).join('\n')));
} else if (route.startsWith(`${CR}/contents/`)) {
  const file = path.normalize(decodeURIComponent(route.slice(`${CR}/contents/`.length).split('?')[0]));
  if (file.startsWith('..') || !fs.existsSync(here(`courier/files/${file}`))) die(1, 'gh: Not Found (HTTP 404)', JSON.stringify({ message: 'Not Found' }));
  process.stdout.write(read(`courier/files/${file}`));
} else if (route === `${CR}/check-runs/9001`) process.stdout.write(read('courier/check-9001.json'));
else if (route === `${CR}/actions/jobs/9001`) process.stdout.write(read('courier/job-9001.json'));
else if (route === `${CR}/actions/jobs/9001/logs`) process.stdout.write(read('courier/job-9001.log'));
else if (method === 'POST' && route.startsWith(`${CR}/`)) {
  const b = JSON.parse(input || '{}'), rest = route.slice(CR.length + 1);
  let id = 6000, m;
  if (rest === 'pulls/482/comments') keep((s) => { id = nextId(s); (s.comments = s.comments || []).push({ ...b, id, at: now() }); });
  else if ((m = /^pulls\/482\/comments\/(\d+)\/replies$/.exec(rest)) && Number(m[1]) === 424242) die(1, 'gh: Not Found (HTTP 404)', JSON.stringify({ message: 'Not Found' })); // a comment that is gone
  else if ((m = /^pulls\/482\/comments\/(\d+)\/replies$/.exec(rest))) keep((s) => { id = nextId(s); (s.replies = s.replies || []).push({ to: Number(m[1]), body: b.body, id, at: now() }); });
  else if (rest === 'pulls/482/reviews') keep((s) => { id = nextId(s); (s.reviews = s.reviews || []).push({ event: b.event, body: b.body || '', comments: (b.comments || []).map((c) => ({ ...c, id: nextId(s), at: now() })), id, at: now() }); });
  else if ((m = /^issues\/(467|482)\/comments$/.exec(rest))) keep((s) => { id = nextId(s); (s.said = s.said || []).push({ n: Number(m[1]), body: b.body, id, at: now() }); });
  else die(1, 'gh: Not Found (HTTP 404)', JSON.stringify({ message: 'Not Found' }));
  made(id);
}
else if (/^repos\/acme\/rocket\/pulls\/12$/.test(route) && /diff/.test(accept)) process.stdout.write(read('pr-12.diff'));
// #31: the same pull request with other files, whose folders and names are too long for a line.
else if (/^repos\/acme\/rocket\/pulls\/31$/.test(route) && /diff/.test(accept)) process.stdout.write(read('pr-31.diff'));
else if (/^repos\/acme\/rocket\/pulls\/99$/.test(route) && /diff/.test(accept)) die(1, 'gh: Sorry, the diff exceeded the maximum number of lines (20000) (HTTP 406)', JSON.stringify({ message: 'Sorry, the diff exceeded the maximum number of lines (20000)' }));
else if (/^repos\/acme\/rocket\/pulls\/99\/files/.test(route)) {
  process.stdout.write([
    { filename: 'src/engine.js', previous_filename: null, status: 'modified', patch: '@@ -1,2 +1,2 @@\n-const thrust = 1;\n+const thrust = 2;\n module.exports = { thrust };' },
    { filename: 'docs/new.md', previous_filename: null, status: 'added', patch: '@@ -0,0 +1 @@\n+# New' },
    { filename: 'assets/big.bin', previous_filename: null, status: 'modified', patch: null },
    { filename: 'src/nozzle.js', previous_filename: 'src/cone.js', status: 'renamed', patch: null },
  ].map((f) => JSON.stringify(f)).join('\n') + '\n');
} else if (/^repos\/acme\/rocket\/contents\/src\/engine\.js\?ref=/.test(route)) process.stdout.write(read('engine.js.txt'));
else if (method === 'POST' && /^repos\/acme\/rocket\/(pulls\/12\/(comments|reviews|comments\/\d+\/replies)|issues\/(7|12)\/comments)$/.test(route)) {
  process.stdout.write(JSON.stringify({ id: 5001, html_url: `https://github.com/acme/rocket/pull/12#made-up-5001` }));
} else die(1, 'gh: Not Found (HTTP 404)', JSON.stringify({ message: 'Not Found' }));
