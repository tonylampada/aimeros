// The Slack plugin (plugins/slack): what names a message, Slack's mrkdwn made HTML, Slack's answers made plain,
// and its routes, CLI verbs, drafts, followed threads and health against a stand-in for Slack's Web API
// (test/fixtures/slack/fake-slack.js). The workspace, the people and every word are made up; nothing reaches
// the network, and nothing is ever posted to a real Slack.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const plugins = require('../lib/plugins');
const { isChannel, isTs, tsOf, pOf, parseLink, permalink } = require('../plugins/slack/lib/ref');
const shape = require('../plugins/slack/lib/shape');
const L = require('../plugins/slack/views/lib.js');
const fake = require('./fixtures/slack/fake-slack.js');
const { boot } = require('./helpers/core');

const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'aimeros');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await f()) return; await sleep(40); } assert.fail(`never: ${what}`); };
const made = [], managers = [];
let slack;
test.before(async () => {
  slack = await fake.start();
  Object.assign(process.env, { AIMEROS_SLACK_API: slack.url, AIMEROS_SLACK_POLL_MS: '120' }); // read by the backend, here and in the server boot() starts
});
test.after(async () => { for (const P of managers) P.close(); await slack.stop(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

// ---------- what names a message ----------
test('a permalink: its channel, its message, its thread; and back', () => {
  assert.deepStrictEqual(parseLink('https://acme.slack.com/archives/C0DEPLOYS/p1900000000000100'), { host: 'acme.slack.com', channel: 'C0DEPLOYS', ts: '1900000000.000100', thread: null });
  assert.deepStrictEqual(parseLink(' https://Acme.Slack.com/archives/C0DEPLOYS/p1900000000000200?thread_ts=1900000000.000100&cid=C0DEPLOYS '), { host: 'acme.slack.com', channel: 'C0DEPLOYS', ts: '1900000000.000200', thread: '1900000000.000100' });
  assert.deepStrictEqual(parseLink('acme.enterprise.slack.com/archives/G0INFRA/p1900000500000001/'), { host: 'acme.enterprise.slack.com', channel: 'G0INFRA', ts: '1900000500.000001', thread: null });
  assert.deepStrictEqual(parseLink('D0INES/p1900002000000200'), { host: null, channel: 'D0INES', ts: '1900002000.000200', thread: null });
  assert.deepStrictEqual(parseLink('C0DEPLOYS 1900000000.000100'), { host: null, channel: 'C0DEPLOYS', ts: '1900000000.000100', thread: null });
  // A thread_ts that is the message itself names no other thread.
  assert.strictEqual(parseLink('https://acme.slack.com/archives/C0DEPLOYS/p1900000000000100?thread_ts=1900000000.000100').thread, null);
  for (const bad of ['', null, 'hello', 'https://acme.slack.com/archives/C0DEPLOYS', 'https://acme.slack.com/archives/x/p1900000000000100', 'https://acme.slack.com/archives/C0DEPLOYS/p12',
    'https://slack.com.evil.example/archives/C0DEPLOYS/p1900000000000100', 'https://notslack.com/archives/C0DEPLOYS/p1900000000000100', 'file:///archives/C0DEPLOYS/p1900000000000100', 'C0DEPLOYS/p1900000000000100; rm -rf']) {
    assert.strictEqual(parseLink(bad), null, String(bad));
  }
  assert.strictEqual(tsOf('p1900000000000100'), '1900000000.000100');
  assert.strictEqual(tsOf('1900000000.000100'), '1900000000.000100');
  assert.strictEqual(pOf('1900000000.000100'), 'p1900000000000100');
  for (const bad of ['', 'p19', '1900000000', 'p1900000000.000100', null]) assert.strictEqual(tsOf(bad), null, String(bad));
  assert.ok(isChannel('C0DEPLOYS') && isChannel('D0INES') && isChannel('G0MPDM') && !isChannel('U0ROBIN') && !isChannel('c0deploys') && !isChannel(null));
  assert.ok(isTs('1900000000.000100') && !isTs('1900000000'));
  assert.strictEqual(permalink('https://acme.slack.com/', 'C0DEPLOYS', '1900000000.000100'), 'https://acme.slack.com/archives/C0DEPLOYS/p1900000000000100');
  assert.strictEqual(permalink('https://acme.slack.com', 'C0DEPLOYS', '1900000000.000200', '1900000000.000100'), 'https://acme.slack.com/archives/C0DEPLOYS/p1900000000000200?thread_ts=1900000000.000100&cid=C0DEPLOYS');
  assert.strictEqual(permalink('', 'C0DEPLOYS', '1900000000.000100'), null);
});

// ---------- Slack's mrkdwn ----------
const NAMES = { users: { U0ROBIN: 'Robin Vale' }, channels: { C0GEN: 'general' } };
test('mrkdwn: bold, italic, strike, code, a quote, mentions, links, emoji', () => {
  const h = (t) => L.mrkdwn(t, NAMES);
  assert.strictEqual(h('Deploy of *courier* is _failing_, ~fine~ no more'), 'Deploy of <b>courier</b> is <i>failing</i>, <s>fine</s> no more');
  assert.strictEqual(h('run `npm test` now'), 'run <code>npm test</code> now');
  assert.strictEqual(h('before\n```\nconst a = 1 &lt; 2 &amp;&amp; *b*;\n```\nafter'), 'before<pre><code>const a = 1 &lt; 2 &amp;&amp; *b*;</code></pre>after', 'code is not formatted, and stands on its own');
  assert.strictEqual(h('`<https://x.example/y|x.example/y>`'), '<code>x.example/y</code>', 'the wrapper Slack puts on an address inside code is taken off');
  assert.strictEqual(h('one\n&gt; quoted *line*\n&gt; and more\ntwo'), 'one<blockquote>quoted <b>line</b><br>and more</blockquote>two');
  assert.strictEqual(h('&gt;&gt;&gt; all of\nthis'), '<blockquote>all of<br>this</blockquote>');
  assert.strictEqual(h('<@U0ROBIN> and <@U0NOBODY> and <@U0X|pat>'), '<span class="at" data-user="U0ROBIN">@Robin Vale</span> and <span class="at" data-user="U0NOBODY">@U0NOBODY</span> and <span class="at" data-user="U0X">@pat</span>');
  assert.strictEqual(h('<#C0GEN> <#C0X|ops> <!here> <!channel> <!subteam^S1|@oncall>'), '<span class="at ch">#general</span> <span class="at ch">#ops</span> <span class="at">@here</span> <span class="at">@channel</span> <span class="at">@oncall</span>');
  assert.strictEqual(h('<!date^1900000000^{date}|Mar 17>'), 'Mar 17');
  assert.strictEqual(h('<https://runbooks.example/a?b=1&amp;c=2>'), '<a href="https://runbooks.example/a?b=1&amp;c=2" target="_blank" rel="noopener">runbooks.example/a?b=1&amp;c=2</a>');
  assert.strictEqual(h('<https://runbooks.example/a|the *runbook*>'), '<a href="https://runbooks.example/a" target="_blank" rel="noopener">the *runbook*</a>');
  assert.strictEqual(h('see https://bare.example/x.'), 'see <a href="https://bare.example/x" target="_blank" rel="noopener">bare.example/x</a>.');
  assert.strictEqual(h('<mailto:ops@acme.example|mail ops>'), '<a href="mailto:ops@acme.example">mail ops</a>');
  assert.strictEqual(h('done :tada: :+1: :not_an_emoji: :eyes::skin-tone-3:'), 'done 🎉 👍 :not_an_emoji: 👀', 'a skin tone is dropped');
  // What is not markup stays as typed.
  assert.strictEqual(h('2 * 3 * 4, snake_case_name, a*b*c, ~/.config'), '2 * 3 * 4, snake_case_name, a*b*c, ~/.config');
  assert.strictEqual(h('a\n\nb'), 'a<br><br>b');
  assert.strictEqual(h(''), '');
  assert.strictEqual(h(null), '');
});

test('mrkdwn: nothing of a message runs as HTML', () => {
  const h = (t) => L.mrkdwn(t, NAMES);
  assert.strictEqual(h('&lt;script&gt;alert(1)&lt;/script&gt; <img src=x onerror=alert(1)>'), '&lt;script&gt;alert(1)&lt;/script&gt; &lt;img src=x onerror=alert(1)&gt;');
  assert.strictEqual(h('<javascript:alert(1)|click>'), '&lt;javascript:alert(1)|click&gt;', 'only http(s) and mailto are links');
  assert.doesNotMatch(h('<https://x.example/"onmouseover="alert(1)|x>'), /"onmouseover=/);
  assert.doesNotMatch(h('<@U0X|<b>pat</b>>'), /<b>pat/);
  assert.doesNotMatch(h('```</code></pre><script>x</script>```'), /<script>/);
  assert.doesNotMatch(L.mrkdwn('<@U0ROBIN>', { users: { U0ROBIN: '<i>x</i>' } }), /<i>/, 'a name is words too');
  // A placeholder the text brought itself is not one of ours.
  assert.doesNotMatch(h('\u00000\u0000 `code`'), /undefined/);
});

test('a GitHub pull request or issue is a chip, and still a plain link (the GitHub plugin opens it)', () => {
  assert.deepStrictEqual(L.gitHub('https://github.com/kestrel-labs/courier/pull/482/files#diff-1'), { repo: 'kestrel-labs/courier', n: 482, kind: 'pr', label: 'kestrel-labs/courier#482' });
  assert.deepStrictEqual(L.gitHub('https://github.com/kestrel-labs/courier/issues/467'), { repo: 'kestrel-labs/courier', n: 467, kind: 'issue', label: 'kestrel-labs/courier#467' });
  for (const no of ['https://github.com/kestrel-labs/courier', 'https://github.com/kestrel-labs/courier/commit/abc', 'https://example.com/a/b/pull/1']) assert.strictEqual(L.gitHub(no), null, no);
  const a = L.mrkdwn('<https://github.com/kestrel-labs/courier/pull/482|PR 482> and <https://github.com/kestrel-labs/courier/issues/467>');
  assert.match(a, /<a class="chip gh" data-gh="pr" href="https:\/\/github\.com\/kestrel-labs\/courier\/pull\/482" target="_blank" rel="noopener"[^>]*>.*<span>PR 482<\/span><\/a>/);
  assert.match(a, /<a class="chip gh" data-gh="issue" href="https:\/\/github\.com\/kestrel-labs\/courier\/issues\/467"[^>]*>.*<span>kestrel-labs\/courier#467<\/span><\/a>/);
});

test('plain: the same message as words on one line', () => {
  assert.strictEqual(L.plain('Deploy of *courier* `v2.4.1` is _failing_ on <https://github.com/kestrel-labs/courier/pull/482|PR 482> — <@U0ROBIN> can you look? :eyes:\n&gt; it was ~fine~\n```\nERR &lt; 1\n```', NAMES),
    'Deploy of courier v2.4.1 is failing on PR 482 (https://github.com/kestrel-labs/courier/pull/482) — @Robin Vale can you look? 👀 it was fine ERR < 1');
  assert.strictEqual(L.plain('<#C0GEN> <!here> <https://x.example/a>', NAMES), '#general @here https://x.example/a');
  assert.strictEqual(L.plain('a'.repeat(50), {}, 10), `${'a'.repeat(9)}…`);
});

test('times: a clock today, "Yesterday", the month this year, the year otherwise', () => {
  const at = (...a) => new Date(...a).getTime(), sec = (...a) => at(...a) / 1000, now = at(2031, 2, 2, 18, 0);
  assert.strictEqual(L.when(sec(2031, 2, 2, 9, 5), now), '09:05');
  assert.strictEqual(L.when(sec(2031, 2, 1, 23, 59), now), 'Yesterday 23:59');
  assert.strictEqual(L.when(sec(2031, 1, 14, 14, 32), now), 'Feb 14, 14:32');
  assert.strictEqual(L.when(sec(2030, 11, 31, 8, 0), now), 'Dec 31, 2030, 08:00');
  assert.strictEqual(L.stamp(sec(2031, 2, 2, 14, 32)), 'Mar 2, 2031, 14:32');
  assert.strictEqual(L.stamp('nope'), '');
});

test('what the user points at: a message named in full, and the line an agent reads', () => {
  const ts = String(new Date(2031, 2, 2, 14, 32).getTime() / 1000);
  const ref = L.refOf({ ts, name: 'Ines Calder', text: 'Deploy of *courier* is failing, <@U0ROBIN>', names: NAMES, permalink: 'https://acme.slack.com/archives/C0DEPLOYS/p1' }, '#deploys');
  assert.deepStrictEqual(ref, { kind: 'slack message', label: 'Slack · #deploys · Ines Calder · Mar 2, 2031, 14:32', text: 'Deploy of courier is failing, @Robin Vale', url: 'https://acme.slack.com/archives/C0DEPLOYS/p1' });
  assert.strictEqual(L.refOf({ ts, name: 'Ines Calder', text: '', files: [{ name: 'log.png' }] }, '#deploys').text, '[log.png]', 'a message that is only a file');
  assert.strictEqual(L.paneRef({ ...ref, text: 'a < b & "c"\nd' }, '#deploys · Ines', 'plugin:slack/thread?channel=C0DEPLOYS&ts=p1'),
    '<pane-ref pane="#deploys · Ines" src="plugin:slack/thread?channel=C0DEPLOYS&amp;ts=p1" kind="slack message" label="Slack · #deploys · Ines Calder · Mar 2, 2031, 14:32" url="https://acme.slack.com/archives/C0DEPLOYS/p1">a &lt; b &amp; "c" d</pane-ref>');
  assert.doesNotMatch(L.paneRef({ kind: 'k', label: 'l', url: 'javascript:alert(1)', text: 't' }, 'p', 's'), /url=/);
});

test('the inbox: three lists made one, newest first, and nothing shown that a list not at its end could still precede', () => {
  const row = (c, ts) => ({ channel: { id: c }, ts: String(ts) });
  const all = L.merge({ mentions: { rows: [row('C1', 50), row('C1', 40)], done: true }, dms: { rows: [row('D1', 45)], done: true }, saved: { rows: [row('C1', 40), row('C2', 10)], done: true } });
  assert.deepStrictEqual(all.rows.map((r) => [r.channel.id, r.ts, r.why]), [['C1', '50', ['mentions']], ['D1', '45', ['dms']], ['C1', '40', ['mentions', 'saved']], ['C2', '10', ['saved']]], 'the same message in two lists is one row');
  assert.strictEqual(all.held, 0);
  // Mentions have more pages: what is older than its oldest row waits.
  const part = L.merge({ mentions: { rows: [row('C1', 50), row('C1', 40)], done: false }, dms: { rows: [row('D1', 45), row('D1', 30)], done: true } });
  assert.deepStrictEqual(part.rows.map((r) => r.ts), ['50', '45', '40']);
  assert.strictEqual(part.held, 1);
  assert.deepStrictEqual(L.merge({ mentions: null, dms: { rows: [], done: true } }), { rows: [], held: 0 });
});

// ---------- Slack's answers made plain ----------
test('shape: a message, its files (a remote one is never fetched), a bot, an attachment', () => {
  const f = (x) => ({ id: 'F1', name: 'log.png', mimetype: 'image/png', size: 10, url_private: 'https://files.slack.com/files-pri/T-F1/log.png', thumb_360: 'https://files.slack.com/files-tmb/T-F1/log_360.png', thumb_360_w: 360, thumb_360_h: 200, permalink: 'https://acme.slack.com/files/U/F1/log.png', ...x });
  const m = shape.message({ ts: '1.000001', user: 'U0INES', text: 'hi', edited: { ts: '2' }, reply_count: 3, files: [f(), f({ id: 'F2', name: 'x.svg', mimetype: 'image/svg+xml' }), f({ id: 'F3', mode: 'external', is_external: true, url_private: 'https://docs.example/x' }), f({ id: 'F4', mode: 'tombstone' })],
    reactions: [{ name: 'eyes', count: 2, users: ['U0ROBIN', 'U0JONAS'] }, { name: 'tada', users: ['U0JONAS'] }] }, 'U0ROBIN');
  assert.deepStrictEqual(m.view.files.map((x) => [x.id, x.image, x.remote]), [['F1', true, false], ['F2', false, false], ['F3', false, true]], 'an svg is not shown in place; a deleted file is not shown at all');
  assert.ok(!JSON.stringify(m.view).includes('files.slack.com'), 'no address of a file reaches a view');
  assert.deepStrictEqual(m.files.F1, { url: 'https://files.slack.com/files-pri/T-F1/log.png', thumb: 'https://files.slack.com/files-tmb/T-F1/log_360.png', type: 'image/png', name: 'log.png' });
  assert.deepStrictEqual(m.files.F3, { url: null, thumb: null, type: 'image/png', name: 'log.png' }, 'a file kept elsewhere has no address to fetch with the token');
  assert.deepStrictEqual(m.view.reactions, [{ name: 'eyes', count: 2, mine: true }, { name: 'tada', count: 1, mine: false }]);
  assert.deepStrictEqual([m.view.edited, m.view.replies, m.view.user, m.view.bot], [true, 3, 'U0INES', null]);
  const b = shape.message({ ts: '1.000002', bot_id: 'B1', subtype: 'bot_message', username: 'deploy-bot', text: '', attachments: [{ title: 'Rollback started', title_link: 'https://deploy.example/1', text: 'courier → v2.4.0', service_name: 'Deploys' }, { fallback: '' }, { title: 'x', title_link: 'javascript:alert(1)' }] }, 'U0ROBIN').view;
  assert.strictEqual(b.bot, 'deploy-bot');
  assert.deepStrictEqual(b.attachments, [{ title: 'Rollback started', text: 'courier → v2.4.0', link: 'https://deploy.example/1', by: 'Deploys' }, { title: 'x', text: '', link: null, by: '' }]);
  assert.deepStrictEqual(shape.named('<@U0ROBIN> <@U0X|pat> <#C0GEN> <#C0X|ops> <@U0ROBIN>'), { users: ['U0ROBIN', 'U0X'], channels: ['C0GEN'] });
});

test('shape: a conversation and a search hit', () => {
  assert.deepStrictEqual(shape.conversation({ id: 'C1', name: 'deploys', is_channel: true }), { id: 'C1', kind: 'channel', name: 'deploys', user: null });
  assert.deepStrictEqual(shape.conversation({ id: 'G1', name: 'infra', is_private: true }), { id: 'G1', kind: 'private', name: 'infra', user: null });
  assert.deepStrictEqual(shape.conversation({ id: 'D1', is_im: true, user: 'U0INES' }), { id: 'D1', kind: 'dm', name: null, user: 'U0INES' });
  assert.deepStrictEqual(shape.conversation({ id: 'D1', is_im: true, name: 'U0INES' }), { id: 'D1', kind: 'dm', name: null, user: 'U0INES' }, 'search names a direct message by the other person\'s id');
  assert.strictEqual(shape.conversation({ id: 'G2', name: 'mpdm-a--b-1', is_mpim: true, is_private: true }).kind, 'group');
  assert.deepStrictEqual([shape.label({ kind: 'channel', name: 'deploys' }), shape.label({ kind: 'dm' }, 'Ines Calder'), shape.label({ kind: 'dm' }), shape.label({ kind: 'group' })], ['#deploys', '@Ines Calder', '@direct message', 'a group message']);
  const hit = shape.match({ ts: '1900000000.000200', user: 'U0JONAS', username: 'jonas', text: 'x', channel: { id: 'C0DEPLOYS', name: 'deploys' }, permalink: 'https://acme.slack.com/archives/C0DEPLOYS/p1900000000000200?thread_ts=1900000000.000100&cid=C0DEPLOYS' });
  assert.deepStrictEqual([hit.ts, hit.root, hit.channel.kind, hit.handle], ['1900000000.000200', '1900000000.000100', 'channel', 'jonas']);
  assert.strictEqual(shape.match({ ts: '5.000001', channel: { id: 'C1', name: 'x' }, permalink: 'nope' }).root, '5.000001');
  assert.strictEqual(shape.match({ ts: '5.000001' }), null);
});

// ---------- the backend, in this process: its routes, its verbs, its poller ----------
const url = (q = '') => new URL('http://x/' + q);
function manager({ token = true } = {}) {
  for (const old of managers.splice(0)) old.close();   // a test that failed left its poller running
  slack.reset();
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'am-slack-'));
  made.push(state);
  const store = require('../lib/store').open(state);
  const pushed = [], told = [], logged = [];
  const log = (...a) => logged.push(a.join(' '));
  const P = plugins.create({
    ROOT, STATE: state, store, dir: path.join(state, 'none'), log: { log, warn: log, error: log },
    hooks: {
      spaceFor: () => ({ id: 'sp1', name: 'Ops', folder: '/w' }), openPane: () => ({ id: 'p1', existed: false }),
      agent: async (who) => (who.terminal === 't7' ? { terminal: 't7', name: 'Claude Code', title: 'Seven', agent: 'claude-code', status: 'idle' } : who.terminal === 't8' ? { terminal: 't8', name: 'Codex', title: 'Eight', agent: 'codex', status: 'blocked' } : null),
      tell: async (who, text) => { told.push([who, text]); return { terminal: who.terminal }; },
      notify: async (b) => { if (b.space === 'gone') throw Object.assign(new Error('not in a space'), { status: 404 }); pushed.push(b); return { sent: 1 }; },
    },
  });
  managers.push(P);
  P.enable('slack', true);
  if (token) P.setSettings('slack', { token: slack.token });
  const get = (rest, q = '') => P.handle('slack', 'GET', rest, { url: url(q), body: {} });
  const post = (rest, body, origin = 'http://x') => P.handle('slack', 'POST', rest, { url: url(), body, req: { headers: origin ? { origin } : {} } });
  const local = () => { try { return JSON.parse(fs.readFileSync(path.join(state, 'plugins', 'slack', 'local.json'), 'utf8')); } catch { return {}; } };
  return { P, get, post, pushed, told, logged, state, local };
}
const called = (method) => slack.calls.filter((c) => c.method === method);
const THREAD = `?channel=C0DEPLOYS&ts=p1900000000000100`;

test('the manifest holds: settings, views, the link it takes, its verbs, its setup notes', () => {
  const dir = path.join(ROOT, 'plugins', 'slack');
  const { manifest: m, errors } = plugins.validate(JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8')), dir);
  assert.deepStrictEqual(errors, []);
  assert.strictEqual(m.settings.token.secret, true);
  assert.strictEqual(m.help, 'SETUP.md');
  assert.deepStrictEqual(Object.keys(m.views), ['thread', 'inbox', 'search']);
  assert.deepStrictEqual(Object.keys(m.cli.verbs), ['thread', 'draft', 'inbox', 'search']);
  const hit = (u) => plugins.matchLink([{ id: 'slack', links: m.links.map((l) => ({ ...plugins.linkPattern(l.match, {}), view: l.view, params: l.params })) }], u);
  assert.deepStrictEqual(hit('https://acme.slack.com/archives/C0DEPLOYS/p1900000000000200?thread_ts=1900000000.000100&cid=C0DEPLOYS'), { id: 'slack', view: 'thread', params: { channel: 'C0DEPLOYS', ts: 'p1900000000000200' } });
  assert.ok(hit('https://acme.enterprise.slack.com/archives/G0INFRA/p1900000500000001'));
  for (const no of ['https://slack.com/archives/C0DEPLOYS/p1900000000000100', 'https://acme.slack.com/archives/C0DEPLOYS', 'https://acme.slack.com/archives/C0DEPLOYS/1900000000', 'https://acme.slack.com.evil.example/archives/C0DEPLOYS/p1900000000000100', 'https://acme.slack.com/files/U0/F0/x.png']) assert.strictEqual(hit(no), null, no);
  // The setup notes carry a manifest with exactly the scopes the plugin uses.
  const setup = fs.readFileSync(path.join(dir, 'SETUP.md'), 'utf8'), scopes = [...setup.matchAll(/^ {6}- ([a-z:]+)$/gm)].map((x) => x[1]);
  assert.deepStrictEqual(scopes, ['channels:history', 'groups:history', 'im:history', 'mpim:history', 'channels:read', 'groups:read', 'im:read', 'mpim:read', 'users:read', 'search:read', 'files:read', 'chat:write']);
  assert.match(fs.readFileSync(path.join(dir, 'backend.js'), 'utf8'), new RegExp(`NEEDED = \\[${scopes.map((s) => `'${s}'`).join(', ')}\\]`), 'the same list the health check asks for');
});

test('health: no token, a bot token, a token Slack refuses, a missing scope, and connected', async () => {
  const { P } = manager({ token: false });
  let h = await P.health('slack');
  assert.deepStrictEqual([h.ok, h.text, h.title, h.hint], [false, 'No token yet', 'Slack needs a token', 'https://api.slack.com/apps']);
  assert.match(h.detail, /How to set this up/);
  assert.strictEqual(slack.calls.length, 0, 'Slack is not asked without a token');
  P.setSettings('slack', { token: 'xoxb-0000-a-bot-token' });
  h = await P.health('slack');
  assert.deepStrictEqual([h.ok, h.text], [false, 'Slack refused the token']);
  assert.match(h.title, /bot token \(xoxb-…\): the plugin needs the User OAuth Token/);
  assert.strictEqual(slack.calls.length, 0);
  P.setSettings('slack', { token: 'xoxp-0000-not-the-one' });
  h = await P.health('slack');
  assert.deepStrictEqual([h.ok, h.text], [false, 'Slack refused the token']);
  assert.match(h.title, /Slack does not know this token/);
  P.setSettings('slack', { token: slack.token });
  h = await P.health('slack');
  assert.deepStrictEqual(h, { ok: true, text: 'Connected as Robin Vale in acme', hint: null, detail: 'acme.slack.com · the token is kept on this machine and never sent to a browser' });
  slack.mode.scopes = ['identify', 'channels:history', 'groups:history', 'im:history', 'mpim:history', 'channels:read', 'groups:read', 'im:read', 'mpim:read', 'users:read', 'files:read'];
  h = await P.health('slack');
  assert.strictEqual(h.ok, false);
  assert.strictEqual(h.title, 'The token lacks the scopes search:read, chat:write');
  assert.match(h.detail, /^Connected as Robin Vale in acme\. .*User Token Scopes, reinstall/);
  slack.mode.scopes = null; slack.mode.invalid = true;
  assert.match((await P.health('slack')).title, /Slack does not know this token/);
  P.close();
});

test('the token goes to Slack and nowhere else: not to the state the browsers get, not to the list, not to a view, not to the log', async () => {
  const { P, get, logged } = manager();
  const th = await get('thread', THREAD);
  assert.ok(slack.calls.length && slack.calls.every((c) => c.auth), 'every call carried it, in the Authorization header');
  assert.ok(slack.calls.every((c) => !JSON.stringify(c.params).includes(slack.token)), 'and never as a parameter');
  for (const [what, v] of [['enabled()', P.enabled()], ['list()', P.list()], ['get()', P.get('slack')], ['a thread', th], ['status', await get('status')], ['health', await P.health('slack')]]) assert.ok(!JSON.stringify(v).includes(slack.token), what);
  assert.deepStrictEqual(P.get('slack').secrets, { token: true });
  slack.mode.invalid = true;
  await assert.rejects(() => get('thread', `${THREAD}&fresh=1`), (e) => e.status === 401 && !e.message.includes(slack.token));
  assert.ok(!logged.join('\n').includes(slack.token));
  P.close();
});

test('a thread: who wrote what, names for the mentions, files by id, reactions, permalinks', async () => {
  const { P, get } = manager();
  const th = await get('thread', THREAD);
  assert.deepStrictEqual(th.channel, { id: 'C0DEPLOYS', kind: 'channel', name: 'deploys', label: '#deploys' });
  assert.deepStrictEqual([th.team, th.me, th.root, th.focus, th.more], [{ name: 'acme', url: 'https://acme.slack.com' }, { id: 'U0ROBIN', name: 'Robin Vale' }, slack.ROOT, null, false]);
  assert.strictEqual(th.permalink, 'https://acme.slack.com/archives/C0DEPLOYS/p1900000000000100');
  assert.deepStrictEqual(th.messages.map((m) => [m.name, m.app, m.mine, m.edited]), [['Ines Calder', false, false, false], ['Jonas Brandt', false, false, false], ['deploy-bot', true, false, false], ['Priya', false, false, false], ['Robin Vale', false, true, true]]);
  assert.strictEqual(th.messages[1].permalink, 'https://acme.slack.com/archives/C0DEPLOYS/p1900000000000200?thread_ts=1900000000.000100&cid=C0DEPLOYS');
  assert.deepStrictEqual(th.names, { users: { U0ROBIN: 'Robin Vale', U0INES: 'Ines Calder', U0JONAS: 'Jonas Brandt', U0PRIYA: 'Priya' }, channels: { C0GEN: 'general' } });
  assert.deepStrictEqual(th.messages[0].reactions, [{ name: 'eyes', count: 2, mine: true }, { name: '+1', count: 1, mine: false }]);
  assert.deepStrictEqual(th.messages[0].files, [{ id: 'F0SHOT', name: 'deploy-log.png', type: 'image/png', size: 2048, image: true, remote: false, w: 480, h: 267, link: 'https://acme.slack.com/files/U0ROBIN/F0SHOT/deploy-log.png' }]);
  assert.deepStrictEqual(th.messages[3].files.map((f) => [f.name, f.image, f.remote]), [['notes.txt', false, false], ['Postmortem draft', false, true]]);
  assert.deepStrictEqual(th.messages[2].attachments, [{ title: 'Rollback started', text: 'courier → v2.4.0', link: 'https://deploy.example/acme/courier/881', by: 'Deploys' }]);
  assert.ok(!JSON.stringify(th).includes(`${slack.base}/files/`), 'no address of Slack\'s files in what a view gets');
  assert.match(th.messages[0].avatar, /\/avatars\/ines_72\.png$/);
  // Asked again at once: Slack is not.
  const n = slack.calls.length;
  await get('thread', THREAD);
  assert.strictEqual(slack.calls.length, n);
  await get('thread', `${THREAD}&fresh=1`);
  assert.strictEqual(called('conversations.replies').length, 2);
  assert.strictEqual(called('users.info').length, 4, 'a name is asked once');
  P.close();
});

test('a thread: a reply\'s link opens its thread on that reply; a long one comes page by page; one message alone; what is not there', async () => {
  const { P, get } = manager();
  const th = await get('thread', '?channel=C0DEPLOYS&ts=p1900000000000400');
  assert.deepStrictEqual([th.root, th.focus, th.messages.length], [slack.ROOT, '1900000000.000400', 5]);
  const long = await get('thread', `?channel=C0DEPLOYS&ts=${slack.LONG}`);
  assert.deepStrictEqual([long.messages.length, long.more, long.messages[230].text], [231, false, 'run 230: p95 429 ms']);
  assert.deepStrictEqual(called('conversations.replies').filter((c) => c.params.ts === slack.LONG).map((c) => [c.params.limit, c.params.cursor || '']), [['200', ''], ['200', '200']]);
  const one = await get('thread', '?channel=G0INFRA&ts=1900000500.000001');
  assert.deepStrictEqual([one.channel.label, one.channel.kind, one.messages.length, one.root], ['#infra-oncall', 'private', 1, '1900000500.000001']);
  const dm = await get('thread', '?channel=D0INES&ts=1900002000.000200');
  assert.deepStrictEqual([dm.channel.label, dm.channel.kind], ['@Ines Calder', 'dm']);
  await assert.rejects(() => get('thread', '?channel=C0DEPLOYS&ts=p1900000999000001'), { status: 404, message: 'no such message in that conversation' });
  await assert.rejects(() => get('thread', '?channel=C0NOPE&ts=p1900000000000100'), { status: 404, message: /no such conversation, or the token's user is not in it/ });
  await assert.rejects(() => get('thread', '?channel=deploys&ts=p1900000000000100'), { status: 400, message: /need channel/ });
  await assert.rejects(() => get('thread', '?channel=C0DEPLOYS&ts=yesterday'), { status: 400, message: /need ts/ });
  P.close();
});

test('a draft: the agent\'s verb leaves it and opens the pane, it never posts; the user\'s edits replace it', async () => {
  const { P, get, post, local } = manager();
  const reply = 'https://acme.slack.com/archives/C0DEPLOYS/p1900000000000200?thread_ts=1900000000.000100&cid=C0DEPLOYS';
  const r = await P.cli({ command: 'slack', verb: 'draft', args: [reply, 'Rolling back now,', 'will report.'], who: { terminal: 't7' } });
  assert.deepStrictEqual(r.open, { view: 'thread', params: { channel: 'C0DEPLOYS', ts: 'p1900000000000100' }, title: null }, 'the pane is the thread\'s, whichever reply was linked');
  assert.deepStrictEqual(r.out, ['Draft left in the pane of the thread in #deploys. Nothing was posted: the user reads it, changes it and sends it.']);
  let s = await get('thread/state', `?channel=C0DEPLOYS&ts=${slack.ROOT}`);
  assert.deepStrictEqual([s.draft.text, s.draft.by, s.following, s.latest], ['Rolling back now, will report.', 'agent', false, '1900000000.000500']);
  assert.strictEqual((await get('thread', THREAD)).draft.text, 'Rolling back now, will report.');
  assert.deepStrictEqual(slack.posted, [], 'nothing went to Slack');
  assert.strictEqual(called('chat.postMessage').length, 0);
  // A link with no thread in it: Slack is asked whose thread the message is in.
  await P.cli({ command: 'slack', verb: 'draft', args: ['C0DEPLOYS/p1900000000000400', 'second'], who: {} });
  assert.strictEqual((await get('thread/state', `?channel=C0DEPLOYS&ts=${slack.ROOT}`)).draft.text, 'second', 'a new draft replaces the one that waited');
  // The user types in the pane: theirs now. An empty one forgets it.
  assert.deepStrictEqual((await post('draft', { channel: 'C0DEPLOYS', ts: slack.ROOT, text: 'second, edited' })).draft.by, 'user');
  assert.strictEqual(local().drafts[`C0DEPLOYS/${slack.ROOT}`].text, 'second, edited');
  assert.strictEqual((await post('draft', { channel: 'C0DEPLOYS', ts: slack.ROOT, text: '  ' })).draft, null);
  assert.deepStrictEqual(local().drafts, {});
  for (const [args, re] of [[[], /aimeros slack draft <permalink> "<text>"/], [['not a link', 'x'], /aimeros slack draft/], [[reply], /the text is the reply to propose/], [[reply, 'x'.repeat(12001)], /over 12000 characters/]]) {
    await assert.rejects(() => P.cli({ command: 'slack', verb: 'draft', args, who: {} }), (e) => e.status === 400 && re.test(e.message));
  }
  await assert.rejects(() => P.cli({ command: 'slack', verb: 'draft', args: ['C0DEPLOYS/p1900000999000001', 'x'], who: {} }), { status: 404 });
  assert.deepStrictEqual(slack.posted, []);
  P.close();
});

test('send: only with the user\'s confirmation, only from a browser, in the thread, as typed; then the draft is gone', async () => {
  const { P, get, post, local } = manager();
  const body = { channel: 'C0DEPLOYS', ts: slack.ROOT, text: 'a < b & <@U0INES> *done*' };
  await post('draft', body);
  await assert.rejects(() => post('send', body), { status: 428, message: 'not sent: a reply is posted only after the user confirmed it' });
  await assert.rejects(() => post('send', { ...body, confirm: 'yes' }), { status: 428 });
  await assert.rejects(() => post('send', { ...body, confirm: true }, null), { status: 403, message: 'not sent: a reply is posted from the pane, by the user' });
  await assert.rejects(() => post('send', { ...body, text: ' ', confirm: true }), { status: 400, message: /need text/ });
  assert.deepStrictEqual(slack.posted, []);
  assert.ok(local().drafts[`C0DEPLOYS/${slack.ROOT}`], 'a refusal keeps the draft');
  const r = await post('send', { ...body, confirm: true });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(slack.posted, [{ channel: 'C0DEPLOYS', thread_ts: slack.ROOT, text: 'a &lt; b &amp; &lt;@U0INES&gt; *done*' }], 'what Slack would read as markup is escaped');
  assert.deepStrictEqual(local().drafts, {});
  const th = await get('thread', THREAD);
  assert.deepStrictEqual([th.messages.length, th.messages[5].ts, th.messages[5].mine, th.draft], [6, r.ts, true, null], 'the thread is read again');
  // A reply's ts still posts to the thread's first message.
  await post('send', { channel: 'C0DEPLOYS', ts: '1900000000.000200', text: 'again', confirm: true });
  assert.strictEqual(slack.posted[1].thread_ts, slack.ROOT);
  // A GET never posts, and no verb does.
  await assert.rejects(() => P.handle('slack', 'GET', 'send', { url: url('?channel=C0DEPLOYS&ts=1&text=x&confirm=true') }), { status: 404 });
  await assert.rejects(() => P.cli({ command: 'slack', verb: 'send', args: ['x'], who: {} }), { status: 400, message: /no such verb/ });
  P.close();
});

test('the inbox: mentions (only real ones), unread direct messages, bookmarks; each a page at a time', async () => {
  const { P, get } = manager();
  const d = await get('inbox');
  assert.deepStrictEqual([d.me, d.team.name, d.mark, d.failed], [{ id: 'U0ROBIN' }, 'acme', 'bookmark', {}]);
  const { mentions, saved, dms } = d.sources;
  assert.deepStrictEqual([mentions.rows.length, mentions.page, mentions.pages, mentions.done], [20, 1, 3, false]);
  assert.deepStrictEqual([mentions.rows[0].channel.label, mentions.rows[0].name, L.plain(mentions.rows[0].text, mentions.rows[0].names)], ['#general', 'Ines Calder', '@Robin Vale standup item 45: review the courier retry budget']);
  assert.deepStrictEqual(saved.rows.map((r) => [r.channel.label, r.name, r.at, r.ts]), [['#infra-oncall', 'Priya', 'p1900000500000001', '1900000500.000001'], ['#deploys', 'Jonas Brandt', 'p1900000000000100', '1900000000.000200']], 'a bookmarked reply opens its thread');
  assert.strictEqual(saved.done, true);
  assert.deepStrictEqual(dms.rows.map((r) => [r.channel.label, r.channel.kind, r.name, r.text, r.unread || 0]), [['@Ines Calder', 'dm', 'Ines Calder', 'Never mind, Jonas has it :+1:', 2], ['@Ines Calder', 'dm', 'Ines Calder', 'Are you around for the rollback?', 0]]);
  assert.deepStrictEqual([dms.done, dms.checked, dms.of], [true, 3, 3]);
  assert.deepStrictEqual(called('search.messages').map((c) => c.params.query).sort(), ['<@U0ROBIN>', 'hasmy::bookmark:', 'is:dm']);
  assert.deepStrictEqual(called('conversations.history').map((c) => [c.params.channel, c.params.oldest]), [['D0INES', '1900002000.000100']], 'only a conversation with something unread is read');
  // The next pages: only the lists that have more are asked.
  const n = slack.calls.length;
  const p2 = await get('inbox', '?mentions=2&saved=0&dms=0');
  assert.deepStrictEqual(Object.keys(p2.sources), ['mentions']);
  assert.deepStrictEqual([p2.sources.mentions.rows.length, p2.sources.mentions.page, p2.sources.mentions.done], [20, 2, false]);
  assert.deepStrictEqual(slack.calls.slice(n).filter((c) => c.method !== 'users.info').map((c) => [c.method, c.params.page]), [['search.messages', '2']]);
  const p3 = (await get('inbox', '?mentions=3&saved=0&dms=0')).sources.mentions;
  assert.deepStrictEqual([p3.rows.length, p3.done], [6, true], '45 mentions in #general and the one in #deploys; the hit that only names the id is left out');
  assert.ok(![...mentions.rows, ...p2.sources.mentions.rows, ...p3.rows].some((r) => /audit log/.test(r.text)));
  // The view's one list: newest first, and the direct messages wait under the mentions still to come.
  const first = L.merge(d.sources);
  assert.deepStrictEqual([first.rows.length, first.held, first.rows[0].why], [20, 4, ['mentions']]);
  const whole = L.merge({ mentions: { rows: [...mentions.rows, ...p2.sources.mentions.rows, ...p3.rows], done: true }, saved, dms });
  assert.deepStrictEqual([whole.rows.length, whole.held], [50, 0], '46 mentions, 2 direct messages, 2 bookmarks');
  assert.deepStrictEqual(whole.rows.slice(-1)[0].why, ['mentions']);
  P.close();
});

test('the inbox: another reaction; one list that fails leaves the others; a refused token is the answer', async () => {
  const { P, get } = manager();
  P.setSettings('slack', { saved: ':eyes:' });
  assert.strictEqual((await get('inbox', '?mentions=0&dms=0')).mark, 'eyes');
  assert.ok(called('search.messages').some((c) => c.params.query === 'hasmy::eyes:'));
  P.setSettings('slack', { saved: 'x y' });
  assert.deepStrictEqual(Object.keys((await get('inbox', '?mentions=0&dms=0&fresh=1')).sources), [], 'a name that is no emoji\'s asks nothing');
  P.setSettings('slack', { saved: null });
  slack.mode.missing = { 'conversations.info': 'im:read' };
  const d = await get('inbox', '?fresh=1');
  assert.deepStrictEqual(Object.keys(d.sources).sort(), ['dms', 'mentions', 'saved']);
  assert.deepStrictEqual(d.sources.dms.rows, [], 'what could not be asked is not shown as unread');
  slack.mode.missing = { 'search.messages': 'search:read' };
  const e = await get('inbox', '?fresh=1&dms=0').catch((x) => x);
  assert.strictEqual(e.status, 403);
  assert.match(e.message, /the token lacks the scope search:read: add it under OAuth & Permissions → User Token Scopes/);
  const part = await get('inbox', '?fresh=1');
  assert.deepStrictEqual([Object.keys(part.sources), Object.keys(part.failed).sort()], [['dms'], ['mentions', 'saved']]);
  slack.mode.invalid = true;
  await assert.rejects(() => get('inbox', '?fresh=1'), { status: 401 });
  P.close();
});

test('search: Slack\'s own, with its operators, newest first or by relevance, a page at a time', async () => {
  const { P, get } = manager();
  const s = await get('search', `?q=${encodeURIComponent('in:#deploys   timeout')}`);
  assert.deepStrictEqual([s.q, s.sort, s.total, s.page, s.pages, s.done], ['in:#deploys timeout', 'new', 2, 1, 1, true]);
  assert.deepStrictEqual(s.rows.map((r) => [r.channel.label, r.name, r.ts, r.at]), [['#deploys', 'Priya', '1900000000.000400', 'p1900000000000100'], ['#deploys', 'Jonas Brandt', '1900000000.000200', 'p1900000000000100']]);
  assert.deepStrictEqual(called('search.messages').map((c) => [c.params.query, c.params.sort, c.params.sort_dir, c.params.count, c.params.page]), [['in:#deploys timeout', 'timestamp', 'desc', '20', '1']]);
  assert.deepStrictEqual([s.rows[0].names, L.plain(s.rows[0].text, s.rows[0].names).slice(0, 27)], [{ users: {}, channels: { C0GEN: 'general' } }, 'See #general and the runbook'.slice(0, 27)], 'a row carries the names its own words need, and no others');
  assert.strictEqual((await get('search', '?q=from:@jonas')).total, 119);
  const many = await get('search', '?q=standup&page=3');
  assert.deepStrictEqual([many.total, many.rows.length, many.page, many.done], [45, 5, 3, true]);
  assert.strictEqual((await get('search', '?q=standup&page=2')).done, false);
  const best = await get('search', '?q=standup&sort=best');
  assert.deepStrictEqual([best.sort, called('search.messages').pop().params.sort], ['best', 'score']);
  assert.match(best.rows[0].text, /standup item 1:/);
  assert.deepStrictEqual((await get('search', '?q=zzz-nothing')).rows, []);
  await assert.rejects(() => get('search', '?q=%20'), { status: 400, message: /need q/ });
  // A direct message found: named by the person.
  assert.deepStrictEqual((await get('search', '?q=lunch')).rows.map((r) => [r.channel.label, r.channel.kind]), [['@Jonas Brandt', 'dm']]);
  P.close();
});

test('rate limit: Slack says "slow down" and nothing is asked again until it may be', async () => {
  const { P, get } = manager();
  slack.mode.limited = { 'conversations.replies': 7 };
  await assert.rejects(() => get('thread', THREAD), { status: 429, message: 'Slack asked to slow down: try again in 7 s' });
  slack.mode.limited = null;
  const n = slack.calls.length;
  await assert.rejects(() => get('search', '?q=standup'), { status: 429, message: /try again in [67] s/ });
  assert.strictEqual(slack.calls.length, n, 'no call went out while waiting');
  P.close();
});

test('follow: a new reply is one notification, with who and what; mine is none; unfollowed, none', async () => {
  const { P, get, post, pushed, local, logged } = manager();
  assert.deepStrictEqual(await post('follow', { channel: 'C0DEPLOYS', ts: slack.ROOT, on: true, space: 'sp1' }), { following: true });
  assert.deepStrictEqual([local().follows[`C0DEPLOYS/${slack.ROOT}`].last, local().follows[`C0DEPLOYS/${slack.ROOT}`].label, local().follows[`C0DEPLOYS/${slack.ROOT}`].space], ['1900000000.000500', '#deploys', 'sp1']);
  assert.strictEqual((await get('thread/state', `?channel=C0DEPLOYS&ts=${slack.ROOT}`)).following, true);
  await sleep(400);
  assert.deepStrictEqual(pushed, [], 'nothing new, nothing said');
  assert.ok(called('conversations.replies').some((c) => c.params.oldest === '1900000000.000500'), 'the poller asks only for what came after');
  slack.say('C0DEPLOYS', slack.ROOT, { user: 'U0INES', text: 'Rolled *back*, <@U0ROBIN> :tada:' });
  await until(() => pushed.length === 1, 'the reply is told');
  assert.deepStrictEqual(pushed[0], { title: 'Slack · #deploys', body: 'Ines Calder: Rolled back, @Robin Vale 🎉', space: 'sp1', url: undefined });
  await sleep(400);
  assert.strictEqual(pushed.length, 1, 'once');
  // The open pane learns of it: the last reply this server has seen moved.
  assert.match((await get('thread/state', `?channel=C0DEPLOYS&ts=${slack.ROOT}`)).latest || '', /^19000060/);
  // Two at once are one notification; my own reply is none.
  slack.say('C0DEPLOYS', slack.ROOT, { user: 'U0JONAS', text: 'thanks' });
  slack.say('C0DEPLOYS', slack.ROOT, { user: 'U0PRIYA', text: 'postmortem at 15:00' });
  await until(() => pushed.length === 2, 'the two replies are told together');
  assert.strictEqual(pushed[1].body, 'Priya: postmortem at 15:00 (+1 more)');
  await post('send', { channel: 'C0DEPLOYS', ts: slack.ROOT, text: 'ok', confirm: true });
  await sleep(400);
  assert.strictEqual(pushed.length, 2);
  // A space that is gone still tells, without it.
  await post('follow', { channel: 'G0INFRA', ts: '1900000500.000001', on: true, space: 'gone' });
  slack.say('G0INFRA', '1900000500.000001', { user: 'U0INES', text: 'done' });
  await until(() => pushed.length === 3, 'told without its space');
  assert.deepStrictEqual(pushed[2], { title: 'Slack · #infra-oncall', body: 'Ines Calder: done', space: undefined, url: undefined });
  // Stop following: no more.
  assert.deepStrictEqual(await post('follow', { channel: 'C0DEPLOYS', ts: slack.ROOT, on: false }), { following: false });
  await post('follow', { channel: 'G0INFRA', ts: '1900000500.000001', on: false });
  slack.say('C0DEPLOYS', slack.ROOT, { user: 'U0INES', text: 'anyone?' });
  await sleep(400);
  assert.strictEqual(pushed.length, 3);
  assert.deepStrictEqual(local().follows, {});
  await assert.rejects(() => post('follow', { channel: 'C0DEPLOYS', ts: '1900000000.000200', on: true }), { status: 400, message: /the thread's first message/ });
  await assert.rejects(() => post('follow', { channel: 'C0DEPLOYS', ts: slack.ROOT }), { status: 400, message: /need on/ });
  assert.ok(!logged.join('\n').match(/Rolled|postmortem|thanks/), 'what Slack said is not logged');
  P.close();
});

test('follow: a rate limit makes the poller wait, and turning the plugin off stops it', async () => {
  const { P, post, pushed } = manager();
  await post('follow', { channel: 'C0DEPLOYS', ts: slack.ROOT, on: true, space: 'sp1' });
  slack.mode.limited = { 'conversations.replies': 600 };
  await until(() => called('conversations.replies').length >= 2, 'the poller asked and was told to wait');
  const n = called('conversations.replies').length;
  slack.mode.limited = null;
  slack.say('C0DEPLOYS', slack.ROOT, { text: 'hello?' });
  await sleep(500);
  assert.strictEqual(called('conversations.replies').length, n, 'it does not ask while Slack said to wait');
  assert.deepStrictEqual(pushed, []);
  P.enable('slack', false);
  const all = slack.calls.length;
  await sleep(400);
  assert.strictEqual(slack.calls.length, all, 'off: nothing runs');
  P.close();
});

test('investigate: the message goes to the agent beside the pane, as a reference with its words and its address', async () => {
  const { P, post, told } = manager();
  const r = await post('investigate', { channel: 'C0DEPLOYS', ts: '1900000000.000200', root: slack.ROOT, terminal: 't7', pane: 'p1', title: '#deploys · Ines Calder' });
  assert.deepStrictEqual(r, { ok: true, agent: { name: 'Claude Code', title: 'Seven' } });
  await until(() => told.length === 1, 'the agent is told');
  assert.deepStrictEqual(told[0][0], { terminal: 't7', plugin: 'slack' });
  assert.strictEqual(told[0][1], `Investigate this Slack message: <pane-ref pane="#deploys · Ines Calder" src="plugin:slack/thread?channel=C0DEPLOYS&amp;ts=p1900000000000100" kind="slack message" label="Slack · #deploys · Jonas Brandt · ${L.stamp('1900000000.000200')}" url="https://acme.slack.com/archives/C0DEPLOYS/p1900000000000200?thread_ts=1900000000.000100&amp;cid=C0DEPLOYS">It was fine yesterday. retries exhausted after 5 attempts ERR queue: timeout after 30000ms at Worker.poll (worker.ts:88)</pane-ref>`);
  // The words before it are the user's to choose.
  P.setSettings('slack', { prompt: 'Investigue esta mensagem do Slack:' });
  await post('investigate', { channel: 'C0DEPLOYS', ts: slack.ROOT, terminal: 't7' });
  await until(() => told.length === 2, 'told again');
  assert.match(told[1][1], /^Investigue esta mensagem do Slack: <pane-ref pane="Slack" .*label="Slack · #deploys · Ines Calder · [^"]+" url="https:\/\/acme\.slack\.com\/archives\/C0DEPLOYS\/p1900000000000100">Deploy of courier v2\.4\.1 is failing on PR 482 \(https:\/\/github\.com\/kestrel-labs\/courier\/pull\/482\) — @Robin Vale can you look\? 👀<\/pane-ref>$/);
  // No conversation on screen: the pane stands for the agent that opened it. Nobody did.
  await assert.rejects(() => post('investigate', { channel: 'C0DEPLOYS', ts: slack.ROOT, pane: 'p9' }), { status: 409, message: 'no agent to tell: open a conversation with an agent in this space first' });
  await assert.rejects(() => post('investigate', { channel: 'C0DEPLOYS', ts: slack.ROOT, terminal: 't8' }), { status: 409, message: 'Eight is showing a dialog or a menu: answer it first' });
  await assert.rejects(() => post('investigate', { channel: 'C0DEPLOYS', ts: '1900000000.000999', root: slack.ROOT, terminal: 't7' }), { status: 404 });
  assert.strictEqual(told.length, 2);
  P.close();
});

test('the verbs: thread, inbox, search open their views; wrong words say how', async () => {
  const { P } = manager();
  const cli = (verb, ...args) => P.cli({ command: 'slack', verb, args, who: {} });
  assert.deepStrictEqual((await cli('thread', 'https://acme.slack.com/archives/C0DEPLOYS/p1900000000000200?thread_ts=1900000000.000100&cid=C0DEPLOYS')).open, { view: 'thread', params: { channel: 'C0DEPLOYS', ts: 'p1900000000000200' }, title: null });
  assert.deepStrictEqual((await cli('inbox')).open, { view: 'inbox', params: {}, title: null });
  assert.deepStrictEqual((await cli('search', 'in:#deploys', 'timeout')).open, { view: 'search', params: { q: 'in:#deploys timeout' }, title: null });
  assert.deepStrictEqual((await cli('search')).open.params, {});
  await assert.rejects(() => cli('thread', 'https://example.com/x'), (e) => e.status === 400 && /aimeros slack thread <permalink>\n.*Copy link/.test(e.message));
  await assert.rejects(() => cli('thread'), { status: 400 });
  await assert.rejects(() => cli('inbox', 'x'), { status: 400 });
  assert.strictEqual(slack.calls.length, 0, 'opening a view asks Slack nothing: the view does');
  P.close();
});

// ---------- on a real server: over HTTP, with the `aimeros` command ----------
test('a real server: the token stays out of every answer, a reply needs a browser, files come through without the token, the verbs work', async (h) => {
  slack.reset();
  const pushes = [];
  const push = http.createServer((req, res) => { req.resume(); req.on('end', () => { pushes.push(req.url); res.writeHead(201); res.end(); }); });
  await new Promise((ok) => push.listen(0, '127.0.0.1', ok));
  const t = await boot({ spaces: [{ name: '🛟 Ops', tabs: 1 }] });
  h.after(async () => { await t.stop(); push.close(); });
  const S = t.spaces[0].id, G = '/api/plugins/slack';
  const patch = (settings) => fetch(`${t.url}/api/plugin/settings`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'slack', settings }) }).then((r) => r.json());
  const cli = (...args) => new Promise((ok) => execFile(process.execPath, [BIN, ...args], { env: { ...t.env, HC_TERMINAL_ID: t.spaces[0].tabs[0].terminal }, cwd: t.folder }, (err, stdout, stderr) => ok({ code: err ? err.code : 0, out: stdout.trim(), err: stderr.trim() })));

  // Off: nothing of it answers, and its verbs are refused. Its setup notes can be read all the same.
  await assert.rejects(() => t.get(`${G}/status`), { status: 404 });
  assert.match((await cli('slack', 'inbox')).err, /not enabled: the user turns it on in Settings → Plugins/);
  assert.match((await t.get('/api/plugin/help?id=slack')).text, /### 1\. Create the app[\s\S]*From a manifest[\s\S]*User OAuth Token/);
  assert.strictEqual((await t.get('/api/plugins')).plugins.find((p) => p.id === 'slack').help, true);
  await assert.rejects(() => t.get('/api/plugin/help?id=github'), { status: 404, message: /no setup notes/ });

  let p = await t.api('/api/plugin/enable', { id: 'slack', on: true });
  assert.deepStrictEqual([p.health.ok, p.health.text], [false, 'No token yet']);
  assert.deepStrictEqual(await t.get(`${G}/status`), { ok: false, reason: 'no-token', error: 'no Slack token yet: paste one in Settings → Plugins → Slack ("How to set this up" says how to get it)' });
  p = await patch({ token: slack.token });
  assert.deepStrictEqual([p.health.ok, p.health.text, p.secrets, p.values.token], [true, 'Connected as Robin Vale in acme', { token: true }, undefined]);

  // The token: in no answer a browser gets.
  const th = await t.get(`${G}/thread?channel=C0DEPLOYS&ts=p1900000000000100`);
  assert.strictEqual(th.messages.length, 5);
  for (const at of ['/api/state', '/api/plugins?health=1', `${G}/status`, `${G}/thread?channel=C0DEPLOYS&ts=p1900000000000100`, `${G}/inbox`, '/api/plugin/help?id=slack']) {
    const text = await (await fetch(t.url + at)).text();
    assert.ok(!text.includes(slack.token) && !text.includes('xoxp-0000'), at);
  }
  assert.deepStrictEqual((await t.get('/api/state')).plugins.find((x) => x.id === 'slack').settings, { links: true, confirm: true, saved: 'bookmark', poll: '2', prompt: 'Investigate this Slack message:' });

  // A picture comes through, as a picture; another kind of file only as a download; neither with the token.
  let r = await fetch(`${t.url}${G}/file?id=F0SHOT&v=thumb`);
  assert.deepStrictEqual([r.status, r.headers.get('content-type'), r.headers.get('content-disposition'), r.headers.get('x-content-type-options'), r.headers.get('content-security-policy')], [200, 'image/png', 'inline', 'nosniff', "default-src 'none'; sandbox"]);
  assert.strictEqual(Buffer.from(await r.arrayBuffer()).subarray(1, 4).toString(), 'PNG');
  r = await fetch(`${t.url}${G}/file?id=F0NOTES&v=full`);
  assert.deepStrictEqual([r.status, r.headers.get('content-type'), r.headers.get('content-disposition')], [200, 'application/octet-stream', 'attachment; filename="notes.txt"'], 'a file of Slack\'s never runs as this site');
  assert.match(await r.text(), /rollback at 14:05/);
  assert.strictEqual((await fetch(`${t.url}${G}/file?id=F0NOTES&v=thumb`)).status, 404, 'a text file has no picture');
  assert.strictEqual((await fetch(`${t.url}${G}/file?id=F0DRIVE&v=full`)).status, 404, 'a file kept outside Slack is not fetched with the token');
  assert.strictEqual((await fetch(`${t.url}${G}/file?id=F0NOPE`)).status, 404);
  assert.strictEqual((await fetch(`${t.url}${G}/file?id=../../etc`)).status, 400);
  assert.ok(slack.calls.filter((c) => c.method === 'file').every((c) => c.auth && ['F0SHOT', 'F0NOTES'].includes(c.params.id)));

  // The agent's verb leaves a draft and opens the pane; it posts nothing.
  const link = 'https://acme.slack.com/archives/C0DEPLOYS/p1900000000000200?thread_ts=1900000000.000100&cid=C0DEPLOYS';
  const d = await cli('slack', 'draft', link, 'Rolling back now.');
  assert.strictEqual(d.code, 0, d.err);
  const [said, pane] = d.out.split('\n');
  assert.match(said, /^Draft left in the pane of the thread in #deploys\. Nothing was posted/);
  const panes = (await t.get('/api/state')).spaces.find((s) => s.id === S).panes;
  assert.deepStrictEqual(panes.map((x) => [x.id, x.url]), [[pane, 'plugin:slack/thread?channel=C0DEPLOYS&ts=p1900000000000100']]);
  assert.strictEqual((await t.get(`${G}/thread/state?channel=C0DEPLOYS&ts=${slack.ROOT}`)).draft.text, 'Rolling back now.');
  assert.deepStrictEqual(slack.posted, []);
  const bad = await cli('slack', 'draft', 'nope', 'x');
  assert.deepStrictEqual([bad.code, /aimeros slack draft <permalink> "<text>"/.test(bad.err)], [1, true]);
  assert.strictEqual((await cli('slack', 'thread', 'https://acme.slack.com/archives/C0DEPLOYS/p1900000000000100')).out, pane, 'the thread\'s own link is the pane that is already there');

  // Posting: not from a script (no Origin, the way `aimeros` and curl ask), not without the confirmation.
  const send = (body, headers = {}) => fetch(`${t.url}${G}/send`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(async (x) => [x.status, (await x.json()).error || 'ok']);
  const reply = { channel: 'C0DEPLOYS', ts: slack.ROOT, text: 'Rolling back now.' };
  assert.deepStrictEqual(await send({ ...reply, confirm: true }), [403, 'not sent: a reply is posted from the pane, by the user']);
  assert.deepStrictEqual(await send(reply, { origin: t.url }), [428, 'not sent: a reply is posted only after the user confirmed it']);
  assert.deepStrictEqual(await send({ ...reply, confirm: true }, { origin: 'https://evil.example' }), [403, 'foreign origin']);
  assert.deepStrictEqual(slack.posted, []);
  assert.deepStrictEqual(await send({ ...reply, confirm: true }, { origin: t.url }), [200, 'ok']);
  assert.deepStrictEqual(slack.posted, [{ channel: 'C0DEPLOYS', thread_ts: slack.ROOT, text: 'Rolling back now.' }]);

  // A followed thread: a new reply reaches the devices (here a made-up push service counts what it got).
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  await t.api('/api/push/subscribe', { subscription: { endpoint: `http://127.0.0.1:${push.address().port}/push/1`, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } }, device: 'phone' });
  await t.api(`${G}/follow`, { channel: 'C0DEPLOYS', ts: slack.ROOT, on: true, space: S });
  slack.say('C0DEPLOYS', slack.ROOT, { user: 'U0INES', text: 'rolled back' });
  await until(() => pushes.length === 1, 'the push went out', 8000);
  await sleep(400);
  assert.deepStrictEqual(pushes, ['/push/1'], 'once');

  // Nothing Slack said, and no token, in the server's log.
  assert.ok(!t.log().includes(slack.token) && !/rolled back|Rolling back|courier/.test(t.log()), t.log());
});
