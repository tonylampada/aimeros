// The automatic push rules (lib/autopush.js) on a fake clock and fake terminals, and presence (lib/presence.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const autopush = require('../lib/autopush');
const presenceOf = require('../lib/presence');
const push = require('../lib/push');

const MIN = 60e3;

function rig({ rules = {}, muted = () => false, reply = () => 'Export done: 50k images in 28 s.' } = {}) {
  let clock = 1_000_000;
  let timers = [];
  const sent = [];
  let looking = false;
  const r = { blocked: true, long: true, schedule: true, longMin: 2, ...rules };
  const terms = new Map();
  const e = autopush.create({
    now: () => clock,
    later: (fn, ms) => { const h = { fn, at: clock + ms }; timers.push(h); return h; },
    cancel: (h) => { timers = timers.filter((x) => x !== h); },
    looking: () => looking,
    rules: () => r,
    muted,
    reply,
    send: (m) => { sent.push(m); },
  });
  const flush = () => new Promise((ok) => setImmediate(ok));
  return {
    sent, rules: r, e,
    set look(v) { looking = v; },
    // `extra` stays with the terminal: {parent} makes it a child, {state: 'finished'} ends it.
    status(address, st, extra) { terms.set(address, { ...terms.get(address), address, state: 'live', status: st ? { state: st } : null, ...extra }); e.observe([...terms.values()]); },
    gone(address) { terms.delete(address); e.observe([...terms.values()]); },
    async tick(ms) {
      clock += ms;
      for (const h of timers.filter((x) => x.at <= clock)) { timers = timers.filter((x) => x !== h); h.fn(); }
      await flush();
    },
  };
}

test('blocked: pushes after the grace period when still blocked and nobody looks', async () => {
  const r = rig();
  r.status('t1', 'working');
  r.status('t1', 'blocked');
  await r.tick(19000);
  assert.equal(r.sent.length, 0, 'not inside the grace period');
  await r.tick(2000);
  assert.deepEqual(r.sent.map((m) => [m.terminal, m.kind, m.body]), [['t1', 'blocked', 'Waiting for you']]);
});

test('blocked: answered inside the grace period stays quiet', async () => {
  const r = rig();
  r.status('t1', 'working');
  r.status('t1', 'blocked');
  await r.tick(10000);
  r.status('t1', 'working');
  await r.tick(30000);
  assert.equal(r.sent.length, 0);
});

test('presence suppresses every trigger', async () => {
  const r = rig();
  r.look = true;
  r.status('t1', 'working');
  r.status('t1', 'blocked');
  await r.tick(25000);
  r.status('t1', 'working');
  await r.tick(5 * MIN);
  r.status('t1', 'done');
  r.e.scheduleEnded({ terminal: 't2', space: 'sp1', name: 'ingest', result: 'fail', summary: 'boom' });
  await r.tick(0);
  assert.equal(r.sent.length, 0);
});

test('long turn: past the threshold pushes the start of the reply; a short one stays quiet', async () => {
  const r = rig();
  r.status('t1', 'working');
  await r.tick(MIN);
  r.status('t1', 'done');
  await r.tick(0);
  assert.equal(r.sent.length, 0, 'a one-minute turn is a reply to what was just asked');

  r.status('t1', 'working');
  await r.tick(90e3);
  r.status('t1', 'blocked');   // a question inside the turn: the turn goes on
  await r.tick(10e3);
  r.status('t1', 'working');
  await r.tick(30e3);
  r.status('t1', 'idle');
  await r.tick(0);
  assert.deepEqual(r.sent.map((m) => [m.terminal, m.kind, m.body]), [['t1', 'long', 'Export done: 50k images in 28 s.']]);
});

test('long turn: the threshold follows the setting, and the body falls back to "finished"', async () => {
  const r = rig({ rules: { longMin: 10 }, reply: () => '' });
  r.status('t1', 'working');
  await r.tick(9 * MIN);
  r.status('t1', 'done');
  r.status('t1', 'working');
  await r.tick(11 * MIN);
  r.status('t1', 'done');
  await r.tick(0);
  assert.deepEqual(r.sent.map((m) => m.body), ['finished']);
});

test('a long reply is cut short', async () => {
  const r = rig({ reply: () => 'word '.repeat(100) });
  r.status('t1', 'working');
  await r.tick(3 * MIN);
  r.status('t1', 'done');
  await r.tick(0);
  assert.ok(r.sent[0].body.length <= 160 && r.sent[0].body.endsWith('…'));
});

test('a muted space stays quiet', async () => {
  const r = rig({ muted: ({ terminal, space }) => terminal === 't1' || space === 'spM' });
  r.status('t1', 'blocked');
  await r.tick(25000);
  r.status('t1', 'working');
  await r.tick(5 * MIN);
  r.status('t1', 'done');
  r.e.scheduleEnded({ terminal: null, space: 'spM', name: 'x', result: 'fail' });
  r.status('t2', 'working');
  await r.tick(5 * MIN);
  r.status('t2', 'done');
  await r.tick(0);
  assert.deepEqual(r.sent.map((m) => m.terminal), ['t2']);
});

test('each switch turns its trigger off', async () => {
  const r = rig({ rules: { blocked: false, long: false, schedule: false } });
  r.status('t1', 'blocked');
  await r.tick(25000);
  r.status('t1', 'working');
  await r.tick(5 * MIN);
  r.status('t1', 'done');
  r.e.scheduleEnded({ terminal: 't2', name: 'x', result: 'timeout' });
  await r.tick(0);
  assert.equal(r.sent.length, 0);
});

test('collapsing: one pending blocked push per conversation, and every push names its conversation', async () => {
  const r = rig();
  r.status('t1', 'blocked');
  await r.tick(5000);
  r.status('t1', 'working');
  r.status('t1', 'blocked');   // blocked again: the first timer is dropped, the new one counts from now
  await r.tick(16000);
  assert.equal(r.sent.length, 0);
  await r.tick(5000);
  assert.equal(r.sent.length, 1);
  assert.equal(r.sent[0].terminal, 't1', 'the conversation is the tag');
});

test('a gone terminal drops its timer', async () => {
  const r = rig();
  r.status('t1', 'blocked');
  r.gone('t1');
  await r.tick(25000);
  assert.equal(r.sent.length, 0);
});

test('a worker pushes nothing: its parent is live, so the agent that started it hears about it', async () => {
  const r = rig();
  r.status('t1', 'working');                    // the agent the user talks to
  r.status('t2', 'working', { parent: 't1' });  // what it started with hc run
  r.status('t2', 'blocked');
  await r.tick(25000);
  r.status('t2', 'working');
  await r.tick(5 * MIN);
  r.status('t2', 'done');
  await r.tick(0);
  assert.deepEqual(r.sent, [], 'neither blocked nor a long turn');
  r.status('t1', 'done');
  await r.tick(0);
  assert.deepEqual(r.sent.map((m) => [m.terminal, m.kind]), [['t1', 'long']], 'the parent itself still pushes');
});

test('an orphan pushes again: a parent that is finished or gone leaves nobody else to hear', async () => {
  const r = rig();
  r.status('t1', 'idle');
  r.status('t2', 'working', { parent: 't1' });
  r.status('t3', 'working', { parent: 't1' });
  r.status('t4', 'blocked', { parent: 'tX' });  // its parent was never in the list
  await r.tick(3 * MIN);
  r.status('t1', 'idle', { state: 'finished' });
  r.status('t2', 'done');                       // the turn began while it was a worker, and still counts whole
  await r.tick(0);
  r.gone('t1');
  r.status('t3', 'blocked');
  await r.tick(25000);
  assert.deepEqual(r.sent.map((m) => [m.terminal, m.kind]), [['t4', 'blocked'], ['t2', 'long'], ['t3', 'blocked']]);
});

test('a schedule failing pushes; a passing or skipped run does not', async () => {
  const r = rig();
  r.e.scheduleEnded({ terminal: 't9', space: 'sp1', name: 'ingest', result: 'ok', summary: 'fine' });
  r.e.scheduleEnded({ terminal: 't9', space: 'sp1', name: 'ingest', result: 'skipped' });
  r.e.scheduleEnded({ terminal: 't9', space: 'sp1', name: 'ingest', result: 'fail', summary: 'exit 1' });
  r.e.scheduleEnded({ terminal: null, space: 'sp1', name: 'nightly', result: 'timeout' });
  await r.tick(0);
  assert.deepEqual(r.sent.map((m) => [m.terminal, m.space, m.body]), [['t9', 'sp1', 'ingest failed: exit 1'], [null, 'sp1', 'nightly timed out']]);
});

test('presence: a visible page is looking; hidden, closed or silent pages are not', () => {
  let clock = 0;
  const p = presenceOf.create({ now: () => clock, stale: 1000 });
  assert.equal(p.looking(), false);
  p.update('a', { visible: false, focus: false, conv: 't1' });
  assert.equal(p.looking(), false);
  p.update('b', { visible: true, focus: false, conv: null });
  assert.equal(p.looking(), true);
  assert.deepEqual(p.list().map((x) => x.conv), ['t1', null]);
  p.drop('b');
  assert.equal(p.looking(), false);
  p.update('c', { visible: true, focus: true });
  clock = 2000;
  assert.equal(p.looking(), false, 'a heartbeat that stopped');
});

test('push settings: the triggers are on by default, 2 minutes, and merge with checks', () => {
  const g = push.global({});
  assert.deepEqual([g.blocked, g.long, g.schedule, g.longMin], [true, true, true, 2]);
  const m = push.merge(push.global({}), { long: false, longMin: 5 });
  assert.equal(m.long, false);
  assert.equal(m.longMin, 5);
  assert.throws(() => push.merge({}, { longMin: 0 }));
  assert.throws(() => push.merge({}, { blocked: 'yes' }));
});

test('cli: the automatic triggers are global settings', () => {
  const { parse } = require('../lib/cli');
  const env = { HC_TERMINAL_ID: 't1' };
  assert.deepEqual(parse(['settings', 'set', '--global', 'push.long', 'off', 'push.longMin', '5', 'push.blocked', 'true'], env).body,
    { push: { long: false, longMin: 5, blocked: true } });
  assert.ok(parse(['settings', 'set', 'push.longMin', '5'], env).usage, 'a space overrides only push.on');
  assert.ok(parse(['settings', 'set', 'push.schedule', 'false'], env).usage);
});
