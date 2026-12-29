// The GitHub views' logic with no DOM (plugins/github/views/lib.js): a diff read into files and lines, what
// counts as written by hand, the folded lines between hunks, the two columns, colours, and the words.
// The diff is the made-up courier story (test/fixtures/github/courier).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const G = require('../plugins/github/views/lib.js');

const FIX = path.join(__dirname, 'fixtures', 'github', 'courier');
const files = () => G.parseDiff(fs.readFileSync(path.join(FIX, 'pr-482.diff'), 'utf8'));

test('parseDiff: files with their status, counts, hunks and numbered lines', () => {
  const fl = files();
  assert.deepStrictEqual(fl.map((f) => [f.p, f.st, f.add, f.del, f.hunks]), [
    ['src/queue/retry.ts', 'M', 33, 9, 3], ['src/queue/backoff.ts', 'A', 33, 0, 1], ['src/queue/worker.ts', 'M', 8, 4, 2], ['src/queue/dead-letter.ts', 'M', 18, 3, 1],
    ['src/config/schema.ts', 'M', 8, 2, 1], ['src/metrics/counters.ts', 'M', 3, 1, 1], ['test/queue/retry.test.ts', 'M', 31, 4, 1], ['test/queue/backoff.test.ts', 'A', 23, 0, 1],
    ['docs/retries.md', 'M', 15, 2, 1], ['test/fixtures/replay-2031-03.json', 'A', 13, 0, 1], ['pnpm-lock.yaml', 'M', 2, 2, 1], ['src/gen/config.schema.json', 'M', 7, 2, 1]]);
  const f = fl[0];
  assert.deepStrictEqual([f.dir, f.name, f.lang, f.binary], ['src/queue', 'retry.ts', 'c', false]);
  assert.deepStrictEqual(f.items.slice(0, 4), [
    { t: '@', label: '', o: 1, n: 1 },
    { t: ' ', s: 'import type { Job, JobResult } from "./types";', o: 1, n: 1, h: 1 },
    { t: '-', s: 'import { sleep } from "../util/time";', o: 2, h: 1 },
    { t: '+', s: 'import { backoffDelay, type BackoffPolicy } from "./backoff";', n: 2, h: 1 }]);
  assert.strictEqual(f.items.filter((x) => x.t === '+').length, 33);
  assert.notStrictEqual(f.sig, fl[1].sig, 'what a file looked like when it was marked viewed');
  assert.strictEqual(files()[0].sig, f.sig);
});

test('parseDiff: a rename, a deleted file, a binary one, and a path with a space', () => {
  const fl = G.parseDiff([
    'diff --git a/old name.txt b/new name.txt', 'similarity index 90%', 'rename from old name.txt', 'rename to new name.txt', 'index 111..222 100644', '--- a/old name.txt', '+++ b/new name.txt', '@@ -1,2 +1,2 @@ top', ' same', '-was', '+is', '\\ No newline at end of file',
    'diff --git a/gone.js b/gone.js', 'deleted file mode 100644', 'index 111..000', '--- a/gone.js', '+++ /dev/null', '@@ -1 +0,0 @@', '-bye',
    'diff --git a/logo.png b/logo.png', 'new file mode 100644', 'index 000..333', 'Binary files /dev/null and b/logo.png differ',
  ].join('\n'));
  assert.deepStrictEqual(fl.map((f) => [f.p, f.old !== f.p ? f.old : null, f.st, f.add, f.del, f.binary]), [['new name.txt', 'old name.txt', 'R', 1, 1, false], ['gone.js', null, 'D', 0, 1, false], ['logo.png', null, 'A', 0, 0, true]]);
  assert.strictEqual(fl[0].items[0].label, 'top');
  assert.ok(!fl[0].items.some((x) => /No newline/.test(x.s || '')));
  assert.deepStrictEqual(G.parseDiff(''), []);
});

test('kindOf: lock files, generated ones and large ones stand apart from what was written by hand', () => {
  const k = (p, add = 1, o) => G.kindOf({ p, add, del: 0 }, o);
  assert.deepStrictEqual(['pnpm-lock.yaml', 'a/Cargo.lock', 'package-lock.json'].map((p) => k(p)), ['lock', 'lock', 'lock']);
  assert.deepStrictEqual(['dist/app.js', 'x/__snapshots__/a.snap', 'app.min.js', 'api_pb2.py', 'src/gen/config.schema.json', 'types.generated.ts'].map((p) => k(p)), Array(6).fill('gen'));
  assert.deepStrictEqual(['src/general.ts', 'src/build.ts', 'docs/lockfile.md'].map((p) => k(p)), [null, null, null]);
  assert.strictEqual(k('data/replay.json', 401), 'large');
  assert.strictEqual(k('data/replay.json', 400), null);
  assert.strictEqual(k('data/replay.json', 201, { large: 200 }), 'large');
  const patterns = G.globs('fixtures/**, *.sql ,schema/*.json');
  assert.deepStrictEqual(['fixtures/a/b.json', 'db/x.sql', 'schema/a.json', 'schema/v2/a.json', 'src/fixtures/a.json'].map((p) => k(p, 1, { patterns })), ['gen', 'gen', 'gen', null, null]);
  assert.deepStrictEqual(G.globs(''), []);
  const fl = files();
  assert.deepStrictEqual(fl.map((f) => G.kindOf(f)).slice(9), [null, 'lock', 'gen'], 'the big fixture is small in the test diff; the stand-in for gh makes it 1,840 lines');
});

test('nodes: the lines between hunks are folded, and open by tens, wholly, or from the file\'s text', () => {
  const f = files()[0];
  const closed = G.nodes(f, {}, null, '0');
  assert.deepStrictEqual(closed.filter((n) => n.gap), [
    { gap: 1, id: '0:0', n: 10, label: 'class RetryScheduler', from: 13, to: 22, off: 5 },
    { gap: 1, id: '0:1', n: 5, label: 'class RetryScheduler', from: 47, to: 51, off: 19 },
    { gap: 1, id: '0:2', n: null, label: '', from: 58, to: null, off: 24, tail: 1 }]);
  assert.strictEqual(closed.filter((n) => n.t).length, f.items.filter((x) => x.t !== '@').length, 'every line of the diff is there');
  const text = Array.from({ length: 70 }, (x, i) => `line ${i + 1}`).join('\n');
  const open = G.nodes(f, { '0:0': 'all' }, text, '0');
  const ex = open.filter((n) => n.ex);
  assert.deepStrictEqual([ex.length, ex[0].n, ex[0].o, ex[0].s, ex[9].n, ex[9].o], [10, 13, 8, 'line 13', 22, 17], 'new numbers from the file, old ones by the offset');
  assert.ok(!open.some((n) => n.gap && n.id === '0:0'));
  const tail = G.nodes(f, { '0:2': 'all' }, text, '0').filter((n) => n.ex);
  assert.deepStrictEqual([tail.length, tail[0].n, tail.at(-1).n], [13, 58, 70], 'the end of the file');
  // In part: lines under the hunk above, lines over the hunk below, and a smaller gap between them.
  const part = G.nodes(f, { '0:0': { a: 2, b: 3 } }, text, '0');
  assert.deepStrictEqual(part.filter((n) => n.ex).map((n) => n.n), [13, 14, 20, 21, 22]);
  assert.deepStrictEqual(part.find((n) => n.gap && n.id === '0:0'), { gap: 1, id: '0:0', n: 5, label: 'class RetryScheduler', from: 15, to: 19, off: 5 });
  assert.ok(!G.nodes(f, { '0:0': { a: 6, b: 6 } }, text, '0').some((n) => n.gap && n.id === '0:0'), 'the two ends met: no gap left');
  assert.strictEqual(G.nodes(f, { '0:2': { a: 4, b: 0 } }, text, '0').find((n) => n.id === '0:2').tail, 1, 'nothing under the last gap');
});

test('pairs: removed and added lines side by side, everything else across', () => {
  const rows = G.pairs([{ t: ' ', s: 'a' }, { t: '-', s: 'b' }, { t: '-', s: 'c' }, { t: '+', s: 'B' }, { gap: 1 }, { t: '+', s: 'd' }]);
  assert.deepStrictEqual(rows.map((r) => (r.gap ? 'gap' : [r.L && r.L.s, r.R && r.R.s])), [['a', 'a'], ['b', 'B'], ['c', undefined], 'gap', [undefined, 'd']]);
});

test('tok and paint: keywords, strings, numbers and comments by the file\'s kind, and never raw html', () => {
  assert.deepStrictEqual(G.tok('const a = "x"; // hi', 'c'), [['const', 'k'], [' ', ''], ['a', ''], [' = ', ''], ['"x"', 's'], ['; ', ''], ['// hi', 'c']]);
  assert.deepStrictEqual([G.langOf('a/b.ts'), G.langOf('x.py'), G.langOf('README.md'), G.langOf('pnpm-lock.yaml'), G.langOf('data.json'), G.langOf('Makefile')], ['c', 'hash', 'md', 'hash', 'data', G.langOf('Makefile')]);
  const html = G.paint('if (a < b) return "<b>";', 'c');
  assert.ok(html.includes('<span class="y-k">if</span>') && html.includes('a &lt; b') && html.includes('&quot;&lt;b&gt;&quot;') && !html.includes('<b>'));
  assert.strictEqual(G.paint('\t  x = 1', 'c'), '<span class="ws">\t  </span>x = <span class="y-n">1</span>', 'the indentation is one piece');
  assert.strictEqual(G.esc('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
});

test('where a thread sits, and how it is said', () => {
  assert.deepStrictEqual(G.place({ line: 43, startLine: 41, side: 'RIGHT' }), { s: 'n', a: 41, n: 43 });
  assert.deepStrictEqual(G.place({ line: 7, side: 'LEFT' }), { s: 'o', a: 7, n: 7 });
  assert.deepStrictEqual(G.place({ line: null, originalLine: 41, originalStartLine: 40, side: 'RIGHT' }), { s: 'n', a: 40, n: 41 }, 'outdated: where it was');
  assert.strictEqual(G.place({ line: null, originalLine: null }), null);
  assert.deepStrictEqual([G.stateOf({ resolved: true, outdated: true }), G.stateOf({ outdated: true }), G.stateOf({})], ['resolved', 'outdated', 'open']);
  assert.deepStrictEqual([G.rangeLabel(3, 3), G.rangeLabel(3, 5, true)], ['line 3', 'Lines 3–5']);
  assert.strictEqual(G.hunkLine('@@ -1,2 +1,3 @@\n a\n+  const x = 1;'), '  const x = 1;');
});

test('the words: how long ago, how long it took, how many, who', () => {
  const now = Date.parse('2031-03-11T12:00:00Z'), both = (d) => [G.ago(d, now), G.agoShort(d, now)];
  assert.deepStrictEqual(['2031-03-11T11:59:40Z', '2031-03-11T11:20:00Z', '2031-03-11T07:00:00Z', '2031-03-09T12:00:00Z', '2031-01-02T12:00:00Z', '2029-01-02T12:00:00Z', 'x'].map(both),
    [['just now', '1m'], ['40 minutes ago', '40m'], ['5 hours ago', '5h'], ['2 days ago', '2d'], ['on Jan 2', '2mo'], ['on Jan 2, 2029', '2y'], ['', '']]);
  assert.deepStrictEqual([G.dur(5), G.dur(123), G.dur(3700), G.dur(null)], ['5s', '2m 03s', '1h 01m', '']);
  assert.deepStrictEqual([G.initials('maya-okafor'), G.initials('bundle-bot'), G.initials('x'), G.plural(1, 'file'), G.plural(2, 'file'), G.nf(1840)], ['MO', 'BB', 'X', '1 file', '2 files', '1,840']);
  assert.strictEqual(G.hue('maya-okafor'), G.hue('maya-okafor'));
  assert.ok(G.hue('maya-okafor') >= 0 && G.hue('maya-okafor') < 360);
  assert.deepStrictEqual([G.checkLine({ failed: 1, pending: 1, passed: 10 }), G.checkLine({})], ['1 failing, 1 running, 10 passed', 'No checks']);
  assert.strictEqual(G.reviewLine([{ state: 'approved' }, { state: 'changes_requested' }, { state: 'commented' }, { state: 'pending' }]), '1 approved · 1 requested changes · 1 commented');
  assert.deepStrictEqual(G.mineGroups([{ n: 1, review: 'approved' }, { n: 2, review: 'changes_requested' }, { n: 3 }, { n: 4, state: 'draft', review: 'approved' }]).map((g) => [g[0], g[2].map((p) => p.n)]),
    [['Ready to merge', [1]], ['Changes requested', [2]], ['Waiting for review', [3]], ['Drafts', [4]]]);
});

test('nextTodo: the next file not viewed yet, around the end, or none', () => {
  const seen = new Set([0, 1, 3]), viewed = (i) => seen.has(i), fl = [0, 1, 2, 3, 4];
  assert.deepStrictEqual([G.nextTodo(fl, viewed, 1), G.nextTodo(fl, viewed, 2), G.nextTodo(fl, viewed, 4), G.nextTodo(fl, () => true, 2)], [2, 4, 2, -1]);
});

test('logParts: a file of the pull request named in a log line is a link to its line', () => {
  const fl = files();
  assert.deepStrictEqual(G.logParts(' ❯ DeadLetter.put src/queue/dead-letter.ts:15:22', fl), [[' ❯ DeadLetter.put '], ['src/queue/dead-letter.ts:15:22', 3, 15]]);
  assert.deepStrictEqual(G.logParts('at /home/runner/work/courier/courier/src/queue/retry.ts:34 and node_modules/x/index.js:1:1', fl).filter((p) => p.length > 1).map((p) => [p[1], p[2]]), [[0, 34]], 'a longer path that ends in it; a file that is not in the pull request stays text');
  assert.deepStrictEqual(G.logParts('nothing here', fl), [['nothing here']]);
});

test('what the user points at: each thing says the pull request, where it is, and its address on GitHub', () => {
  const P = G.point, at = { kind: 'pr', repo: 'kestrel-labs/courier', n: 482, url: 'https://github.com/kestrel-labs/courier/pull/482' }, f = { p: 'src/queue/retry.ts', st: 'M', add: 33, del: 9 };
  assert.deepStrictEqual(P.line(at, f, 'n', 12, '+', 'const a = 1;', 'abc'), { kind: 'diff line', label: 'PR #482 · src/queue/retry.ts · line 12 (+)', text: 'const a = 1;', url: `${at.url}/files#diff-abcR12` });
  assert.deepStrictEqual(P.line(at, f, 'o', 9, '-', 'x', 'abc'), { kind: 'diff line', label: 'PR #482 · src/queue/retry.ts · line 9 (-)', text: 'x', url: `${at.url}/files#diff-abcL9` });
  assert.deepStrictEqual(P.line(at, f, 'n', 3, '', 'y'), { kind: 'diff line', label: 'PR #482 · src/queue/retry.ts · line 3', text: 'y', url: `${at.url}/files` });
  assert.deepStrictEqual(P.file(at, f, 'abc'), { kind: 'file', label: 'PR #482 · src/queue/retry.ts', text: 'changed, +33 −9', url: `${at.url}/files#diff-abc` });
  assert.deepStrictEqual(P.thread(at, { path: 'src/queue/retry.ts', n: 43, state: 'open' }, { who: 'tomas-lind', text: 'Why?' }, `${at.url}#discussion_r1`),
    { kind: 'review comment', label: 'PR #482 · src/queue/retry.ts:43 · tomas-lind', text: 'Why?', url: `${at.url}#discussion_r1` });
  assert.strictEqual(P.thread(at, { path: 'a.ts', n: null, state: 'resolved' }, { who: 'x', text: 'y' }).label, 'PR #482 · a.ts · x (resolved)');
  assert.deepStrictEqual(P.check(at, { workflow: 'CI', name: 'unit (sqlite store)', state: 'fail', url: 'https://github.com/x/runs/1' }, { failed: { n: 4, of: 6, name: 'Run pnpm test' }, log: { command: 'pnpm test --store sqlite', exit: 1 }, url: 'https://github.com/x/runs/1/job/2' }),
    { kind: 'check', label: 'PR #482 · check CI / unit (sqlite store) · failing', text: 'Step 4 of 6 failed: pnpm test --store sqlite (exit code 1)', url: 'https://github.com/x/runs/1/job/2' });
  assert.deepStrictEqual(P.check(at, { name: 'lint', state: 'pass' }, null), { kind: 'check', label: 'PR #482 · check lint · passed', text: '', url: at.url });
  assert.deepStrictEqual(P.item('https://github.com', 'pr', 'kestrel-labs/courier', 482, 'Retry with jittered backoff'), { kind: 'pull request', label: 'kestrel-labs/courier#482 · Retry with jittered backoff', text: '', url: at.url });
  assert.deepStrictEqual(P.item('https://github.com', 'issue', 'kestrel-labs/courier', 467, ''), { kind: 'issue', label: 'kestrel-labs/courier#467', text: '', url: 'https://github.com/kestrel-labs/courier/issues/467' });
  assert.deepStrictEqual(P.comment({ ...at, kind: 'issue', n: 467 }, 'maya-okafor', 'Seen it too.', 'https://github.com/kestrel-labs/courier/issues/467#issuecomment-9'), { kind: 'comment', label: 'Issue #467 · comment by maya-okafor', text: 'Seen it too.', url: 'https://github.com/kestrel-labs/courier/issues/467#issuecomment-9' });
  assert.deepStrictEqual(P.commit(at, 'https://github.com', '7be44d0', 'Add backoff'), { kind: 'commit', label: 'PR #482 · commit 7be44d0', text: 'Add backoff', url: 'https://github.com/kestrel-labs/courier/commit/7be44d0' });
});

test('Send to chat: a thread with its code and who said what; a failing check with its step and log', () => {
  const pr = { repo: 'kestrel-labs/courier', n: 482, url: 'https://github.com/kestrel-labs/courier/pull/482' };
  const said = G.chatThread(pr, { p: 'src/queue/retry.ts', name: 'retry.ts' }, { line: 43, startLine: 41, side: 'RIGHT', url: 'https://github.com/kestrel-labs/courier/pull/482#discussion_r1' }, ['a', 'b'], [{ who: 'tomas-lind', text: 'Why?' }, { who: 'maya-okafor', text: 'Because.' }]);
  assert.strictEqual(said, 'Review thread on kestrel-labs/courier#482, src/queue/retry.ts, lines 41–43:\n\n```ts\na\nb\n```\n\ntomas-lind: Why?\n\nmaya-okafor: Because.\n\nhttps://github.com/kestrel-labs/courier/pull/482#discussion_r1');
  assert.match(G.chatThread(pr, { p: 'a.ts', name: 'a.ts' }, { line: null, originalLine: 3, outdated: true }, null, []), /a\.ts, line 3 \(outdated: the code changed since\):\n\nhttps:\/\/github\.com\/kestrel-labs\/courier\/pull\/482$/);
  const check = G.chatCheck(pr, { workflow: 'CI', name: 'unit (sqlite store)' }, { sha: '7be44d0aaaaaaaa', failed: { n: 4, of: 6, name: 'Run pnpm test' }, log: { command: 'pnpm test --store sqlite', exit: 1, lines: ['FAIL x', 'boom'] }, annotations: [{ path: 'a.ts', line: 3, message: 'bad' }] });
  assert.strictEqual(check, 'The check "CI / unit (sqlite store)" is failing on kestrel-labs/courier#482 (7be44d0).\nStep 4 of 6 failed: pnpm test --store sqlite (exit code 1)\n\na.ts:3 bad\n\n```\nFAIL x\nboom\n```');
  assert.strictEqual(G.chatCheck(pr, { name: 'lint' }, null), 'The check "lint" is failing on kestrel-labs/courier#482.');
  assert.strictEqual(G.draftHtml('Use `x` <now>\nok'), '<p>Use <code>x</code> &lt;now&gt;<br>ok</p>');
});

test('the list: a label clicked joins the search once, as GitHub writes it; a row that is not open says so', () => {
  assert.strictEqual(G.withLabel('', 'bot-deps'), 'label:bot-deps');
  assert.strictEqual(G.withLabel(' org:acme   author:app/acme-bot ', 'bot-deps'), 'org:acme author:app/acme-bot label:bot-deps');
  assert.strictEqual(G.withLabel('org:acme', 'needs a human'), 'org:acme label:"needs a human"', 'a name with a space goes in quotes');
  assert.strictEqual(G.withLabel('org:acme label:bot-deps', 'Bot-Deps'), 'org:acme label:bot-deps', 'already there: nothing changes');
  assert.strictEqual(G.withLabel('label:"needs a human" org:acme', 'needs a human'), 'label:"needs a human" org:acme');
  assert.strictEqual(G.withLabel('label:bot-deps-old', 'bot-deps'), 'label:bot-deps-old label:bot-deps', 'another label that starts the same is another label');
  assert.deepStrictEqual([G.reviewWord({ state: 'merged', review: 'approved' }), G.reviewWord({ state: 'closed' }), G.reviewWord({ state: 'open', review: 'approved' })], [['', 'Merged'], ['', 'Closed'], ['ok', 'Approved']]);
});

test('long names: where a folder and a name may wrap, and how a name is cut in the middle', () => {
  assert.deepStrictEqual(G.dirParts('web/src/dead-letter/'), ['web/', 'src/', 'dead-letter/'], 'a folder only after a slash');
  assert.deepStrictEqual(G.dirParts('/'), ['/']);
  assert.deepStrictEqual(G.nameParts('InvoiceTableRowWithInlineActions.tsx'), ['Invoice', 'Table', 'Row', 'With', 'Inline', 'Actions.tsx'], 'at a capital, and the extension stays with the last word');
  assert.deepStrictEqual(G.nameParts('WorkspaceBillingSettingsPage.integration.test.tsx'), ['Workspace', 'Billing', 'Settings', 'Page', '.integration', '.test.tsx'], 'before a dot');
  assert.deepStrictEqual(G.nameParts('generate_invoice-numbers.py'), ['generate_', 'invoice-', 'numbers.py'], 'after an underscore and a hyphen');
  for (const n of ['index.tsx', '.gitignore', 'Makefile', 'README']) assert.deepStrictEqual(G.nameParts(n), [n]);
  for (const n of ['a.b-c_dE.f', 'x', '']) assert.strictEqual(G.nameParts(n).join(''), n, 'nothing is lost');

  const n = 'WorkspaceBillingSettingsPage.integration.test.tsx';
  assert.strictEqual(G.midCut(n, 99), n);
  assert.strictEqual(G.midCut(n, 30), 'WorkspaceBillingSe…ion.test.tsx');
  assert.strictEqual(G.midCut(n, 14), 'Works….test.tsx', 'the two extensions are the last to go');
  assert.strictEqual(G.midCut('generate_invoice_number_sequence.py', 12), 'generat…ce.py');
  assert.strictEqual(G.midCut('Makefile', 5), 'Mak…le');
  for (let k = 1; k < n.length; k++) { const c = G.midCut(n, k); assert.strictEqual(c.length, k + 1, `${k} letters and the mark`); assert.ok(n.startsWith(c.split('…')[0]) && n.endsWith(c.split('…')[1])); }
  assert.strictEqual(G.startCut('web/src/features/', 9), '…features/');
  assert.strictEqual(G.startCut('web/', 9), 'web/');
});


// Where a pull request stands with merging, in words, and the one thing its button does. GitHub says "blocked"
// without saying by what: the reviews and the checks its branch requires are read for it.
test('mergeState: ready, a draft, conflicts, checks, reviews, behind, auto-merge; and who may do it', () => {
  const check = (name, state, required) => ({ name, state, ...(required ? { required: true } : {}) });
  const pr = (status, more = {}, merge = {}) => ({ repo: 'acme/rocket', state: 'open', base: 'main', mergeable: 'mergeable', viewer: { login: 'octo-tester', canWrite: true, isAuthor: false }, review: { decision: 'approved' }, checks: { items: [check('unit', 'pass', true), check('docs', 'pass')] },
    merge: { status, methods: ['merge', 'squash'], method: 'squash', commits: 2, auto: null, canAuto: false, canAutoOff: false, deletes: false, branch: 'more-thrust', queue: false, queued: false, ...merge }, ...more });
  const at = (...a) => { const s = G.mergeState(pr(...a)); return [s.kind, s.tone, s.act, s.title, s.text]; };
  assert.deepStrictEqual(at('clean'), ['ready', 'ok', 'merge', 'Ready to merge', 'Squash and merge into main']);
  assert.deepStrictEqual(at('has_hooks').slice(0, 3), ['ready', 'ok', 'merge']);
  assert.deepStrictEqual(at('clean', {}, { methods: [], method: null }).slice(0, 3), ['ready', 'ok', null], 'a repository that allows no method has no button');
  assert.deepStrictEqual(at('unstable', { checks: { items: [check('unit', 'pass', true), check('docs', 'fail'), check('size', 'pending')] } }), ['unstable', 'warn', 'merge', 'Can merge', '1 check failing, 1 check still running: main does not require them']);
  assert.deepStrictEqual(at('draft', { state: 'draft' }), ['draft', '', 'ready', 'This is a draft', 'Mark it ready for review before it can merge']);
  assert.deepStrictEqual(at('blocked', { state: 'draft' }).slice(0, 3), ['draft', '', 'ready'], 'GitHub says "blocked" of a draft that also lacks a review: it is a draft first');
  assert.deepStrictEqual(at('dirty', { mergeable: 'conflicting' }), ['conflicts', 'bad', null, 'Conflicts with main', 'Resolve them on the branch, then merge']);
  assert.deepStrictEqual(at('behind'), ['behind', 'warn', null, 'Behind main', 'main takes only branches that are up to date: update the branch first']);
  assert.deepStrictEqual(at('unknown'), ['checking', '', null, 'Checking whether it can merge', 'GitHub is still working it out']);
  // Blocked: by what.
  assert.deepStrictEqual(at('blocked', { review: { decision: 'review_required' } }), ['review', 'warn', null, 'A review is required', 'main does not take it before that']);
  assert.deepStrictEqual(at('blocked', { review: { decision: 'changes_requested' } }).slice(0, 4), ['changes', 'bad', null, 'Changes were requested']);
  assert.deepStrictEqual(at('blocked', { checks: { items: [check('unit', 'fail', true), check('docs', 'fail')] } }), ['checks', 'bad', null, 'A required check is failing', 'unit'], 'only what the branch requires counts');
  assert.deepStrictEqual(at('blocked', { checks: { items: [check('unit', 'fail'), check('lint', 'fail'), check('docs', 'pass')] } }), ['checks', 'bad', null, '2 checks are failing', 'unit, lint'], 'none marked required: every check counts');
  assert.deepStrictEqual(at('blocked', { checks: { items: [check('unit', 'pending', true)] } }, { canAuto: true }), ['running', 'warn', 'auto', 'A required check is still running', 'unit'], 'waiting on checks: it can be set to merge by itself');
  assert.deepStrictEqual(at('blocked', { review: { decision: 'review_required' }, checks: { items: [check('a', 'fail', true), check('b', 'fail', true), check('c', 'fail', true), check('d', 'fail', true), check('e', 'pending', true)] } }),
    ['checks', 'bad', null, '4 required checks are failing', 'a, b, c and 1 more. Also: a review is required, a required check is still running']);
  assert.deepStrictEqual(at('blocked'), ['blocked', 'warn', null, 'Blocked by the rules of main', 'GitHub does not say which: see the pull request there']);
  // Set to merge by itself, and a merge queue.
  assert.deepStrictEqual(at('blocked', {}, { auto: { method: 'squash', by: 'mona-test' }, canAutoOff: true }), ['auto', 'acc', 'auto-off', 'Auto-merge is on', 'Squash and merge, set by mona-test: GitHub merges it once it can']);
  assert.deepStrictEqual(at('clean', {}, { queue: true }).slice(0, 4), ['queue', '', 'github', 'Merges through a queue']);
  // Without write access there is no button, and the reason is said; the author may still make a draft ready.
  const read = { viewer: { login: 'octo-tester', canWrite: false, isAuthor: false } };
  assert.deepStrictEqual(at('clean', read), ['ready', 'ok', null, 'Ready to merge', 'You need write access to acme/rocket to merge']);
  assert.deepStrictEqual(at('draft', { state: 'draft', ...read }).slice(2), [null, 'This is a draft', 'You need write access to acme/rocket to do that']);
  assert.strictEqual(G.mergeState(pr('draft', { state: 'draft', viewer: { login: 'mona-test', canWrite: false, isAuthor: true } })).act, 'ready');
  // Nothing to merge.
  for (const state of ['merged', 'closed']) assert.strictEqual(G.mergeState(pr('clean', { state })), null, state);
  assert.strictEqual(G.mergeState({ state: 'open' }), null, 'an answer without the merge part');
  // A method in words.
  assert.deepStrictEqual(['merge', 'squash', 'rebase'].map(G.methodName), ['Create a merge commit', 'Squash and merge', 'Rebase and merge']);
  assert.deepStrictEqual([G.methodHint('squash', 2, 'main'), G.methodHint('squash', 1, 'main'), G.methodHint('merge', 3, 'main'), G.methodHint('rebase', 1, 'dev')],
    ['The 2 commits become one on main', 'The commit goes onto main as one', 'All 3 commits are kept, joined to main by a merge commit', 'The commit is replayed onto dev, with no merge commit']);
});

test('marks: every piece that differs between two lines, word by word', () => {
  const cut = (s, R) => R.map(([a, b]) => s.slice(a, b));
  const x = 'const total = count(items) + 1;', y = 'const sum = count(rows) + 2;';
  const m = G.marks(x, y);
  assert.deepStrictEqual([cut(x, m.x), cut(y, m.y)], [['total', 'items', '1'], ['sum', 'rows', '2']], 'three changes, three marks on each side');
  const p = 'Rename or merge class labels', q = 'Rename, merge or delete class labels. A renamed class keeps it';
  const w = G.marks(p, q);
  assert.deepStrictEqual(cut(q, w.y).join('|').includes('delete'), true);
  assert.ok(w.y.every(([a, b]) => !/^(Rename|merge|class|labels)$/.test(q.slice(a, b))), 'what stayed is not marked');
  // Marked: exactly what is not shared. Putting the unmarked pieces together gives the same text on both sides.
  const rest = (s, R) => { let out = '', at = 0; for (const [a, b] of R) { out += s.slice(at, a); at = b; } return (out + s.slice(at)).replace(/\s+/g, ' '); };
  assert.strictEqual(rest(x, m.x), rest(y, m.y));
  assert.deepStrictEqual(G.marks('a b', 'a b'), { x: [], y: [], same: 2 });
  assert.strictEqual(G.paint('ab cd ef', '', [[0, 2], [6, 8]]), '<mark>ab</mark> cd <mark>ef</mark>');
});
