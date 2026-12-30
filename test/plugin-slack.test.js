// The Slack plugin (plugins/slack): what names a message and a channel, Slack's mrkdwn made HTML, its emoji,
// its formatted text (a draft's Markdown as it is posted and as it is shown; plugin-slack-markdown.test.js has
// the conversion itself), Slack's answers made plain, and its routes (a thread, a channel, reactions), CLI
// verbs, drafts and the files that go with them, followed threads and health against a stand-in for Slack's Web API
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
const { isChannel, isTs, tsOf, pOf, parseLink, parseChannel, permalink } = require('../plugins/slack/lib/ref');
const shape = require('../plugins/slack/lib/shape');
const { toSlack } = require('../plugins/slack/lib/markdown');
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

test('what names a channel: its name, its id, its address in Slack', () => {
  assert.deepStrictEqual([parseChannel('#deploys'), parseChannel('deploys'), parseChannel(' infra-oncall '), parseChannel('#launch_2029.eu')], [{ name: 'deploys' }, { name: 'deploys' }, { name: 'infra-oncall' }, { name: 'launch_2029.eu' }]);
  assert.deepStrictEqual([parseChannel('C0DEPLOYS'), parseChannel('D0INES'), parseChannel('G0MPDM')], [{ id: 'C0DEPLOYS' }, { id: 'D0INES' }, { id: 'G0MPDM' }]);
  assert.deepStrictEqual(parseChannel('https://acme.slack.com/archives/C0DEPLOYS'), { id: 'C0DEPLOYS' });
  assert.deepStrictEqual(parseChannel('acme.slack.com/archives/G0INFRA/'), { id: 'G0INFRA' });
  assert.deepStrictEqual(parseChannel('https://acme.slack.com/archives/C0DEPLOYS/p1900000000000100?thread_ts=1900000000.000100'), { id: 'C0DEPLOYS' }, 'a message\'s address names its channel too');
  assert.deepStrictEqual(parseChannel('https://app.slack.com/client/T0ACME/D0INES/thread/D0INES-1900002000.000200'), { id: 'D0INES' }, 'the address the web app shows');
  for (const bad of ['', null, 'not a channel', 'Deploys', '#', '-x', 'https://acme.slack.com/archives/deploys', 'https://slack.com.evil.example/archives/C0DEPLOYS', 'https://evil.example/archives/C0DEPLOYS', 'https://acme.slack.com/files/U0/F0/x.png', 'x'.repeat(81)]) assert.strictEqual(parseChannel(bad), null, String(bad));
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
  assert.strictEqual(h('<#C0GEN> <#C0X|ops> <!here> <!channel> <!subteam^S1|@oncall>'), '<span class="at ch" data-chan="C0GEN" role="link" tabindex="0">#general</span> <span class="at ch" data-chan="C0X" role="link" tabindex="0">#ops</span> <span class="at">@here</span> <span class="at">@channel</span> <span class="at">@oncall</span>');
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

test('emoji: a common one is its character; the workspace\'s own is a picture by name; another name leads to either; any other stays its name', () => {
  const names = { emoji: { 'acme-ship': 1, shipped: 1, yep: '+1', odd: 'no-such-thing' } };
  const img = (n) => `<img class="emo" src="/api/plugins/slack/emoji?name=${n}" alt=":${n}:" title=":${n}:" loading="lazy">`;
  assert.strictEqual(L.mrkdwn('out :acme-ship: :shipped: :yep: :tada: :odd: :not-ours:', names), `out ${img('acme-ship')} ${img('shipped')} 👍 🎉 :odd: :not-ours:`);
  assert.strictEqual(L.mrkdwn('`:acme-ship:` stays', names), '<code>:acme-ship:</code> stays', 'not inside code');
  assert.strictEqual(L.mrkdwn(':acme-ship:'), ':acme-ship:', 'with no word of the workspace\'s emoji it is text, and no error');
  assert.strictEqual(L.mrkdwn(':acme-ship:', { emoji: { constructor: 1 } }), ':acme-ship:');
  assert.strictEqual(L.plain('out :acme-ship: :yep:', names), 'out :acme-ship: 👍', 'plain words keep the name of a picture');
  assert.strictEqual(L.snippet('a <b> &amp; :acme-ship: :tada:', names), `a &lt;b&gt; &amp; ${img('acme-ship')} 🎉`, 'a row\'s words: escaped, with the picture');
  assert.deepStrictEqual([L.emojiHtml('acme-ship', names), L.emojiHtml('eyes', names), L.emojiHtml('x<y', names)], [img('acme-ship'), '👀', ':x&lt;y:']);
  // The list a reaction is picked from: each common emoji once, and a search by name.
  const common = L.common();
  assert.ok(common.length > 60 && new Set(common.map((c) => c[1])).size === common.length && common.some(([n, c]) => n === '+1' && c === '👍'));
  assert.deepStrictEqual(L.findEmoji('thumb', ['thumbs-acme', 'acme-ship']).map((e) => [e.name, !!e.own]), [['thumbs-acme', true], ['+1', false], ['-1', false]], 'a common emoji is found by any of its names');
  assert.deepStrictEqual(L.findEmoji(':ship', ['acme-ship']).map((e) => e.name), ['ship', 'acme-ship'], 'those that open with the words come first');
  assert.deepStrictEqual(L.findEmoji('zzz', ['acme-ship']), []);
  assert.strictEqual(L.findEmoji('', ['acme-ship']).length, common.length + 1);
});

test('a reaction of the user\'s: put, counted, taken back; one nobody has left is gone', () => {
  const start = [{ name: 'eyes', count: 2, mine: false }, { name: 'tada', count: 1, mine: true }];
  assert.deepStrictEqual(L.react(start, 'eyes', true), [{ name: 'eyes', count: 3, mine: true }, { name: 'tada', count: 1, mine: true }]);
  assert.deepStrictEqual(L.react(start, 'tada', false), [{ name: 'eyes', count: 2, mine: false }]);
  assert.deepStrictEqual(L.react(start, 'acme-ship', true), [...start, { name: 'acme-ship', count: 1, mine: true }]);
  assert.deepStrictEqual(L.react(start, 'tada', true), start, 'already mine');
  assert.deepStrictEqual(L.react(start, 'eyes', false), start, 'not mine to take back');
  assert.deepStrictEqual(L.react(L.react(start, 'eyes', true), 'eyes', false), start, 'and back');
  assert.deepStrictEqual(start, [{ name: 'eyes', count: 2, mine: false }, { name: 'tada', count: 1, mine: true }], 'the list it was given is not changed');
  assert.deepStrictEqual(L.react(null, 'eyes', true), [{ name: 'eyes', count: 1, mine: true }]);
});

test('a channel kept up to date: the newest page replaces what it covers, older messages stay, and a hole is never shown', () => {
  const m = (n, extra = {}) => ({ ts: `${n}.000001`, text: `m${n}`, ...extra });
  const have = [m(1), m(2), m(3), m(4)];
  // Nothing new: the same messages, and what the page says of them (a reaction) is taken.
  let r = L.mergeLatest(have, { messages: [m(3), m(4, { reactions: ['x'] })], more: true }, true);
  assert.deepStrictEqual([r.messages.map((x) => x.ts.split('.')[0]).join(), r.messages[3].reactions, r.more, r.fresh, r.gap], ['1,2,3,4', ['x'], true, [], false]);
  // Two new ones, and one of the page's range that is gone (deleted in Slack).
  r = L.mergeLatest(have, { messages: [m(3), m(5), m(6, { mine: true })], more: true }, false);
  assert.deepStrictEqual([r.messages.map((x) => x.text).join(), r.fresh.map((x) => x.text).join(), r.more], ['m1,m2,m3,m5,m6', 'm5,m6', false], 'what is older keeps what the pane knew of "more"');
  // More arrived than a page holds: the page alone, and the rest can be loaded.
  r = L.mergeLatest(have, { messages: [m(50), m(51)], more: true }, false);
  assert.deepStrictEqual([r.messages.map((x) => x.text).join(), r.more, r.gap], ['m50,m51', true, true]);
  // The whole channel fits the page: nothing older to keep, nothing more.
  r = L.mergeLatest(have, { messages: [m(1), m(2), m(3), m(4), m(5)], more: false }, true);
  assert.deepStrictEqual([r.messages.length, r.more, r.fresh.length], [5, false, 1]);
  // The first page: nothing is "new" to someone who had nothing.
  r = L.mergeLatest([], { messages: [m(1), m(2)], more: true }, false);
  assert.deepStrictEqual([r.messages.length, r.more, r.fresh], [2, true, []]);
  assert.deepStrictEqual(L.mergeLatest(have, { messages: [], more: false }, true), { messages: [], more: false, fresh: [], gap: false }, 'an empty channel');
  // The line between two days.
  const at = (y, mo, d, h) => new Date(y, mo, d, h).getTime() / 1000, now = new Date(2031, 2, 2, 15).getTime();
  assert.deepStrictEqual([L.day(at(2031, 2, 2, 1), now), L.day(at(2031, 2, 1, 23), now), L.day(at(2031, 0, 9, 9), now), L.day(at(2030, 11, 31, 9), now), L.day('x', now)], ['Today', 'Yesterday', 'Jan 9', 'Dec 31, 2030', '']);
  assert.deepStrictEqual([L.sameDay(at(2031, 2, 2, 1), at(2031, 2, 2, 23)), L.sameDay(at(2031, 2, 1, 23), at(2031, 2, 2, 0))], [true, false]);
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

// ---------- Slack's formatted text: a rich_text block made HTML ----------
test('rich text: a list is a list, a sub-list is set further in, a numbered one goes on; a quote, code, links, emoji, mentions', () => {
  const h = (md, names = NAMES) => L.rich(toSlack(md).blocks, names);
  assert.strictEqual(h('🏡 EOD\n\n* devbot: **done**\n  * the [guides](https://x.example/g) were long\n  * `two`\n* reviews'),
    '<div class="rs">🏡 EOD<br><br></div><ul class="rl in0"><li>devbot: <b>done</b></li></ul>'
    + '<ul class="rl in1"><li>the <a href="https://x.example/g" target="_blank" rel="noopener">guides</a> were long</li><li><code>two</code></li></ul><ul class="rl in0"><li>reviews</li></ul>');
  assert.strictEqual(h('1. a\n   - x\n2. b\n   1. deep'), '<ol class="rl in0"><li>a</li></ol><ul class="rl in1"><li>x</li></ul><ol class="rl in0" start="2"><li>b</li></ol><ol class="rl in1"><li>deep</li></ol>');
  assert.strictEqual(h('> said _so_\n> twice\n```\na < b\n```\n~~no~~ ***yes***'), '<blockquote>said <i>so</i><br>twice</blockquote><pre><code>a &lt; b</code></pre><div class="rs"><s>no</s> <i><b>yes</b></i></div>');
  // A pull request is the same chip as in a message's text; an emoji is its character, or the workspace's picture.
  assert.match(h('**x** [PR 482](https://github.com/kestrel-labs/courier/pull/482) :tada: :lenny: :nope:', { emoji: { lenny: 1 } }), /<a class="chip gh" data-gh="pr" href="https:\/\/github\.com\/kestrel-labs\/courier\/pull\/482"[^>]*>.*<span>PR 482<\/span><\/a> 🎉 <img class="emo" src="\/api\/plugins\/slack\/emoji\?name=lenny"[^>]*> :nope:<\/div>$/);
  // What Slack sends of its own: people, channels, a broadcast, a group, a date, an emoji with its character.
  const theirs = [{ type: 'rich_text', elements: [{ type: 'rich_text_list', style: 'bullet', indent: 0, border: 0, elements: [{ type: 'rich_text_section', elements: [
    { type: 'user', user_id: 'U0ROBIN' }, { type: 'text', text: ' in ' }, { type: 'channel', channel_id: 'C0GEN' }, { type: 'text', text: ' ' }, { type: 'broadcast', range: 'here' }, { type: 'usergroup', usergroup_id: 'S0OPS' },
    { type: 'emoji', name: 'house_with_garden', unicode: '1f3e1' }, { type: 'date', timestamp: 1900000000, format: '{date}', fallback: 'Mar 17' }, { type: 'link', url: 'https://x.example/' }] }] }] }];
  assert.strictEqual(L.rich(theirs, NAMES), '<ul class="rl in0"><li><span class="at" data-user="U0ROBIN">@Robin Vale</span> in <span class="at ch" data-chan="C0GEN" role="link" tabindex="0">#general</span> <span class="at">@here</span><span class="at">@group</span>🏡Mar 17<a href="https://x.example/" target="_blank" rel="noopener">x.example</a></li></ul>');
  // Nothing in a block runs as HTML, and an address that is not one is no link.
  assert.strictEqual(h('**<img src=x onerror=alert(1)>** [<b>x</b>](https://x.example/"onmouseover="alert(1))'), '<div class="rs"><b>&lt;img src=x onerror=alert(1)&gt;</b> <a href="https://x.example/&quot;onmouseover=&quot;alert(1)" target="_blank" rel="noopener">&lt;b&gt;x&lt;/b&gt;</a></div>');
  const sec = (...elements) => [{ type: 'rich_text', elements: [{ type: 'rich_text_section', elements }] }];
  // What is not known here is not guessed at: the caller shows the message's text.
  for (const bad of [null, [], 'x', [{ type: 'section', text: { type: 'mrkdwn', text: 'x' } }], sec({ type: 'link', url: 'javascript:alert(1)', text: 'x' }), sec({ type: 'canvas', id: 'F1' }), sec({ type: 'text' }), sec({ type: 'broadcast', range: 'nobody' }),
    [{ type: 'rich_text', elements: [{ type: 'rich_text_table' }] }], [{ type: 'rich_text', elements: [{ type: 'rich_text_list', style: 'bullet', elements: [{ type: 'text', text: 'x' }] }] }]]) assert.strictEqual(L.rich(bad, NAMES), null, JSON.stringify(bad));
  assert.strictEqual(L.body({ text: '*as text*', rich: sec({ type: 'canvas' }) }, NAMES), '<b>as text</b>');
  assert.strictEqual(L.body({ text: '*as text*' }, NAMES), '<b>as text</b>');
  assert.strictEqual(L.body({ text: '• a', rich: toSlack('- a').blocks }, NAMES), '<ul class="rl in0"><li>a</li></ul>');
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
  // A person who wrote through an app (their own token): Slack names both, and the person is who wrote it.
  const through = shape.message({ ts: '1.000003', user: 'U0ROBIN', bot_id: 'B0PANE', app_id: 'A0PANE', bot_profile: { name: 'acme-pane', icons: { image_72: 'https://avatars.example/pane.png' } }, text: 'On it.' }, 'U0ROBIN').view;
  assert.deepStrictEqual([through.user, through.bot, through.icon], ['U0ROBIN', null, null], 'not the app');
  assert.strictEqual(shape.message({ ts: '1.000004', bot_id: 'B1', bot_profile: { name: 'acme-pane' }, text: 'x' }, 'U0ROBIN').view.bot, 'acme-pane', 'with no user it is the app\'s own');
  assert.deepStrictEqual(b.attachments, [{ title: 'Rollback started', text: 'courier → v2.4.0', link: 'https://deploy.example/1', by: 'Deploys' }, { title: 'x', text: '', link: null, by: '' }]);
  assert.deepStrictEqual(shape.named('<@U0ROBIN> <@U0X|pat> <#C0GEN> <#C0X|ops> <@U0ROBIN>'), { users: ['U0ROBIN', 'U0X'], channels: ['C0GEN'] });
  // A message with a list keeps its blocks (its text cannot say a sub-list); any other is its text, as before.
  const listed = toSlack('- a\n  - b').blocks, said = toSlack('**a** [b](https://x.example)').blocks;
  assert.deepStrictEqual(shape.message({ ts: '1.000005', user: 'U0INES', text: '• a\n    ◦ b', blocks: [{ ...listed[0], block_id: 'x1' }] }, 'U0ROBIN').view.rich, listed);
  for (const blocks of [undefined, [], said, [...listed, { type: 'section', text: { type: 'mrkdwn', text: 'x' } }], [{ type: 'rich_text' }], 'x']) assert.ok(!('rich' in shape.message({ ts: '1.000006', user: 'U0INES', text: 'x', blocks }, 'U0ROBIN').view), JSON.stringify(blocks));
  assert.deepStrictEqual(shape.namedIn([{ type: 'rich_text', elements: [{ type: 'rich_text_list', elements: [{ type: 'rich_text_section', elements: [{ type: 'user', user_id: 'U0INES' }, { type: 'channel', channel_id: 'C0GEN' }, { type: 'user', user_id: 'U0INES' }, { type: 'text', text: '<@U0X>' }] }] }] }]), { users: ['U0INES'], channels: ['C0GEN'] });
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
// `state`: a folder that is already there (what an earlier run of the server left).
function manager({ token = true, state = null } = {}) {
  for (const old of managers.splice(0)) old.close();   // a test that failed left its poller running
  slack.reset();
  if (!state) { state = fs.mkdtempSync(path.join(os.tmpdir(), 'am-slack-')); made.push(state); }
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
  // The files this machine keeps for drafts: their names in ctx.dataDir/files.
  const kept = () => { try { return fs.readdirSync(path.join(state, 'plugins', 'slack', 'files')).sort(); } catch { return []; } };
  return { P, get, post, pushed, told, logged, state, local, kept };
}
// A file handed over the way a pane does it: in pieces, each in base64, the first answered with what names the rest.
async function attach(post, where, name, bytes, part = 700 * 1024) {
  let r = null;
  for (let at = 0; at < bytes.length; at += part) r = await post('attach', { ...where, name, size: bytes.length, at, data: bytes.subarray(at, at + part).toString('base64'), ...(r ? { up: r.up } : {}) });
  return r;
}
// Made-up files: a picture of `n` bytes (the stand-in's pixel, then filler), a page, and words.
const png = (n = fake.PNG.length) => Buffer.concat([fake.PNG, Buffer.alloc(n - fake.PNG.length, 7)]);
const PDF = Buffer.from('%PDF-1.4\n% a made-up page\n%%EOF\n'), TXT = Buffer.from('rollback at 14:05\n');
const called = (method) => slack.calls.filter((c) => c.method === method);
const THREAD = `?channel=C0DEPLOYS&ts=p1900000000000100`;

test('the manifest holds: settings, views, the link it takes, its verbs, its setup notes', () => {
  const dir = path.join(ROOT, 'plugins', 'slack');
  const { manifest: m, errors } = plugins.validate(JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8')), dir);
  assert.deepStrictEqual(errors, []);
  assert.strictEqual(m.settings.token.secret, true);
  assert.strictEqual(m.help, 'SETUP.md');
  assert.deepStrictEqual(Object.keys(m.views), ['thread', 'channel', 'inbox', 'search']);
  assert.deepStrictEqual(Object.keys(m.cli.verbs), ['thread', 'channel', 'draft', 'inbox', 'search'], 'no verb sends, and none reacts');
  const hit = (u) => plugins.matchLink([{ id: 'slack', links: m.links.map((l) => ({ ...plugins.linkPattern(l.match, {}), view: l.view, params: l.params })) }], u);
  assert.deepStrictEqual(hit('https://acme.slack.com/archives/C0DEPLOYS/p1900000000000200?thread_ts=1900000000.000100&cid=C0DEPLOYS'), { id: 'slack', view: 'thread', params: { channel: 'C0DEPLOYS', ts: 'p1900000000000200' } });
  assert.ok(hit('https://acme.enterprise.slack.com/archives/G0INFRA/p1900000500000001'));
  // A channel's own address (no message in it) is the channel's view; so is the one the web app shows.
  assert.deepStrictEqual(hit('https://acme.slack.com/archives/C0DEPLOYS'), { id: 'slack', view: 'channel', params: { channel: 'C0DEPLOYS' } });
  assert.deepStrictEqual(hit('https://acme.slack.com/archives/D0INES/'), { id: 'slack', view: 'channel', params: { channel: 'D0INES' } });
  assert.deepStrictEqual(hit('https://app.slack.com/client/T0ACME/C0DEPLOYS'), { id: 'slack', view: 'channel', params: { channel: 'C0DEPLOYS' } });
  assert.deepStrictEqual(hit('https://app.slack.com/client/T0ACME/G0INFRA/thread/G0INFRA-1900000500.000001'), { id: 'slack', view: 'channel', params: { channel: 'G0INFRA' } });
  for (const no of ['https://slack.com/archives/C0DEPLOYS/p1900000000000100', 'https://acme.slack.com/archives/x-files', 'https://acme.slack.com/archives/C0DEPLOYS/1900000000', 'https://app.slack.com/client/T0ACME', 'https://app.slack.com/client/T0ACME/browse-channels', 'https://acme.slack.com.evil.example/archives/C0DEPLOYS/p1900000000000100', 'https://acme.slack.com/files/U0/F0/x.png']) assert.strictEqual(hit(no), null, no);
  // The setup notes carry a manifest with exactly the scopes the plugin uses.
  const setup = fs.readFileSync(path.join(dir, 'SETUP.md'), 'utf8'), scopes = [...setup.matchAll(/^ {6}- ([a-z:]+)$/gm)].map((x) => x[1]);
  assert.deepStrictEqual(scopes, ['channels:history', 'groups:history', 'im:history', 'mpim:history', 'channels:read', 'groups:read', 'im:read', 'mpim:read', 'users:read', 'search:read', 'files:read', 'emoji:read', 'reactions:write', 'chat:write', 'files:write', 'usergroups:read']);
  for (const sc of scopes) assert.ok(setup.includes(`\`${sc}\``), `${sc} is in the table of what each scope is for`);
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
  slack.mode.scopes = ['identify', 'channels:history', 'groups:history', 'im:history', 'mpim:history', 'channels:read', 'groups:read', 'im:read', 'mpim:read', 'users:read', 'files:read', 'emoji:read', 'reactions:write', 'files:write', 'usergroups:read'];
  h = await P.health('slack');
  assert.strictEqual(h.ok, false);
  assert.strictEqual(h.title, 'The token lacks the scopes search:read, chat:write');
  assert.match(h.detail, /^Connected as Robin Vale in acme\. .*User Token Scopes, reinstall/);
  // A token made before the plugin showed the workspace's emoji and took reactions: it says which to add.
  slack.mode.scopes = ['identify', 'channels:history', 'groups:history', 'im:history', 'mpim:history', 'channels:read', 'groups:read', 'im:read', 'mpim:read', 'users:read', 'search:read', 'files:read', 'chat:write', 'files:write', 'usergroups:read'];
  h = await P.health('slack');
  assert.deepStrictEqual([h.ok, h.text, h.title], [false, 'Connected as Robin Vale in acme, but the token lacks 2 scopes', 'The token lacks the scopes emoji:read, reactions:write']);
  slack.mode.scopes = ['identify', 'channels:history', 'groups:history', 'im:history', 'mpim:history', 'channels:read', 'groups:read', 'im:read', 'mpim:read', 'users:read', 'search:read', 'files:read', 'reactions:write', 'chat:write', 'files:write', 'usergroups:read'];
  h = await P.health('slack');
  assert.deepStrictEqual([h.text, h.title], ['Connected as Robin Vale in acme, but the token lacks a scope', 'The token lacks the scope emoji:read']);
  // A token made before a draft could carry a file.
  slack.mode.scopes = fake.SCOPES.filter((x) => x !== 'files:write');
  h = await P.health('slack');
  assert.deepStrictEqual([h.ok, h.title], [false, 'The token lacks the scope files:write']);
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
  for (const [args, re] of [[[], /aimeros slack draft <permalink \| channel> "<text>"/], [['not a link', 'x'], /aimeros slack draft/], [[reply], /the text is the reply to propose/], [[reply, 'x'.repeat(12001)], /over 12000 characters/]]) {
    await assert.rejects(() => P.cli({ command: 'slack', verb: 'draft', args, who: {} }), (e) => e.status === 400 && re.test(e.message));
  }
  await assert.rejects(() => P.cli({ command: 'slack', verb: 'draft', args: ['C0DEPLOYS/p1900000999000001', 'x'], who: {} }), { status: 404 });
  assert.deepStrictEqual(slack.posted, []);
  P.close();
});

test('send: only with the user\'s confirmation, only from a browser, in the thread, as typed; then the draft is gone', async () => {
  const { P, get, post, local } = manager();
  const body = { channel: 'C0DEPLOYS', ts: slack.ROOT, text: 'a < b & <@U0GHOST> <!channel> done, see https://x.example :tada:' };
  await post('draft', body);
  await assert.rejects(() => post('send', body), { status: 428, message: 'not sent: a reply is posted only after the user confirmed it' });
  await assert.rejects(() => post('send', { ...body, confirm: 'yes' }), { status: 428 });
  await assert.rejects(() => post('send', { ...body, confirm: true }, null), { status: 403, message: 'not sent: a reply is posted from the pane, by the user' });
  await assert.rejects(() => post('send', { ...body, text: ' ', confirm: true }), { status: 400, message: /need text/ });
  assert.deepStrictEqual(slack.posted, []);
  assert.ok(local().drafts[`C0DEPLOYS/${slack.ROOT}`], 'a refusal keeps the draft');
  const r = await post('send', { ...body, confirm: true });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(slack.posted, [{ channel: 'C0DEPLOYS', thread_ts: slack.ROOT, text: 'a &lt; b &amp; &lt;@U0GHOST&gt; &lt;!channel&gt; done, see https://x.example :tada:' }], 'words with no formatting go as they were typed, with no blocks, and what Slack would read as markup is escaped');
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

test('a draft names a person: @name and <@U…> become a mention, the pane and the verb are told who; a name of two, of nobody, and @channel stay text', async () => {
  const { P, post } = manager();
  const text = 'Hi @Ines Calder and @priya, cc <@U0JONAS>: @Robin? @R @zed @channel @here mail a@ines.example';
  const pv = await post('preview', { text }, null);
  assert.deepStrictEqual(pv.pings, ['Ines Calder', 'Priya', 'Jonas Brandt', 'Robin Vale']);
  assert.deepStrictEqual(pv.names.users, { U0INES: 'Ines Calder', U0PRIYA: 'Priya', U0JONAS: 'Jonas Brandt', U0ROBIN: 'Robin Vale' });
  assert.deepStrictEqual(pv.notes, [{ text: '@R', why: 'unknown' }, { text: '@zed', why: 'unknown' }, { text: '@channel', why: 'whole' }, { text: '@here', why: 'whole' }]);
  assert.deepStrictEqual(pv.blocks[0].elements[0].elements.filter((e) => e.type !== 'text'), ['U0INES', 'U0PRIYA', 'U0JONAS', 'U0ROBIN'].map((user_id) => ({ type: 'user', user_id })));
  assert.match(L.rich(pv.blocks, pv.names), /<span class="at" data-user="U0INES">@Ines Calder<\/span> and <span class="at" data-user="U0PRIYA">@Priya<\/span>/);
  // The agent is told the same when it leaves the draft.
  const r = await P.cli({ command: 'slack', verb: 'draft', args: [`C0DEPLOYS/p${slack.ROOT.replace('.', '')}`, text], who: { terminal: 't7' } });
  assert.match(r.out.join('\n'), /It names @Ines Calder, @Priya, @Jonas Brandt, @Robin Vale: they are notified when the user sends it\.\n@R stays text and notifies no one: nobody in the workspace has this name\.\n@zed stays text[^\n]*\n@channel stays text and notifies no one: a draft does not notify a whole channel\./);
  assert.deepStrictEqual(slack.posted, [], 'a draft and a preview post nothing');
  // Sent by the user: the mentions are Slack's own, and @channel is characters.
  await post('send', { channel: 'C0DEPLOYS', ts: slack.ROOT, text, confirm: true });
  assert.strictEqual(slack.posted[0].text, 'Hi <@U0INES> and <@U0PRIYA>, cc <@U0JONAS>: <@U0ROBIN>? @R @zed @channel @here mail a@ines.example');
  assert.doesNotMatch(slack.posted[0].blocks ? JSON.stringify(slack.posted[0].blocks) : '', /"type":"(broadcast|usergroup)"/);
  // Words with no @ never ask Slack for its people.
  const before = called('users.list').length;
  await post('preview', { text: '**bold** and mail a@b.example' }, null);
  assert.deepStrictEqual([before, called('users.list').length], [1, 1], 'the list is asked once and kept');
  P.close();
});

test('the people an @ may be: by the start of a name or of a word of it, and what is written names that one alone', async () => {
  const { P, get, post } = manager();
  const of = async (q) => (await get('people', `?q=${encodeURIComponent(q)}`)).people.map((p) => [p.id, p.name, p.insert]);
  assert.deepStrictEqual(await of('noo'), [['U0NOOR', 'Noor', '@Noor Haddad'], ['U0NOORF', 'Noor - Field', '@Noor - Field']], 'a name two answer to is written whole');
  assert.deepStrictEqual(await of('PRI'), [['U0PRIYA', 'Priya', '@Priya']]);
  assert.deepStrictEqual(await of('cald'), [['U0INES', 'Ines Calder', '@Ines Calder']], 'a word of the name');
  assert.deepStrictEqual(await of('zzz'), []);
  assert.strictEqual((await of('')).length, 7, 'with no letters yet, the first of them: six people and a group');
  for (const [id, , insert] of [...await of('noo'), ...await of('i')]) assert.deepStrictEqual(Object.keys((await post('preview', { text: `${insert} look` }, null)).names?.users || {}), [id], `${insert} names ${id}`);
  const one = (await get('people', '?q=ines')).people[0];
  assert.deepStrictEqual(Object.keys(one).sort(), ['also', 'avatar', 'id', 'insert', 'name']);
  P.close();
});

test('a group of people is named as a person is: a mention of the group, said as one, listed under @; without the scope it stays text', async () => {
  const { P, get, post } = manager();
  const pv = await post('preview', { text: 'ping @courier-team and @Priya, not @launch-crew' }, null);
  const els = pv.blocks[0].elements[0].elements;
  assert.deepStrictEqual(els.filter((e) => e.type !== 'text'), [{ type: 'usergroup', usergroup_id: 'S0COURIER' }, { type: 'user', user_id: 'U0PRIYA' }]);
  assert.deepStrictEqual(pv.names, { users: { U0PRIYA: 'Priya' }, groups: { S0COURIER: 'courier-team' } });
  assert.deepStrictEqual(pv.pings, ['Priya', 'courier-team (a group of 3)']);
  assert.deepStrictEqual(pv.notes, [{ text: '@launch-crew', why: 'unknown' }], 'a group that was deleted is nobody');
  assert.deepStrictEqual((await get('people', '?q=cour')).people, [{ id: 'S0COURIER', name: 'courier-team', also: 'Courier team · 3 people', avatar: null, group: true, insert: '@courier-team' }]);
  await post('send', { channel: 'C0DEPLOYS', ts: slack.ROOT, text: 'hey @courier-team', confirm: true });
  const sent = slack.posted[slack.posted.length - 1];
  assert.strictEqual(sent.text, 'hey <!subteam^S0COURIER>');
  assert.deepStrictEqual(sent.blocks[0].elements[0].elements[1], { type: 'usergroup', usergroup_id: 'S0COURIER' });
  P.close();
  try {
    const { P: Q, get: g2, post: p2 } = manager();
    slack.mode.scopes = fake.SCOPES.filter((x) => x !== 'usergroups:read');
    const no = await p2('preview', { text: 'ping @courier-team and @Priya' }, null);
    assert.deepStrictEqual([no.pings, no.notes], [['Priya'], [{ text: '@courier-team', why: 'unknown' }]]);
    assert.deepStrictEqual((await g2('people', '?q=cour')).people, []);
    assert.ok((await g2('status')).missing.includes('usergroups:read'));
    Q.close();
  } finally { slack.mode.scopes = null; }
});

test('formatting: a draft in Markdown is posted as Slack\'s own formatted text, and the pane is told how it will look', async () => {
  const { P, get, post, local } = manager();
  const md = '🏡 EOD\n\n* devbot: **done** <@U0GHOST> <!channel>\n  * the [reviewer guides](https://github.com/acme/x/blob/main/guide.md) were long ([example](https://example.com/s/abc))\n  * tested on a < b :acme-ship:\n* 👀 code reviews';
  const want = toSlack(md);
  // The agent's draft is kept as it was written: its lines, the spaces that make a sub-list.
  await P.cli({ command: 'slack', verb: 'draft', args: [`C0DEPLOYS/p${slack.ROOT.replace('.', '')}`, `${md.replace(/\n/g, '\r\n')}\n`], who: { terminal: 't7' } });
  assert.strictEqual((await get('thread/state', `?channel=C0DEPLOYS&ts=${slack.ROOT}`)).draft.text, md);
  // How it will look: the blocks a post would carry, and which emoji are the workspace's. Slack is not told.
  const pv = await post('preview', { text: `\n${md}\n\n` }, null);
  assert.deepStrictEqual(pv, { rich: true, blocks: want.blocks, names: { users: {}, emoji: { 'acme-ship': 1 } }, pings: [], notes: [{ text: '<@U0GHOST>', why: 'unknown' }] });
  assert.deepStrictEqual(pv.blocks[0].elements.map((e) => [e.type, e.indent]), [['rich_text_section', undefined], ['rich_text_list', 0], ['rich_text_list', 1], ['rich_text_list', 0]]);
  const none = { rich: false, pings: [], notes: [] };
  assert.deepStrictEqual([await post('preview', { text: 'no formatting, https://x.example :tada:' }), await post('preview', { text: '' }), await post('preview', {})], [none, none, none]);
  await assert.rejects(() => post('preview', { text: 'x'.repeat(12001) }), { status: 400, message: /over 12000 characters/ });
  assert.deepStrictEqual([slack.posted, called('chat.postMessage').length, local().drafts[`C0DEPLOYS/${slack.ROOT}`].by], [[], 0, 'agent'], 'a preview posts nothing and keeps nothing');
  // The reply: blocks (the stand-in refuses a shape Slack's reference does not have), and the same in mrkdwn.
  const r = await post('send', { channel: 'C0DEPLOYS', ts: slack.ROOT, text: md, confirm: true });
  assert.deepStrictEqual(slack.posted, [{ channel: 'C0DEPLOYS', thread_ts: slack.ROOT, text: want.text, blocks: want.blocks }]);
  assert.strictEqual(slack.posted[0].text, '🏡 EOD\n\n• devbot: *done* &lt;@U0GHOST&gt; &lt;!channel&gt;\n    ◦ the <https://github.com/acme/x/blob/main/guide.md|reviewer guides> were long (<https://example.com/s/abc|example>)\n    ◦ tested on a &lt; b :acme-ship:\n• 👀 code reviews');
  assert.strictEqual(typeof called('chat.postMessage')[0].params.blocks, 'string', 'as JSON, in the form Slack takes');
  assert.doesNotMatch(called('chat.postMessage')[0].params.blocks, /"type":"(user|broadcast|channel|usergroup)"/, 'nobody is named by a draft');
  // Read again, the message comes with its list: the pane draws it as one.
  const th = await get('thread', THREAD), last = th.messages[th.messages.length - 1];
  assert.deepStrictEqual([last.ts, last.mine, last.rich, th.names.emoji], [r.ts, true, want.blocks, { 'acme-ship': 1 }]);
  assert.match(L.body(last, th.names), /^<div class="rs">🏡 EOD<br><br><\/div><ul class="rl in0"><li>devbot: <b>done<\/b> &lt;@U0GHOST&gt; &lt;!channel&gt;<\/li><\/ul><ul class="rl in1"><li>the <a href=/);
  // A message to the channel, the same; one whose only formatting is bold has no list, so its text says it all.
  await post('channel/send', { channel: 'C0DEPLOYS', text: '**Shipping** v2.4.3 at _noon_.\n> a < b', confirm: true });
  assert.deepStrictEqual(slack.posted[1], { channel: 'C0DEPLOYS', text: '*Shipping* v2.4.3 at _noon_.\n&gt; a &lt; b', blocks: toSlack('**Shipping** v2.4.3 at _noon_.\n> a < b').blocks });
  const c = await get('channel', DEPLOYS), mine = c.messages[c.messages.length - 1];
  assert.deepStrictEqual(['rich' in mine, L.body(mine, c.names)], [false, '<b>Shipping</b> v2.4.3 at <i>noon</i>.<blockquote>a &lt; b</blockquote>']);
  // Blocks Slack does not take: said, nothing posted, and the draft stays.
  await post('draft', { channel: 'C0DEPLOYS', ts: slack.ROOT, text: '**kept**' });
  assert.match(fake.badBlocks(JSON.stringify([{ type: 'rich_text', elements: [{ type: 'rich_text_list', style: 'dashes', elements: [{ type: 'rich_text_section', elements: [{ type: 'text', text: 'x' }] }] }] }])), /rich_text_list: bad style/);
  assert.match(fake.badBlocks(JSON.stringify([{ type: 'rich_text', elements: [{ type: 'rich_text_section', elements: [{ type: 'text', text: 'x', mrkdwn: true }] }] }])), /unknown field mrkdwn/);
  assert.match(fake.badBlocks(JSON.stringify([{ type: 'rich_text', elements: [{ type: 'rich_text_preformatted', elements: [{ type: 'emoji', name: 'tada' }] }] }])), /not an element here: emoji/);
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

// ---------- a channel ----------
const DEPLOYS = '?channel=C0DEPLOYS';
test('a channel: its own messages oldest first, who wrote each, how many replies, its topic; replies stay in their threads', async () => {
  const { P, get } = manager();
  const c = await get('channel', DEPLOYS);
  assert.deepStrictEqual(c.channel, { id: 'C0DEPLOYS', kind: 'channel', name: 'deploys', label: '#deploys', topic: 'Deploys and rollbacks :acme-ship: Runbook: <https://runbooks.example/courier>', member: true, archived: false });
  assert.deepStrictEqual([c.team, c.me, c.permalink, c.more, c.draft], [{ name: 'acme', url: 'https://acme.slack.com' }, { id: 'U0ROBIN', name: 'Robin Vale' }, 'https://acme.slack.com/archives/C0DEPLOYS', false, null]);
  assert.deepStrictEqual(c.messages.map((m) => [m.ts, m.name, m.replies, m.lastReply, m.thread]), [
    [slack.ROOT, 'Ines Calder', 4, '1900000000.000500', null], [slack.LONG, 'Jonas Brandt', 230, slack.ts(1230, 1), null],
    [slack.ts(1500, 1), 'Robin Vale', 0, null, null], [slack.ts(1600, 1), 'deploy-bot', 0, null, null], [slack.ts(1700, 1), 'Priya', 0, null, null]], 'five messages, not the 234 replies');
  assert.deepStrictEqual(c.messages.map((m) => m.permalink)[0], 'https://acme.slack.com/archives/C0DEPLOYS/p1900000000000100');
  assert.strictEqual(c.messages[4].subtype, 'channel_join');
  assert.strictEqual(c.messages[0].files[0].id, 'F0SHOT', 'files by id, as in a thread');
  assert.ok(!JSON.stringify(c).includes(`${slack.base}/files/`) && !JSON.stringify(c).includes(slack.token));
  assert.deepStrictEqual(c.names.users, { U0ROBIN: 'Robin Vale', U0INES: 'Ines Calder', U0JONAS: 'Jonas Brandt', U0PRIYA: 'Priya' });
  assert.deepStrictEqual(called('conversations.history').map((x) => [x.params.channel, x.params.limit, x.params.latest || '', x.params.oldest || '']), [['C0DEPLOYS', '40', '', '']]);
  assert.strictEqual(called('conversations.replies').length + called('search.messages').length, 0, 'no thread is read, and search is not asked');
  // Asked again at once (a phone and a desk): Slack is not. ↻ asks.
  await get('channel', DEPLOYS);
  assert.strictEqual(called('conversations.history').length, 1);
  await get('channel', `${DEPLOYS}&fresh=1`);
  assert.strictEqual(called('conversations.history').length, 2);
  assert.strictEqual(called('conversations.info').filter((x) => x.params.channel === 'C0DEPLOYS').length, 1, 'what the channel is called is kept');
  P.close();
});

test('a channel: who wrote through an app is the person; an app\'s own message is the app; the workspace\'s emoji by name', async () => {
  const { P, get } = manager();
  const c = await get('channel', DEPLOYS), [, , mine, bot] = c.messages;
  assert.deepStrictEqual([mine.name, mine.app, mine.mine, /\/avatars\/robin_72\.png$/.test(mine.avatar)], ['Robin Vale', false, true, true], 'not "acme-pane APP": the token\'s user wrote it');
  assert.deepStrictEqual([bot.name, bot.app, bot.mine, bot.user], ['deploy-bot', true, false, null]);
  // The same in the thread of that message, and in a row of search.
  const th = await get('thread', `?channel=C0DEPLOYS&ts=${slack.ts(1500, 1)}`);
  assert.deepStrictEqual([th.messages[0].name, th.messages[0].app], ['Robin Vale', false]);
  const row = (await get('search', '?q=v2.4.2')).rows[0];
  assert.deepStrictEqual([row.name, row.names.emoji], ['Robin Vale', { 'acme-ship': 1, shipped: 1, yep: '+1' }]);
  // A picture of the workspace's (and another name for it), another name for a common emoji; what is no emoji is left.
  assert.deepStrictEqual(c.names.emoji, { 'acme-ship': 1, shipped: 1, yep: '+1' });
  assert.deepStrictEqual(th.names.emoji, { 'acme-ship': 1, shipped: 1, yep: '+1' });
  assert.deepStrictEqual(mine.reactions, [{ name: 'acme-ship', count: 2, mine: false }, { name: 'tada', count: 1, mine: true }]);
  assert.match(L.mrkdwn(mine.text, c.names), /^v2\.4\.2 is out <img class="emo" src="\/api\/plugins\/slack\/emoji\?name=acme-ship"[^>]*> <img class="emo" src="\/api\/plugins\/slack\/emoji\?name=shipped"[^>]*> 👍 :not-ours:$/);
  assert.strictEqual(called('emoji.list').length, 1, 'the list is asked once');
  assert.ok(!JSON.stringify([c, th, row]).includes(`${slack.base}/emoji/`), 'no address of a picture in what a view gets');
  assert.deepStrictEqual(await get('emojis'), { custom: ['acme-ship', 'shipped'] }, 'what a reaction can be picked from: the pictures, not another name of a common one');
  // A thread with only common emoji asks nothing of the workspace's.
  const { P: P2, get: get2 } = manager();
  const plainTh = await get2('thread', THREAD);
  assert.deepStrictEqual([called('emoji.list').length, 'emoji' in plainTh.names], [0, false]);
  P.close(); P2.close();
});

test('emoji without the scope: the names stay as text, nothing fails, and Slack is not asked each time', async () => {
  const { P, get } = manager();
  slack.mode.missing = { 'emoji.list': 'emoji:read' };
  const c = await get('channel', DEPLOYS);
  assert.deepStrictEqual([c.messages.length, 'emoji' in c.names], [5, false]);
  assert.strictEqual(L.mrkdwn(c.messages[2].text, c.names), 'v2.4.2 is out :acme-ship: :shipped: :yep: :not-ours:');
  await get('channel', `${DEPLOYS}&fresh=1`);
  await get('thread', `?channel=C0DEPLOYS&ts=${slack.ts(1500, 1)}`);
  assert.strictEqual(called('emoji.list').length, 1);
  assert.deepStrictEqual(await get('emojis'), { custom: [] });
  P.close();
});

test('a channel: a page at a time, older ones before the oldest shown; what is new shows when asked again', async () => {
  const { P, get } = manager();
  const c = await get('channel', '?channel=C0GEN');
  assert.deepStrictEqual([c.messages.length, c.more, c.channel.label, c.channel.topic], [40, true, '#general', 'Company-wide announcements']);
  assert.deepStrictEqual([c.messages[0].text, c.messages[39].text].map((t) => /item (\d+)/.exec(t)[1]), ['6', '45'], 'the newest forty, the newest last');
  const ts = c.messages.map((m) => Number(m.ts));
  assert.deepStrictEqual(ts, [...ts].sort((a, b) => a - b));
  const old = await get('channel', `?channel=C0GEN&before=${c.messages[0].ts}`);
  assert.deepStrictEqual([Object.keys(old).sort(), old.messages.length, old.more, old.messages[0].text, old.messages[5].text.slice(-34)], [['messages', 'more', 'names'], 6, false, 'who is U0ROBIN in the audit log?', 'item 5: review the courier retry budget'.slice(-34)]);
  assert.deepStrictEqual(called('conversations.history').map((x) => [x.params.latest || '', x.params.inclusive || '']), [['', ''], [c.messages[0].ts, 'false']]);
  await assert.rejects(() => get('channel', '?channel=C0GEN&before=yesterday'), { status: 400, message: /before/ });
  // Someone writes: the page kept for a moment does not know; Slack, asked again, does. The view makes them one.
  const said = slack.post('C0GEN', { user: 'U0PRIYA', text: 'Lunch is here :tada:' });
  const now = await get('channel', '?channel=C0GEN&fresh=1');
  assert.deepStrictEqual([now.messages.length, now.messages[39].ts, now.messages[39].name, now.every], [40, said.ts, 'Priya', 12000]);
  const merged = L.mergeLatest([...old.messages, ...c.messages], now, false);
  assert.deepStrictEqual([merged.messages.length, merged.fresh.map((m) => m.text), merged.more, merged.gap], [47, ['Lunch is here :tada:'], false, false]);
  P.close();
});

test('a channel: a private one, a direct message, a group message, one the user never joined; and what is not there', async () => {
  const { P, get } = manager();
  const infra = await get('channel', '?channel=G0INFRA');
  assert.deepStrictEqual([infra.channel.label, infra.channel.kind, infra.messages.map((m) => m.text)], ['#infra-oncall', 'private', ['Rotating the *staging* certificates tonight.']]);
  const dm = await get('channel', '?channel=D0INES');
  assert.deepStrictEqual([dm.channel.label, dm.channel.kind, dm.channel.member, dm.messages.map((m) => m.text), dm.permalink], ['@Ines Calder', 'dm', true, ['Are you around for the rollback?', 'Never mind, Jonas has it :+1:'], 'https://acme.slack.com/archives/D0INES']);
  const group = await get('channel', '?channel=G0MPDM');
  assert.deepStrictEqual([group.channel.label, group.channel.kind, group.channel.topic, group.messages], ['a group message', 'group', '@robin, @ines, @priya', []]);
  const water = await get('channel', '?channel=C0WATER');
  assert.deepStrictEqual([water.channel.label, water.channel.member, water.messages, water.more], ['#watercooler', false, [], false], 'a public channel reads without joining it');
  assert.strictEqual((await get('channel', '?channel=C0OLD')).channel.archived, true);
  await assert.rejects(() => get('channel', '?channel=G0BOARD'), { status: 404, message: 'no such conversation, or the token\'s user is not in it' });
  await assert.rejects(() => get('channel', '?channel=C0NOPE'), { status: 404, message: /no such conversation/ });
  await assert.rejects(() => get('channel', '?channel=deploys'), { status: 400, message: /need channel/ });
  await assert.rejects(() => get('channel'), { status: 400 });
  await get('channel', DEPLOYS);
  slack.mode.missing = { 'conversations.history': 'channels:history' };
  await assert.rejects(() => get('channel', `${DEPLOYS}&fresh=1`), { status: 403, message: /the token lacks the scope channels:history: add it under OAuth & Permissions → User Token Scopes/ });
  // Reading marks nothing as read, and writes nothing.
  assert.deepStrictEqual(slack.calls.map((x) => x.method).filter((m) => /mark|post|reactions|update|delete/i.test(m)), []);
  P.close();
});

test('the verb: a channel by its name, its id or its link; a name is found among the user\'s channels, then all; wrong words say how', async () => {
  const { P, get } = manager();
  const cli = (verb, ...args) => P.cli({ command: 'slack', verb, args, who: {} });
  const open = (id) => ({ view: 'channel', params: { channel: id }, title: null });
  assert.deepStrictEqual((await cli('channel', 'C0DEPLOYS')).open, open('C0DEPLOYS'));
  assert.deepStrictEqual((await cli('channel', 'https://acme.slack.com/archives/G0INFRA')).open, open('G0INFRA'));
  assert.deepStrictEqual((await cli('channel', 'https://acme.slack.com/archives/C0DEPLOYS/p1900000000000100')).open, open('C0DEPLOYS'));
  assert.deepStrictEqual((await cli('channel', 'D0INES')).open, open('D0INES'));
  assert.strictEqual(slack.calls.length, 0, 'an id asks Slack nothing: the view does');
  assert.deepStrictEqual((await cli('channel', '#deploys')).open, open('C0DEPLOYS'));
  assert.deepStrictEqual((await cli('channel', 'infra-oncall')).open, open('G0INFRA'), 'a private one the user is in');
  assert.deepStrictEqual((await cli('channel', 'launch-2029')).open, open('C0OLD'), 'an archived one they were in');
  assert.deepStrictEqual(slack.calls.map((x) => [x.method, x.params.types, x.params.exclude_archived]), [['users.conversations', 'public_channel,private_channel', 'false']], 'one list, kept');
  assert.deepStrictEqual((await cli('channel', 'watercooler')).open, open('C0WATER'), 'a public one they never joined: among all of them');
  assert.deepStrictEqual(called('conversations.list').map((x) => [x.params.types, x.params.limit]), [['public_channel,private_channel', '1000']]);
  await assert.rejects(() => cli('channel', '#nope'), { status: 404, message: /^no channel named #nope among those the token's user can see: the public channels, and the private ones they are in/ });
  await assert.rejects(() => cli('channel', 'board-notes'), { status: 404 }, 'a private channel the user is not in is not found');
  assert.strictEqual(slack.calls.length, 2, 'both lists are kept: a name asks nothing the second time');
  assert.deepStrictEqual(await get('channel/id', '?name=%23general'), { id: 'C0GEN' });
  for (const args of [[], ['two', 'words'], ['Not A Channel'], ['https://example.com/archives/C0DEPLOYS']]) await assert.rejects(() => cli('channel', ...args), (e) => e.status === 400 && /^aimeros slack channel <name \| id \| link>\n.*its name \(deploys, or "#deploys" in quotes\), its id/.test(e.message));
  const { P: P2 } = manager();
  slack.mode.missing = { 'users.conversations': 'channels:read' };
  await assert.rejects(() => P2.cli({ command: 'slack', verb: 'channel', args: ['deploys'], who: {} }), { status: 403, message: /the token lacks the scope channels:read/ });
  P.close(); P2.close();
});

test('a message to the channel: the agent leaves a draft and never posts; only the user\'s confirmed press from the pane does', async () => {
  const { P, get, post, local } = manager();
  const cli = (...args) => P.cli({ command: 'slack', verb: 'draft', args, who: { terminal: 't7' } });
  const r = await cli('#deploys', 'Shipping v2.4.3', 'at noon.');
  assert.deepStrictEqual(r.open, { view: 'channel', params: { channel: 'C0DEPLOYS' }, title: null });
  assert.deepStrictEqual(r.out, ['Draft left in the pane of #deploys. Nothing was posted: the user reads it, changes it and sends it.']);
  assert.deepStrictEqual([(await get('channel/state', DEPLOYS)).draft.text, (await get('channel/state', DEPLOYS)).draft.by, (await get('channel', DEPLOYS)).draft.text], ['Shipping v2.4.3 at noon.', 'agent', 'Shipping v2.4.3 at noon.']);
  // It is the channel's draft, not a thread's; and a thread's is not the channel's.
  assert.strictEqual((await get('thread/state', `?channel=C0DEPLOYS&ts=${slack.ROOT}`)).draft, null);
  await P.cli({ command: 'slack', verb: 'draft', args: ['C0DEPLOYS/p1900000000000100', 'in the thread'], who: {} });
  assert.deepStrictEqual(Object.keys(local().drafts).sort(), [`C0DEPLOYS/${slack.ROOT}`, 'C0DEPLOYS/channel']);
  assert.strictEqual((await cli('https://acme.slack.com/archives/D0INES', 'On my way.')).out[0], 'Draft left in the pane of @Ines Calder. Nothing was posted: the user reads it, changes it and sends it.');
  await assert.rejects(() => cli('#nope', 'x'), { status: 404, message: /no channel named #nope/ });
  await assert.rejects(() => cli('C0NOPE', 'x'), { status: 404 }, 'a conversation that is not there gets no draft');
  await assert.rejects(() => cli('#deploys'), { status: 400, message: /the text is the message to propose/ });
  assert.deepStrictEqual([slack.posted, called('chat.postMessage').length], [[], 0], 'nothing went to Slack');
  // The user's edit replaces it; then the same two guards as a reply.
  assert.strictEqual((await post('channel/draft', { channel: 'C0DEPLOYS', text: 'Shipping v2.4.3 at noon, a < b.' })).draft.by, 'user');
  const body = { channel: 'C0DEPLOYS', text: 'Shipping v2.4.3 at noon, a < b.' };
  await assert.rejects(() => post('channel/send', body), { status: 428, message: 'not sent: a message is posted only after the user confirmed it' });
  await assert.rejects(() => post('channel/send', { ...body, confirm: 1 }), { status: 428 });
  await assert.rejects(() => post('channel/send', { ...body, confirm: true }, null), { status: 403, message: 'not sent: a message is posted from the pane, by the user' });
  await assert.rejects(() => post('channel/send', { channel: 'C0DEPLOYS', text: '  ', confirm: true }), { status: 400, message: /need text/ });
  await assert.rejects(() => post('channel/send', { channel: 'deploys', text: 'x', confirm: true }), { status: 400, message: /need channel/ });
  assert.deepStrictEqual(slack.posted, []);
  assert.ok(local().drafts['C0DEPLOYS/channel'], 'a refusal keeps the draft');
  const sent = await post('channel/send', { ...body, confirm: true });
  assert.deepStrictEqual(slack.posted, [{ channel: 'C0DEPLOYS', text: 'Shipping v2.4.3 at noon, a &lt; b.' }], 'to the channel, not to a thread, and what Slack would read as markup is escaped');
  assert.strictEqual(local().drafts['C0DEPLOYS/channel'], undefined);
  assert.ok(local().drafts[`C0DEPLOYS/${slack.ROOT}`], 'the thread\'s draft is not touched');
  const c = await get('channel', DEPLOYS), last = c.messages[c.messages.length - 1];
  assert.deepStrictEqual([c.messages.length, last.ts, last.name, last.app, last.mine, c.draft], [6, sent.ts, 'Robin Vale', false, true, null], 'the channel is read again, and the message is the user\'s (not the app\'s that carried it)');
  // Where Slack refuses: said, and nothing posted.
  await assert.rejects(() => post('channel/send', { channel: 'C0OLD', text: 'x', confirm: true }), { status: 409, message: 'the channel is archived' });
  await assert.rejects(() => post('channel/send', { channel: 'C0WATER', text: 'x', confirm: true }), { status: 403, message: 'the token\'s user is not in that channel' });
  await assert.rejects(() => P.handle('slack', 'GET', 'channel/send', { url: url('?channel=C0DEPLOYS&text=x&confirm=true') }), { status: 404 });
  assert.strictEqual(slack.posted.length, 1);
  P.close();
});

// ---------- reactions ----------
test('a reaction: put and taken back from the pane only, as the user; what is already so is no error; no verb reacts', async () => {
  const { P, get, post } = manager();
  const at = { channel: 'C0DEPLOYS', ts: slack.ROOT };
  await get('thread', THREAD); await get('channel', DEPLOYS);
  const n = slack.calls.length;
  assert.deepStrictEqual(await post('react', { ...at, name: 'tada', on: true }), { ok: true, on: true });
  assert.deepStrictEqual(slack.reacted, [{ ...at, name: 'tada', on: true }]);
  assert.deepStrictEqual(slack.calls.slice(n).map((x) => [x.method, x.params.channel, x.params.timestamp, x.params.name]), [['reactions.add', 'C0DEPLOYS', slack.ROOT, 'tada']]);
  // Both the thread and the channel are read again, and show it as the user's.
  assert.deepStrictEqual((await get('thread', THREAD)).messages[0].reactions, [{ name: 'eyes', count: 2, mine: true }, { name: '+1', count: 1, mine: false }, { name: 'tada', count: 1, mine: true }]);
  assert.deepStrictEqual((await get('channel', DEPLOYS)).messages[0].reactions.map((r) => [r.name, r.mine]), [['eyes', true], ['+1', false], ['tada', true]]);
  // On one somebody else put: the count goes up. A reply of a thread takes one too. One of the workspace's own.
  await post('react', { ...at, name: '+1', on: true });
  await post('react', { channel: 'C0DEPLOYS', ts: '1900000000.000200', name: ':acme-ship:', on: true });
  const th = await get('thread', THREAD);
  assert.deepStrictEqual([th.messages[0].reactions[1], th.messages[1].reactions, th.names.emoji], [{ name: '+1', count: 2, mine: true }, [{ name: 'bookmark', count: 1, mine: true }, { name: 'acme-ship', count: 1, mine: true }], { 'acme-ship': 1 }]);
  // Taken back: the count goes down, and one nobody has left is gone.
  assert.deepStrictEqual(await post('react', { ...at, name: 'tada', on: false }), { ok: true, on: false });
  await post('react', { ...at, name: 'eyes', on: false });
  assert.deepStrictEqual((await get('thread', THREAD)).messages[0].reactions, [{ name: 'eyes', count: 1, mine: false }, { name: '+1', count: 2, mine: true }]);
  // Already so (pressed on another device meanwhile): not an error, and nothing changes.
  const before = slack.reacted.length;
  assert.deepStrictEqual(await post('react', { ...at, name: '+1', on: true }), { ok: true, on: true });
  assert.deepStrictEqual(await post('react', { ...at, name: 'eyes', on: false }), { ok: true, on: false });
  assert.strictEqual(slack.reacted.length, before);
  // Never without a browser behind it; never by a verb; never by a GET.
  await assert.rejects(() => post('react', { ...at, name: 'rocket', on: true }, null), { status: 403, message: 'not sent: a reaction is put from the pane, by the user' });
  await assert.rejects(() => P.cli({ command: 'slack', verb: 'react', args: ['C0DEPLOYS/p1900000000000100', 'rocket'], who: {} }), { status: 400, message: /no such verb/ });
  await assert.rejects(() => P.handle('slack', 'GET', 'react', { url: url(`?channel=C0DEPLOYS&ts=${slack.ROOT}&name=rocket&on=true`) }), { status: 404 });
  // What is not a reaction, or not there.
  for (const [body, status, re] of [[{ ...at, name: 'a b', on: true }, 400, /need name/], [{ ...at, name: '', on: true }, 400, /need name/], [{ ...at, name: 'rocket' }, 400, /need on/], [{ ...at, name: 'rocket', on: 'yes' }, 400, /need on/],
    [{ channel: 'C0DEPLOYS', ts: 'x', name: 'rocket', on: true }, 400, /need ts/], [{ ...at, name: 'no-such-emoji', on: true }, 400, /Slack has no emoji of that name/], [{ channel: 'C0DEPLOYS', ts: '1900000999.000001', name: 'rocket', on: true }, 404, /no such message/]]) {
    await assert.rejects(() => post('react', body), (e) => e.status === status && re.test(e.message), JSON.stringify(body));
  }
  slack.mode.missing = { 'reactions.add': 'reactions:write' };
  await assert.rejects(() => post('react', { ...at, name: 'rocket', on: true }), { status: 403, message: /the token lacks the scope reactions:write/ });
  assert.ok(!slack.reacted.some((r) => r.name === 'rocket'), 'none of those reached a message');
  assert.deepStrictEqual(slack.posted, []);
  P.close();
});

test('investigate from a channel: the reference names the channel\'s pane', async () => {
  const { P, post, told } = manager();
  await post('investigate', { channel: 'C0DEPLOYS', ts: slack.ts(1500, 1), root: slack.ts(1500, 1), view: 'channel', terminal: 't7', title: '#deploys' });
  await until(() => told.length === 1, 'the agent is told');
  assert.match(told[0][1], /^Investigate this Slack message: <pane-ref pane="#deploys" src="plugin:slack\/channel\?channel=C0DEPLOYS" kind="slack message" label="Slack · #deploys · Robin Vale · [^"]+" url="https:\/\/acme\.slack\.com\/archives\/C0DEPLOYS\/p1900001500000001">v2\.4\.2 is out :acme-ship: :shipped: 👍 :not-ours:<\/pane-ref>$/);
  P.close();
});

// ---------- on a real server: over HTTP, with the `aimeros` command ----------
// ---------- the files of a draft ----------
const HERE = { channel: 'C0DEPLOYS', ts: fake.ROOT }, DRAFT = `C0DEPLOYS/${fake.ROOT}`;
test('a draft takes files: pieces from the pane become a file kept on this machine for the user alone; taken off, it is gone', async () => {
  const { P, get, post, local, kept, state } = manager();
  const shot = png(1600 * 1024);   // three pieces
  let r = await post('attach', { ...HERE, name: 'shot.png', size: shot.length, at: 0, data: shot.subarray(0, 700 * 1024).toString('base64') });
  assert.deepStrictEqual([/^[a-f0-9]{32}$/.test(r.up), r.got, r.draft], [true, 700 * 1024, undefined], 'not the draft\'s until its last piece came');
  assert.deepStrictEqual([kept(), local().drafts], [[`${r.up}.part`], undefined]);
  r = await attach(post, HERE, '../../etc/Deploy log\n.png', shot);
  assert.deepStrictEqual(r.draft, { text: '', by: 'user', at: 0, files: [{ id: r.up, name: 'Deploy log.png', size: shot.length, image: true, by: 'user' }] }, 'a name is its last part, with nothing in it that acts');
  const dir = path.join(state, 'plugins', 'slack', 'files'), file = path.join(dir, r.up);
  assert.ok(fs.readFileSync(file).equals(shot), 'the bytes as they were sent');
  assert.deepStrictEqual([fs.statSync(file).mode & 0o777, fs.statSync(dir).mode & 0o777, fs.statSync(path.join(state, 'plugins', 'slack', 'local.json')).mode & 0o777], [0o600, 0o700, 0o600]);
  assert.ok(!path.resolve(dir).startsWith(ROOT + path.sep) && !fs.existsSync(path.join(ROOT, 'plugins', 'slack', 'files')), 'under the server\'s state, never in the repo');
  // The words and the files are one draft: both are what a pane is told, on any device.
  await post('draft', { ...HERE, text: 'Look at this.' });
  await attach(post, HERE, 'page.pdf', PDF);
  const notes = await attach(post, HERE, 'notes.txt', TXT);
  let s = await get('thread/state', `?channel=C0DEPLOYS&ts=${slack.ROOT}`);
  assert.deepStrictEqual([s.draft.text, s.draft.by, s.draft.files.map((f) => [f.name, f.size, f.image, f.by])], ['Look at this.', 'user', [['Deploy log.png', shot.length, true, 'user'], ['page.pdf', PDF.length, false, 'user'], ['notes.txt', TXT.length, false, 'user']]]);
  assert.deepStrictEqual((await get('thread', THREAD)).draft.files.length, 3);
  assert.ok(!JSON.stringify(s).includes(state) && !('type' in s.draft.files[0]), 'a view learns no path');
  assert.deepStrictEqual(local().drafts[DRAFT].files.map((f) => f.type), ['image/png', 'application/pdf', 'application/octet-stream'], 'what a file is, by its first bytes');
  // The words emptied: the files still wait. A file's kind is not its name's word.
  assert.deepStrictEqual((await post('draft', { ...HERE, text: ' ' })).draft.files.length, 3);
  const liar = await attach(post, HERE, 'innocent.png', Buffer.from('<script>alert(1)</script>'));
  assert.strictEqual(liar.draft.files[3].image, false);
  // Taken off: gone from the draft and from the disk. The last one takes the draft with it.
  r = await post('detach', { ...HERE, id: notes.up });
  assert.deepStrictEqual([r.draft.files.length, kept().includes(notes.up)], [3, false]);
  assert.deepStrictEqual((await post('detach', { ...HERE, id: 'nope' })).draft.files.length, 3, 'one that is not there changes nothing');
  for (const f of r.draft.files) r = await post('detach', { ...HERE, id: f.id });
  assert.deepStrictEqual([r.draft, local().drafts, kept().filter((n) => !n.endsWith('.part'))], [null, {}, []]);
  // The channel's own draft has its files too, apart from a thread's.
  r = await attach(post, { channel: 'C0DEPLOYS' }, 'shot.png', png());
  assert.deepStrictEqual([(await get('channel/state', '?channel=C0DEPLOYS')).draft.files.length, (await get('channel', '?channel=C0DEPLOYS')).draft.files[0].id, (await get('thread/state', `?channel=C0DEPLOYS&ts=${slack.ROOT}`)).draft], [1, r.up, null]);
  assert.deepStrictEqual(slack.uploads, [], 'nothing went to Slack');
  P.close();
});

test('a draft\'s files have limits, said when they are hit: how many, how large, whole and in order, and only from the pane', async () => {
  const { P, post, local, kept } = manager();
  await assert.rejects(() => post('attach', { ...HERE, name: 'shot.png', size: 9, at: 0, data: png().subarray(0, 9).toString('base64') }, null), { status: 403, message: 'not sent: a file is attached from the pane, by the user' });
  await assert.rejects(() => post('attach', { ...HERE, name: 'huge.png', size: 20 * 1024 * 1024 + 1, at: 0, data: 'AAAA' }), { status: 413, message: 'huge.png is over 20 MB: a file here is 20 MB at most' });
  await assert.rejects(() => post('attach', { ...HERE, name: 'big.mov', size: 64 * 1024 * 1024, at: 0, data: 'AAAA' }), { status: 413, message: 'big.mov is 64 MB: a file here is 20 MB at most' });
  await assert.rejects(() => post('attach', { ...HERE, name: 'nothing.png', size: 0, at: 0, data: 'AAAA' }), { status: 400, message: 'nothing.png is empty' });
  for (const data of [undefined, '', 'not base64!', png(760 * 1024).toString('base64')]) await assert.rejects(() => post('attach', { ...HERE, name: 'x.png', size: 800 * 1024, at: 0, data }), { status: 400, message: /need data/ });
  await assert.rejects(() => post('attach', { channel: 'nope', name: 'x.png', size: 3, at: 0, data: 'AAAA' }), { status: 400 });
  await assert.rejects(() => post('attach', { ...HERE, ts: 'soon', name: 'x.png', size: 3, at: 0, data: 'AAAA' }), { status: 400 });
  // Pieces out of order, more than was said, or of a file that is not on its way: it is let go, to be sent again.
  const a = await post('attach', { ...HERE, name: 'a.png', size: 12, at: 0, data: png().subarray(0, 6).toString('base64') });
  await assert.rejects(() => post('attach', { ...HERE, name: 'a.png', size: 12, at: 9, up: a.up, data: 'AAAA' }), { status: 409, message: /did not come in order/ });
  await assert.rejects(() => post('attach', { ...HERE, name: 'a.png', size: 12, at: 6, up: a.up, data: 'AAAA' }), { status: 409, message: /no longer on its way/ });
  const b = await post('attach', { ...HERE, name: 'b.png', size: 8, at: 0, data: png().subarray(0, 6).toString('base64') });
  await assert.rejects(() => post('attach', { channel: 'C0GEN', name: 'b.png', size: 8, at: 6, up: b.up, data: 'AAAA' }), { status: 409 }, 'a piece goes where its file was going');
  await assert.rejects(() => post('attach', { ...HERE, name: 'b.png', size: 8, at: 6, up: b.up, data: 'AAAAAAAA' }), { status: 409 });
  await assert.rejects(() => post('attach', { ...HERE, name: 'c.png', size: 8, at: 0, up: '../../x', data: 'AAAA' }), { status: 409 });
  assert.deepStrictEqual([kept(), local().drafts], [[], undefined], 'and nothing of them is kept');
  // Ten files a draft.
  for (let i = 0; i < 10; i++) await attach(post, HERE, `shot-${i}.png`, png());
  await assert.rejects(() => attach(post, HERE, 'one-more.png', png()), { status: 409, message: 'a message takes 10 files at most' });
  assert.deepStrictEqual([local().drafts[DRAFT].files.length, kept().length], [10, 10]);
  assert.strictEqual((await attach(post, { channel: 'C0GEN' }, 'elsewhere.png', png())).draft.files.length, 1, 'another draft has its own ten');
  P.close();
});

test('send with files: the words and the files are ONE message, in the thread, with the formatting and the mention; then the draft and its files are gone', async () => {
  const { P, get, post, local, kept } = manager();
  const shot = png(900 * 1024), text = '**Fixed** in [the PR](https://x.example/482), @Ines Calder:\n- the queue\n  - its timeout';
  await post('draft', { ...HERE, text });
  const ids = [(await attach(post, HERE, 'after the fix.png', shot)).up, (await attach(post, HERE, 'report.pdf', PDF)).up];
  const body = { ...HERE, text, files: ids };
  // The same two guards, and the files the pane showed must be the draft's.
  await assert.rejects(() => post('send', body), { status: 428 });
  await assert.rejects(() => post('send', { ...body, confirm: true }, null), { status: 403, message: 'not sent: a reply is posted from the pane, by the user' });
  for (const files of [undefined, [], [ids[0]], [ids[1], ids[0]], [...ids, 'x']]) await assert.rejects(() => post('send', { ...body, files, confirm: true }), { status: 409, message: 'not sent: the files of this draft changed since it was read. Look at it again, then send it' });
  assert.deepStrictEqual([slack.uploads, slack.posted, kept().length], [[], [], 2], 'a refusal sends nothing and keeps everything');

  const r = await post('send', { ...body, confirm: true });
  assert.deepStrictEqual([r.ok, r.files], [true, 2]);
  assert.strictEqual(slack.posted.length, 1, 'one message');
  const m = slack.posted[0];
  assert.deepStrictEqual([m.channel, m.thread_ts, m.text, m.files], ['C0DEPLOYS', slack.ROOT, '', [{ id: 'F0UP001', name: 'after the fix.png', title: 'after the fix.png', size: shot.length }, { id: 'F0UP002', name: 'report.pdf', title: 'report.pdf', size: PDF.length }]]);
  // The words are the blocks they would be alone: what the preview showed, the mention a real one.
  assert.deepStrictEqual(m.blocks, (await post('preview', { text })).blocks);
  assert.deepStrictEqual(m.blocks[0].elements[0].elements.slice(0, 2), [{ type: 'text', text: 'Fixed', style: { bold: true } }, { type: 'text', text: ' in ' }]);
  assert.ok(JSON.stringify(m.blocks).includes('{"type":"user","user_id":"U0INES"}') && JSON.stringify(m.blocks).includes('"indent":1'));
  // Slack's three steps, as its reference has them: no comment beside the blocks (it would win), no token with the bytes.
  assert.deepStrictEqual(called('files.getUploadURLExternal').map((c) => c.params), [{ filename: 'after the fix.png', length: String(shot.length) }, { filename: 'report.pdf', length: String(PDF.length) }]);
  const done = called('files.completeUploadExternal');
  assert.deepStrictEqual([done.length, Object.keys(done[0].params).sort(), JSON.parse(done[0].params.files)], [1, ['blocks', 'channel_id', 'files', 'thread_ts'], [{ id: 'F0UP001', title: 'after the fix.png' }, { id: 'F0UP002', title: 'report.pdf' }]]);
  assert.deepStrictEqual(called('upload').map((c) => [c.auth, c.params.type, c.params.length]), [[false, 'application/octet-stream', shot.length], [false, 'application/octet-stream', PDF.length]]);
  assert.ok(slack.uploads[0].bytes.equals(shot) && slack.uploads[1].bytes.equals(PDF) && slack.uploads.every((u) => !u.auth && u.done), 'the bytes Slack has are the ones that were attached');
  assert.strictEqual(called('chat.postMessage').length, 0);
  assert.deepStrictEqual([local().drafts, kept()], [{}, []], 'sent: the draft and its files are gone from this machine');
  // The thread, read again, has it: the picture a picture, the page a file.
  const th = await get('thread', THREAD), last = th.messages[5];
  assert.deepStrictEqual([th.messages.length, last.mine, last.files.map((f) => [f.id, f.name, f.image]), !!last.rich, th.draft], [6, true, [['F0UP001', 'after the fix.png', true], ['F0UP002', 'report.pdf', false]], true, null]);

  // Words with no formatting go as the comment, escaped as they are alone; a reply's ts still means its thread.
  slack.calls.length = 0;
  let one = (await attach(post, HERE, 'x.png', png())).up;
  await post('send', { channel: 'C0DEPLOYS', ts: '1900000000.000200', text: 'a < b & done', files: [one], confirm: true });
  assert.deepStrictEqual([slack.posted[1].thread_ts, slack.posted[1].text, slack.posted[1].blocks, slack.posted[1].files.length], [slack.ROOT, 'a &lt; b &amp; done', undefined, 1]);
  assert.deepStrictEqual(Object.keys(called('files.completeUploadExternal')[0].params).sort(), ['channel_id', 'files', 'initial_comment', 'thread_ts']);
  // No words at all: the files are the message.
  one = (await attach(post, HERE, 'y.png', png())).up;
  await post('send', { ...HERE, text: '', files: [one], confirm: true });
  assert.deepStrictEqual([slack.posted[2].text, slack.posted[2].blocks, Object.keys(called('files.completeUploadExternal')[1].params).sort()], ['', undefined, ['channel_id', 'files', 'thread_ts']]);
  await assert.rejects(() => post('send', { ...HERE, text: '', confirm: true }), { status: 400, message: /need text/ }, 'no words and no file is nothing to send');
  P.close();
});

test('send with files to a channel; and what Slack refuses keeps the draft and its files for another try', async () => {
  const { P, post, local, kept, state } = manager();
  const where = { channel: 'C0DEPLOYS' }, text = 'Shipping at noon, <@U0PRIYA>.';
  await post('channel/draft', { ...where, text });
  const id = (await attach(post, where, 'plan.png', png())).up, body = { ...where, text, files: [id], confirm: true };
  await assert.rejects(() => post('channel/send', { ...body, confirm: false }), { status: 428 });
  await assert.rejects(() => post('channel/send', body, null), { status: 403, message: 'not sent: a message is posted from the pane, by the user' });
  await assert.rejects(() => post('channel/send', { ...body, files: [] }), { status: 409 });
  // Slack does not take the bytes; the workspace takes no files; the formatting is refused: nothing is posted.
  slack.mode.uploadFails = true;
  await assert.rejects(() => post('channel/send', body), { status: 502, message: 'Slack did not take the file (500)' });
  slack.mode.uploadFails = false; slack.mode.noUploads = true;
  await assert.rejects(() => post('channel/send', body), { status: 403, message: 'the workspace does not take files' });
  slack.mode.noUploads = false; slack.mode.limited = { 'files.completeUploadExternal': 1 };
  await assert.rejects(() => post('channel/send', body), { status: 429 });
  slack.mode.limited = null;
  assert.deepStrictEqual([slack.posted, local().drafts['C0DEPLOYS/channel'].text, local().drafts['C0DEPLOYS/channel'].files.length, kept()], [[], text, 1, [id]]);
  await sleep(1100);   // Slack said "not before"
  const r = await post('channel/send', body);
  assert.deepStrictEqual([r.ok, slack.posted.length, slack.posted[0].channel, slack.posted[0].thread_ts, slack.posted[0].files.map((f) => f.name)], [true, 1, 'C0DEPLOYS', undefined, ['plan.png']]);
  assert.ok(JSON.stringify(slack.posted[0].blocks).includes('{"type":"user","user_id":"U0PRIYA"}'), 'a person named by id is a mention with a file too');
  assert.deepStrictEqual([local().drafts, kept()], [{}, []]);
  // A file whose bytes are no longer here (the folder was emptied by hand): said, and nothing is posted.
  const lost = (await attach(post, where, 'lost.png', png())).up;
  fs.unlinkSync(path.join(state, 'plugins', 'slack', 'files', lost));
  await assert.rejects(() => post('channel/send', { ...where, text: '', files: [lost], confirm: true }), { status: 409, message: 'not sent: lost.png is no longer kept here. Remove it and attach it again' });
  assert.strictEqual(slack.posted.length, 1);
  P.close();
});

test('files without the scope: everything else works; attaching says which scope is missing and how to add it, and keeps nothing', async () => {
  const { P, get, post, local, kept } = manager();
  slack.mode.scopes = fake.SCOPES.filter((x) => x !== 'files:write');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-slack-files-')); made.push(dir);
  fs.writeFileSync(path.join(dir, 'shot.png'), png());
  assert.strictEqual((await get('thread', THREAD)).messages.length, 5);
  assert.strictEqual((await get('channel', '?channel=C0DEPLOYS')).channel.label, '#deploys');
  await post('draft', { ...HERE, text: 'On it.' });
  const NO = /^a file needs the scope files:write, which the token lacks: .*User Token Scopes, reinstall the app to the workspace, and paste the token again in Settings → Plugins → Slack if it changed\. Everything else works without it$/;
  await assert.rejects(() => attach(post, HERE, 'shot.png', png()), (e) => e.status === 403 && NO.test(e.message) && e.needed === 'files:write');
  await assert.rejects(() => P.cli({ command: 'slack', verb: 'draft', args: ['deploys', 'Look:', '--file', 'shot.png'], cwd: dir, who: {} }), (e) => e.status === 403 && NO.test(e.message));
  assert.deepStrictEqual([kept(), local().drafts[DRAFT].files, local().drafts['C0DEPLOYS/channel'], slack.uploads], [[], undefined, undefined, []], 'nothing was kept, and no draft was left without its picture');
  // Words alone still go, and a reaction, as before.
  assert.strictEqual((await post('send', { ...HERE, text: 'On it.', confirm: true })).ok, true);
  assert.strictEqual((await post('react', { ...HERE, name: 'tada', on: true })).ok, true);
  assert.deepStrictEqual([slack.posted.length, slack.reacted.length], [1, 1]);
  // The scope is added in the app's page: the next file goes, with nothing restarted and no token pasted.
  slack.mode.scopes = null;
  const id = (await attach(post, HERE, 'shot.png', png())).up;
  assert.strictEqual((await post('send', { ...HERE, text: 'Here.', files: [id], confirm: true })).files, 1);
  // A draft with a file that waited while the scope was taken away: sending says it, and keeps the draft.
  const again = (await attach(post, HERE, 'again.png', png())).up;
  slack.mode.scopes = fake.SCOPES.filter((x) => x !== 'files:write');
  await assert.rejects(() => post('send', { ...HERE, text: '', files: [again], confirm: true }), (e) => e.status === 403 && NO.test(e.message));
  assert.deepStrictEqual([slack.posted.length, kept()], [2, [again]]);
  P.close();
});

test('the verb: --file leaves a picture or a PDF with the draft, read where the agent is; it never posts, and the user\'s own files stay', async () => {
  const { P, get, post, local, kept, state } = manager();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-slack-files-')); made.push(dir);
  fs.mkdirSync(path.join(dir, 'out'));
  fs.writeFileSync(path.join(dir, 'out', 'p95 after.png'), png(3000));
  fs.writeFileSync(path.join(dir, 'report.pdf'), PDF);
  fs.writeFileSync(path.join(dir, 'notes.txt'), TXT);
  fs.writeFileSync(path.join(dir, 'secret.png'), 'ssh-ed25519 made-up-key\n');
  fs.writeFileSync(path.join(dir, 'empty.png'), '');
  fs.closeSync(fs.openSync(path.join(dir, 'huge.png'), 'w')); fs.truncateSync(path.join(dir, 'huge.png'), 21 * 1024 * 1024);
  const draft = (args, cwd = dir) => P.cli({ command: 'slack', verb: 'draft', args, cwd, who: { terminal: 't7' } });
  let r = await draft(['deploys', 'The graph', '--file', 'out/p95 after.png', 'after the fix:', `--file=${path.join(dir, 'report.pdf')}`]);
  assert.deepStrictEqual(r.open, { view: 'channel', params: { channel: 'C0DEPLOYS' }, title: null });
  assert.deepStrictEqual(r.out, ['Draft left in the pane of #deploys with 2 files (p95 after.png, report.pdf). Nothing was posted: the user reads it, changes it and sends it.']);
  let d = (await get('channel/state', '?channel=C0DEPLOYS')).draft;
  assert.deepStrictEqual([d.text, d.by, d.files.map((f) => [f.name, f.size, f.image, f.by])], ['The graph after the fix:', 'agent', [['p95 after.png', 3000, true, 'agent'], ['report.pdf', PDF.length, false, 'agent']]]);
  assert.ok(fs.readFileSync(path.join(state, 'plugins', 'slack', 'files', d.files[0].id)).equals(png(3000)), 'a copy waits with the draft');
  assert.strictEqual(fs.statSync(path.join(state, 'plugins', 'slack', 'files', d.files[0].id)).mode & 0o777, 0o600);
  assert.deepStrictEqual([slack.posted, slack.uploads], [[], []], 'nothing went to Slack');
  // What is not a picture or a PDF by its bytes, what is not there, what is too large: said, and no draft is touched.
  for (const [args, re] of [
    [['deploys', 'x', '--file', 'notes.txt'], /^--file notes\.txt: only a picture \(png, jpeg, gif, webp\) or a PDF goes with a draft$/],
    [['deploys', 'x', '--file', 'secret.png'], /only a picture/],
    [['deploys', 'x', '--file', 'nope.png'], /^--file nope\.png: no such file$/],
    [['deploys', 'x', '--file', 'out'], /^--file out: not a file$/],
    [['deploys', 'x', '--file', 'empty.png'], /the file is empty/],
    [['deploys', 'x', '--file', 'huge.png'], /^--file huge\.png: 21 MB: a file that goes with a draft is 20 MB at most$/],
    [['deploys', 'x', '--file'], /--file needs a path/],
    [['deploys', 'x', ...Array.from({ length: 11 }, () => ['--file', 'report.pdf']).flat()], /a message takes 10 files at most/],
    [['deploys'], /the text is the message to propose/],
  ]) await assert.rejects(() => draft(args), (e) => e.status === 400 && re.test(e.message), args.join(' '));
  await assert.rejects(() => draft(['deploys', 'x', '--file', 'report.pdf'], null), { status: 400, message: '--file report.pdf: not an absolute path' });
  assert.deepStrictEqual([(await get('channel/state', '?channel=C0DEPLOYS')).draft.text, kept().length], ['The graph after the fix:', 2]);
  // The user adds one of their own; the agent's next draft replaces the agent's files and words, and keeps the user's.
  const mine = (await attach(post, { channel: 'C0DEPLOYS' }, 'mine.png', png())).up;
  r = await draft(['#deploys', 'Take two.', '--file', 'report.pdf']);
  d = (await get('channel/state', '?channel=C0DEPLOYS')).draft;
  assert.deepStrictEqual([d.text, d.files.map((f) => [f.name, f.by]), d.files[0].id, kept().length], ['Take two.', [['mine.png', 'user'], ['report.pdf', 'agent']], mine, 2]);
  await draft(['deploys', 'Take three, words alone.']);
  d = (await get('channel/state', '?channel=C0DEPLOYS')).draft;
  assert.deepStrictEqual([d.text, d.files.map((f) => f.name), kept()], ['Take three, words alone.', ['mine.png'], [mine]]);
  for (let i = 0; i < 8; i++) await attach(post, { channel: 'C0DEPLOYS' }, `mine-${i}.png`, png());
  await assert.rejects(() => draft(['deploys', 'x', '--file', 'report.pdf', '--file', 'report.pdf']), { status: 409, message: 'a message takes 10 files at most, and 9 of the user\'s own wait in this draft' });
  assert.deepStrictEqual([(await get('channel/state', '?channel=C0DEPLOYS')).draft.text, kept().length], ['Take three, words alone.', 9], 'refused whole: the draft is as it was');
  // A reply, with a picture and no words: a draft of its own, in the thread's pane.
  r = await draft(['https://acme.slack.com/archives/C0DEPLOYS/p1900000000000200?thread_ts=1900000000.000100&cid=C0DEPLOYS', '--file', 'out/p95 after.png']);
  assert.deepStrictEqual([r.open.view, r.out], ['thread', ['Draft left in the pane of the thread in #deploys with a file (p95 after.png). Nothing was posted: the user reads it, changes it and sends it.']]);
  d = (await get('thread/state', `?channel=C0DEPLOYS&ts=${slack.ROOT}`)).draft;
  assert.deepStrictEqual([d.text, d.at, d.files.map((f) => f.name)], ['', 0, ['p95 after.png']]);
  assert.deepStrictEqual([slack.posted, slack.uploads, called('chat.postMessage').length], [[], [], 0]);
  // Only the user sends it, from the pane, and it goes with the agent's picture.
  await assert.rejects(() => post('send', { ...HERE, text: '', files: d.files.map((f) => f.id), confirm: true }, null), { status: 403 });
  await post('send', { ...HERE, text: '', files: d.files.map((f) => f.id), confirm: true });
  assert.ok(slack.uploads[0].bytes.equals(png(3000)));
  P.close();
});

test('files do not pile up: one no draft names, a piece that never became whole, and the files of a draft nobody touched in a month are let go', async () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'am-slack-')); made.push(state);
  const dir = path.join(state, 'plugins', 'slack', 'files'), id = (c) => c.repeat(32), day = 86400000, now = Date.now();
  fs.mkdirSync(dir, { recursive: true });
  const put = (name, ageMs) => { fs.writeFileSync(path.join(dir, name), png()); const t = new Date(now - ageMs); fs.utimesSync(path.join(dir, name), t, t); };
  const rec = (c, at, by = 'user') => ({ id: id(c), name: `${c}.png`, size: png().length, type: 'image/png', by, at });
  for (const [c, age] of [['a', 2 * day], ['b', 40 * day], ['c', 40 * day], ['d', 40 * day]]) put(id(c), age);
  put(id('e'), 3600000);              // no draft names it
  put(`${id('f')}.part`, 3600000);    // a piece of a file that never became whole
  put(id('9'), 1000);                 // written a second ago: about to be named
  fs.writeFileSync(path.join(state, 'plugins', 'slack', 'local.json'), JSON.stringify({ follows: {}, drafts: {
    'C0DEPLOYS/channel': { text: 'fresh', by: 'user', at: now - 2 * day, files: [rec('a', now - 2 * day)] },
    'C0GEN/channel': { text: 'old words, old picture', by: 'agent', at: now - 40 * day, files: [rec('b', now - 40 * day, 'agent')] },
    [`C0DEPLOYS/${fake.ROOT}`]: { text: '', by: 'user', at: 0, files: [rec('c', now - 40 * day)] },
    'G0INFRA/channel': { text: 'old words, a picture added yesterday', by: 'user', at: now - 40 * day, files: [rec('d', now - day)] },
  } }));
  const { P, post, local, kept } = manager({ state });
  await P.health('slack');   // the plugin is on: it tidied when it started
  assert.deepStrictEqual(kept(), [id('9'), id('a'), id('d')].sort());
  const d = local().drafts;
  assert.deepStrictEqual(Object.keys(d).sort(), ['C0DEPLOYS/channel', 'C0GEN/channel', 'G0INFRA/channel'], 'a draft that was only its old files is gone');
  assert.deepStrictEqual([d['C0GEN/channel'].text, d['C0GEN/channel'].files, d['C0DEPLOYS/channel'].files.length, d['G0INFRA/channel'].files.length], ['old words, old picture', undefined, 1, 1], 'old words stay, without their old files');
  // More drafts than are kept: the oldest go, and their files with them.
  const v = local();
  for (let i = 0; i < 205; i++) v.drafts[`C0GEN/19000${String(i).padStart(5, '0')}.000001`] = { text: `draft ${i}`, by: 'user', at: now - 1000 + i };
  v.drafts['C0DEPLOYS/channel'].at = 1; v.drafts['C0DEPLOYS/channel'].files[0].at = 1;
  fs.writeFileSync(path.join(state, 'plugins', 'slack', 'local.json'), JSON.stringify(v));
  await post('draft', { ...HERE, text: 'one more' });
  assert.deepStrictEqual([Object.keys(local().drafts).length, local().drafts['C0DEPLOYS/channel'], kept().includes(id('a'))], [200, undefined, false]);
  P.close();
});

test('the stand-in takes a file as Slack\'s reference says, and refuses what it does not have', async () => {
  slack.reset();
  const api = async (method, params, token = slack.token) => (await fetch(`${slack.url}/${method}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) })).json();
  const send = (url, bytes, headers = { 'content-type': 'application/octet-stream' }) => fetch(url, { method: 'POST', headers, body: bytes }).then(async (r) => [r.status, await r.text()]);
  const blocks = JSON.stringify([{ type: 'rich_text', elements: [{ type: 'rich_text_section', elements: [{ type: 'text', text: 'hi' }] }] }]);
  assert.deepStrictEqual(await api('files.getUploadURLExternal', { filename: 'a.png' }), { ok: false, error: 'missing_argument', arg: 'length' });
  assert.deepStrictEqual(await api('files.getUploadURLExternal', { filename: 'a.png', length: '0' }), { ok: false, error: 'missing_argument', arg: 'length' });
  assert.deepStrictEqual(await api('files.getUploadURLExternal', { length: '4' }), { ok: false, error: 'missing_argument', arg: 'filename' });
  assert.deepStrictEqual(await api('files.getUploadURLExternal', { filename: 'a.png', length: '4', channel: 'C0DEPLOYS' }), { ok: false, error: 'invalid_arg_name' });
  assert.strictEqual((await api('files.getUploadURLExternal', { filename: 'a.png', length: '4', alt_txt: 'x'.repeat(1001) })).error, 'alt_txt_too_large');
  const t = await api('files.getUploadURLExternal', { filename: 'a.png', length: String(fake.PNG.length), alt_txt: 'a made-up pixel' });
  assert.deepStrictEqual([t.ok, t.file_id, t.upload_url.startsWith(`${slack.base}/upload/v1/`)], [true, 'F0UP001', true]);
  const files = JSON.stringify([{ id: t.file_id, title: 'A pixel' }]);
  assert.strictEqual((await api('files.completeUploadExternal', { files, channel_id: 'C0DEPLOYS' })).error, 'file_not_found', 'its bytes have not come');
  assert.deepStrictEqual(await send(t.upload_url, fake.PNG.subarray(0, 9)), [400, `expected ${fake.PNG.length} bytes, got 9`]);
  assert.strictEqual((await send(t.upload_url, fake.PNG, { 'content-type': 'application/json' }))[0], 400);
  assert.strictEqual((await send(`${slack.base}/upload/v1/nope`, fake.PNG))[0], 404);
  assert.deepStrictEqual(await send(t.upload_url, fake.PNG), [200, `OK - ${fake.PNG.length}`]);
  assert.strictEqual((await send(t.upload_url, fake.PNG))[0], 404, 'an address takes its bytes once');
  for (const [params, error] of [
    [{ channel_id: 'C0DEPLOYS' }, 'invalid_arguments'], [{ files: 'F0UP001', channel_id: 'C0DEPLOYS' }, 'invalid_arguments'], [{ files: '[]' }, 'invalid_arguments'],
    [{ files: JSON.stringify([{ id: t.file_id, name: 'x' }]) }, 'invalid_arguments'], [{ files: JSON.stringify([{ id: 'F0NOPE' }]) }, 'file_not_found'],
    [{ files, channel: 'C0DEPLOYS' }, 'invalid_arg_name'], [{ files, channel_id: 'C0DEPLOYS', text: 'hi' }, 'invalid_arg_name'],
    [{ files, channel_id: 'C0NOPE' }, 'channel_not_found'], [{ files, channel_id: 'C0OLD' }, 'is_archived'], [{ files, channel_id: 'C0WATER' }, 'not_in_channel'],
    [{ files, channel_id: 'C0DEPLOYS', thread_ts: fake.ts(0, 200) }, 'thread_not_found'], [{ files, thread_ts: fake.ROOT }, 'invalid_arguments'],
    [{ files, channel_id: 'C0DEPLOYS', blocks: '[{"type":"section","text":{"type":"mrkdwn","text":"hi"}}]' }, 'invalid_blocks'],
    [{ files, channel_id: 'C0DEPLOYS', blocks: JSON.stringify([{ type: 'rich_text', elements: [{ type: 'rich_text_section', elements: [{ type: 'user', id: 'U0INES' }] }] }]) }, 'invalid_blocks'],
  ]) assert.strictEqual((await api('files.completeUploadExternal', params)).error, error, JSON.stringify(params));
  assert.strictEqual((await api('files.completeUploadExternal', { files, channel_id: 'C0DEPLOYS' }, 'xoxp-0000-not-the-one')).error, 'invalid_auth');
  slack.mode.scopes = fake.SCOPES.filter((x) => x !== 'files:write');
  assert.deepStrictEqual([(await api('files.completeUploadExternal', { files, channel_id: 'C0DEPLOYS' })).needed, (await api('files.getUploadURLExternal', { filename: 'a.png', length: '4' })).error], ['files:write', 'missing_scope']);
  slack.mode.scopes = null;
  assert.deepStrictEqual(slack.posted, [], 'a refusal posts nothing');
  // A comment wins over blocks, as the reference says; the answer names the files; a file is in a message once.
  assert.deepStrictEqual(await api('files.completeUploadExternal', { files, channel_id: 'C0DEPLOYS', thread_ts: fake.ROOT, initial_comment: 'see <@U0INES>', blocks }), { ok: true, files: [{ id: 'F0UP001', title: 'A pixel' }] });
  assert.deepStrictEqual(slack.posted, [{ channel: 'C0DEPLOYS', thread_ts: fake.ROOT, text: 'see <@U0INES>', files: [{ id: 'F0UP001', name: 'a.png', title: 'A pixel', size: fake.PNG.length }] }]);
  assert.strictEqual((await api('files.completeUploadExternal', { files, channel_id: 'C0DEPLOYS' })).error, 'file_not_found');
  const got = await fetch(`${slack.base}/files/F0UP001/full`, { headers: { authorization: `Bearer ${slack.token}` } });
  assert.deepStrictEqual([got.status, got.headers.get('content-type'), Buffer.from(await got.arrayBuffer()).equals(fake.PNG)], [200, 'image/png', true]);
});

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
  const bad = await cli('slack', 'draft', 'not a link', 'x');
  assert.deepStrictEqual([bad.code, /aimeros slack draft <permalink \| channel> "<text>"/.test(bad.err)], [1, true]);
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

  // A channel, by the verb: its pane is the channel's, whatever named it; a draft for it never posts.
  const ch = await cli('slack', 'channel', '#deploys');
  assert.strictEqual(ch.code, 0, ch.err);
  assert.strictEqual((await t.get('/api/state')).spaces.find((s) => s.id === S).panes.find((x) => x.id === ch.out).url, 'plugin:slack/channel?channel=C0DEPLOYS');
  assert.strictEqual((await cli('slack', 'channel', 'https://acme.slack.com/archives/C0DEPLOYS')).out, ch.out, 'its link is the same pane');
  const none = await cli('slack', 'channel', 'nope');
  assert.deepStrictEqual([none.code, /no channel named #nope/.test(none.err)], [1, true]);
  const n0 = slack.posted.length;
  assert.match((await cli('slack', 'draft', 'deploys', 'Shipping at noon.')).out, /^Draft left in the pane of #deploys\. Nothing was posted/);
  const say = (body, headers = {}) => fetch(`${t.url}${G}/channel/send`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(async (x) => [x.status, (await x.json()).error || 'ok']);
  assert.deepStrictEqual(await say({ channel: 'C0DEPLOYS', text: 'Shipping at noon.', confirm: true }), [403, 'not sent: a message is posted from the pane, by the user']);
  assert.deepStrictEqual(await say({ channel: 'C0DEPLOYS', text: 'Shipping at noon.' }, { origin: t.url }), [428, 'not sent: a message is posted only after the user confirmed it']);
  assert.strictEqual(slack.posted.length, n0);
  assert.deepStrictEqual(await say({ channel: 'C0DEPLOYS', text: 'Shipping at noon.', confirm: true }, { origin: t.url }), [200, 'ok']);
  assert.deepStrictEqual(slack.posted[n0], { channel: 'C0DEPLOYS', text: 'Shipping at noon.' });

  // A reaction: not from a script, not from another site; from the pane, yes.
  const react = (body, headers = {}) => fetch(`${t.url}${G}/react`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(async (x) => [x.status, (await x.json()).error || 'ok']);
  const tada = { channel: 'C0DEPLOYS', ts: slack.ROOT, name: 'tada', on: true };
  assert.deepStrictEqual(await react(tada), [403, 'not sent: a reaction is put from the pane, by the user']);
  assert.deepStrictEqual(await react(tada, { origin: 'https://evil.example' }), [403, 'foreign origin']);
  assert.match((await cli('slack', 'react', 'C0DEPLOYS/p1900000000000100', 'tada')).err, /no such verb/);
  assert.deepStrictEqual(slack.reacted, []);
  assert.deepStrictEqual(await react(tada, { origin: t.url }), [200, 'ok']);
  assert.deepStrictEqual(slack.reacted, [tada]);

  // An emoji of the workspace's: its picture through the backend, fetched once, with no token sent for it.
  r = await fetch(`${t.url}${G}/emoji?name=acme-ship`);
  assert.deepStrictEqual([r.status, r.headers.get('content-type'), r.headers.get('x-content-type-options'), r.headers.get('content-security-policy'), r.headers.get('cache-control')], [200, 'image/png', 'nosniff', "default-src 'none'; sandbox", 'private, max-age=86400']);
  assert.strictEqual(Buffer.from(await r.arrayBuffer()).subarray(1, 4).toString(), 'PNG');
  assert.strictEqual((await fetch(`${t.url}${G}/emoji?name=acme-ship`)).status, 200);
  assert.strictEqual((await fetch(`${t.url}${G}/emoji?name=shipped`)).status, 200, 'another name for it is the same picture');
  assert.deepStrictEqual(slack.pictures, [{ name: 'acme-ship', auth: false }, { name: 'acme-ship', auth: false }], 'once per name, and the token did not go with it');
  for (const [name, status] of [['yep', 404], ['lost-alias', 404], ['tada', 404], ['nope', 404], ['a/b', 400], ['', 400], ['../x', 400]]) assert.strictEqual((await fetch(`${t.url}${G}/emoji?name=${encodeURIComponent(name)}`)).status, status, name);
  assert.strictEqual(slack.pictures.length, 2);
  for (const at of [`${G}/channel?channel=C0DEPLOYS`, `${G}/emojis`, `${G}/channel/state?channel=C0DEPLOYS`]) { const text = await (await fetch(t.url + at)).text(); assert.ok(!text.includes(slack.token) && !text.includes('xoxp-0000') && !text.includes(`${slack.base}/emoji/`), at); }

  // A file for a draft: from the pane only, and back to a browser only as the picture of the draft it is in.
  const att = (body, headers = {}) => fetch(`${t.url}${G}/attach`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(async (x) => [x.status, await x.json()]);
  const piece = { channel: 'C0GEN', name: 'shot.png', size: fake.PNG.length, at: 0, data: fake.PNG.toString('base64') };
  assert.deepStrictEqual(await att(piece), [403, { error: 'not sent: a file is attached from the pane, by the user' }]);
  assert.deepStrictEqual(await att(piece, { origin: 'https://evil.example' }), [403, { error: 'foreign origin' }]);
  const [code, a] = await att(piece, { origin: t.url });
  assert.deepStrictEqual([code, a.draft.files.map((f) => [f.name, f.image, f.by])], [200, [['shot.png', true, 'user']]]);
  r = await fetch(`${t.url}${G}/attached?channel=C0GEN&id=${a.up}`);
  assert.deepStrictEqual([r.status, r.headers.get('content-type'), r.headers.get('content-disposition'), r.headers.get('x-content-type-options'), r.headers.get('content-security-policy'), r.headers.get('cache-control')], [200, 'image/png', 'inline', 'nosniff', "default-src 'none'; sandbox", 'private, max-age=3600']);
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(fake.PNG));
  // The agent's verb, from its terminal: a page it made, by a path as it sees it. Never anything but a picture or a PDF.
  fs.writeFileSync(path.join(t.folder, 'report.pdf'), PDF);
  fs.writeFileSync(path.join(t.folder, 'notes.txt'), TXT);
  const left = await cli('slack', 'draft', 'general', 'The report.', '--file', 'report.pdf');
  assert.strictEqual(left.code, 0, left.err);
  assert.match(left.out, /^Draft left in the pane of #general with a file \(report\.pdf\)\. Nothing was posted/);
  const no = await cli('slack', 'draft', 'general', 'x', '--file', 'notes.txt');
  assert.deepStrictEqual([no.code, no.err], [1, 'aimeros: --file notes.txt: only a picture (png, jpeg, gif, webp) or a PDF goes with a draft']);
  const gd = (await t.get(`${G}/channel/state?channel=C0GEN`)).draft;
  assert.deepStrictEqual([gd.text, gd.files.map((f) => [f.name, f.by, f.image])], ['The report.', [['shot.png', 'user', true], ['report.pdf', 'agent', false]]]);
  for (const [q, status] of [[`channel=C0GEN&id=${gd.files[1].id}`, 415], [`channel=C0DEPLOYS&id=${a.up}`, 404], [`channel=C0GEN&ts=${slack.ROOT}&id=${a.up}`, 404], ['channel=C0GEN&id=../local.json', 404], ['channel=C0GEN', 404], [`id=${a.up}`, 400]]) assert.strictEqual((await fetch(`${t.url}${G}/attached?${q}`)).status, status, q);
  // Sent by the user from the pane: one message, and nothing of it is kept here after.
  const n1 = slack.posted.length, both = { channel: 'C0GEN', text: 'The report.', files: gd.files.map((f) => f.id), confirm: true };
  assert.deepStrictEqual(await say(both), [403, 'not sent: a message is posted from the pane, by the user']);
  assert.deepStrictEqual(await say(both, { origin: t.url }), [200, 'ok']);
  assert.deepStrictEqual([slack.posted.length, slack.posted[n1].channel, slack.posted[n1].text, slack.posted[n1].files.map((f) => f.name)], [n1 + 1, 'C0GEN', 'The report.', ['shot.png', 'report.pdf']]);
  assert.ok(slack.uploads.every((u) => !u.auth) && slack.calls.filter((c) => c.method === 'upload').every((c) => !c.auth), 'the token did not go with the bytes');
  assert.strictEqual((await fetch(`${t.url}${G}/attached?channel=C0GEN&id=${a.up}`)).status, 404);
  assert.deepStrictEqual(fs.readdirSync(path.join(t.env.AIMEROS_STATE, 'plugins', 'slack', 'files')), []);

  // Nothing Slack said, and no token, in the server's log.
  assert.ok(!t.log().includes(slack.token) && !/rolled back|Rolling back|courier|Shipping|v2\.4|report|shot\.png/.test(t.log()), t.log());
});
