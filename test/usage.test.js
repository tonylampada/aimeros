// Usage limits (lib/usage.js): the Codex session parser, Claude's endpoint through a fake fetch, what is still
// true once a window resets, the once-per-window push, and the route. Every figure and token here is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const usage = require('../lib/usage');
const push = require('../lib/push');

const HOUR = 3600e3, DAY = 86400e3;
const T0 = Date.parse('2031-03-04T12:00:00Z');
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'am-usage-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const flush = () => new Promise((ok) => setImmediate(ok));

// One line of a Codex session file.
const tokenCount = (at, rate_limits) => JSON.stringify({ timestamp: new Date(at).toISOString(), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { total_tokens: 1200 } }, rate_limits } });
const other = (at) => JSON.stringify({ timestamp: new Date(at).toISOString(), type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'the word rate_limits in a reply is not one' }] } });
const win = (used_percent, window_minutes, resetsMs) => ({ used_percent, window_minutes, resets_at: Math.round(resetsMs / 1000) });

test('parseCodex: the last token_count, its windows told apart by their length', () => {
  const text = [
    tokenCount(T0 - 9 * 60e3, { limit_id: 'codex', primary: win(11, 300, T0 + 2 * HOUR), secondary: win(40, 10080, T0 + 3 * DAY) }),
    other(T0 - 8 * 60e3),
    tokenCount(T0 - 6 * 60e3, { limit_id: 'codex', primary: win(12.4, 300, T0 + 2 * HOUR), secondary: win(41, 10080, T0 + 3 * DAY) }),
    other(T0 - 5 * 60e3),
    '',
  ].join('\n');
  assert.deepEqual(usage.parseCodex(text), {
    at: T0 - 6 * 60e3,
    five: { pct: 12.4, resets: T0 + 2 * HOUR },
    week: { pct: 41, resets: T0 + 3 * DAY },
  });
});

test('parseCodex: a plan with only the weekly window has it as `primary`; the 5-hour one is null', () => {
  const r = usage.parseCodex(tokenCount(T0, { limit_id: 'codex', primary: win(2, 10080, T0 + 5 * DAY), secondary: null }));
  assert.deepEqual(r, { at: T0, five: null, week: { pct: 2, resets: T0 + 5 * DAY } });
});

test('parseCodex: a cut first line, noise, and limits it cannot read are skipped', () => {
  const whole = tokenCount(T0, { primary: win(7, 300, T0 + HOUR), secondary: null });
  assert.equal(usage.parseCodex(''), null);
  assert.equal(usage.parseCodex(other(T0)), null);
  assert.equal(usage.parseCodex(whole.slice(30)), null, 'a tail that starts mid-line');
  assert.equal(usage.parseCodex(tokenCount(T0, null)), null);
  assert.equal(usage.parseCodex(tokenCount(T0, { primary: win(7, 1440, T0 + HOUR), secondary: { window_minutes: 300 } })), null, 'an unknown length, a window with no figure');
  assert.equal(usage.parseCodex(whole.slice(30) + '\n' + whole + '\n').five.pct, 7);
});

test('parseCodex: older files count the reset from the event, a file with no timestamp is dated by the caller, and the figure stays in 0-100', () => {
  const line = JSON.stringify({ payload: { type: 'token_count', rate_limits: { primary: { used_percent: 104, window_minutes: 300, resets_in_seconds: 600 } } } });
  assert.deepEqual(usage.parseCodex(line, T0), { at: T0, five: { pct: 100, resets: T0 + 600e3 }, week: null });
});

test('parseCodex: the plan\'s own limit wins over a model\'s side limit written after it', () => {
  const text = [
    tokenCount(T0 - 60e3, { limit_id: 'codex', primary: win(30, 300, T0 + HOUR), secondary: null }),
    tokenCount(T0, { limit_id: 'codex_other_model', primary: win(88, 300, T0 + HOUR), secondary: null }),
  ].join('\n');
  assert.equal(usage.parseCodex(text).five.pct, 30);
  assert.equal(usage.parseCodex(text.split('\n')[1]).five.pct, 88, 'alone, it is better than nothing');
});

test('readCodex: the newest reading among the last written session files, whatever day folder they sit in', (t) => {
  const home = tmp(t);
  const put = (day, name, lines, mtime) => {
    const dir = path.join(home, 'sessions', ...day.split('-'));
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, name);
    fs.writeFileSync(f, lines.join('\n') + '\n');
    fs.utimesSync(f, mtime / 1000, mtime / 1000);
  };
  assert.equal(usage.readCodex(home), null, 'no sessions folder');
  assert.equal(usage.readCodex(null), null);
  // Started yesterday and still going: its file sits in yesterday's folder but was written last.
  put('2031-03-03', 'rollout-long.jsonl', [tokenCount(T0 - 60e3, { primary: win(55, 300, T0 + HOUR), secondary: win(9, 10080, T0 + 4 * DAY) })], T0 - 60e3);
  put('2031-03-04', 'rollout-short.jsonl', [tokenCount(T0 - 30 * 60e3, { primary: win(50, 300, T0 + HOUR), secondary: null })], T0 - 30 * 60e3);
  put('2031-03-04', 'rollout-quiet.jsonl', [other(T0 - 10e3)], T0 - 10e3);
  put('2031-03-04', 'notes.txt', ['not a session'], T0);
  assert.deepEqual(usage.readCodex(home), { at: T0 - 60e3, five: { pct: 55, resets: T0 + HOUR }, week: { pct: 9, resets: T0 + 4 * DAY } });
  // Only the tail is read: a reading pushed out of it by a long file is not seen.
  put('2031-03-04', 'rollout-big.jsonl', [tokenCount(T0, { primary: win(99, 300, T0 + HOUR), secondary: null }), ...Array.from({ length: 400 }, () => other(T0))], T0);
  assert.equal(usage.readCodex(home, { bytes: 4096 }).five.pct, 55);
  assert.equal(usage.readCodex(home).five.pct, 99);
});

const CLAUDE = {
  five_hour: { utilization: 84, resets_at: new Date(T0 + 72 * 60e3).toISOString() },
  seven_day: { utilization: 41.6, resets_at: new Date(T0 + 3 * DAY).toISOString() },
  seven_day_opus: null,
};
function claudeHome(t, oauth) {
  const home = tmp(t);
  if (oauth) fs.writeFileSync(path.join(home, '.credentials.json'), JSON.stringify({ claudeAiOauth: oauth }));
  return home;
}
const fakeFetch = (reply, calls = []) => Object.assign(async (url, opts) => { calls.push({ url, headers: opts.headers }); return typeof reply === 'function' ? reply() : reply; }, { calls });
const ok = (body) => ({ ok: true, status: 200, json: async () => body });

test('parseClaude: five_hour and seven_day; a window that is null is null, a reply with neither is nothing', () => {
  assert.deepEqual(usage.parseClaude(CLAUDE, T0), { at: T0, five: { pct: 84, resets: T0 + 72 * 60e3 }, week: { pct: 41.6, resets: T0 + 3 * DAY } });
  assert.deepEqual(usage.parseClaude({ five_hour: null, seven_day: { utilization: 53, resets_at: null } }, T0), { at: T0, five: null, week: { pct: 53, resets: null } });
  assert.equal(usage.parseClaude({ five_hour: null, seven_day: null }, T0), null);
  assert.equal(usage.parseClaude('nope', T0), null);
});

test('fetchClaude: the token goes to api.anthropic.com as a bearer, and the reply is parsed', async (t) => {
  const home = claudeHome(t, { accessToken: 'made-up-token', expiresAt: T0 + HOUR });
  const fetch = fakeFetch(ok(CLAUDE));
  const r = await usage.fetchClaude(home, { fetch, now: () => T0 });
  assert.equal(r.five.pct, 84);
  assert.equal(fetch.calls.length, 1);
  assert.equal(new URL(fetch.calls[0].url).origin, 'https://api.anthropic.com');
  assert.equal(fetch.calls[0].headers.authorization, 'Bearer made-up-token');
});

test('fetchClaude: no login, an expired token, a refusal and a network error all show nothing, and only a live token is sent', async (t) => {
  const fetch = fakeFetch(ok(CLAUDE));
  assert.equal(await usage.fetchClaude(claudeHome(t, null), { fetch, now: () => T0 }), null);
  assert.equal(await usage.fetchClaude(claudeHome(t, { accessToken: 'made-up-token', expiresAt: T0 - 1 }), { fetch, now: () => T0 }), null);
  assert.equal(await usage.fetchClaude(claudeHome(t, { refreshToken: 'made-up' }), { fetch, now: () => T0 }), null);
  assert.equal(fetch.calls.length, 0, 'nothing was sent');
  const live = claudeHome(t, { accessToken: 'made-up-token', expiresAt: T0 + HOUR });
  assert.equal(await usage.fetchClaude(live, { fetch: fakeFetch({ ok: false, status: 401, json: async () => ({ error: 'expired' }) }), now: () => T0 }), null);
  assert.equal(await usage.fetchClaude(live, { fetch: fakeFetch(() => { throw new Error('offline'); }), now: () => T0 }), null);
});

test('current: a window past its reset is dropped, and an agent with none left is null', () => {
  const u = { claude: { at: T0, five: { pct: 84, resets: T0 + HOUR }, week: { pct: 41, resets: T0 + DAY } }, codex: { at: T0, five: { pct: 12, resets: T0 + HOUR }, week: null } };
  assert.deepEqual(usage.current(u, T0), u);
  const later = usage.current(u, T0 + 2 * HOUR);
  assert.deepEqual(later.claude, { at: T0, five: null, week: { pct: 41, resets: T0 + DAY } });
  assert.equal(later.codex, null);
  assert.deepEqual(usage.current(null, T0), { claude: null, codex: null });
});

test('crossed: 90% is told once per window, again only after that window resets', () => {
  const sent = {};
  const at = (pct, resets) => ({ claude: { at: T0, five: { pct, resets }, week: { pct: 20, resets: T0 + 3 * DAY } }, codex: null });
  assert.deepEqual(usage.crossed(at(89.9, T0 + HOUR), sent, { now: T0 }), []);
  assert.deepEqual(usage.crossed(at(90, T0 + HOUR), sent, { now: T0 + 60e3 }), [{ agent: 'claude', window: 'five', pct: 90, resets: T0 + HOUR }]);
  assert.deepEqual(usage.crossed(at(97, T0 + HOUR), sent, { now: T0 + 2 * 60e3 }), [], 'still the same window');
  assert.deepEqual(usage.crossed(at(60, T0 + HOUR), sent, { now: T0 + 3 * 60e3 }), []);
  assert.deepEqual(usage.crossed(at(93, T0 + HOUR), sent, { now: T0 + 4 * 60e3 }), [], 'down and up again inside the window');
  // The next window.
  assert.deepEqual(usage.crossed(at(5, T0 + 6 * HOUR), sent, { now: T0 + HOUR + 60e3 }), []);
  assert.deepEqual(sent, {}, 'the old window is forgotten once it reset');
  assert.equal(usage.crossed(at(91, T0 + 6 * HOUR), sent, { now: T0 + 2 * HOUR }).length, 1);
});

test('crossed: each agent and each window on its own; a window with no reset time is remembered for its own length', () => {
  const sent = {};
  const u = { claude: { at: T0, five: { pct: 95, resets: null }, week: { pct: 91, resets: T0 + DAY } }, codex: { at: T0, five: null, week: { pct: 99, resets: T0 + 2 * DAY } } };
  assert.deepEqual(usage.crossed(u, sent, { now: T0 }).map((c) => `${c.agent}.${c.window}`), ['claude.five', 'claude.week', 'codex.week']);
  assert.deepEqual(sent, { 'claude.five': T0 + 5 * HOUR, 'claude.week': T0 + DAY, 'codex.week': T0 + 2 * DAY });
  assert.deepEqual(usage.crossed(u, sent, { now: T0 + 4 * HOUR }), []);
  assert.deepEqual(usage.crossed(u, sent, { now: T0 + 5 * HOUR }).map((c) => `${c.agent}.${c.window}`), ['claude.five']);
});

test('pushText: the agent, the window, the figure and how long until it resets', () => {
  assert.equal(usage.pushText({ agent: 'claude', window: 'five', pct: 91.7, resets: T0 + 72 * 60e3 }, T0), 'Claude: 5-hour limit at 91%, resets in 1h12');
  assert.equal(usage.pushText({ agent: 'codex', window: 'week', pct: 90, resets: T0 + 2 * DAY + 3 * HOUR }, T0), 'Codex: weekly limit at 90%, resets in 2d 3h');
  assert.equal(usage.pushText({ agent: 'codex', window: 'five', pct: 96, resets: null }, T0), 'Codex: 5-hour limit at 96%');
});

// A service on a fake clock, with a Codex home on disk and a fake Claude endpoint.
function rig(t, { enabled = true } = {}) {
  let clock = T0;
  const dir = tmp(t);
  const codexHome = path.join(dir, 'codex'), home = claudeHome(t, { accessToken: 'made-up-token', expiresAt: T0 + 30 * DAY });
  const r = { pushes: [], changes: [], on: enabled, claude: CLAUDE, file: path.join(dir, 'state', 'usage.json') };
  r.fetch = fakeFetch(() => (r.claude ? ok(r.claude) : { ok: false, status: 500, json: async () => ({}) }));
  r.codex = (pct5, pctWeek) => {
    const d = path.join(codexHome, 'sessions', '2031', '03', '04');
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'rollout-a.jsonl'), tokenCount(clock, { primary: win(pct5, 300, T0 + 4 * HOUR), secondary: win(pctWeek, 10080, T0 + 5 * DAY) }) + '\n');
  };
  r.make = () => usage.create({
    codexHome, claudeHome: home, file: r.file, fetch: r.fetch, now: () => clock,
    enabled: () => r.on, notify: (text) => { r.pushes.push(text); }, changed: (u) => r.changes.push(u),
  });
  r.svc = r.make();
  r.tick = (ms) => { clock += ms; };
  r.poll = async (opts) => { const u = await r.svc.poll(opts); await flush(); return u; };
  return r;
}

test('the service: Codex from its files, Claude every 5 minutes, the menu opening at most once a minute', async (t) => {
  const r = rig(t);
  assert.deepEqual(r.svc.get(), { claude: null, codex: null });
  r.codex(12, 2);
  let u = await r.poll();
  assert.equal(u.claude.five.pct, 84);
  assert.equal(u.codex.five.pct, 12);
  assert.equal(r.fetch.calls.length, 1);
  assert.equal(r.changes.length, 1);

  r.tick(60e3); await r.poll();
  r.tick(60e3); await r.poll({ fresh: true });
  assert.equal(r.fetch.calls.length, 2, 'a minute old or more: the menu asks again');
  r.tick(20e3); await r.poll({ fresh: true });
  assert.equal(r.fetch.calls.length, 2, 'not twice within a minute');
  r.tick(4 * 60e3); await r.poll();
  assert.equal(r.fetch.calls.length, 2);
  r.tick(60e3); await r.poll();
  assert.equal(r.fetch.calls.length, 3, 'five minutes after the last');

  // A new Codex reading is seen at the next poll; the same figures change nothing.
  const n = r.changes.length;
  r.tick(10e3); r.codex(13, 2);
  u = await r.poll();
  assert.equal(u.codex.five.pct, 13);
  assert.equal(r.changes.length, n + 1);
  r.tick(10e3); await r.poll();
  assert.equal(r.changes.length, n + 1);
  assert.deepEqual(r.pushes, []);
});

test('the service: a failed ask keeps the last reading with its age; a window that reset goes on its own', async (t) => {
  const r = rig(t);
  await r.poll();
  r.claude = null;
  r.tick(6 * 60e3);
  let u = await r.poll();
  assert.equal(r.fetch.calls.length, 2);
  assert.deepEqual([u.claude.five.pct, u.claude.at], [84, T0], 'still the reading from six minutes ago');
  r.tick(70 * 60e3);
  u = r.svc.get();
  assert.deepEqual([u.claude.five, u.claude.week.pct], [null, 41.6], 'the 5 hours reset at T0 + 72 min');
});

test('the service: one push when a window passes 90%, none again for that window, even across a restart', async (t) => {
  const r = rig(t);
  await r.poll();
  assert.deepEqual(r.pushes, [], '84% is under the line');
  r.claude = { ...CLAUDE, five_hour: { ...CLAUDE.five_hour, utilization: 92 } };
  r.tick(5 * 60e3); await r.poll();
  assert.deepEqual(r.pushes, ['Claude: 5-hour limit at 92%, resets in 1h07']);
  r.claude = { ...CLAUDE, five_hour: { ...CLAUDE.five_hour, utilization: 96 } };
  r.tick(5 * 60e3); await r.poll();
  assert.equal(r.pushes.length, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(r.file, 'utf8')), { sent: { 'claude.five': T0 + 72 * 60e3 } });

  r.svc = r.make();
  await r.poll();
  assert.equal(r.svc.get().claude.five.pct, 96);
  assert.equal(r.pushes.length, 1, 'the restarted server knows it told this window');

  // Codex's week passes it too: its own push.
  r.codex(20, 90.5);
  r.tick(10e3); await r.poll();
  assert.deepEqual(r.pushes.slice(1), ['Codex: weekly limit at 90%, resets in 4d 23h']);
  // Claude's next 5-hour window, full again.
  r.tick(2 * HOUR);
  r.claude = { ...CLAUDE, five_hour: { utilization: 91, resets_at: new Date(T0 + 7 * HOUR).toISOString() } };
  await r.poll();
  assert.equal(r.pushes.length, 3);
  assert.match(r.pushes[2], /^Claude: 5-hour limit at 91%/);
});

test('the service: with the switch off nothing is pushed or remembered, so turning it on tells a window still over the line', async (t) => {
  const r = rig(t, { enabled: false });
  r.claude = { ...CLAUDE, five_hour: { ...CLAUDE.five_hour, utilization: 93 } };
  await r.poll();
  assert.deepEqual(r.pushes, []);
  assert.equal(fs.existsSync(r.file), false);
  r.on = true;
  r.tick(60e3); await r.poll();
  assert.equal(r.pushes.length, 1);
});

test('the route: GET /api/usage, the live message, and the push through ctx.notify under push.on and push.usage', async (t) => {
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  Object.assign(process.env, { AIMEROS_TEST: '1', AIMEROS_CODEX_HOME: path.join(tmp(t), 'none'), AIMEROS_CLAUDE_HOME: path.join(tmp(t), 'none') });
  const routes = {}, live = [], notified = [];
  const settings = { push: {} };
  require('../lib/routes/usage')({
    STATE: tmp(t), store: { state: { settings } }, broadcast: (m) => live.push(m),
    notify: async (b) => { notified.push(b); return { sent: 1 }; },
    route: (method, url, fn) => { routes[`${method} ${url}`] = fn; },
  });
  const get = (q = '') => routes['GET /api/usage']({ url: new URL('http://x/api/usage' + q) });
  assert.deepEqual(await get(), { usage: { claude: null, codex: null } });

  const now = Date.now();
  const figures = (pct) => ({ claude: { at: now, five: { pct, resets: now + HOUR }, week: null }, codex: null });
  routes['POST /api/test/usage']({ body: { usage: figures(50) } });
  assert.deepEqual((await get('?fresh=1')).usage.claude.five, { pct: 50, resets: now + HOUR });
  assert.deepEqual(live.map((m) => [m.type, m.usage.claude.five.pct]), [['usage', 50]]);
  await flush();
  assert.deepEqual(notified, []);

  // Off by its own switch, then by the switch over every push; on again, the window is told once.
  assert.equal(push.global(settings).usage, true, 'on by default');
  settings.push = { usage: false };
  routes['POST /api/test/usage']({ body: { usage: figures(95) } });
  settings.push = { on: false };
  routes['POST /api/test/usage']({ body: { usage: figures(96) } });
  await flush();
  assert.deepEqual(notified, []);
  settings.push = {};
  routes['POST /api/test/usage']({ body: { usage: figures(97) } });
  routes['POST /api/test/usage']({ body: { usage: figures(98) } });
  await flush();
  assert.equal(notified.length, 1);
  assert.equal(notified[0].title, 'Usage limit');
  assert.match(notified[0].body, /^Claude: 5-hour limit at 97%, resets in /);
});

test('homes: aimeros\'s override, then the agent\'s own variable, then its default under HOME', () => {
  assert.deepEqual(usage.homes({}, '/home/someone'), { codexHome: '/home/someone/.codex', claudeHome: '/home/someone/.claude' });
  assert.deepEqual(usage.homes({ CODEX_HOME: '/c', CLAUDE_CONFIG_DIR: '/k' }, '/h'), { codexHome: '/c', claudeHome: '/k' });
  assert.deepEqual(usage.homes({ CODEX_HOME: '/c', AIMEROS_CODEX_HOME: '/ac', AIMEROS_CLAUDE_HOME: '/ak' }, '/h'), { codexHome: '/ac', claudeHome: '/ak' });
});

test('push.usage: a global switch, on by default, and `aimeros settings set` knows it', () => {
  const { parse } = require('../lib/cli');
  assert.equal(push.merge(push.global({}), { usage: false }).usage, false);
  assert.throws(() => push.merge({}, { usage: 'no' }));
  const env = { HC_TERMINAL_ID: 't1' };
  assert.deepEqual(parse(['settings', 'set', '--global', 'push.usage', 'off'], env).body, { push: { usage: false } });
  assert.ok(parse(['settings', 'set', 'push.usage', 'off'], env).usage, 'global only');
});
