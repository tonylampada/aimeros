// The GitHub plugin's backend (plugins/github): what names a pull request, GitHub's answers made plain, and its
// routes and CLI verbs against a stand-in for gh (test/fixtures/github/fake-gh.js). Everything GitHub "says"
// here is made up; nothing reaches the network.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, execFileSync } = require('child_process');
const { parseRef, parseRemote, isRepo } = require('../plugins/github/lib/ref');
const shape = require('../plugins/github/lib/shape');

const FIX = path.join(__dirname, 'fixtures', 'github');
const BIN = path.join(__dirname, '..', 'bin', 'aimeros');
const fixture = (f) => JSON.parse(fs.readFileSync(path.join(FIX, f), 'utf8')).data;

// ---------- what names a pull request or an issue ----------
test('parseRef: a URL, owner/repo#n, a number', () => {
  const pr = (repo, n, host = null) => ({ host, repo, n, kind: 'pr' });
  assert.deepStrictEqual(parseRef('https://github.com/acme/rocket/pull/123'), pr('acme/rocket', 123, 'github.com'));
  assert.deepStrictEqual(parseRef('https://github.com/acme/rocket/pull/123/files#diff-abc'), pr('acme/rocket', 123, 'github.com'));
  assert.deepStrictEqual(parseRef(' http://www.github.com/acme/rocket/pull/123?w=1 '), pr('acme/rocket', 123, 'github.com'));
  assert.deepStrictEqual(parseRef('github.com/acme/rocket/pull/7'), pr('acme/rocket', 7, 'github.com'));
  assert.deepStrictEqual(parseRef('https://git.corp.example:8443/Team-1/my.repo_x/pull/9'), pr('Team-1/my.repo_x', 9, 'git.corp.example'));
  assert.deepStrictEqual(parseRef('https://github.com/acme/rocket/issues/45#issuecomment-1'), { host: 'github.com', repo: 'acme/rocket', n: 45, kind: 'issue' });
  assert.deepStrictEqual(parseRef('acme/rocket/pull/5'), pr('acme/rocket', 5));
  assert.deepStrictEqual(parseRef('acme/rocket#123'), { host: null, repo: 'acme/rocket', n: 123, kind: null });
  assert.deepStrictEqual(parseRef('#123'), { host: null, repo: null, n: 123, kind: null });
  assert.deepStrictEqual(parseRef('123'), { host: null, repo: null, n: 123, kind: null });
  assert.deepStrictEqual(parseRef(123), { host: null, repo: null, n: 123, kind: null });
  for (const bad of ['', null, 'abc', '0', '-3', '1.5', '99999999999', 'acme#1', 'acme/rocket', 'acme/rocket#', 'acme/rocket#x', 'https://github.com/acme/rocket', 'https://github.com/acme/rocket/commit/1',
    'https://github.com/acme/../pull/1', 'acme/..#1', '-acme/rocket#1', 'file:///acme/rocket/pull/1', 'acme/rocket/pull/1; rm -rf', 'a b/c#1']) {
    assert.strictEqual(parseRef(bad), null, String(bad));
  }
});

test('parseRemote: every spelling git prints, and never the credentials in it', () => {
  const at = (repo, host = 'github.com') => ({ host, repo });
  assert.deepStrictEqual(parseRemote('git@github.com:acme/rocket.git'), at('acme/rocket'));
  assert.deepStrictEqual(parseRemote('git@github.com:acme/rocket\n'), at('acme/rocket'));
  assert.deepStrictEqual(parseRemote('https://github.com/acme/rocket.git'), at('acme/rocket'));
  assert.deepStrictEqual(parseRemote('https://github.com/acme/rocket/'), at('acme/rocket'));
  assert.deepStrictEqual(parseRemote('https://someone:made-up-secret@github.com/acme/rocket.git'), at('acme/rocket'));
  assert.deepStrictEqual(parseRemote('ssh://git@GitHub.com:22/acme/rocket.git'), at('acme/rocket'));
  assert.deepStrictEqual(parseRemote('git://github.com/acme/rocket.git'), at('acme/rocket'));
  assert.deepStrictEqual(parseRemote('git@git.corp.example:team/my.repo.git'), at('team/my.repo', 'git.corp.example'));
  for (const bad of ['', null, '/srv/git/rocket.git', '../rocket', 'git@github.com:rocket.git', 'https://github.com/acme', 'https://github.com/a/b/c.git']) assert.strictEqual(parseRemote(bad), null, String(bad));
  assert.ok(isRepo('acme/rocket') && !isRepo('acme/rocket/x') && !isRepo('acme/..') && !isRepo('acme rocket/x') && !isRepo(null));
});

// ---------- GitHub's answers made plain ----------
test('shape.pr: state, branches, checks with failures first, threads, files, timeline, who is looking', () => {
  const p = shape.pr(fixture('pr-12.json'));
  assert.deepStrictEqual([p.repo, p.n, p.state, p.base, p.head, p.headSha.length, p.mergeable], ['acme/rocket', 12, 'open', 'main', 'mona-test:more-thrust', 40, 'mergeable']);
  assert.deepStrictEqual([p.additions, p.deletions, p.changedFiles, p.filesTotal], [41, 7, 4, 4]);
  assert.deepStrictEqual(p.author, { login: 'mona-test', avatar: 'https://avatars.example/mona.png' });
  const c = p.checks;
  assert.deepStrictEqual([c.state, c.total, c.passed, c.failed, c.pending, c.skipped], ['fail', 5, 2, 1, 1, 1]);
  assert.deepStrictEqual(c.items.map((i) => [i.name, i.state]), [['lint', 'fail'], ['e2e', 'pending'], ['deploy/preview', 'pass'], ['unit', 'pass'], ['docs', 'skipped']]);
  assert.deepStrictEqual(c.items[0], { id: null, actions: false, name: 'lint', workflow: 'CI', state: 'fail', detail: 'failure', title: null, url: 'https://ci.example/lint', seconds: 20, startedAt: '2031-03-02T09:00:00Z', completedAt: '2031-03-02T09:00:20Z' });
  assert.deepStrictEqual(c.items[2], { id: null, actions: false, name: 'deploy/preview', workflow: null, state: 'pass', detail: 'Preview is up', title: null, url: 'https://preview.example/12', seconds: null, startedAt: null, completedAt: null });
  assert.deepStrictEqual(p.review, { decision: 'changes_requested', reviewers: [{ login: 'hubot-test', avatar: null, state: 'changes_requested', at: '2031-03-02T08:00:00Z' }], requested: ['octo-tester', 'propulsion'] });
  assert.deepStrictEqual(p.threads.map((t) => [t.id, t.path, t.side, t.line, t.originalLine, t.resolved, t.outdated, t.resolvedBy, t.comments.length]),
    [['T_1', 'src/engine.js', 'RIGHT', 3, 3, false, false, null, 2], ['T_2', 'src/engine.js', 'LEFT', null, 9, true, true, 'mona-test', 1]]);
  assert.strictEqual(p.threads[0].comments[0].dbId, 9001);
  assert.match(p.threads[0].hunk, /^@@ -1,4 \+1,6 @@/);
  assert.strictEqual(p.threads[1].comments[0].author.login, 'ghost', 'a deleted account');
  assert.deepStrictEqual(p.files.map((f) => [f.path, f.change, f.generated]), [['src/engine.js', 'modified', false], ['docs/nozzle.md', 'added', false], ['package-lock.json', 'modified', true], ['src/old-valve.js', 'deleted', false]]);
  assert.deepStrictEqual(p.timeline.map((t) => t.type), ['commit', 'review_requested', 'comment', 'review', 'force_push', 'commit']);
  assert.deepStrictEqual(p.timeline[0], { type: 'commit', sha: 'c'.repeat(40), short: 'ccccccc', message: 'Double the thrust', at: '2031-03-01T09:50:00Z', author: { login: 'mona-test', avatar: null }, checks: 'success' });
  assert.deepStrictEqual(p.timeline[5].author, { login: 'Mona Test', avatar: null }, 'a commit by someone GitHub does not know');
  assert.deepStrictEqual(p.timeline[3].state, 'changes_requested');
  assert.deepStrictEqual(p.viewer, { login: 'octo-tester', isAuthor: false, canWrite: true });
  assert.strictEqual(p.labels[0].name, 'propulsion');
});

test('shape.pr: merged, closed, draft; a repository without that number is null', () => {
  const d = fixture('pr-12.json'), p = d.repository.pullRequest;
  const state = (patch) => shape.pr({ ...d, repository: { ...d.repository, pullRequest: { ...p, ...patch } } }).state;
  assert.strictEqual(state({ isDraft: true }), 'draft');
  assert.strictEqual(state({ closed: true, state: 'CLOSED' }), 'closed');
  assert.strictEqual(state({ closed: true, merged: true, state: 'MERGED' }), 'merged');
  assert.strictEqual(shape.pr({ repository: { pullRequest: null } }), null);
  assert.strictEqual(shape.pr({ repository: null }), null);
  assert.strictEqual(shape.pr({ ...d, repository: { ...d.repository, viewerPermission: 'READ' } }).viewer.canWrite, false);
  assert.deepStrictEqual(shape.checks(null), { state: 'none', total: 0, passed: 0, failed: 0, pending: 0, skipped: 0, items: [] });
});

test('shape.issue and shape.rows', () => {
  const i = shape.issue(fixture('issue-7.json'));
  assert.deepStrictEqual([i.repo, i.n, i.state, i.milestone, i.commentsTotal, i.comments.length], ['acme/rocket', 7, 'open', 'Launch 3', 2, 2]);
  assert.deepStrictEqual(i.labels[1], { name: 'propulsion', color: '0e8a16', description: '' });
  assert.deepStrictEqual(i.assignees, [{ login: 'mona-test', avatar: null }]);
  assert.deepStrictEqual(shape.issue({ repository: { nameWithOwner: 'acme/rocket', issueOrPullRequest: { __typename: 'PullRequest', number: 12 } } }), { pull: true, repo: 'acme/rocket', n: 12 });
  assert.strictEqual(shape.issue({ repository: { issueOrPullRequest: null } }), null);
  const l = fixture('list.json');
  assert.deepStrictEqual(shape.rows(l.asked).map((r) => [r.repo, r.n, r.state, r.checks, r.review, r.comments]), [['acme/rocket', 12, 'open', 'fail', 'changes_requested', 1]], 'a search hit that is no pull request is left out');
  assert.deepStrictEqual(shape.rows(l.mine).map((r) => [r.n, r.state, r.checks]), [[15, 'draft', 'pending']]);
  assert.deepStrictEqual(shape.rows(l.here).map((r) => r.checks), ['fail', 'none']);
  // A row carries its labels with GitHub's colours, and says when it is no longer open (a search may ask for those).
  const hit = (more) => shape.rows({ nodes: [{ ...l.mine.nodes[0], ...more }] })[0];
  assert.deepStrictEqual(hit({ labels: { nodes: [{ name: 'bot-deps', color: '0e8a16' }, { name: 'needs a human', color: 'ededed' }] } }).labels, [{ name: 'bot-deps', color: '0e8a16' }, { name: 'needs a human', color: 'ededed' }]);
  assert.deepStrictEqual([hit({}).labels, hit({ state: 'MERGED' }).state, hit({ state: 'CLOSED', isDraft: false }).state], [[], 'merged', 'closed']);
});

test('isGenerated: lock files, build output and snapshots, not the code beside them', () => {
  for (const f of ['package-lock.json', 'web/yarn.lock', 'Cargo.lock', 'go.sum', 'dist/app.js', 'pkg/vendor/x/y.go', 'app.min.js', 'app.js.map', 'test/__snapshots__/a.test.js.snap', 'api/v1/thing.pb.go', 'proto/thing_pb2.py', 'src/schema.generated.ts']) assert.ok(shape.isGenerated(f), f);
  for (const f of ['src/engine.js', 'lock.js', 'docs/build.md', 'src/distance.js', 'package.json', 'vendor.js', '']) assert.ok(!shape.isGenerated(f), f);
});

// ---------- the routes and the CLI, on a real server with the stand-in for gh ----------
// ---------- the made-up courier story: what the views are drawn against ----------
const { excerpt } = require('../plugins/github/lib/log');
const courier = (f) => JSON.parse(fs.readFileSync(path.join(FIX, 'courier', f), 'utf8').replace(/"@-[^"]+"/g, '"2031-03-11T09:00:00Z"')).data;
test('shape.pr on courier: a job of Actions can be opened, a bot is a bot, a thread says what the viewer may do', () => {
  const p = shape.pr(courier('pr-482.json'));
  assert.deepStrictEqual([p.checks.failed, p.checks.pending, p.checks.passed, p.checks.total], [1, 1, 10, 12]);
  const bad = p.checks.items[0];
  assert.deepStrictEqual([bad.id, bad.actions, bad.name, bad.workflow, bad.state], [9001, true, 'unit (sqlite store)', 'CI', 'fail']);
  const size = p.checks.items.find((c) => c.name === 'bundle-size');
  assert.deepStrictEqual([size.actions, size.workflow, size.title], [false, 'bundle-bot', '+1.3 kB gzip'], 'an app that is not Actions: its name, and what it found');
  assert.strictEqual(p.timeline.find((t) => t.type === 'comment').author.bot, true);
  assert.strictEqual(p.author.bot, undefined);
  const t = p.threads[0];
  assert.deepStrictEqual([t.canResolve, t.canUnresolve, t.canReply, t.sha, t.comments[0].review], [true, true, true, '7be44d0', 'R_tomas']);
  assert.match(t.comments[2].text, /```suggestion/, 'the words as they were written, for the chat');
  assert.deepStrictEqual([p.threads[1].startLine, p.threads[1].line, p.threads[1].resolvedBy], [41, 43, 'ines-rocha']);
  assert.deepStrictEqual([p.threads[2].line, p.threads[2].originalLine, p.threads[2].outdated], [null, 41, true]);
  // github.com names a file in a link by the sha256 of its path.
  assert.strictEqual(p.files[0].anchor, require('crypto').createHash('sha256').update('src/queue/retry.ts').digest('hex'));
});
test('shape.issue on courier: the pull request that closes it, and the conversation with what happened in between', () => {
  const i = shape.issue(courier('issue-467.json'));
  assert.deepStrictEqual(i.linked, [{ kind: 'pr', repo: 'kestrel-labs/courier', n: 482, title: 'Retry with jittered backoff, and stop retrying poison jobs', url: 'https://github.com/kestrel-labs/courier/pull/482', state: 'open' }]);
  assert.deepStrictEqual(i.timeline.map((t) => t.type), ['comment', 'comment', 'mention', 'comment']);
  assert.deepStrictEqual([i.timeline[2].closes, i.timeline[2].source.n, i.timeline[2].actor.login], [true, 482, 'maya-okafor']);
});
test('excerpt: the command of the step that failed and the lines before its error, without stamps or colours', () => {
  const e = excerpt(fs.readFileSync(path.join(FIX, 'courier', 'job-9001.log'), 'utf8'));
  assert.strictEqual(e.command, 'pnpm test --store sqlite');
  assert.strictEqual(e.exit, 1);
  assert.strictEqual(e.error, null, '"Process completed with exit code 1." is the exit code, not a message');
  assert.strictEqual(e.lines[0], '> courier@4.2.0 test', 'the step\'s own settings (shell:, env:) are not output');
  assert.ok(e.lines.includes('SqliteError: table dead_jobs has no column named reason'));
  assert.ok(!e.lines.some((l) => /^\d{4}-|##\[|upload-artifact/.test(l)), 'no stamp, no marker, nothing of the next step');
  assert.strictEqual(e.lines[e.lines.length - 1], '      Tests  2 failed | 388 passed (390)');
  const said = excerpt('2031-01-01T00:00:00.0Z ##[group]Run make\n2031-01-01T00:00:01.0Z \x1b[31mboom\x1b[0m\n2031-01-01T00:00:02.0Z ##[error]lint.js:3 unused\n2031-01-01T00:00:02.0Z ##[error]Process completed with exit code 2.');
  assert.deepStrictEqual(said, { command: 'make', lines: ['boom'], error: 'lint.js:3 unused', exit: 2, more: 0 });
  const long = excerpt(['##[group]Run x', '##[endgroup]', ...Array.from({ length: 100 }, (x, i) => `line ${i}`), '##[error]Process completed with exit code 1.'].join('\n'), 10);
  assert.deepStrictEqual([long.lines.length, long.lines[0], long.more], [10, 'line 90', 90]);
  assert.deepStrictEqual(excerpt('a\nb\n\n'), { command: null, lines: ['a', 'b'], error: null, exit: null, more: 2 }, 'no error marker: the end of the log');
});

const { boot } = require('./helpers/core');
test('backend', async (h) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'am-gh-'));
  const log = path.join(tmp, 'calls.jsonl'), mode = path.join(tmp, 'mode');
  Object.assign(process.env, { AIMEROS_GH: path.join(FIX, 'fake-gh.js'), FAKE_GH_LOG: log, FAKE_GH_OUT: mode, FAKE_GH_STATE: path.join(tmp, 'state.json') });
  const t = await boot({ spaces: [{ name: '🚀 Rocket', tabs: 1 }] });
  h.after(async () => { await t.stop(); fs.rmSync(tmp, { recursive: true, force: true }); });
  const space = t.spaces[0].id;
  const G = '/api/plugins/github';
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  const reset = () => fs.writeFileSync(log, '');
  const routeOf = (c) => c.args[c.args.length - 1];
  const run = (args, cwd = t.folder) => new Promise((ok) => {
    execFile(process.execPath, [BIN, ...args], { env: { ...t.env, HC_TERMINAL_ID: t.spaces[0].tabs[0].terminal }, cwd }, (err, stdout, stderr) => ok({ code: err ? err.code : 0, stdout, stderr }));
  });
  const PR = `repo=acme/rocket&n=12`;

  await h.test('off: no route; on: the status says who gh is logged in as', async () => {
    assert.strictEqual((await fetch(t.url + G + '/status')).status, 404);
    const p = await t.api('/api/plugin/enable', { id: 'github' });
    assert.deepStrictEqual([p.status, p.health], ['enabled', { ok: true, text: 'Connected as octo-tester', hint: null, detail: 'From the gh CLI on this machine · github.com' }]);
    assert.deepStrictEqual(await t.get(G + '/status'), { installed: true, loggedIn: true, user: 'octo-tester', host: 'github.com', hint: null });
  });

  await h.test('a pull request: asked once, kept briefly, asked again when told to', async () => {
    reset();
    const p = await t.get(`${G}/pr?${PR}`);
    assert.deepStrictEqual([p.repo, p.n, p.title, p.checks.failed, p.threads.length], ['acme/rocket', 12, 'Double the thrust and document the nozzle', 1, 2]);
    await t.get(`${G}/pr?${PR}`);
    await Promise.all([t.get(`${G}/pr?repo=ACME/Rocket&n=12`), t.get(`${G}/pr?${PR}`)]);
    assert.strictEqual(calls().length, 1, 'one call to GitHub for four asks');
    const c = calls()[0];
    assert.deepStrictEqual(c.args.slice(0, 2), ['api', 'graphql']);
    // Strings raw, the number typed: a name can never be read as a file or a flag by gh.
    assert.ok(c.args.join(' ').includes('-f owner=acme -f name=rocket -F n=12'));
    await t.get(`${G}/pr?${PR}&fresh=1`);
    assert.strictEqual(calls().length, 2);
    await assert.rejects(() => t.get(`${G}/pr?repo=acme/rocket&n=404`), { status: 404, message: 'acme/rocket has no pull request #404' });
    for (const bad of ['repo=acme&n=1', 'repo=acme/rocket', 'repo=acme/rocket&n=0', 'repo=acme/rocket&n=1.5', 'repo=acme/rocket/../x&n=1', 'repo=-x/y&n=1']) await assert.rejects(() => t.get(`${G}/pr?${bad}`), { status: 400 }, bad);
  });

  await h.test('the diff: one call per head commit, and the files\' patches when GitHub refuses the whole', async () => {
    reset();
    const d = await t.get(`${G}/pr/diff?${PR}`);
    assert.strictEqual(d.source, 'diff');
    assert.match(d.diff, /^diff --git a\/src\/engine\.js b\/src\/engine\.js\n/);
    assert.match(d.diff, /\+const THRUST = 2;/);
    await t.get(`${G}/pr/diff?${PR}`);
    await t.get(`${G}/pr?${PR}&fresh=1`);
    await t.get(`${G}/pr/diff?${PR}`);
    const asked = calls().filter((c) => routeOf(c) === 'repos/acme/rocket/pulls/12');
    assert.strictEqual(asked.length, 1, 'the diff is fetched once while the head commit stays');
    assert.ok(asked[0].args.includes('Accept: application/vnd.github.diff'));
    const big = await t.get(`${G}/pr/diff?repo=acme/rocket&n=99`);
    assert.strictEqual(big.source, 'files');
    assert.strictEqual(big.diff, [
      'diff --git a/src/engine.js b/src/engine.js', '--- a/src/engine.js', '+++ b/src/engine.js', '@@ -1,2 +1,2 @@', '-const thrust = 1;', '+const thrust = 2;', ' module.exports = { thrust };',
      'diff --git a/docs/new.md b/docs/new.md', 'new file mode 100644', '--- /dev/null', '+++ b/docs/new.md', '@@ -0,0 +1 @@', '+# New',
      'diff --git a/assets/big.bin b/assets/big.bin',
      'diff --git a/src/cone.js b/src/nozzle.js', 'rename from src/cone.js', 'rename to src/nozzle.js', '',
    ].join('\n'));
  });

  await h.test('a file at a commit, for the lines between hunks', async () => {
    const f = await t.get(`${G}/pr/file?repo=acme/rocket&ref=${'a'.repeat(40)}&path=src/engine.js`);
    assert.deepStrictEqual([f.path, f.text.split('\n')[1]], ['src/engine.js', 'const THRUST = 2;']);
    await assert.rejects(() => t.get(`${G}/pr/file?repo=acme/rocket&ref=main&path=src/engine.js`), { status: 400, message: /need ref/ });
    await assert.rejects(() => t.get(`${G}/pr/file?repo=acme/rocket&ref=${'a'.repeat(40)}&path=../../etc/passwd`), { status: 400, message: /need path/ });
    await assert.rejects(() => t.get(`${G}/pr/file?repo=acme/rocket&ref=${'a'.repeat(40)}&path=nope.js`), { status: 404 });
  });

  await h.test('an issue; a number that is a pull request says so', async () => {
    const i = await t.get(`${G}/issue?repo=acme/rocket&n=7`);
    assert.deepStrictEqual([i.title, i.state, i.comments.length], ['Nozzle rattles above mach 2', 'open', 2]);
    assert.deepStrictEqual(await t.get(`${G}/issue?repo=acme/rocket&n=12`), { pull: true, repo: 'acme/rocket', n: 12 });
    await assert.rejects(() => t.get(`${G}/issue?repo=acme/rocket&n=5`), { status: 404, message: 'acme/rocket has no issue #5' });
    await assert.rejects(() => t.get(`${G}/pr?repo=acme/nowhere&n=1`), { status: 404, message: 'no repository acme/nowhere on github.com, or gh has no access to it' });
  });

  await h.test('the list: mine, asked of me, and a repository when one is named', async () => {
    const all = await t.get(`${G}/prs`);
    assert.deepStrictEqual([all.repo, all.viewer, all.mine.length, all.asked.length, all.here.length, all.failed], [null, 'octo-tester', 1, 1, 0, {}]);
    reset();
    const here = await t.get(`${G}/prs?repo=acme/rocket`);
    assert.deepStrictEqual([here.repo, here.here.map((p) => p.n)], ['acme/rocket', [12, 15]]);
    assert.deepStrictEqual(calls().map((c) => c.args.find((a) => a.startsWith('q='))), ['q=is:pr is:open archived:false sort:updated-desc repo:acme/rocket'], 'the two lists already read are not asked again');
    // One list that GitHub fails still leaves the others.
    const part = await t.get(`${G}/prs?repo=acme/broken`);
    assert.deepStrictEqual([part.mine.length, part.asked.length, part.here, part.failed], [1, 1, [], { here: 'HTTP 502' }]);
  });

  await h.test('the list, a page at a time: how many there are, the next page by its cursor, and the words the user searched', async () => {
    const D = 'repo=kestrel-labs/depot', OPEN = 'q=is:pr is:open archived:false sort:updated-desc';
    const qs = () => calls().map((c) => [c.args.find((a) => a.startsWith('q=')), (c.args.find((a) => a.startsWith('after=')) || '').slice(6)]);
    const all = await t.get(`${G}/prs?${D}`);
    assert.deepStrictEqual([all.here.length, all.pages.here, all.here[0].n, all.q, all.scope], [50, { total: 120, cursor: 'c50' }, 900, '', 'all']);
    assert.deepStrictEqual(all.pages.mine, { total: 1, cursor: null }, 'a list that fits a page has no next one');
    // The next page: the same search after the cursor, asked once however often it is read.
    reset();
    const two = await t.get(`${G}/prs/page?list=here&${D}&after=c50`);
    assert.deepStrictEqual([two.rows.length, two.rows[0].n, two.total, two.cursor], [50, 850, 120, 'c100']);
    await t.get(`${G}/prs/page?list=here&${D}&after=c50`);
    const three = await t.get(`${G}/prs/page?list=here&${D}&after=c100`);
    assert.deepStrictEqual([three.rows.length, three.rows.at(-1).n, three.cursor], [20, 781, null]);
    assert.deepStrictEqual(qs(), [[`${OPEN} repo:kestrel-labs/depot`, 'c50'], [`${OPEN} repo:kestrel-labs/depot`, 'c100']], 'each page is kept on its own');
    // What the user typed goes to GitHub as it is, after the list's own words; with scope=repo mine and asked keep to the repository.
    reset();
    const some = await t.get(`${G}/prs?${D}&scope=repo&q=${encodeURIComponent('  author:maya-okafor   draft:false ')}`);
    assert.deepStrictEqual([some.q, some.scope, some.pages.here.total, some.here.length, some.here.every((p) => p.author.login === 'maya-okafor' && p.state === 'open')], ['author:maya-okafor draft:false', 'repo', 26, 26, true]);
    assert.deepStrictEqual(qs().map((x) => x[0]).sort(), [`${OPEN} author:@me repo:kestrel-labs/depot author:maya-okafor draft:false`, `${OPEN} repo:kestrel-labs/depot author:maya-okafor draft:false`, `${OPEN} review-requested:@me repo:kestrel-labs/depot author:maya-okafor draft:false`]);
    const word = await t.get(`${G}/prs?${D}&q=ledger`);
    assert.deepStrictEqual([word.pages.here.total, word.here.every((p) => /^Ledger/.test(p.title))], [20, true]);
    assert.deepStrictEqual((await t.get(`${G}/prs?${D}&q=label:bug`)).pages.here.total, 12);
    await assert.rejects(() => t.get(`${G}/prs/page?list=here&${D}`), { status: 400, message: /need after/ });
    await assert.rejects(() => t.get(`${G}/prs/page?list=else&${D}&after=c50`), { status: 400, message: /need list/ });
    await assert.rejects(() => t.get(`${G}/prs/page?list=here&after=c50`), { status: 400, message: /need repo/ });
  });

  // "acme" and its bot are made up (fake-gh.js): 64 pull requests of app/acme-bot in four repositories, six of a person's.
  await h.test('a search of the user\'s own: one list across repositories, with each row\'s labels, a page at a time', async () => {
    const BOT = 'org:acme author:app/acme-bot', at = (q, more = '') => t.get(`${G}/prs?q=${encodeURIComponent(q)}${more}`);
    const qs = () => calls().map((c) => c.args.find((a) => a.startsWith('q=')).slice(2)).filter((q) => !/@me/.test(q));
    reset();
    const all = await at(BOT);
    assert.deepStrictEqual([all.q, all.repo, all.found.length, all.pages.found, all.failed], [BOT, null, 50, { total: 64, cursor: 'c50' }, {}]);
    assert.deepStrictEqual([...new Set(all.found.map((p) => p.repo))].sort(), ['acme/docs-site', 'acme/launchpad', 'acme/rocket', 'acme/telemetry'], 'the rows say which repository each is in');
    assert.deepStrictEqual([all.found[0].n, all.found[0].author, all.found[0].labels], [2000, { login: 'acme-bot', avatar: null, bot: true }, [{ name: 'bot-flaky-tests', color: 'd93f0b' }, { name: 'automerge', color: 'fbca04' }]]);
    assert.ok(all.found.every((p) => p.labels.length >= 1), 'every row has the label that says its kind');
    assert.deepStrictEqual(qs(), [`is:pr is:open ${BOT} sort:updated-desc`], 'pull requests, open, the last touched first: only what the words leave unsaid');
    // The next page, and a label more.
    const two = await t.get(`${G}/prs/page?list=found&q=${encodeURIComponent(BOT)}&after=c50`);
    assert.deepStrictEqual([two.rows.length, two.total, two.cursor, two.rows.at(-1).n], [14, 64, null, 1937]);
    const deps = await at(`${BOT} label:bot-deps`);
    assert.deepStrictEqual([deps.pages.found.total, deps.found.every((p) => p.labels.some((x) => x.name === 'bot-deps'))], [21, true]);
    assert.strictEqual((await at('org:acme label:"needs a human"')).pages.found.total, 1, 'a label with a space, in quotes');
    assert.strictEqual((await at('org:acme')).pages.found.total, 70);
    // What the words say themselves is not said twice.
    reset();
    await at('org:acme is:merged sort:created-asc');
    await at('type:pr state:closed org:acme');
    await at('-is:open org:acme');
    assert.deepStrictEqual(qs(), ['is:pr org:acme is:merged sort:created-asc', 'type:pr state:closed org:acme sort:updated-desc', 'is:pr -is:open org:acme sort:updated-desc']);
    // Kept to a repository, the repository's list is that search already.
    reset();
    const kept = await at('label:bug', '&repo=kestrel-labs/depot&scope=repo');
    assert.deepStrictEqual([kept.found, kept.pages.found, kept.pages.here.total, qs().filter((q) => !/repo:/.test(q))], [[], undefined, 12, []]);
    assert.deepStrictEqual([(await t.get(`${G}/prs`)).found, (await t.get(`${G}/prs`)).pages.found], [[], undefined], 'no words, no such list');
    await assert.rejects(() => t.get(`${G}/prs/page?list=found&after=c50`), { status: 400, message: /need q/ });
  });

  await h.test('what this machine remembers of a pull request: viewed files and comments not yet sent', async () => {
    assert.deepStrictEqual(await t.get(`${G}/pr/local?${PR}`), { viewed: {}, drafts: [] });
    await t.api(`${G}/pr/local`, { repo: 'acme/rocket', n: 12, viewed: { 'src/engine.js': 'aaaaaaa', 'docs/nozzle.md': 'aaaaaaa' } });
    const l = await t.api(`${G}/pr/local`, { repo: 'acme/rocket', n: 12, viewed: { 'docs/nozzle.md': null }, drafts: [{ path: 'src/engine.js', line: 3, side: 'RIGHT', body: 'Name it?', at: 5 }] });
    assert.deepStrictEqual(l, { viewed: { 'src/engine.js': 'aaaaaaa' }, drafts: [{ path: 'src/engine.js', line: 3, side: 'RIGHT', body: 'Name it?', at: 5 }] });
    await t.restart();
    assert.deepStrictEqual(await t.get(`${G}/pr/local?${PR}`), l, 'kept across a restart');
    assert.deepStrictEqual(await t.get(`${G}/pr/local?repo=acme/rocket&n=13`), { viewed: {}, drafts: [] });
    assert.ok(fs.existsSync(path.join(t.stateDir, 'plugins', 'github', 'local.json')));
  });

  await h.test('writes: a line comment, a reply, an issue comment; each drops what was kept', async () => {
    reset();
    await t.get(`${G}/pr?${PR}`);
    const made = await t.api(`${G}/pr/comment`, { repo: 'acme/rocket', n: 12, commit: 'a'.repeat(40), path: 'src/engine.js', line: 4, startLine: 2, side: 'RIGHT', body: ' Name this constant. ' });
    assert.deepStrictEqual(made, { ok: true, id: 5001, url: 'https://github.com/acme/rocket/pull/12#made-up-5001' });
    let c = calls().pop();
    assert.deepStrictEqual([routeOf(c), c.args.includes('POST')], ['repos/acme/rocket/pulls/12/comments', true]);
    assert.deepStrictEqual(c.input, { body: 'Name this constant.', commit_id: 'a'.repeat(40), path: 'src/engine.js', line: 4, side: 'RIGHT', start_line: 2, start_side: 'RIGHT' });
    await t.get(`${G}/pr?${PR}`);
    assert.strictEqual(calls().filter((x) => x.args[1] === 'graphql').length, 2, 'the pull request is read again after a write');

    await t.api(`${G}/pr/reply`, { repo: 'acme/rocket', n: 12, to: 9001, body: 'Done.' });
    c = calls().pop();
    assert.deepStrictEqual([routeOf(c), c.input], ['repos/acme/rocket/pulls/12/comments/9001/replies', { body: 'Done.' }]);
    await t.api(`${G}/issue/comment`, { repo: 'acme/rocket', n: 7, body: 'Fixed by #12.' });
    c = calls().pop();
    assert.deepStrictEqual([routeOf(c), c.input], ['repos/acme/rocket/issues/7/comments', { body: 'Fixed by #12.' }]);

    reset();
    for (const [route, body, said] of [
      ['/pr/comment', { repo: 'acme/rocket', n: 12, path: 'a.js', line: 1, body: 'x' }, /need commit/],
      ['/pr/comment', { repo: 'acme/rocket', n: 12, commit: 'a'.repeat(40), path: 'a.js', line: 1, body: '  ' }, /need body/],
      ['/pr/comment', { repo: 'acme/rocket', n: 12, commit: 'a'.repeat(40), path: '../a.js', line: 1, body: 'x' }, /need path/],
      ['/pr/comment', { repo: 'acme/rocket', n: 12, commit: 'a'.repeat(40), path: 'a.js', line: 2, startLine: 5, body: 'x' }, /startLine/],
      ['/pr/reply', { repo: 'acme/rocket', n: 12, to: 'x', body: 'x' }, /need to/],
      ['/issue/comment', { repo: 'acme/rocket', n: 7, body: 'x'.repeat(65537) }, /over 65536/],
      ['/issue/comment', { repo: 'acme/rocket/issues/7/comments?x=', n: 7, body: 'x' }, /need repo/],
    ]) await assert.rejects(() => t.api(G + route, body), { status: 400, message: said }, route);
    assert.deepStrictEqual(calls(), [], 'nothing was sent for what was refused');
  });

  await h.test('a review is sent only once the user confirmed it', async () => {
    reset();
    const review = { repo: 'acme/rocket', n: 12, event: 'request_changes', body: 'Two things.', commit: 'a'.repeat(40), comments: [{ path: 'src/engine.js', line: 3, body: 'Name it.' }, { path: 'docs/nozzle.md', line: 2, side: 'LEFT', body: 'Typo.' }] };
    await assert.rejects(() => t.api(`${G}/pr/review`, review), { status: 428, message: /only after the user confirmed/ });
    await assert.rejects(() => t.api(`${G}/pr/review`, { ...review, confirm: 'yes' }), { status: 428 });
    await assert.rejects(() => t.api(`${G}/pr/review`, { ...review, confirm: true, event: 'MERGE' }), { status: 400, message: /need event/ });
    await assert.rejects(() => t.api(`${G}/pr/review`, { ...review, confirm: true, body: '' }), { status: 400, message: 'say what should change' });
    await assert.rejects(() => t.api(`${G}/pr/review`, { repo: 'acme/rocket', n: 12, event: 'COMMENT', confirm: true }), { status: 400, message: /needs words or line comments/ });
    await assert.rejects(() => t.api(`${G}/pr/review`, { ...review, confirm: true, comments: [{ path: 'a.js', line: 1, body: '' }] }), { status: 400, message: /need a comment/ });
    assert.deepStrictEqual(calls(), [], 'nothing reached GitHub');
    assert.strictEqual((await t.get(`${G}/pr/local?${PR}`)).drafts.length, 1, 'the drafts wait');

    assert.deepStrictEqual((await t.api(`${G}/pr/review`, { ...review, confirm: true })).ok, true);
    const c = calls().pop();
    assert.strictEqual(routeOf(c), 'repos/acme/rocket/pulls/12/reviews');
    assert.deepStrictEqual(c.input, { event: 'REQUEST_CHANGES', comments: [{ path: 'src/engine.js', line: 3, side: 'RIGHT', body: 'Name it.' }, { path: 'docs/nozzle.md', line: 2, side: 'LEFT', body: 'Typo.' }], body: 'Two things.', commit_id: 'a'.repeat(40) });
    assert.deepStrictEqual(await t.get(`${G}/pr/local?${PR}`), { viewed: { 'src/engine.js': 'aaaaaaa' }, drafts: [] }, 'what was sent no longer waits');
    await t.api(`${G}/pr/review`, { repo: 'acme/rocket', n: 12, event: 'APPROVE', confirm: true });
    assert.deepStrictEqual(calls().pop().input, { event: 'APPROVE', comments: [] });
  });

  await h.test('a failing check, opened: the step that broke and the end of its log, asked once', async () => {
    reset();
    const C = 'repo=kestrel-labs/courier&n=482';
    const d = await t.get(`${G}/pr/check?${C}&id=9001`);
    assert.deepStrictEqual([d.name, d.conclusion, d.runner, d.workflow, d.sha.slice(0, 7)], ['unit (sqlite store)', 'failure', 'ubuntu-24.04', 'CI', '7be44d0']);
    assert.deepStrictEqual(d.failed, { n: 4, of: 6, name: 'Run pnpm test --store sqlite' });
    assert.deepStrictEqual([d.log.command, d.log.exit], ['pnpm test --store sqlite', 1]);
    assert.ok(d.log.lines.some((l) => l.includes('src/queue/dead-letter.ts:15:22')));
    await t.get(`${G}/pr/check?${C}&id=9001`);
    assert.deepStrictEqual(calls().map(routeOf), ['repos/kestrel-labs/courier/check-runs/9001', 'repos/kestrel-labs/courier/actions/jobs/9001', 'repos/kestrel-labs/courier/actions/jobs/9001/logs'], 'a finished check is read once');
    await assert.rejects(() => t.get(`${G}/pr/check?${C}&id=abc`), { status: 400, message: /need id/ });
    await assert.rejects(() => t.get(`${G}/pr/check?${C}&id=77`), { status: 404 });
  });

  await h.test('a thread is resolved and opened again; answers that wait go out after the review', async () => {
    const C = { repo: 'kestrel-labs/courier', n: 482 }, q = 'repo=kestrel-labs/courier&n=482';
    await assert.rejects(() => t.api(`${G}/pr/thread`, { ...C, thread: 'T_exhausted' }), { status: 400, message: /need resolved/ });
    await assert.rejects(() => t.api(`${G}/pr/thread`, { ...C, thread: 'a b', resolved: true }), { status: 400, message: /need thread/ });
    assert.deepStrictEqual(await t.api(`${G}/pr/thread`, { ...C, thread: 'T_exhausted', resolved: true }), { ok: true, resolved: true });
    let p = await t.get(`${G}/pr?${q}`);
    assert.deepStrictEqual([p.threads[0].resolved, p.threads[0].resolvedBy], [true, 'octo-tester'], 'the pull request is read again, not from the cache');
    assert.deepStrictEqual(await t.api(`${G}/pr/thread`, { ...C, thread: 'T_exhausted', resolved: false }), { ok: true, resolved: false });

    // Two comments wait: one on a line, one an answer in the thread.
    const to = p.threads[0].comments[0].dbId;
    await assert.rejects(() => t.api(`${G}/pr/local`, { ...C, drafts: [{ to: 'x', body: 'no' }] }), { status: 400, message: /to: the id/ });
    const l = await t.api(`${G}/pr/local`, { ...C, drafts: [{ path: 'src/queue/backoff.ts', line: 12, body: 'Cap it?', at: 1 }, { to, thread: 'T_exhausted', body: 'Agree with naming it.', at: 2 }] });
    assert.deepStrictEqual(l.drafts[1], { to, thread: 'T_exhausted', body: 'Agree with naming it.', at: 2 });
    reset();
    const r = await t.api(`${G}/pr/review`, { ...C, event: 'COMMENT', confirm: true, comments: [{ path: 'src/queue/backoff.ts', line: 12, body: 'Cap it?' }], replies: [{ to, body: 'Agree with naming it.' }, { to: 424242, body: 'Lost.' }] });
    assert.deepStrictEqual(calls().map(routeOf), ['repos/kestrel-labs/courier/pulls/482/reviews', `repos/kestrel-labs/courier/pulls/482/comments/${to}/replies`, 'repos/kestrel-labs/courier/pulls/482/comments/424242/replies']);
    assert.deepStrictEqual([r.ok, r.unsent.length, r.unsent[0].to], [true, 1, 424242], 'an answer that did not go is said');
    assert.deepStrictEqual((await t.get(`${G}/pr/local?${q}`)).drafts, [], 'what went no longer waits');
    await assert.rejects(() => t.api(`${G}/pr/review`, { ...C, event: 'COMMENT', confirm: true, body: 'x', replies: [{ to: 0, body: 'y' }] }), { status: 400, message: /a reply needs to/ });
    p = await t.get(`${G}/pr?${q}`);
    assert.strictEqual(p.threads[0].comments.at(-1).author.login, 'octo-tester', 'the answer is in the thread');
    assert.deepStrictEqual([p.threads.at(-1).path, p.threads.at(-1).line], ['src/queue/backoff.ts', 12]);
    assert.ok(p.review.reviewers.some((x) => x.login === 'octo-tester' && x.state === 'commented') && !p.review.requested.includes('octo-tester'));
  });

  // acme/rocket #40 to #48 are made up (fake-gh.js): one pull request in the states a merge meets.
  await h.test('what a merge would take: the repository\'s methods, the commit GitHub would write, and where it stands', async () => {
    const at = async (n) => (await t.get(`${G}/pr?repo=acme/rocket&n=${n}`)).merge;
    const clean = await at(43);
    assert.deepStrictEqual([clean.status, clean.methods, clean.method, clean.commits, clean.deletes, clean.branch, clean.auto, clean.canAuto, clean.queue], ['clean', ['merge', 'squash'], 'squash', 2, false, 'rocket/change-43', null, false, false]);
    assert.deepStrictEqual(clean.texts, { squash: { title: 'Name the thrust constant (#43)', body: '* Double the thrust\n\n* Say why' }, merge: { title: 'Merge pull request #43 from acme/rocket/change-43', body: 'Name the thrust constant' } });
    assert.deepStrictEqual(await Promise.all([40, 41, 42, 44, 45, 47, 48].map(async (n) => (await at(n)).status)), ['draft', 'dirty', 'blocked', 'blocked', 'blocked', 'behind', 'unstable']);
    assert.deepStrictEqual([(await at(44)).canAuto, (await at(42)).canAuto], [true, false]);
    const only = await at(46);
    assert.deepStrictEqual([only.methods, only.method, only.deletes, only.canAuto], [['squash'], 'squash', true, false], 'a repository that only squashes, and deletes the branch itself');
    const p = await t.get(`${G}/pr?repo=acme/rocket&n=42`);
    assert.deepStrictEqual(p.checks.items.map((c) => [c.name, c.state, !!c.required]), [['lint', 'fail', true], ['docs', 'pass', false], ['unit', 'pass', true]], 'which checks the branch requires');
    const old = (await t.get(`${G}/pr?${PR}`)).merge;
    assert.deepStrictEqual([old.status, old.methods, old.method, old.branch], ['blocked', ['merge', 'squash', 'rebase'], 'merge', null], 'the viewer\'s usual method; a fork\'s branch is not ours to delete');
  });

  await h.test('a merge is the user\'s: from the pane, confirmed, by the method and with the words they saw', async () => {
    const R = { repo: 'acme/rocket' }, HEAD = 'a'.repeat(40), sent = () => calls().filter((c) => c.args.some((a) => /^query=mutation/.test(a)));
    // The pane's request comes from a browser, which says where from (Origin); the `aimeros` command and a script do not.
    const pane = (route, body, headers = { origin: t.url }) => fetch(t.url + G + route, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(async (r) => { const o = await r.json(); if (!r.ok) throw Object.assign(new Error(o.error), { status: r.status }); return o; });
    const merge = { ...R, n: 43, method: 'squash', title: 'Name the thrust constant (#43)', body: 'Why: it was a bare 2.', sha: HEAD, confirm: true };
    reset();
    await assert.rejects(() => pane('/pr/merge', { ...merge, confirm: undefined }), { status: 428, message: /a pull request is merged only after the user confirmed it/ });
    await assert.rejects(() => pane('/pr/merge', { ...merge, confirm: 'true' }), { status: 428 });
    await assert.rejects(() => t.api(`${G}/pr/merge`, merge), { status: 403, message: /merged from the pane, by the user/ }, 'no Origin: a script or the CLI');
    await assert.rejects(() => pane('/pr/merge', merge, { origin: 'https://elsewhere.example' }), { status: 403, message: /foreign origin/ }, 'another site\'s page');
    for (const [patch, said] of [[{ method: 'fast-forward' }, /need method/], [{ method: undefined }, /need method/], [{ sha: 'main' }, /need sha/], [{ sha: undefined }, /need sha/], [{ title: 'x'.repeat(257) }, /title is over 256/], [{ title: 'two\nlines' }, /title: one line/], [{ title: 7 }, /title: text/], [{ body: 'x'.repeat(65537) }, /body is over 65536/], [{ repo: 'acme' }, /need repo/], [{ n: 0 }, /need n/]]) {
      await assert.rejects(() => pane('/pr/merge', { ...merge, ...patch }), { status: 400, message: said }, JSON.stringify(patch).slice(0, 40));
    }
    assert.deepStrictEqual(calls(), [], 'nothing was asked of GitHub for what was refused');

    // What GitHub refuses is said as it said it, and nothing is remembered as merged.
    await assert.rejects(() => pane('/pr/merge', { ...merge, n: 41 }), { message: 'Pull request is not mergeable' });
    await assert.rejects(() => pane('/pr/merge', { ...merge, n: 40 }), { message: 'Pull request is in draft state' });
    await assert.rejects(() => pane('/pr/merge', { ...merge, sha: 'b'.repeat(40) }), { message: 'Head branch was modified. Review and try the merge again.' }, 'a push since the user looked');
    await assert.rejects(() => pane('/pr/merge', { ...merge, n: 46, method: 'merge' }), { message: 'Merge merges are not allowed on this repository.' });
    assert.strictEqual((await t.get(`${G}/pr?repo=acme/rocket&n=43`)).state, 'open');

    // The merge: the pull request is read fresh for its id, then one mutation with what the user saw.
    reset();
    assert.deepStrictEqual(await pane('/pr/merge', merge), { ok: true, merged: true, sha: 'd'.repeat(40), deleted: false, kept: null });
    const m = sent();
    assert.strictEqual(m.length, 1);
    assert.match(m[0].args.find((a) => a.startsWith('query=')), /mergePullRequest\(input:\{pullRequestId:\$id,mergeMethod:\$method,commitHeadline:\$title,commitBody:\$body,expectedHeadOid:\$sha\}\)/);
    assert.ok(m[0].args.join(' ').includes(`-f id=PR_rocket_43 -f method=SQUASH -f sha=${HEAD} -f title=Name the thrust constant (#43) -f body=Why: it was a bare 2.`), 'every word raw (-f): none is read as a file or a flag');
    assert.ok(!calls().some((c) => c.args.includes('DELETE')), 'the branch was not asked for: it stays');
    const after = await t.get(`${G}/pr?repo=acme/rocket&n=43`);
    assert.deepStrictEqual([after.state, after.timeline.at(-1).type, after.timeline.at(-1).actor.login], ['merged', 'merged', 'octo-tester'], 'read again, not from what was kept');
    await assert.rejects(() => pane('/pr/merge', merge), { message: 'Pull request is already merged' });

    // Delete the branch: the repository's own goes after the merge; one that cannot go is said, and the merge stands.
    reset();
    const gone = await pane('/pr/merge', { ...R, n: 48, method: 'merge', title: '', body: '', sha: HEAD, deleteBranch: true, confirm: true });
    assert.deepStrictEqual([gone.merged, gone.deleted, gone.kept], [true, false, 'Cannot delete a protected branch']);
    assert.ok(sent()[0].args.join(' ').includes('-f method=MERGE') && sent()[0].args.includes('body=') && !sent()[0].args.some((a) => a.startsWith('title=')), 'an empty message is an empty message; an empty title is GitHub\'s own');
    assert.deepStrictEqual(calls().filter((c) => c.args.includes('DELETE')).map(routeOf), ['repos/acme/rocket/git/refs/heads/rocket/change-48']);
    assert.strictEqual((await t.get(`${G}/pr?repo=acme/rocket&n=48`)).state, 'merged');
    // A branch GitHub already took (the repository deletes them itself) is gone, which is what was asked.
    assert.deepStrictEqual((await pane('/pr/merge', { ...merge, n: 46, deleteBranch: true })).deleted, true);

    // The lists: GitHub's search still says "open" for a while; what was merged here says so already.
    const list = await t.get(`${G}/prs?repo=acme/rocket&scope=repo&q=${encodeURIComponent('head:rocket/')}`);
    assert.deepStrictEqual(list.here.map((r) => [r.n, r.state]), [[40, 'draft'], [41, 'open'], [42, 'open'], [43, 'merged'], [44, 'open'], [45, 'open'], [46, 'merged'], [47, 'open'], [48, 'merged']]);
    assert.ok(list.stamp > 0 && (await t.get(`${G}/changed`)).stamp === list.stamp, 'a list knows whether something was merged since it was read');
  });

  await h.test('a draft made ready, and auto-merge on and off: the user\'s too', async () => {
    const R = { repo: 'acme/rocket' }, HEAD = 'a'.repeat(40), sent = () => calls().filter((c) => c.args.some((a) => /^query=mutation/.test(a))).map((c) => c.args.join(' '));
    const pane = (route, body, headers = { origin: t.url }) => fetch(t.url + G + route, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(async (r) => { const o = await r.json(); if (!r.ok) throw Object.assign(new Error(o.error), { status: r.status }); return o; });
    reset();
    await assert.rejects(() => pane('/pr/ready', { ...R, n: 40 }), { status: 428, message: /a draft is made ready for review only after the user confirmed it/ });
    await assert.rejects(() => t.api(`${G}/pr/ready`, { ...R, n: 40, confirm: true }), { status: 403 });
    await assert.rejects(() => pane('/pr/automerge', { ...R, n: 44, enabled: true, method: 'squash', sha: HEAD }), { status: 428, message: /auto-merge is turned on only after the user confirmed it/ });
    await assert.rejects(() => t.api(`${G}/pr/automerge`, { ...R, n: 44, enabled: true, method: 'squash', sha: HEAD, confirm: true }), { status: 403 });
    await assert.rejects(() => t.api(`${G}/pr/automerge`, { ...R, n: 44, enabled: false, confirm: true }), { status: 403 });
    await assert.rejects(() => pane('/pr/automerge', { ...R, n: 44, confirm: true }), { status: 400, message: /need enabled/ });
    await assert.rejects(() => pane('/pr/automerge', { ...R, n: 44, enabled: true, confirm: true }), { status: 400, message: /need method/ });
    assert.deepStrictEqual(calls(), [], 'nothing reached GitHub');

    const stamp = (await t.get(`${G}/changed`)).stamp;
    assert.deepStrictEqual(await pane('/pr/ready', { ...R, n: 40, confirm: true }), { ok: true });
    assert.match(sent()[0], /markPullRequestReadyForReview\(input:\{pullRequestId:\$id\}\).* -f id=PR_rocket_40$/);
    const ready = await t.get(`${G}/pr?repo=acme/rocket&n=40`);
    assert.deepStrictEqual([ready.state, ready.merge.status], ['open', 'clean']);
    assert.strictEqual((await t.get(`${G}/prs?repo=acme/rocket&scope=repo&q=${encodeURIComponent('head:rocket/')}`)).here[0].state, 'open', 'the list says so before GitHub\'s search does');
    assert.ok((await t.get(`${G}/changed`)).stamp > stamp);

    // Auto-merge: with the method and the words, as a merge; GitHub does it later, by itself.
    reset();
    assert.deepStrictEqual(await pane('/pr/automerge', { ...R, n: 44, enabled: true, method: 'squash', title: 'Log every stage separation (#44)', body: '', sha: HEAD, confirm: true }), { ok: true, enabled: true });
    assert.match(sent()[0], /enablePullRequestAutoMerge\(input:.* -f id=PR_rocket_44 -f method=SQUASH -f sha=a{40} -f title=Log every stage separation \(#44\) -f body=$/);
    let auto = await t.get(`${G}/pr?repo=acme/rocket&n=44`);
    assert.deepStrictEqual([auto.state, auto.merge.auto.method, auto.merge.auto.by, auto.merge.canAutoOff, auto.merge.canAuto], ['open', 'squash', 'octo-tester', true, false], 'not merged: set to merge');
    await assert.rejects(() => pane('/pr/automerge', { ...R, n: 43, enabled: true, method: 'squash', sha: HEAD, confirm: true }), { message: /already merged|clean status/ });
    reset();
    assert.deepStrictEqual(await pane('/pr/automerge', { ...R, n: 44, enabled: false, confirm: true }), { ok: true, enabled: false });
    assert.match(sent()[0], /disablePullRequestAutoMerge\(input:\{pullRequestId:\$id\}\).* -f id=PR_rocket_44$/);
    auto = await t.get(`${G}/pr?repo=acme/rocket&n=44`);
    assert.deepStrictEqual([auto.merge.auto, auto.merge.canAuto], [null, true]);
  });

  await h.test('resolve and the CLI: a URL, owner/repo#n, and a number from the git remote of where it ran', async () => {
    assert.deepStrictEqual(await t.get(`${G}/resolve?ref=${encodeURIComponent('https://github.com/acme/rocket/issues/7')}`), { kind: 'issue', repo: 'acme/rocket', n: 7, url: 'https://github.com/acme/rocket/issues/7' });
    await assert.rejects(() => t.get(`${G}/resolve?ref=${encodeURIComponent('https://git.corp.example/a/b/pull/1')}`), { status: 400, message: /git\.corp\.example is not the host this plugin talks to \(github\.com\)/ });
    await assert.rejects(() => t.get(`${G}/resolve?ref=nonsense`), { status: 400, message: /not a pull request or issue/ });

    const open = async (args, cwd) => {
      const r = await run(args, cwd);
      assert.strictEqual(r.code, 0, r.stderr);
      const { panes } = await t.get(`/api/pane/list?space=${space}`);
      const p = panes.find((x) => x.id === r.stdout.trim());
      return [p.kind, p.title, p.url];
    };
    assert.deepStrictEqual(await open(['gh', 'pr', 'https://github.com/acme/rocket/pull/12/files']), ['plugin', 'acme/rocket#12', 'plugin:github/pr?n=12&repo=acme/rocket']);
    assert.deepStrictEqual(await open(['gh', 'pr', 'acme/rocket#12']), ['plugin', 'acme/rocket#12', 'plugin:github/pr?n=12&repo=acme/rocket']);
    assert.strictEqual((await t.get(`/api/pane/list?space=${space}`)).panes.filter((p) => p.kind === 'plugin').length, 1, 'the same pull request is one pane');
    assert.deepStrictEqual(await open(['gh', 'issue', 'acme/rocket#7']), ['plugin', 'acme/rocket#7', 'plugin:github/issue?n=7&repo=acme/rocket']);
    // A URL knows what it is, whichever verb was typed.
    assert.deepStrictEqual((await open(['gh', 'pr', 'https://github.com/acme/rocket/issues/8']))[2], 'plugin:github/issue?n=8&repo=acme/rocket');
    assert.deepStrictEqual(await open(['gh', 'prs']), ['plugin', 'Pull requests', 'plugin:github/prs']);
    assert.deepStrictEqual((await open(['gh', 'prs', 'acme/rocket']))[2], 'plugin:github/prs?repo=acme/rocket');
    // --search: the list opens on a search, which is the pane's `q`. The same search twice is one pane.
    assert.deepStrictEqual(await open(['gh', 'prs', '--search', 'org:acme  author:app/acme-bot']), ['plugin', 'Pull requests', 'plugin:github/prs?q=org:acme%20author:app/acme-bot']);
    assert.deepStrictEqual((await open(['gh', 'prs', '--search=org:acme author:app/acme-bot']))[2], 'plugin:github/prs?q=org:acme%20author:app/acme-bot');
    assert.deepStrictEqual((await open(['gh', 'prs', '--search', 'label:"needs a human"', 'acme/rocket']))[2], 'plugin:github/prs?q=label:%22needs%20a%20human%22&repo=acme/rocket');
    assert.strictEqual((await t.get(`/api/pane/list?space=${space}`)).panes.filter((p) => /github\/prs\?q=org/.test(p.url)).length, 1);
    for (const [args, said] of [[['gh', 'prs', '--search'], /--search needs a query: aimeros gh prs \[owner\/repo\] \[--search "<query>"\]/], [['gh', 'prs', '--search', '  '], /--search needs a query/], [['gh', 'prs', '--search', 'x'.repeat(201)], /200 characters at most/], [['gh', 'prs', 'a/b', 'c/d'], /aimeros gh prs \[owner\/repo\]/]]) {
      const r = await run(args);
      assert.strictEqual(r.code, 1, args.join(' ').slice(0, 40));
      assert.match(r.stderr, said);
    }

    // A view says what its pane shows now (A.setPane({ params })): the pane's target follows, the pane stays.
    const panes = async () => (await t.get(`/api/pane/list?space=${space}`)).panes;
    const list = (await panes()).find((p) => p.url === 'plugin:github/prs?q=org:acme%20author:app/acme-bot');
    const moved = await t.api('/api/pane/params', { space, pane: list.id, params: { q: 'org:acme label:bot-deps', repo: '', n: null } });
    assert.deepStrictEqual(moved, { id: list.id, url: 'plugin:github/prs?q=org:acme%20label:bot-deps' });
    assert.deepStrictEqual((await panes()).filter((p) => p.id === list.id).map((p) => [p.kind, p.title, p.url]), [['plugin', 'Pull requests', 'plugin:github/prs?q=org:acme%20label:bot-deps']]);
    await assert.rejects(() => t.api('/api/pane/params', { space, pane: list.id, params: { repo: 'acme/rocket' } }), { status: 409, message: /another pane of this space already shows that/ });
    await assert.rejects(() => t.api('/api/pane/params', { space, pane: 'nope', params: {} }), { status: 404, message: /no plugin pane "nope"/ });
    await assert.rejects(() => t.api('/api/pane/params', { space, pane: list.id, params: { q: 'x'.repeat(2100) } }), { status: 400, message: /2000 characters/ });

    const none = await run(['gh', 'pr', '34']);
    assert.strictEqual(none.code, 1);
    assert.match(none.stderr, /#34 of which repository\? No github\.com remote in .*: give owner\/repo#34 or a URL/);
    // A checkout: its origin names the repository, from any folder inside it.
    const repo = path.join(tmp, 'checkout');
    fs.mkdirSync(path.join(repo, 'deep', 'er'), { recursive: true });
    const git = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'ignore' });
    git('init', '-q');
    git('remote', 'add', 'backup', 'git@git.elsewhere.example:other/thing.git');
    git('remote', 'add', 'origin', 'https://someone:made-up-secret@github.com/acme/rocket.git');
    assert.deepStrictEqual(await open(['gh', 'pr', '34'], path.join(repo, 'deep', 'er')), ['plugin', 'acme/rocket#34', 'plugin:github/pr?n=34&repo=acme/rocket']);
    assert.deepStrictEqual((await open(['gh', 'issue', '#35'], repo))[2], 'plugin:github/issue?n=35&repo=acme/rocket');
    // Else the space's own folder.
    execFileSync('git', ['-C', t.folder, 'init', '-q'], { stdio: 'ignore' });
    execFileSync('git', ['-C', t.folder, 'remote', 'add', 'origin', 'git@github.com:acme/launchpad.git'], { stdio: 'ignore' });
    assert.deepStrictEqual((await open(['gh', 'pr', '2'], tmp))[2], 'plugin:github/pr?n=2&repo=acme/launchpad');
    assert.deepStrictEqual((await t.get(`${G}/prs?space=${space}`)).repo, 'acme/launchpad');

    for (const [args, said] of [[['gh', 'pr'], /aimeros gh pr <a URL, owner\/repo#123 or a number>/], [['gh', 'pr', '1', '2'], /aimeros gh pr </], [['gh', 'prs', 'nope'], /aimeros gh prs \[owner\/repo\]/],
      // Nothing an agent can type merges, marks ready or sets auto-merge: those are buttons of the pane.
      [['gh', 'merge', '1'], /gh merge: no such verb/], [['gh', 'ready', '1'], /gh ready: no such verb/], [['gh', 'automerge', '1'], /gh automerge: no such verb/]]) {
      const r = await run(args);
      assert.strictEqual(r.code, 1, args.join(' '));
      assert.match(r.stderr, said);
    }
    assert.match((await run(['plugins'])).stdout, /^github {2}enabled {2}GitHub 1\.0\.0 .*\n {2}aimeros gh pr <url \| owner\/repo#n \| n> {3}Open a pull request beside the conversation/m);
    assert.match((await run(['plugins'])).stdout, /^ {2}aimeros gh prs \[owner\/repo\] \[--search "<query>"\] {3}Open the list/m);
    assert.match((await run(['plugins', 'skill', 'github'])).stdout, /^# GitHub plugin[^]*aimeros gh prs --search "/);
  });

  await h.test('the view files are served, and the secret in a remote never is', async () => {
    for (const f of ['app.html', 'app.js', 'draw.js', 'lib.js', 'app.css']) assert.strictEqual((await fetch(`${t.url}/plugins/github/${f}`)).status, 200, f);
    // The page is all its own files, the bridge and the target picker's eye the server adds: nothing from
    // another origin, so the sandbox holds.
    const page = await (await fetch(`${t.url}/plugins/github/app.html`)).text();
    assert.deepStrictEqual([...page.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).sort(), ['/assets/aimeros-plugin.js', '/assets/pick-in.js', 'app.css', 'app.js', 'draw.js', 'lib.js']);
    for (const p of ['/api/state', '/api/plugins?health=1', `/api/pane/list?space=${space}`]) assert.ok(!(await (await fetch(t.url + p)).text()).includes('made-up-secret'), p);
    assert.ok(!t.log().includes('made-up-secret'));
  });

  await h.test('gh not logged in, and no gh at all: the status says what to run, the routes answer 401 and 503', async () => {
    fs.writeFileSync(mode, 'logged-out');
    const s = await t.get(`${G}/status?fresh=1`);
    assert.deepStrictEqual([s.installed, s.loggedIn, s.user, s.hint], [true, false, null, 'gh auth login']);
    assert.match(s.error, /gh is not logged in to github\.com: run "gh auth login" on the machine that runs AimerOS/);
    await assert.rejects(() => t.get(`${G}/pr?${PR}&fresh=1`), { status: 401, message: /run "gh auth login"/ });
    const list = (await t.get('/api/plugins?health=1')).plugins.find((p) => p.id === 'github');
    assert.deepStrictEqual(list.health, { ok: false, text: 'gh is not logged in', hint: 'gh auth login', title: 'gh is not logged in on this machine', detail: "The plugin uses the GitHub CLI's login. Nothing is stored in AimerOS. Run this in a terminal on the server, then check again." });
    fs.writeFileSync(mode, '');
    assert.strictEqual((await t.get(`${G}/status?fresh=1`)).loggedIn, true);

    // An Enterprise host: every call names it, and the login hint too.
    reset();
    await fetch(`${t.url}/api/plugin/settings`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'github', settings: { host: 'Git.Corp.Example' } }) });
    await t.get(`${G}/pr?${PR}`);
    assert.deepStrictEqual(calls().pop().args.slice(0, 4), ['api', 'graphql', '--hostname', 'git.corp.example']);
    fs.writeFileSync(mode, 'logged-out');
    assert.strictEqual((await t.get(`${G}/status?fresh=1`)).hint, 'gh auth login --hostname git.corp.example');
    fs.writeFileSync(mode, '');
  });
});

test('no gh on the machine: installed false, and a link to it', async (h) => {
  delete process.env.AIMEROS_GH; // the helper then names a program that does not exist
  const t = await boot({ spaces: [{ name: 'Empty', tabs: 1 }] });
  h.after(() => t.stop());
  const p = await t.api('/api/plugin/enable', { id: 'github' });
  assert.deepStrictEqual({ ok: p.health.ok, text: p.health.text, hint: p.health.hint, title: p.health.title }, { ok: false, text: 'gh is not installed', hint: 'https://cli.github.com', title: 'gh, the GitHub CLI, is not installed on this machine' });
  const s = await t.get('/api/plugins/github/status');
  assert.deepStrictEqual([s.installed, s.loggedIn, s.hint], [false, false, 'https://cli.github.com']);
  await assert.rejects(() => t.get('/api/plugins/github/pr?repo=acme/rocket&n=12'), { status: 503, message: /gh \(the GitHub CLI\) is not installed/ });
});
