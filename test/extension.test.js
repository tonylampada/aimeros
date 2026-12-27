// The browser extension (extension/): its pure logic, and what the server does for it:
// extension origins may write, other sites may not (every write route and the sockets).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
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

test('authHeaders: the key kept for an address goes to that address and to no other', () => {
  const keys = { 'http://127.0.0.1:7330': 'k1', 'https://aimeros.example.test': 'k2' };
  assert.deepEqual(S.authHeaders(keys, 'http://127.0.0.1:7330'), { authorization: 'Bearer k1' });
  assert.deepEqual(S.authHeaders(keys, 'https://aimeros.example.test'), { authorization: 'Bearer k2' });
  for (const [k, base] of [[keys, 'https://other.example.test'], [keys, null], [undefined, 'http://127.0.0.1:7330'], [{ 'http://127.0.0.1:7330': '' }, 'http://127.0.0.1:7330'], [{ 'http://127.0.0.1:7330': 7 }, 'http://127.0.0.1:7330']]) {
    assert.deepEqual(S.authHeaders(k, base), {});
  }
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

test('destinations: live top-level agent conversations only, by space and most recent first; empty spaces left out', () => {
  const state = { spaces: [
    { id: 'a', name: 'A', convs: [{ address: 't1', agent: 'claude-code', state: 'live', status_ms: 5, title: 'one', depth: 0 }, { address: 't2', agent: null, state: 'live', status_ms: 9 },
      { address: 't6', agent: 'claude-code', state: 'live', status_ms: 50, parent: 't1', depth: 1 }] },
    { id: 'd', name: 'D', convs: [{ address: 't7', agent: 'claude-code', state: 'live', status_ms: 60, parent: 't1', depth: 1 }] },
    { id: 'b', name: 'B', convs: [{ address: 't3', agent: 'codex', state: 'live', status_ms: 7 }, { address: 't4', agent: 'codex', state: 'live', status_ms: 8, title: 'four' }, { address: 't5', agent: 'codex', state: 'finished', status_ms: 99 }] },
    { id: 'c', name: 'C', convs: [] },
  ] };
  const d = S.destinations(state);
  assert.deepEqual(d.map((s) => s.id), ['b', 'a']);
  assert.deepEqual(d[0].convs.map((c) => [c.address, c.title]), [['t4', 'four'], ['t3', 't3']]);
  assert.deepEqual(d[1].convs.map((c) => c.address), ['t1']);
  assert.deepEqual(S.destinations({ spaces: [{ id: 'x', name: '📦 Export', theme: 'nord', convs: [{ address: 't1', agent: 'codex', state: 'live' }] }] }).map((s) => [s.glyph, s.label, s.theme]), [['📦', 'Export', 'nord']]);
  assert.deepEqual([S.glyph('plain'), S.label('plain')], ['P', 'plain']);
});

test('speechChunks: sentences joined up to the limit; a long run-on is cut at spaces', () => {
  assert.deepEqual(S.speechChunks(''), []);
  assert.deepEqual(S.speechChunks('One. Two!  Three?', 10), ['One. Two!', 'Three?']);
  const long = S.speechChunks('word '.repeat(50), 40);
  assert.ok(long.every((c) => c.length <= 40));
  assert.equal(long.join(' ').split(' ').length, 50);
});

test('buildMessage: a chat message (Slack, WhatsApp without a permalink) and GitHub code', () => {
  const sl = S.buildMessage({ text: 'hi', url: 'https://app.slack.com/client/T1/C1', title: 'general', site: 'slack', chat: '#general', author: 'Ana', link: 'https://x.slack.com/archives/C1/p1?thread_ts=1.2&cid=C1' });
  assert.equal(sl, '> hi\n\nSource:\n- Page: general — https://app.slack.com/client/T1/C1\n- Slack: #general\n- Author: Ana\n- Link: https://x.slack.com/archives/C1/p1?thread_ts=1.2&cid=C1');
  const wa = S.buildMessage({ text: 'hi', url: 'https://web.whatsapp.com/', title: 'WhatsApp', site: 'whatsapp', nolink: true, chat: 'Book club', author: 'Bruno', time: '09:15, 3/14/2026' });
  assert.match(wa, /- WhatsApp chat: Book club \(no permalinks there: the chat name stands in for one\)\n- Author: Bruno\n- Time: 09:15, 3\/14\/2026$/);
  const code = S.buildMessage({ text: 'x', url: 'https://github.com/o/r/pull/7/files', code: { path: 'lib/a.js', lines: [41, 42], ref: 'abc' }, link: 'https://github.com/o/r/blob/abc/lib/a.js#L41-L42' });
  assert.match(code, /- Code: lib\/a\.js lines 41–42 at abc\n- Link: https:\/\/github\.com\/o\/r\/blob\/abc\/lib\/a\.js#L41-L42/);
  assert.match(S.buildMessage({ code: { path: 'a.js', lines: [3, 3] } }), /- Code: a\.js line 3$/);
});

test('the server\'s settings against the browser\'s copy: what is off, what a browser has of its own, what to write', () => {
  assert.deepEqual(S.SITES, ['slack', 'whatsapp', 'github']);
  assert.deepEqual(S.sitesOff({ slack: false, github: true }), ['slack']);
  assert.deepEqual(S.sitesOff(undefined), []);
  // something of its own to bring up: a site turned off, or an unlocked domain
  assert.ok(!S.ownSettings({}));
  assert.ok(!S.ownSettings({ sites: { slack: true }, unlocked: [] }));
  assert.ok(S.ownSettings({ sites: { whatsapp: false } }));
  assert.ok(S.ownSettings({ unlocked: ['example.com'] }));
  // the copy is written only where it differs: {slack: false} and the server's full map say the same
  const theirs = { sites: { slack: false, whatsapp: true, github: true }, unlocked: ['b.example', 'a.example'], set: true };
  assert.deepEqual(S.settingsDiff({ sites: { slack: false }, unlocked: ['a.example', 'b.example'] }, theirs), {});
  assert.deepEqual(S.settingsDiff({}, theirs), { sites: { slack: false, whatsapp: true, github: true }, unlocked: ['a.example', 'b.example'] });
  assert.deepEqual(S.settingsDiff({ sites: { slack: false }, unlocked: ['a.example'] }, theirs), { unlocked: ['a.example', 'b.example'] });
  assert.deepEqual(S.settingsDiff({ sites: { github: false }, unlocked: ['x.example'] }, { sites: { slack: true, whatsapp: true, github: true }, unlocked: [] }), { sites: { slack: true, whatsapp: true, github: true }, unlocked: [] });
  // a server from before the settings moved there says nothing: the copy stays
  assert.deepEqual(S.settingsDiff({ sites: { slack: false }, unlocked: ['a.example'] }, undefined), {});
});

test('stripHeader: a selection that took in the sender and the time loses them; the text keeps its own lines', () => {
  const h = ['Ana Souza', '10:41 AM'];
  assert.equal(S.stripHeader('Ana Souza\n10:41 AM\nThe export job times out.', h), 'The export job times out.');
  assert.equal(S.stripHeader('Ana Souza  10:41 AM\nfirst\n\nsecond', h), 'first\n\nsecond');
  assert.equal(S.stripHeader('10:41 AM\nAna Souza said so', h), 'Ana Souza said so'); // a line that only starts with a name stays
  assert.equal(S.stripHeader('Ana Souza is right', h), 'Ana Souza is right');
  assert.equal(S.stripHeader('Ana Souza', h), 'Ana Souza'); // nothing but the header: leave it
  assert.equal(S.stripHeader('text', []), 'text');
});

test('Slack: the timestamp, the thread link, the channel from the tab title', () => {
  assert.equal(S.slackTs('https://x.slack.com/archives/C1/p1712345678000100'), '1712345678.000100');
  assert.equal(S.slackTs('https://x.slack.com/archives/C1'), null);
  const reply = 'https://x.slack.com/archives/C0123ABCD/p1712345700000300';
  assert.equal(S.slackThreadLink(reply, '1712345678.000100'), reply + '?thread_ts=1712345678.000100&cid=C0123ABCD');
  assert.equal(S.slackThreadLink('https://x.slack.com/archives/C1/p1712345678000100', '1712345678.000100'), 'https://x.slack.com/archives/C1/p1712345678000100'); // the parent
  assert.equal(S.slackThreadLink(reply + '?thread_ts=1.2&cid=C1', '9.9'), reply + '?thread_ts=1.2&cid=C1');
  assert.equal(S.slackThreadLink(reply, null), reply);
  assert.equal(S.slackChat('general (Channel) - Example - Slack'), '#general');
  assert.equal(S.slackChat('! Rui Prado (DM) - Example - Slack'), 'Rui Prado');
  assert.equal(S.slackChat('* ops-alerts (Private channel) - Example - Slack'), '#ops-alerts');
  assert.equal(S.slackChat('Threads - Example - Slack'), 'Threads');
  assert.equal(S.slackChat('Slack'), null);
});

test('WhatsApp: the sender and time of a message, from its data-pre-plain-text', () => {
  assert.deepEqual(S.whatsappMeta('[09:15, 3/14/2026] Bruno Lima: '), { time: '09:15', date: '3/14/2026', author: 'Bruno Lima' });
  assert.deepEqual(S.whatsappMeta('[9:15 PM, 14/03/2026] +1 555 0100: '), { time: '9:15 PM', date: '14/03/2026', author: '+1 555 0100' });
  assert.equal(S.whatsappMeta('nothing'), null);
});

test('githubCode: a file view address → its repo, ref, path and lines; and back to a link', () => {
  assert.deepEqual(S.githubCode('https://github.com/acme/widgets/blob/main/lib/retry.js#L10-L20'), { repo: 'acme/widgets', ref: 'main', path: 'lib/retry.js', lines: [10, 20] });
  assert.deepEqual(S.githubCode('https://github.com/acme/widgets/blob/abc123/a%20b.md#L4'), { repo: 'acme/widgets', ref: 'abc123', path: 'a b.md', lines: [4, 4] });
  assert.equal(S.githubCode('https://github.com/acme/widgets/pull/7'), null);
  assert.equal(S.githubBlobLink({ repo: 'acme/widgets', ref: 'abc', path: 'lib/a b.js', lines: [3, 5] }), 'https://github.com/acme/widgets/blob/abc/lib/a%20b.js#L3-L5');
  assert.equal(S.githubBlobLink({ repo: 'acme/widgets', ref: 'abc', path: 'a.js', lines: [3, 3] }), 'https://github.com/acme/widgets/blob/abc/a.js#L3');
});

// The app's own table and themeVars, read from public/next/themes.js (an ES module the server serves as-is).
function appThemes() {
  const vm = require('vm');
  const src = fs.readFileSync(path.join(__dirname, '../public/next/themes.js'), 'utf8').replace(/^export /gm, '');
  const box = {};
  vm.runInNewContext(src + '\n;box.THEMES = THEMES; box.themeVars = themeVars;', { box });
  return box;
}

test('themes: the table is read out of themes.js as the app has it, and themeVars gives the app\'s tokens', () => {
  const app = appThemes();
  const src = fs.readFileSync(path.join(__dirname, '../public/next/themes.js'), 'utf8');
  const parsed = S.parseThemes(src);
  assert.deepEqual(Object.keys(parsed), Object.keys(app.THEMES));
  for (const [k, t] of Object.entries(app.THEMES)) {
    const { ansi, ...colours } = t;
    assert.deepEqual(parsed[k], colours, k);
    // The same declarations as the app's inline style.
    const mine = Object.entries(S.themeVars(parsed[k])).map(([n, v]) => `${n}:${v}`).join(';');
    assert.equal(mine, app.themeVars(k), k);
  }
  const { ansi, ...def } = app.THEMES.aimeros;
  assert.deepEqual(S.AIMEROS, def, 'the built-in default is the app\'s default');
  assert.deepEqual(S.parseThemes('nothing here'), {});
});

test('themes: fetched with the state, kept, and the fallbacks when something is missing', async () => {
  const src = fs.readFileSync(path.join(__dirname, '../public/next/themes.js'), 'utf8');
  const state = { theme: 'nord', spaces: [{ id: 's1', theme: 'dracula' }, { id: 's2', theme: null }] };
  const seen = [];
  const fakeFetch = (over = {}) => async (url) => {
    seen.push(url);
    const p = new URL(url).pathname;
    if (over[p]) return over[p];
    return p === '/api/state' ? { ok: true, json: async () => state } : { ok: true, text: async () => src };
  };
  const c = await S.fetchThemes('http://h:1', fakeFetch());
  assert.deepEqual(seen.sort(), ['http://h:1/api/state', 'http://h:1/assets/themes.js']);
  assert.equal(c.theme, 'nord');
  assert.deepEqual(c.spaces, { s1: 'dracula', s2: null });
  assert.equal(Object.keys(c.themes).length, 16);
  assert.equal(c.state, state);
  assert.equal(S.themeFor(c).key, 'nord');
  assert.equal(S.themeFor(c, 's1').key, 'dracula');
  assert.equal(S.themeFor(c, 's2').key, 'nord');
  assert.equal(S.themeFor(c, 'gone').bg, '#2e3440');
  // themes.js does not answer: the table kept from before; with none kept, the default alone.
  const off = { '/assets/themes.js': { ok: false, status: 404 } };
  const kept = await S.fetchThemes('http://h:1', fakeFetch(off), c);
  assert.equal(Object.keys(kept.themes).length, 16);
  const bare = await S.fetchThemes('http://h:1', fakeFetch(off), null);
  assert.deepEqual(Object.keys(bare.themes), ['aimeros']);
  assert.equal(S.themeFor(bare).key, 'aimeros'); // "nord" is not in the table
  // The state does not answer: it throws, and the page keeps what it has.
  await assert.rejects(S.fetchThemes('http://h:1', fakeFetch({ '/api/state': { ok: false, status: 500 } })), /500/);
  // An AimerOS that wants a paired device says so, and the options page then asks for a code.
  await assert.rejects(S.fetchThemes('http://h:1', fakeFetch({ '/api/state': { ok: false, status: 401 } })), (e) => e.status === 401 && /pairing code/.test(e.message));
  // Before the first connection: the default dark theme.
  assert.deepEqual(S.themeFor(null), { key: 'aimeros', ...S.AIMEROS });
  assert.equal(S.themeVars(null)['--bg'], '#111216');
  assert.equal(S.themeVars({ ...S.AIMEROS, light: 1 })['color-scheme'], 'light');
});

test('originAllowed: no Origin, the same host and browser extensions write; other sites do not', () => {
  const req = (origin, method = 'POST') => ({ method, headers: { host: '127.0.0.1:7330', ...(origin ? { origin } : {}) } });
  for (const ok of [null, 'http://127.0.0.1:7330', 'chrome-extension://abcdefgh', 'safari-web-extension://1234-5678', 'moz-extension://x']) assert.ok(originAllowed(req(ok)), ok);
  for (const no of ['https://evil.example', 'http://127.0.0.1:9999', 'null', 'chrome://settings', 'file://']) assert.ok(!originAllowed(req(no)), no);
  assert.ok(originAllowed(req('https://evil.example', 'GET')));
});

let t;
test.before(async () => { t = await boot({ spaces: [{ name: '📦 Export', tabs: 1 }] }); });
test.after(async () => { await t.stop(); });

const post = (p, body, origin) => fetch(t.url + p, {
  method: 'POST', headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) }, body: JSON.stringify(body),
});

test('a foreign site cannot write through any route, server.js\'s own included; an extension can', async () => {
  const term = t.spaces[0].tabs[0].terminal;
  const writes = [
    ['/api/send', { t: term, text: 'echo hi' }], ['/api/model', { t: term, model: 'x' }], ['/api/upload?t=' + term, {}],
    ['/api/say', { to: term, text: 'hi' }], ['/api/pin', { id: 'x', pinned: true }], ['/api/tab/new', { space: t.spaces[0].id }],
    ['/api/pane/open', { space: t.spaces[0].id, target: 'browser' }],
    ['/api/extension/unlock', { domain: 'example.com' }], ['/api/extension/lock', { domain: 'example.com' }], ['/api/extension/migrate', { unlocked: ['example.com'] }],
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
  // The extension's shared settings: a site cannot change them (PATCH), the extension and the page can.
  const patch = (origin) => fetch(t.url + '/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ extension: { unlocked: ['example.com'] } }) });
  assert.equal((await patch('https://evil.example')).status, 403);
  assert.deepEqual((await t.get('/api/extension')).settings.unlocked, []);
  assert.equal((await post('/api/extension/unlock', { domain: 'example.com' }, 'chrome-extension://abcdefghijklmnop')).status, 200);
  assert.equal((await patch(t.url)).status, 200);
  // Reads stay open: a site cannot read them anyway (no CORS headers).
  assert.equal((await fetch(t.url + '/api/state', { headers: { origin: 'https://evil.example' } })).status, 200);
});

test('a foreign site cannot open the live socket or a terminal socket', async () => {
  const opens = (p, origin) => new Promise((ok) => {
    const ws = new WebSocket(t.url.replace('http', 'ws') + p, { headers: t.auth, ...(origin ? { origin } : {}) });
    ws.on('open', () => { ws.close(); ok(true); });
    ws.on('error', () => ok(false));
  });
  assert.equal(await opens('/live', 'https://evil.example'), false);
  assert.equal(await opens(`/pty?t=${t.spaces[0].tabs[0].terminal}&observe=1`, 'https://evil.example'), false);
  assert.equal(await opens('/live', t.url), true);
  assert.equal(await opens('/live', 'chrome-extension://abcdefghijklmnop'), true);
  assert.equal(await opens('/live'), true);
});
