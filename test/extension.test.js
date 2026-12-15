// The browser extension (extension/): its pure logic, and what the server does for it:
// extension origins may write, other sites may not (every write route and the sockets), and a new tab may start on a prompt.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');
const S = require('../extension/lib/shared');
const { originAllowed } = require('../lib/routes');
const { boot } = require('./helpers/core');

test('normalizeBase and originPattern: an address as typed → an origin, and the pattern to ask access for', () => {
  assert.equal(S.normalizeBase('127.0.0.1:7330'), 'http://127.0.0.1:7330');
  assert.equal(S.normalizeBase(' http://localhost:7330/next/#x '), 'http://localhost:7330');
  assert.equal(S.normalizeBase('box.example.net'), 'https://box.example.net');
  for (const bad of ['', 'ftp://x.io', 'javascript:alert(1)']) assert.equal(S.normalizeBase(bad), null, bad);
  assert.equal(S.originPattern('http://127.0.0.1:7330'), 'http://127.0.0.1/*');
  assert.equal(S.originPattern('https://box.example.net'), 'https://box.example.net/*');
});

test('domains: www dropped, a domain covers its subdomains, junk refused', () => {
  assert.equal(S.domainOf('https://www.Example.com/a'), 'example.com');
  assert.equal(S.domainOf('about:blank'), null);
  assert.ok(S.unlockedFor(['example.com'], 'https://docs.example.com/x'));
  assert.ok(S.unlockedFor(['example.com'], 'https://www.example.com/'));
  assert.ok(!S.unlockedFor(['example.com'], 'https://notexample.com/'));
  assert.ok(!S.unlockedFor(['docs.example.com'], 'https://example.com/'));
  assert.equal(S.cleanDomain('*.Example.com'), 'example.com');
  assert.equal(S.cleanDomain('https://www.example.com/path'), 'example.com');
  for (const bad of ['', 'a b', 'exa$mple.com', '.example.com.']) assert.equal(S.cleanDomain(bad), null, bad);
});

test('rulesFor: one rule, sub_frames only, the unlocked domains, started by aimeros (or the site itself)', () => {
  assert.deepEqual(S.rulesFor([], 'http://127.0.0.1:7330'), []);
  assert.deepEqual(S.rulesFor(['a.com'], null), []);
  const [r, more] = S.rulesFor(['b.com', 'www.a.com', 'b.com', 'bad domain'], 'http://127.0.0.1:7330');
  assert.equal(more, undefined);
  assert.equal(r.id, S.RULE_BASE);
  assert.deepEqual(r.condition, { resourceTypes: ['sub_frame'], requestDomains: ['a.com', 'b.com'], initiatorDomains: ['127.0.0.1', 'a.com', 'b.com'] });
  assert.equal(r.action.type, 'modifyHeaders');
  assert.deepEqual(r.action.responseHeaders.map((h) => [h.header, h.operation]), [['x-frame-options', 'remove'], ['content-security-policy', 'remove']]);
});

test('buildMessage: the prompt, then the quote, then the source', () => {
  const m = S.buildMessage({
    prompt: ' Summarise this ', text: 'line one\r\n\r\nline two', url: 'https://x.slack.com/archives/C1/p1', title: 'general',
    author: 'Ana', link: 'https://x.slack.com/archives/C1/p2',
  });
  assert.equal(m, 'Summarise this\n\n> line one\n>\n> line two\n\nSource:\n- Page: general — https://x.slack.com/archives/C1/p1\n- Author: Ana\n- Link: https://x.slack.com/archives/C1/p2');
  assert.equal(S.buildMessage({ prompt: 'hi' }), 'hi');
  assert.equal(S.buildMessage({ url: 'https://a.io/', link: 'https://a.io/' }), 'Source:\n- Page: https://a.io/');
  const gh = S.buildMessage({ text: 'x', url: 'https://github.com/o/r/pull/7', github: { repo: 'o/r', kind: 'pull', number: 7, title: 'Fix it' } });
  assert.match(gh, /- GitHub: PR #7 in o\/r — Fix it/);
});

test('githubRef: issue and pull request numbers and titles', () => {
  assert.deepEqual(S.githubRef('https://github.com/o/r/pull/12/files', 'Fix the export by ana · Pull Request #12 · o/r · GitHub'), { repo: 'o/r', kind: 'pull', number: 12, title: 'Fix the export' });
  assert.deepEqual(S.githubRef('https://github.com/o/r/issues/3', 'Crash on start · Issue #3 · o/r · GitHub'), { repo: 'o/r', kind: 'issue', number: 3, title: 'Crash on start' });
  assert.equal(S.githubRef('https://github.com/o/r', 'o/r'), null);
  assert.equal(S.githubRef('https://gitlab.com/o/r/issues/3', ''), null);
});

test('destinations: live agent conversations only, by space and most recent first', () => {
  const state = { spaces: [
    { id: 'a', name: 'A', convs: [{ address: 't1', agent: 'claude-code', state: 'live', status_ms: 5, title: 'one' }, { address: 't2', agent: null, state: 'live', status_ms: 9 }] },
    { id: 'b', name: 'B', convs: [{ address: 't3', agent: 'codex', state: 'live', status_ms: 7 }, { address: 't4', agent: 'codex', state: 'live', status_ms: 8, title: 'four' }, { address: 't5', agent: 'codex', state: 'finished', status_ms: 99 }] },
    { id: 'c', name: 'C', convs: [] },
  ] };
  const d = S.destinations(state);
  assert.deepEqual(d.map((s) => s.id), ['b', 'a', 'c']);
  assert.deepEqual(d[0].convs.map((c) => [c.address, c.title]), [['t4', 'four'], ['t3', 't3']]);
  assert.deepEqual(d[1].convs.map((c) => c.address), ['t1']);
});

test('speechChunks: sentences joined up to the limit; a long run-on is cut at spaces', () => {
  assert.deepEqual(S.speechChunks(''), []);
  assert.deepEqual(S.speechChunks('One. Two!  Three?', 10), ['One. Two!', 'Three?']);
  const long = S.speechChunks('word '.repeat(50), 40);
  assert.ok(long.every((c) => c.length <= 40));
  assert.equal(long.join(' ').split(' ').length, 50);
});

test('originAllowed: no Origin, the same host and browser extensions write; other sites do not', () => {
  const req = (origin, method = 'POST') => ({ method, headers: { host: '127.0.0.1:7330', ...(origin ? { origin } : {}) } });
  for (const ok of [null, 'http://127.0.0.1:7330', 'chrome-extension://abcdefgh', 'safari-web-extension://1234-5678', 'moz-extension://x']) assert.ok(originAllowed(req(ok)), ok);
  for (const no of ['https://evil.example', 'http://127.0.0.1:9999', 'null', 'chrome://settings', 'file://']) assert.ok(!originAllowed(req(no)), no);
  assert.ok(originAllowed(req('https://evil.example', 'GET')));
});

let t, fake, argvFile;
test.before(async () => {
  // A stand-in `claude` on the scratch core's PATH: it writes down its arguments and waits.
  fake = fs.mkdtempSync(path.join(os.tmpdir(), 'am-fake-'));
  argvFile = path.join(fake, 'argv');
  fs.writeFileSync(path.join(fake, 'claude'), `#!/bin/sh\nprintf '%s\\0' "$@" > ${JSON.stringify(argvFile)}\nexec sleep 600\n`, { mode: 0o755 });
  process.env.PATH = `${fake}:${process.env.PATH}`;
  t = await boot({ spaces: [{ name: '📦 Export', tabs: 1 }] });
});
test.after(async () => { await t.stop(); fs.rmSync(fake, { recursive: true, force: true }); });

const post = (p, body, origin) => fetch(t.url + p, {
  method: 'POST', headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) }, body: JSON.stringify(body),
});

test('a foreign site cannot write through any route, server.js\'s own included; an extension can', async () => {
  const term = t.spaces[0].tabs[0].terminal;
  const writes = [
    ['/api/send', { t: term, text: 'echo hi' }], ['/api/model', { t: term, model: 'x' }], ['/api/upload?t=' + term, {}],
    ['/api/say', { to: term, text: 'hi' }], ['/api/pin', { id: 'x', pinned: true }], ['/api/tab/new', { space: t.spaces[0].id }],
    ['/api/pane/open', { space: t.spaces[0].id, target: 'browser' }],
  ];
  for (const [p, body] of writes) {
    const r = await post(p, body, 'https://evil.example');
    assert.equal(r.status, 403, p);
    assert.deepEqual(await r.json(), { error: 'foreign origin' });
  }
  const said = await post('/api/say', { to: term, text: 'from the extension' }, 'chrome-extension://abcdefghijklmnop');
  assert.equal(said.status, 200);
  const sent = await post('/api/send', { t: term, text: 'true' }, 'chrome-extension://abcdefghijklmnop');
  assert.equal(sent.status, 200);
  assert.equal((await post('/api/say', { to: term, text: 'same page' }, t.url)).status, 200);
  // Reads stay open: a site cannot read them anyway (no CORS headers).
  assert.equal((await fetch(t.url + '/api/state', { headers: { origin: 'https://evil.example' } })).status, 200);
});

test('a foreign site cannot open the live socket or a terminal socket', async () => {
  const opens = (p, origin) => new Promise((ok) => {
    const ws = new WebSocket(t.url.replace('http', 'ws') + p, origin ? { origin } : {});
    ws.on('open', () => { ws.close(); ok(true); });
    ws.on('error', () => ok(false));
  });
  assert.equal(await opens('/live', 'https://evil.example'), false);
  assert.equal(await opens(`/pty?t=${t.spaces[0].tabs[0].terminal}&observe=1`, 'https://evil.example'), false);
  assert.equal(await opens('/live', t.url), true);
  assert.equal(await opens('/live', 'chrome-extension://abcdefghijklmnop'), true);
  assert.equal(await opens('/live'), true);
});

test('tab/new with a prompt starts the agent on it', async () => {
  const prompt = 'Summarise this\n\n> a "quoted" line';
  const r = await t.api('/api/tab/new', { space: t.spaces[0].id, run: 'claude', prompt });
  assert.ok(r.terminal);
  for (let i = 0; i < 100 && !fs.existsSync(argvFile); i++) await new Promise((ok) => setTimeout(ok, 50));
  assert.deepEqual(fs.readFileSync(argvFile, 'utf8').split('\0').filter(Boolean), [prompt]);
  const status = (n) => (e) => e.status === n;
  await assert.rejects(t.api('/api/tab/new', { space: t.spaces[0].id, run: 'shell', prompt: 'x' }), status(400));
  await assert.rejects(t.api('/api/tab/new', { space: t.spaces[0].id, run: 'claude', prompt: 5 }), status(400));
});
