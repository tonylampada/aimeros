// Usage by space: the transcript parsers, prices, the incremental index, the ledger and its guess, the summary.
// Every transcript here is made up.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const spend = require('../lib/spend');
const ledgers = require('../lib/ledger');
const { cost, priceOf } = require('../lib/prices');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aimeros-spend-'));
const T0 = new Date(2026, 11, 10, 9, 0, 0).getTime();
const DAY = 86400e3;
const iso = (ms) => new Date(ms).toISOString();
const claudeEntry = ({ id, ms = T0, model = 'claude-opus-5-5', u, cwd = '/w/proj', session = 'sess-1' }) => JSON.stringify({
  type: 'assistant', timestamp: iso(ms), cwd, sessionId: session, requestId: 'req_' + id,
  message: { id, model, role: 'assistant', content: [{ type: 'text', text: 'hi' }], usage: u },
});
const usage = (i, o, cw, cr, h1 = 0) => ({ input_tokens: i, output_tokens: o, cache_creation_input_tokens: cw, cache_read_input_tokens: cr,
  cache_creation: { ephemeral_5m_input_tokens: cw - h1, ephemeral_1h_input_tokens: h1 } });
const sumFile = (f) => {
  const t = { in: 0, out: 0, w5: 0, w1: 0, r: 0, n: 0 };
  for (const d of Object.values(f.days)) for (const m of Object.values(d)) for (const k of Object.keys(t)) t[k] += m[k];
  return t;
};
const fresh = (kind) => ({ kind, off: 0, size: 0, mtime: 0, days: {}, st: null });

test('prices: list price per kind; date suffixes and [1m] fold to the model; an unknown model has no price', () => {
  assert.equal(cost('claude-opus-5-5', { in: 1e6 }), 4);
  assert.equal(cost('claude-opus-5-5', { out: 1e6, r: 1e6 }), 20.2);
  assert.equal(cost('claude-opus-5-5', { w5: 1e6, w1: 1e6 }), 5 + 8);
  assert.equal(cost('claude-haiku-4-5-20251001', { in: 1e6 }), 1);
  assert.equal(cost('claude-opus-5-5[1m]', { in: 1e6 }), 4);
  assert.equal(cost('gpt-6-sol', { in: 1e6, r: 1e6, out: 1e6 }), 2 + 0.2 + 10);
  assert.equal(cost('codex-auto-review', { in: 1e6 }), null);
  assert.equal(priceOf('something-new'), null);
});

test('Claude: the streamed copies of one reply count once; a copy whose usage grew adds only the growth', () => {
  const f = fresh('claude');
  spend.claudeLine(f, claudeEntry({ id: 'm1', u: usage(10, 5, 100, 1000, 40) }));
  spend.claudeLine(f, claudeEntry({ id: 'm1', u: usage(10, 5, 100, 1000, 40) })); // same block again
  spend.claudeLine(f, claudeEntry({ id: 'm1', u: usage(10, 25, 100, 1000, 40) })); // output grew
  spend.claudeLine(f, claudeEntry({ id: 'm2', ms: T0 + 60e3, u: usage(3, 7, 0, 2000) }));
  spend.claudeLine(f, JSON.stringify({ type: 'user', message: { content: 'usage' } }));
  spend.claudeLine(f, claudeEntry({ id: 'm3', model: '<synthetic>', u: usage(1, 1, 1, 1) }));
  assert.deepEqual(sumFile(f), { in: 13, out: 32, w5: 60, w1: 40, r: 3000, n: 2 });
  assert.equal(f.cwd, '/w/proj');
  assert.equal(f.session, 'sess-1');
  assert.equal(f.first, T0);
});

const codex = {
  meta: (id, extra = {}) => JSON.stringify({ timestamp: iso(T0), type: 'session_meta', payload: { id, cwd: '/w/cx', source: 'cli', ...extra } }),
  turn: (model, ms = T0) => JSON.stringify({ timestamp: iso(ms), type: 'turn_context', payload: { model, cwd: '/w/cx' } }),
  count: (tot, last, ms = T0) => JSON.stringify({ timestamp: iso(ms), type: 'event_msg', payload: { type: 'token_count',
    info: { total_token_usage: tot, last_token_usage: last || tot }, rate_limits: null } }),
};
const tu = (i, c, o, w = 0) => ({ input_tokens: i, cached_input_tokens: c, cache_write_input_tokens: w, output_tokens: o, reasoning_output_tokens: 0, total_tokens: i + o });

test('Codex: running totals count by how much they grew; a repeat adds nothing; a drop counts its last usage', () => {
  const f = fresh('codex');
  spend.codexLine(f, codex.meta('th-1'));
  spend.codexLine(f, codex.turn('gpt-6-sol'));
  spend.codexLine(f, codex.count(tu(1000, 600, 50)));
  spend.codexLine(f, codex.count(tu(1000, 600, 50))); // the same total again
  spend.codexLine(f, codex.count(tu(2500, 1800, 80, 100)));
  spend.codexLine(f, codex.turn('gpt-6-luna', T0 + 1000));
  spend.codexLine(f, codex.count(tu(300, 0, 10), tu(300, 0, 10), T0 + 2000)); // total went down: a new session
  const days = Object.values(f.days)[0];
  assert.deepEqual(days['gpt-6-sol'], { in: 400 + 200, out: 80, w5: 100, w1: 0, r: 1800, n: 2 });
  assert.deepEqual(days['gpt-6-luna'], { in: 300, out: 10, w5: 0, w1: 0, r: 0, n: 1 });
  assert.equal(f.thread, 'th-1');
  assert.equal(f.cwd, '/w/cx');
});

test('Codex: a sub-session names its parent thread', () => {
  const f = fresh('codex');
  spend.codexLine(f, codex.meta('th-2', { source: { subagent: { thread_spawn: { parent_thread_id: 'th-1' } } } }));
  assert.equal(f.parentThread, 'th-1');
});

test('the index reads only what was appended, whole lines only, and starts over on a file that shrank', async () => {
  const home = tmp();
  const dir = path.join(home, 'projects', '-w-proj');
  fs.mkdirSync(path.join(dir, 'sess-1', 'subagents'), { recursive: true });
  const main = path.join(dir, 'sess-1.jsonl');
  const sub = path.join(dir, 'sess-1', 'subagents', 'agent-a.jsonl');
  const now = () => T0 + 3600e3;
  fs.writeFileSync(main, claudeEntry({ id: 'm1', u: usage(10, 5, 0, 0) }) + '\n');
  fs.writeFileSync(sub, claudeEntry({ id: 's1', model: 'claude-haiku-5-5', u: usage(1, 1, 0, 0) }) + '\n');
  const file = path.join(home, 'state', 'idx.json');
  const ix = spend.open({ file, claudeHome: home, now });
  await ix.scan();
  const rec = ix.files()[main];
  assert.equal(rec.off, fs.statSync(main).size);
  assert.equal(ix.files()[sub].conv, main, "a sub-agent's file counts for its session");
  // Append one whole line and half of another: only the whole one is read.
  const second = claudeEntry({ id: 'm2', u: usage(20, 7, 0, 0) });
  const third = claudeEntry({ id: 'm3', u: usage(100, 100, 0, 0) });
  fs.appendFileSync(main, second + '\n' + third.slice(0, 40));
  await ix.scan();
  assert.equal(ix.stats.last.bytes, second.length + 1 + 40);
  assert.deepEqual(sumFile(ix.files()[main]), { in: 30, out: 12, w5: 0, w1: 0, r: 0, n: 2 });
  fs.appendFileSync(main, third.slice(40) + '\n');
  await ix.scan();
  assert.equal(sumFile(ix.files()[main]).n, 3);
  // Nothing new: nothing read.
  await ix.scan();
  assert.equal(ix.stats.last.bytes, 0);
  // Saved: a new process carries on from where this one stopped.
  const again = spend.open({ file, claudeHome: home, now });
  assert.equal(again.files()[main].off, ix.files()[main].off);
  fs.appendFileSync(main, claudeEntry({ id: 'm4', u: usage(1, 1, 0, 0) }) + '\n');
  await again.scan();
  assert.equal(sumFile(again.files()[main]).n, 4);
  // Rewritten shorter: read again from the start.
  fs.writeFileSync(main, claudeEntry({ id: 'x1', u: usage(2, 2, 0, 0) }) + '\n');
  await again.scan();
  assert.deepEqual(sumFile(again.files()[main]), { in: 2, out: 2, w5: 0, w1: 0, r: 0, n: 1 });
});

test('the index skips files that went quiet before the window', async () => {
  const home = tmp();
  const dir = path.join(home, 'projects', '-w-old');
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'old.jsonl');
  fs.writeFileSync(f, claudeEntry({ id: 'o', u: usage(1, 1, 0, 0) }) + '\n');
  const old = (Date.now() - 60 * 86400e3) / 1000;
  fs.utimesSync(f, old, old);
  const ix = spend.open({ claudeHome: home });
  await ix.scan();
  assert.equal(ix.files()[f], undefined);
});

test('ledger: an exact entry is not replaced by a guess; closed spaces keep their last name', () => {
  const dir = tmp();
  const L = ledgers.open(path.join(dir, 'ledger.json'));
  L.spaces([{ id: 'sp1', name: '🏹 Bows', theme: 'nord' }, { id: 'sp2', name: 'Two', theme: null }]);
  assert.ok(L.record('/t/a.jsonl', { space: 'sp1', terminal: 't1', title: 'Lead' }));
  assert.equal(L.record('/t/a.jsonl', { space: 'sp2', terminal: 't9' }, { exact: false }), false);
  assert.equal(L.get('/t/a.jsonl').space, 'sp1');
  L.spaces([{ id: 'sp2', name: 'Two', theme: null }]);
  assert.deepEqual(L.data.spaces.sp1, { name: '🏹 Bows', theme: 'nord', folder: null, closed: true });
  L.save();
  const back = ledgers.open(path.join(dir, 'ledger.json'));
  assert.equal(back.get('/t/a.jsonl').title, 'Lead');
});

test('guess: the session id in argv wins; else same folder and alive across the transcript, an agent of its kind, latest first; workers go to their lead\'s space', () => {
  const lab = (space, where) => ({ 'herdr.space': space, where });
  const terms = [
    { address: 't1', argv: ['/bin/bash'], cwd: '/w/p', created_ms: T0 - 7200e3, finished_ms: T0 + 7200e3, labels: lab('spA', 'A / 1') },
    { address: 't2', argv: ['claude'], cwd: '/w/p', created_ms: T0 - 3600e3, finished_ms: T0 + 3600e3, labels: lab('spB', 'B / 1') },
    { address: 't3', argv: ['claude'], cwd: '/w/p', created_ms: T0 - 60e3, finished_ms: T0 + 30e3, labels: lab('spC', 'C / 1') }, // ends too soon
    { address: 't4', argv: ['claude', '--resume', 'sess-9'], cwd: '/elsewhere', created_ms: T0 + 9e6, labels: lab('spD', 'D / 2') },
    { address: 't5', argv: ['codex'], cwd: '/w/q', created_ms: T0 - 60e3, finished_ms: T0 + 9e6, parent: 't1', labels: lab('spX', 'X / 1') },
  ];
  const file = { kind: 'claude', cwd: '/w/p', first: T0, last: T0 + 600e3 };
  assert.deepEqual(ledgers.guess(file, terms), { terminal: 't2', space: 'spB', spaceName: 'B', parent: null, how: 'cwd and time' });
  assert.equal(ledgers.guess({ ...file, session: 'sess-9' }, terms).terminal, 't4');
  assert.equal(ledgers.guess({ ...file, cwd: '/nowhere' }, terms), null);
  const w = ledgers.guess({ kind: 'codex', cwd: '/w/q', first: T0, last: T0 + 1000 }, terms);
  assert.equal(w.terminal, 't5');
  assert.equal(w.space, 'spA', 'a worker counts in its lead\'s space');
  // A resumed session that outlived every terminal: one that overlaps it.
  const long = ledgers.guess({ kind: 'claude', cwd: '/w/p', first: T0 - 30 * DAY, last: T0 }, terms);
  assert.equal(long.terminal, 't2', 'an agent of its kind before a longer overlap');
  assert.equal(long.how, 'cwd and overlapping time');
});

test('byFolder: the space of the other transcripts of that folder; else the one space whose folder holds it; else one of the same name', () => {
  const spaces = { a: { name: 'A', folder: '/r/aimeros' }, b: { name: 'B', folder: '/r/dm' }, c: { name: 'C', folder: '/r/dm' }, d: { name: 'D', folder: '/r/devbot' } };
  const files = { '/1': { cwd: '/r/dm' }, '/2': { cwd: '/r/dm' }, '/3': { cwd: '/r/dm' }, '/4': { cwd: '/r/x' }, '/5': { cwd: '/r/x' } };
  const convs = { '/1': { space: 'b' }, '/2': { space: 'b' }, '/3': { space: 'c' }, '/4': { space: 'b' }, '/5': { space: 'c' } };
  const ctx = { convs, files, spaces };
  assert.deepEqual(ledgers.byFolder({ cwd: '/r/dm' }, ctx), { space: 'b', how: 'same folder as its other transcripts' });
  assert.equal(ledgers.byFolder({ cwd: '/r/x' }, ctx), null, 'split evenly: no answer');
  assert.equal(ledgers.byFolder({ cwd: '/r/aimeros/lib' }, ctx).space, 'a');
  assert.equal(ledgers.byFolder({ cwd: '/r/dm/sub' }, { spaces }), null, 'two spaces share that folder');
  assert.equal(ledgers.byFolder({ cwd: '/h/.treehouse/aimeros-1/2/aimeros' }, ctx).space, 'a');
  assert.equal(ledgers.byFolder({ cwd: '/r/devbot.ui' }, ctx).space, 'd');
  assert.equal(ledgers.byFolder({ cwd: '/elsewhere/thing' }, ctx), null);
});

test('summarize: spaces ranked with Claude/Codex split by day; Unassigned last; one space nests workers under their lead', () => {
  const now = T0 + 3600e3;
  const day = spend.dayOf(T0), yday = spend.dayOf(T0 - 86400e3);
  const files = {
    '/c/lead.jsonl': { kind: 'claude', conv: '/c/lead.jsonl', cwd: '/w/p', last: T0, days: { [day]: { 'claude-opus-5-5': { in: 1e6, out: 0, w5: 0, w1: 0, r: 0, n: 3 } } } },
    '/c/lead/subagents/a.jsonl': { kind: 'claude', conv: '/c/lead.jsonl', days: { [yday]: { 'claude-opus-5-5': { in: 1e6, out: 0, w5: 0, w1: 0, r: 0, n: 1 } } } },
    '/c/worker.jsonl': { kind: 'claude', conv: '/c/worker.jsonl', days: { [day]: { 'claude-sonnet-5-5': { in: 0, out: 1e6, w5: 0, w1: 0, r: 0, n: 2 } } } },
    '/x/main.jsonl': { kind: 'codex', conv: '/x/main.jsonl', thread: 'th-1', days: { [day]: { 'gpt-6-sol': { in: 1e6, out: 0, w5: 0, w1: 0, r: 0, n: 1 } } } },
    '/x/sub.jsonl': { kind: 'codex', conv: '/x/sub.jsonl', thread: 'th-2', parentThread: 'th-1', days: { [day]: { 'codex-auto-review': { in: 500, out: 0, w5: 0, w1: 0, r: 0, n: 1 } } } },
    '/c/lost.jsonl': { kind: 'claude', conv: '/c/lost.jsonl', days: { [day]: { 'claude-haiku-5-5': { in: 1e6, out: 0, w5: 0, w1: 0, r: 0, n: 1 } } } },
    '/c/ancient.jsonl': { kind: 'claude', conv: '/c/ancient.jsonl', days: { '2026-01-01': { 'claude-opus-5-5': { in: 1e9, out: 0, w5: 0, w1: 0, r: 0, n: 1 } } } },
  };
  const ledger = {
    convs: {
      '/c/lead.jsonl': { space: 'spA', terminal: 't1', title: 'Lead' },
      '/c/worker.jsonl': { space: 'spA', terminal: 't2', title: 'Helper', parent: 't1' },
      '/x/main.jsonl': { space: 'spB', terminal: 't3', title: 'Cx' },
    },
    spaces: { spA: { name: 'A', theme: 'nord' }, spB: { name: 'B', closed: true } },
  };
  const all = spend.summarize({ files, ledger, days: 7, now });
  assert.equal(all.days.length, 7);
  assert.equal(all.days[6], day);
  assert.deepEqual(all.spaces.map((s) => [s.id, +s.usd.toFixed(2)]), [['spA', 18], ['spB', 2], ['_none', 0.1]]);
  assert.equal(all.spaces[1].closed, true);
  assert.equal(+all.total.usd.toFixed(2), 20.1);
  assert.equal(+all.total.claude.toFixed(2), 18.1);
  assert.equal(+all.total.codex.toFixed(2), 2);
  assert.equal(all.total.unpriced, 500, 'the auto-review has no price: tokens only');
  assert.deepEqual(all.spaces[0].byDay.slice(5).map((v) => +v.toFixed(2)), [4, 14]);
  const one = spend.summarize({ files, ledger, days: 7, now, space: 'spA', live: new Set(['t1']) });
  assert.equal(one.convs.length, 1);
  assert.equal(one.convs[0].title, 'Lead');
  assert.equal(one.convs[0].requests, 4);
  assert.equal(one.convs[0].ended, false);
  assert.equal(one.convs[0].kids[0].title, 'Helper');
  assert.equal(one.convs[0].kids[0].ended, true);
  assert.deepEqual(one.tokens, { in: 2e6, out: 1e6, w: 0, r: 0 });
});

test('the head: what started a transcript and the first thing asked, one line; a bare /model is skipped', async () => {
  assert.equal(spend.promptLine('<command-message>brains</command-message>\n<command-name>/brains</command-name>\n<command-args># Ingest the inbox\nToday is 2026-12-07.</command-args>'), '/brains Ingest the inbox');
  assert.equal(spend.promptLine('Fix the login bug\nthen the tests'), 'Fix the login bug');
  assert.equal(spend.promptLine('<local-command-stdout>x</local-command-stdout>'), '');
  const dir = tmp();
  const p = path.join(dir, 'h.jsonl');
  fs.writeFileSync(p, [
    JSON.stringify({ type: 'attachment', entrypoint: 'sdk-cli' }),
    JSON.stringify({ type: 'user', entrypoint: 'sdk-cli', message: { role: 'user', content: '<command-name>/model</command-name>' } }),
    JSON.stringify({ type: 'user', isMeta: true, message: { role: 'user', content: 'Caveat: meta' } }),
    JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Summarize the week' }] } }),
  ].join('\n') + '\n');
  const f = fresh('claude');
  await spend.readHead(p, f);
  assert.deepEqual([f.entry, f.prompt, f.hd], ['sdk-cli', 'Summarize the week', 1]);
  assert.equal(spend.headless(f), true);
  const c = path.join(dir, 'c.jsonl');
  fs.writeFileSync(c, [
    JSON.stringify({ type: 'session_meta', payload: { id: 'th', source: 'exec', cwd: '/w' } }),
    JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md instructions for /w' }] } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: 'Review the diff' } }),
  ].join('\n') + '\n');
  const g = fresh('codex');
  await spend.readHead(c, g);
  assert.deepEqual([g.entry, g.prompt], ['exec', 'Review the diff']);
  // The index reads the head of files it already had too.
  const home = path.join(dir, 'home');
  fs.mkdirSync(path.join(home, 'projects', 'p'), { recursive: true });
  fs.copyFileSync(p, path.join(home, 'projects', 'p', 's.jsonl'));
  const ix = spend.open({ file: path.join(dir, 'ix.json'), claudeHome: home, now: () => Date.now() });
  await ix.scan();
  assert.equal(Object.values(ix.files())[0].prompt, 'Summarize the week');
});

test('runOf: a run\'s own transcript; one written in its terminal while it ran; a claude -p in its folder while it ran', () => {
  const runs = [
    { id: 'r1', schedule: '/w/.aimeros/schedules/a.md', name: 'a', kind: 'claude', space: 'spA', folder: '/w', terminal: 't9', started: T0, ended: T0 + 600e3, transcript: '/c/run1.jsonl' },
    { id: 'r2', schedule: '/w/.aimeros/schedules/b.sh', name: 'b', kind: 'shell', space: 'spA', folder: '/w', terminal: 't8', started: T0 + 3600e3, ended: T0 + 3900e3 },
    { id: 'r3', schedule: '/w/.aimeros/schedules/c.sh', name: 'c', kind: 'shell', space: 'spA', folder: '/w', terminal: 't7', started: T0 + 3500e3, ended: T0 + 7200e3 },
  ];
  assert.equal(ledgers.runOf('/c/run1.jsonl', { first: T0 + 5e3 }, null, runs).id, 'r1');
  assert.equal(ledgers.runOf('/c/x.jsonl', { first: T0 + 60e3 }, { terminal: 't9' }, runs).id, 'r1', 'its terminal, in time');
  assert.equal(ledgers.runOf('/c/x.jsonl', { first: T0 + 9000e3 }, { terminal: 't9' }, runs), null, 'its terminal, later: not the run');
  assert.equal(ledgers.runOf('/c/x.jsonl', { first: T0 + 3590e3 }, { terminal: 't8' }, runs), null, 'a guessed terminal counts only while its run ran');
  assert.equal(ledgers.runOf('/c/x.jsonl', { first: T0 + 3590e3 }, { terminal: 't8', exact: true }, runs).id, 'r2', 'an exact one, in the slack too');
  const hl = { entry: 'sdk-cli', cwd: '/w/sub', first: T0 + 3700e3 };
  assert.equal(ledgers.runOf('/c/h.jsonl', hl, null, runs).id, 'r2', 'claude -p under the folder while two ran: the latest started');
  assert.equal(ledgers.runOf('/c/h.jsonl', { ...hl, entry: 'cli' }, null, runs), null, 'a person\'s session is not a script\'s');
  assert.equal(ledgers.runOf('/c/h.jsonl', { ...hl, cwd: '/elsewhere' }, null, runs), null);
  assert.equal(ledgers.runOf('/c/h.jsonl', hl, { terminal: 't5', exact: true }, runs), null, 'known exactly to be another terminal\'s');
  const l = ledgers.open(null);
  l.record('/c/h.jsonl', { space: 'spB', terminal: 't5' }, { exact: false });
  assert.equal(l.markRun('/c/h.jsonl', runs[1]), true);
  assert.equal(l.markRun('/c/h.jsonl', runs[1]), false);
  l.record('/c/h.jsonl', { space: 'spB', terminal: 't6' }, { exact: false });
  assert.equal(l.get('/c/h.jsonl').run.name, 'b', 'a later record keeps the run');
  l.markRun('/c/new.jsonl', runs[0]);
  assert.equal(l.get('/c/new.jsonl').space, 'spA');
});

test('summarize one space: a terminal\'s transcripts fold into one conversation; schedules apart with their runs; the rest in "other"', () => {
  const now = T0 + 3600e3;
  const day = spend.dayOf(T0);
  const u = (usd) => ({ [day]: { 'claude-opus-5-5': { in: usd / 4 * 1e6, out: 0, w5: 0, w1: 0, r: 0, n: 1 } } });
  const file = (extra, usd) => ({ kind: 'claude', cwd: '/w', first: T0, last: T0, days: u(usd), hd: 1, ...extra });
  const files = {
    '/c/s1.jsonl': file({ entry: 'cli', prompt: 'Plan the week' }, 4),
    '/c/s2.jsonl': file({ entry: 'cli', prompt: 'Fix the build', last: T0 + 1 }, 6),
    '/c/h1.jsonl': file({ entry: 'sdk-cli', prompt: '/brains Ingest the inbox Today is 2026-12-07.' }, 4),
    '/c/h2.jsonl': file({ entry: 'sdk-cli', prompt: '/brains Ingest the inbox Today is 2026-12-08.' }, 4),
    '/c/r1.jsonl': file({ entry: 'cli', prompt: 'Check the schedules' }, 2),
    '/c/r2.jsonl': file({ entry: 'sdk-cli', prompt: 'x' }, 2),
    '/c/r3.jsonl': file({ entry: 'sdk-cli', prompt: 'y' }, 4),
    '/c/o1.jsonl': file({ entry: 'sdk-cli', prompt: '/brains Refresh the mind 2026-12-01' }, 4),
    '/c/o2.jsonl': file({ entry: 'sdk-cli', prompt: '/brains Refresh the mind 2026-12-02' }, 4),
    '/c/o3.jsonl': file({ entry: 'sdk-cli', prompt: 'Weekly report' }, 4),
    '/c/n1.jsonl': file({ entry: 'sdk-cli', prompt: 'nowhere' }, 4),
  };
  const run = (id, name, space = 'spA') => ({ id, schedule: `/w/.aimeros/schedules/${name}`, name, space, started: T0 });
  const ledger = {
    convs: {
      '/c/s1.jsonl': { space: 'spA', terminal: 't1', title: null },
      '/c/s2.jsonl': { space: 'spA', terminal: 't1', title: 'Selma' },
      '/c/h1.jsonl': { space: 'spA', terminal: 't1' },
      '/c/h2.jsonl': { space: 'spA', terminal: 't1' },
      '/c/r1.jsonl': { space: 'spA', terminal: 't1', run: run('ra', 'watch') },
      '/c/r2.jsonl': { space: null, run: run('rb', 'ingest') },
      '/c/r3.jsonl': { space: 'spA', run: run('rc', 'ingest') },
      '/c/o1.jsonl': { space: 'spA' }, '/c/o2.jsonl': { space: 'spA' }, '/c/o3.jsonl': { space: 'spA' },
      '/c/n1.jsonl': { space: null, run: run('rd', 'lost', null) },
    },
    spaces: { spA: { name: 'A' } },
  };
  const all = spend.summarize({ files, ledger, days: 7, now });
  const a = all.spaces.find((s) => s.id === 'spA');
  assert.equal(+a.usd.toFixed(2), 38);
  assert.equal(+a.sched.toFixed(2), 8);
  assert.equal(+a.schedByDay[6].toFixed(2), 8);
  assert.equal(+all.total.sched.toFixed(2), 12);
  assert.equal(all.spaces.find((s) => s.id === spend.SCHED).name, 'Schedules with no space');
  const one = spend.summarize({ files, ledger, days: 7, now, space: 'spA', runs: { rb: { result: 'ok' } } });
  assert.equal(one.convs.length, 1, 'one terminal, one row');
  const c = one.convs[0];
  assert.deepEqual([c.title, c.sessions, c.headless, +c.usd.toFixed(2)], ['Selma', 2, 2, 18]);
  assert.deepEqual(c.parts.map((p) => [p.title, p.n, +p.usd.toFixed(2), p.headless]),
    [['/brains Ingest the inbox Today is', 2, 8, true], ['Fix the build', 1, 6, false], ['Plan the week', 1, 4, false]]);
  assert.deepEqual(one.schedules.map((s) => [s.name, s.runs.length, +s.usd.toFixed(2)]), [['ingest', 2, 6], ['watch', 1, 2]]);
  assert.equal(one.schedules[0].runs.find((r) => r.id === 'rb').result, 'ok');
  assert.deepEqual([one.other.n, one.other.headless, +one.other.usd.toFixed(2)], [3, 3, 12]);
  assert.deepEqual(one.other.groups.map((g) => [g.title, g.n]), [['/brains Refresh the mind', 2], ['Weekly report', 1]]);
  // An untitled terminal is named by its first session's prompt.
  delete ledger.convs['/c/s2.jsonl'].title;
  assert.equal(spend.summarize({ files, ledger, days: 7, now, space: 'spA' }).convs[0].title, 'Plan the week');
});
