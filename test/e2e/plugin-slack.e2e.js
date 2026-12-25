// The Slack plugin in a real browser, on a stand-in for Slack's Web API (test/fixtures/slack/fake-slack.js: the
// workspace "acme", made-up people and words): its setup notes in Settings, a thread from a link in the chat,
// pointing at a message, a draft an agent leaves and the reply only the user's two presses post, the inbox,
// search, a GitHub link that opens the GitHub plugin (on the stand-in for gh), Investigate into the
// conversation beside the pane (a stand-in agent that keeps what it was told), a followed thread, and a phone.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const fake = require('../fixtures/slack/fake-slack.js');

const FIX = path.join(__dirname, '..', 'fixtures', 'github');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'am-slack-e2e-'));
const HEARD = path.join(tmp, 'heard.txt');
const STANDIN = path.join(__dirname, '..', 'fixtures', 'plugins', 'claude');
const BIN = path.join(__dirname, '..', '..', 'bin', 'aimeros');
const SHOTS = process.env.SLACK_SHOTS;   // a folder for screenshots (of the stand-in's story only); never committed
const LINK = 'https://acme.slack.com/archives/C0DEPLOYS/p1900000000000100';
const REPLY = 'https://acme.slack.com/archives/C0DEPLOYS/p1900000000000400?thread_ts=1900000000.000100&cid=C0DEPLOYS';
const THREAD = 'plugin:slack/thread?channel=C0DEPLOYS&ts=p1900000000000100';
const PR = 'plugin:github/pr?n=482&repo=kestrel-labs/courier';
let slack, t, page, S, T0, harness;
const outside = []; // the addresses that left for the browser: a new tab the test never lets reach the network

const until = async (f, what, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end;) { try { const v = await f(); if (v) return v; } catch {} await new Promise((r) => setTimeout(r, 60)); }
  assert.fail(`never: ${what}`);
};
const cli = (...args) => new Promise((ok, no) => {
  execFile(process.execPath, [BIN, ...args], { env: { ...t.env, HC_TERMINAL_ID: T0 }, cwd: t.folder }, (err, stdout, stderr) => (err ? no(new Error(stderr || err.message)) : ok(stdout.trim())));
});
const FRAME = '#view .pane.on.plugin iframe';
const frame = (p = page) => p.frameLocator(FRAME);
const panes = (p = page) => p.evaluate((id) => AM.state.spaces.find((s) => s.id === id).panes.map((x) => x.url), S);
const shown = (p = page) => p.evaluate(() => { const n = document.querySelector('#view .pane.on'); const s = AM.space(); const x = n && s.panes.find((q) => q.id === n.dataset.pane); return x ? x.url : null; });
const closeAll = async () => { for (const p of await page.evaluate((id) => AM.state.spaces.find((s) => s.id === id).panes.map((x) => x.id), S)) await t.api('/api/pane/close', { space: S, pane: p }); await until(async () => (await panes()).length === 0, 'the panes closed'); };
const openPane = async (target) => { await t.api('/api/pane/open', { space: S, target }); await until(async () => (await shown()) === target, `${target} is shown`); };
const patch = (settings) => fetch(`${t.url}/api/plugin/settings`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'slack', settings }) });
const heard = () => { try { return fs.readFileSync(HEARD, 'utf8').split('\n').filter(Boolean); } catch { return []; } };
const texts = (sel, p = page) => frame(p).locator(sel).evaluateAll((els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
const toast = (p = page) => frame(p).locator('#toast').evaluate((e) => (e.hidden ? '' : e.textContent));
const shot = async (name, p = page) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await new Promise((r) => setTimeout(r, 300)); await p.screenshot({ path: path.join(SHOTS, `${name}.png`) }); } };
const posts = () => slack.calls.filter((c) => c.method === 'chat.postMessage').length;

test.before(async () => {
  slack = await fake.start();
  // Read by the server the harness starts: where Slack is, how often followed threads are asked, and the stand-in gh.
  Object.assign(process.env, { AIMEROS_SLACK_API: slack.url, AIMEROS_SLACK_POLL_MS: '300', AIMEROS_GH: path.join(FIX, 'fake-gh.js'), FAKE_GH_STORY: 'courier', FAKE_GH_STATE: path.join(tmp, 'gh-state.json') });
  harness = require('./harness');
  t = await harness.open({ spaces: [{ name: '🛟 Ops', tabs: 1, argv: [process.execPath, STANDIN, HEARD] }] });
  page = t.page; S = t.spaces[0].id; T0 = t.spaces[0].tabs[0].terminal;
  await t.context.route(/^https:\/\/([a-z0-9-]+\.)*(slack|github)\.com\//, (r) => r.fulfill({ contentType: 'text/html', body: '<title>outside</title>' }));
  t.context.on('page', async (p) => {
    try { if (!/^https?:/.test(p.url())) await p.waitForURL(/^https?:/, { timeout: 3000 }); } catch {}
    if (/^https:\/\/([a-z0-9-]+\.)*(slack|github)\.com\//.test(p.url())) { outside.push(p.url()); p.close().catch(() => {}); }
  });
  await page.evaluate((x) => AM.select(x), { conv: T0, mode: 'chat' });
});
test.after(async () => { if (t) await t.stop(); if (slack) await slack.stop(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('Settings: the plugin is off and says how to set it up; with no token it says so; a token connects it', async () => {
  await page.evaluate(() => { window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (x) => { window.__copied.push(x); } } }); });
  await page.evaluate(() => AM.emit('settings.open', { section: 'plugins' }));
  await page.locator('.plist .prow[data-plugin=slack] .pgo').click();
  const card = page.locator('.pcard[data-plugin=slack]');
  await card.waitFor();
  // The notes are there before it is on: folded, and read from the server when unfolded.
  const help = page.locator('.phelp[data-plugin-help=slack]');
  assert.strictEqual(await help.evaluate((d) => d.open), false);
  assert.strictEqual((await help.locator('summary').textContent()).trim(), 'How to set this up');
  await help.locator('summary').click();
  await help.locator('.phelpb .pcode pre').first().waitFor();
  const body = await help.locator('.phelpb').innerText();
  assert.match(body, /1\. Create the app[\s\S]*From a manifest[\s\S]*2\. Install it to the workspace[\s\S]*3\. Paste the token[\s\S]*User OAuth Token/);
  assert.match(await help.locator('.phelpb a[href^="https://api.slack.com/apps"]').first().getAttribute('target'), /_blank/);
  await help.locator('.pcode [data-help-copy]').first().click();
  const copied = (await until(() => page.evaluate(() => window.__copied[0]), 'the manifest is copied'));
  assert.match(copied, /^display_information:\n  name: AimerOS\n[\s\S]*oauth_config:\n  scopes:\n    user:\n      - channels:history\n[\s\S]*      - chat:write\nsettings:/);
  assert.doesNotMatch(copied, /bot:|xox/);
  await shot('settings-help');
  // On, with no token: what is wrong, and where to go.
  await page.locator('[data-plugin-on=slack]').click();
  await until(async () => /Slack needs a token/.test(await page.locator('.pwarn[data-plugin-health]').textContent()), 'the warning names the token');
  assert.strictEqual(await help.evaluate((d) => d.open), true, 'the notes stay unfolded across a redraw');
  // A view says the same, and sends the user here.
  await page.keyboard.press('Escape');
  await openPane('plugin:slack/inbox');
  await frame().locator('.setup').waitFor();
  assert.match(await frame().locator('.setup').innerText(), /Slack is not connected yet[\s\S]*Settings → Plugins → Slack/);
  assert.strictEqual(slack.calls.length, 0, 'without a token Slack is never asked');
  // The token, typed in its field: kept on the server, and the page never holds it.
  await page.evaluate(() => AM.emit('settings.open', { section: 'plugins' }));
  await page.locator('.plist .prow[data-plugin=slack] .pgo, .pcard[data-plugin=slack]').first().waitFor();
  if (await page.locator('.plist .prow[data-plugin=slack] .pgo').count()) await page.locator('.plist .prow[data-plugin=slack] .pgo').click();
  const field = page.locator('[data-plugin-set=slack][data-key=token]');
  await field.waitFor();
  assert.strictEqual(await field.getAttribute('type'), 'password');
  await field.fill(slack.token);
  await field.press('Enter');
  await until(async () => (await page.locator('.estat[data-plugin-health]').textContent()) === 'Connected as Robin Vale in acme', 'connected');
  assert.strictEqual(await page.locator('[data-plugin-set=slack][data-key=token]').inputValue(), '', 'the field is empty again, though the caret is still in it');
  assert.match(await page.locator('[data-plugin-set=slack][data-key=token]').getAttribute('placeholder'), /kept on the server/);
  assert.ok(!(await page.evaluate(() => JSON.stringify(AM.state) + JSON.stringify(AM.plugins.list()) + document.documentElement.outerHTML)).includes(slack.token), 'the token is nowhere in the page');
  await shot('settings-connected');
  await page.keyboard.press('Escape');
  await frame().locator('[data-a=retry]').click();
  await frame().locator('.rowm').first().waitFor();
  await closeAll();
});

test('a thread: a Slack link in the chat opens it in a pane, with who said what, and "Open in Slack" leaves', async () => {
  await until(() => page.evaluate(() => AM.plugins.list().some((p) => p.id === 'slack' && p.links.length === 1)), 'the page knows the addresses Slack takes');
  await t.api('/api/say', { to: T0, text: `echo see ${LINK}` });
  await page.locator(`#msgs a[href="${LINK}"]`).last().click();
  await until(async () => (await shown()) === THREAD, 'the thread is the pane shown');
  assert.deepStrictEqual(outside, [], 'nothing left for the browser');
  await frame().locator('.msg').first().waitFor();
  assert.deepStrictEqual(await texts('.top .where'), ['#deploysacme']);
  assert.deepStrictEqual(await texts('.msg .who'), ['Ines Calder', 'Jonas Brandt', 'deploy-bot', 'Priya', 'Robin Vale']);
  // The first message: bold, code, a mention by name, a GitHub chip, an emoji, a picture, reactions.
  const first = frame().locator('.msg').first();
  assert.strictEqual(await first.locator('.tx b').first().textContent(), 'courier');
  assert.strictEqual(await first.locator('.tx code').first().textContent(), 'v2.4.1');
  assert.strictEqual(await first.locator('.tx .at').textContent(), '@Robin Vale');
  assert.match(await first.locator('.tx').textContent(), /can you look\? 👀$/);
  assert.deepStrictEqual(await first.locator('.rx').evaluateAll((els) => els.map((e) => [e.textContent.replace(/\s+/g, ' ').trim(), e.classList.contains('mine')])), [['👀 2', true], ['👍 1', false]]);
  const img = first.locator('a.pic img');
  await until(() => img.evaluate((i) => i.complete && i.naturalWidth > 0), 'the picture came through the backend');
  assert.match(await img.getAttribute('src'), /^\/api\/plugins\/slack\/file\?id=F0SHOT&v=thumb$/);
  // A quote and a block of code; a bot's attachment; a channel, a link, a file to download and one kept elsewhere.
  const second = frame().locator('.msg').nth(1);
  assert.strictEqual(await second.locator('blockquote').textContent(), 'retries exhausted after 5 attempts');
  assert.match(await second.locator('pre').textContent(), /^ERR queue: timeout after 30000ms\n {2}at Worker\.poll/);
  assert.match(await frame().locator('.msg').nth(2).innerText(), /deploy-bot[\s\S]*APP[\s\S]*Rollback started[\s\S]*courier → v2\.4\.0/i);
  const fourth = frame().locator('.msg').nth(3);
  assert.strictEqual(await fourth.locator('.tx .at.ch').textContent(), '#general');
  assert.strictEqual(await fourth.locator('a.file[download]').getAttribute('href'), '/api/plugins/slack/file?id=F0NOTES&v=full');
  assert.strictEqual(await fourth.locator('a.file:not([download])').getAttribute('href'), 'https://acme.slack.com/files/U0ROBIN/F0DRIVE/postmortem');
  assert.match(await frame().locator('.msg').nth(4).innerText(), /Robin Vale[\s\S]*\(edited\)|edited/);
  // The pane's name, and nothing of Slack's own addresses or the token in the view.
  await until(async () => /#deploys · Ines Calder/.test(await page.locator('.ptabs .ptab.on').innerText()), 'the pane is named by the channel and who started the thread');
  const html = await frame().locator('html').evaluate((e) => e.outerHTML);
  assert.ok(!html.includes(slack.token) && !html.includes(`${slack.base}/files/`), 'no token and no address of a file in the view');
  await shot('thread');
  await frame().locator('.top [data-a=ext]').click();
  await until(() => outside.includes(LINK), `"Open in Slack" went to Slack (got ${JSON.stringify(outside)})`);
  outside.length = 0;
});

test('a reply\'s link lands on that reply, in the pane of its thread', async () => {
  await t.api('/api/say', { to: T0, text: `echo and ${REPLY}` });
  await page.locator(`#msgs a[href="${REPLY}"]`).last().click();
  await until(async () => (await frame().locator('.msg.focus').getAttribute('data-ts').catch(() => null)) === '1900000000.000400', 'the reply is marked');
  assert.strictEqual((await panes()).filter((u) => u.startsWith('plugin:slack/thread')).length <= 2, true);
  await closeAll();
  await openPane(THREAD);
  await frame().locator('.msg').first().waitFor();
});

test('pointing at a message: the reference says the channel, who and when, the words, and its permalink', async () => {
  await page.evaluate(() => { window.__refs = []; AM.on('pane.ref', (r) => window.__refs.push(r)); });
  await until(() => frame().locator('html').evaluate(() => !!window.aimerosPick), 'the eye, added by the server');
  await page.click('#addr [data-target]');
  const msg = frame().locator('.msg').nth(1);
  await msg.locator('.tx').hover();
  await msg.locator('.tx').click({ position: { x: 20, y: 8 } });
  const ref = await until(() => page.evaluate(() => window.__refs[0]), 'a reference');
  assert.deepStrictEqual(Object.keys(ref).sort(), ['kind', 'label', 'pane', 'src', 'text', 'url']);
  assert.strictEqual(ref.kind, 'slack message');
  assert.match(ref.label, /^Slack · #deploys · Jonas Brandt · [A-Z][a-z]{2} \d{1,2}, 2030, \d\d:\d\d$/);
  assert.strictEqual(ref.text, 'It was fine yesterday. retries exhausted after 5 attempts ERR queue: timeout after 30000ms at Worker.poll (worker.ts:88)');
  assert.strictEqual(ref.url, 'https://acme.slack.com/archives/C0DEPLOYS/p1900000000000200?thread_ts=1900000000.000100&cid=C0DEPLOYS');
  assert.strictEqual(ref.src, THREAD);
  assert.strictEqual(await page.locator('#atts .att.ref').count(), 1, 'a chip in the tray');
  await shot('pick-ref');
  while (await page.locator('#atts .att.ref [data-unatt]').count()) await page.locator('#atts .att.ref [data-unatt]').first().click();
});

test('a draft: the agent leaves it in the pane; only Send and then Post reply post it, once, as typed', async () => {
  const pane = await cli('slack', 'draft', REPLY, 'Rolling back now, will report in 10.');
  assert.match(pane, /^Draft left in the pane of the thread in #deploys\. Nothing was posted/);
  const ta = frame().locator('.reply textarea');
  await until(async () => (await ta.inputValue()) === 'Rolling back now, will report in 10.', 'the draft shows in the pane that is open');
  assert.strictEqual((await panes()).filter((u) => u === THREAD).length, 1, 'the same pane');
  assert.strictEqual(await frame().locator('.reply .from').innerText(), 'Draft from the agent. Read it, change it, then send it yourself.');
  assert.strictEqual(await frame().locator('.reply .as').innerText(), 'Posts as Robin Vale in #deploys');
  assert.strictEqual(posts(), 0, 'nothing was posted');
  await shot('draft-from-agent');
  // The user changes it: theirs now, and kept on the server.
  await ta.fill('Rolling back now. Will report in 10 min.');
  await until(async () => (await t.get(`/api/plugins/slack/thread/state?channel=C0DEPLOYS&ts=${slack.ROOT}`)).draft.by === 'user', 'the edit is kept');
  assert.strictEqual(await frame().locator('.reply .from').isHidden(), true);
  // Send asks first. Cancel posts nothing.
  await frame().locator('[data-a=send]').click();
  await frame().locator('.confirm [data-a=post]').waitFor();
  assert.match(await frame().locator('.confirm p').innerText(), /^Post this reply in #deploys as Robin Vale\? Everyone in the conversation sees it/);
  assert.strictEqual(posts(), 0, 'Send alone posts nothing');
  await shot('send-confirm');
  await frame().locator('.confirm [data-a=cancel]').click();
  await new Promise((r) => setTimeout(r, 300));
  assert.strictEqual(await frame().locator('.confirm').isHidden(), true);
  assert.strictEqual(posts(), 0);
  // Typing after Send takes the question away: what is confirmed is what was read.
  await frame().locator('[data-a=send]').click();
  await ta.press('End');
  await ta.type(' 🙏');
  assert.strictEqual(await frame().locator('.confirm').isHidden(), true);
  await frame().locator('[data-a=send]').click();
  await frame().locator('.confirm [data-a=post]').click();
  await until(() => posts() === 1, 'the reply is posted');
  assert.deepStrictEqual(slack.posted, [{ channel: 'C0DEPLOYS', thread_ts: slack.ROOT, text: 'Rolling back now. Will report in 10 min. 🙏' }]);
  await until(async () => (await texts('.msg .tx')).pop() === 'Rolling back now. Will report in 10 min. 🙏', 'the reply shows in the thread');
  assert.strictEqual(await ta.inputValue(), '');
  assert.strictEqual((await t.get(`/api/plugins/slack/thread/state?channel=C0DEPLOYS&ts=${slack.ROOT}`)).draft, null);
  await new Promise((r) => setTimeout(r, 500));
  assert.strictEqual(posts(), 1, 'once');
});

test('a GitHub link in a message is a chip, and opens the GitHub plugin\'s view', async () => {
  await t.api('/api/plugin/enable', { id: 'github', on: true });
  await until(() => page.evaluate(() => AM.plugins.list().some((p) => p.id === 'github' && p.links.length > 0)), 'GitHub takes its addresses');
  const chip = frame().locator('.msg').first().locator('a.chip.gh[data-gh=pr]');
  assert.strictEqual((await chip.textContent()).trim(), 'PR 482');
  assert.strictEqual(await chip.getAttribute('href'), 'https://github.com/kestrel-labs/courier/pull/482');
  assert.strictEqual(await frame().locator('.msg').nth(3).locator('a.chip.gh[data-gh=issue]').getAttribute('href'), 'https://github.com/kestrel-labs/courier/issues/467');
  await chip.click();
  await until(async () => (await shown()) === PR, 'the pull request is the pane shown');
  await frame().locator('.ph h1').waitFor();
  assert.deepStrictEqual([await panes(), outside], [[THREAD, PR], []]);
  await t.api('/api/pane/close', { space: S, pane: await page.evaluate(() => document.querySelector('#view .pane.on').dataset.pane) });
  await until(async () => (await shown()) === THREAD, 'back on the thread');
});

test('Investigate: the message goes to the conversation beside the pane, as a reference; only on the press', async () => {
  assert.deepStrictEqual(heard().filter((l) => /pane-ref/.test(l)), []);
  await frame().locator('.msg').nth(1).locator('[data-a=investigate]').click();
  await until(async () => /^Sent to /.test(await toast()), 'the view says who it went to');
  const line = await until(() => heard().find((l) => /pane-ref/.test(l)), 'the agent read the line');
  assert.match(line, /^Investigate this Slack message: <pane-ref pane="#deploys · Ines Calder" src="plugin:slack\/thread\?channel=C0DEPLOYS&amp;ts=p1900000000000100" kind="slack message" label="Slack · #deploys · Jonas Brandt · [^"]+" url="https:\/\/acme\.slack\.com\/archives\/C0DEPLOYS\/p1900000000000200\?thread_ts=1900000000\.000100&amp;cid=C0DEPLOYS">It was fine yesterday\. retries exhausted after 5 attempts ERR queue: timeout after 30000ms at Worker\.poll \(worker\.ts:88\)<\/pane-ref>$/);
  assert.strictEqual(heard().filter((l) => /pane-ref/.test(l)).length, 1, 'once');
  // The words before it are the user's: a setting.
  await patch({ prompt: 'Investigue esta mensagem do Slack:' });
  await frame().locator('.msg').first().locator('[data-a=investigate]').click();
  await until(() => heard().some((l) => /^Investigue esta mensagem do Slack: <pane-ref .*Ines Calder/.test(l)), 'told in the user\'s words');
  await patch({ prompt: null });
});

test('follow: the toggle is kept, a new reply shows in the open pane by itself, and unfollow stops it', async () => {
  const tgl = frame().locator('.top [data-a=follow]');
  assert.strictEqual(await tgl.getAttribute('aria-pressed'), 'false');
  await tgl.click();
  await until(async () => (await frame().locator('.top [data-a=follow]').getAttribute('aria-pressed')) === 'true', 'following');
  assert.match(await toast(), /^Following: a new reply here sends a notification/);
  assert.strictEqual((await t.get(`/api/plugins/slack/thread/state?channel=C0DEPLOYS&ts=${slack.ROOT}`)).following, true);
  const n = (await texts('.msg')).length;
  slack.say('C0DEPLOYS', slack.ROOT, { user: 'U0PRIYA', text: 'Postmortem at *15:00*.' });
  await until(async () => (await texts('.msg .tx')).pop() === 'Postmortem at 15:00.', 'the reply shows without a refresh', 15000);
  assert.strictEqual((await texts('.msg')).length, n + 1);
  await shot('following');
  // It is still followed after the view is loaded again.
  await page.locator('#addr [data-reload]').click().catch(() => {});
  await until(async () => (await frame().locator('.top [data-a=follow]').getAttribute('aria-pressed').catch(() => null)) === 'true', 'still following');
  await frame().locator('.top [data-a=follow]').click();
  await until(async () => (await frame().locator('.top [data-a=follow]').getAttribute('aria-pressed')) === 'false', 'not following');
  assert.strictEqual((await t.get(`/api/plugins/slack/thread/state?channel=C0DEPLOYS&ts=${slack.ROOT}`)).following, false);
});

test('the inbox: mentions, unread direct messages and bookmarks in one list, newest first; a filter; more; a tap opens the thread', async () => {
  await closeAll();
  await openPane('plugin:slack/inbox');
  await frame().locator('.rowm').first().waitFor();
  assert.deepStrictEqual(await texts('.seg [data-a=filter]'), ['All', 'Mentions 20+', 'Direct messages 2', 'Bookmarks 2']);
  assert.strictEqual(await frame().locator('.rowm').count(), 20);
  const row = (i) => frame().locator('.rowm').nth(i).evaluate((a) => ['.rh b', '.rh .in', '.sn', '.why'].map((q) => (a.querySelector(q) ? a.querySelector(q).textContent.trim() : '')));
  assert.deepStrictEqual(await row(0), ['Ines Calder', '#general', '@Robin Vale standup item 45: review the courier retry budget', 'Mention']);
  assert.match(await frame().locator('.morel').innerText(), /Load more[\s\S]*4 older/);
  await shot('inbox');
  // Direct messages: who, what, how many unread.
  await frame().locator('.seg [data-k=dms]').click();
  assert.deepStrictEqual([await row(0), await row(1)], [['Ines Calder', '@Ines Calder', 'Never mind, Jonas has it 👍', '2 unread'], ['Ines Calder', '@Ines Calder', 'Are you around for the rollback?', 'Unread']]);
  assert.match(await frame().locator('.rowm time').first().textContent(), /^Mar 17, 2030, \d\d:\d\d$/);
  await frame().locator('.seg [data-k=saved]').click();
  assert.deepStrictEqual([await row(0), await row(1)], [['Priya', '#infra-oncall', 'Rotating the staging certificates tonight.', '🔖 Bookmarked'], ['Jonas Brandt', '#deploys', 'It was fine yesterday. retries exhausted after 5 attempts ERR queue: timeout after 30000ms at Worker.poll (worker.ts:88)', '🔖 Bookmarked']]);
  // More: the next page of the list that has one, until the end.
  await frame().locator('.seg [data-k=all]').click();
  await frame().locator('[data-a=more]').click();
  await until(async () => (await frame().locator('.rowm').count()) === 40, 'a second page');
  await frame().locator('[data-a=more]').click();
  await until(async () => (await frame().locator('.rowm').count()) === 50, 'the whole of it: 46 mentions, 2 direct messages, 2 bookmarks');
  assert.strictEqual(await frame().locator('[data-a=more]').count(), 0);
  const ts = await frame().locator('.rowm').evaluateAll((els) => els.map((e) => Number(e.dataset.ts)));
  assert.deepStrictEqual(ts, [...ts].sort((a, b) => b - a), 'newest first');
  // A row is pointable too, and a tap opens its thread, on that message.
  assert.match(JSON.parse(await frame().locator('.rowm').last().getAttribute('data-aimeros-ref')).label, /^Slack · #deploys · /);
  await frame().locator('.seg [data-k=saved]').click();
  await frame().locator('.rowm').nth(1).click();
  await until(async () => (await shown()) === THREAD, 'the thread of the bookmarked reply');
  await until(async () => (await frame().locator('.msg.focus').getAttribute('data-ts').catch(() => null)) === '1900000000.000200', 'on the reply that was bookmarked');
  assert.deepStrictEqual(outside, []);
});

test('search: Slack\'s operators, how many there are, more, and the other order', async () => {
  await openPane('plugin:slack/search');
  const input = frame().locator('.find input');
  await input.waitFor();
  assert.match(await frame().locator('.empty').innerText(), /Search Slack[\s\S]*in:#channel[\s\S]*from:@name/);
  await input.fill('in:#deploys timeout');
  await input.press('Enter');
  await until(async () => (await frame().locator('.count').innerText().catch(() => '')) === '2 results', 'two results');
  assert.deepStrictEqual(await frame().locator('.rowm').evaluateAll((els) => els.map((a) => [a.querySelector('.rh b').textContent, a.querySelector('.rh .in').textContent, a.querySelector('.sn').textContent.slice(0, 24)])), [['Priya', '#deploys', 'See #general and the run'], ['Jonas Brandt', '#deploys', 'It was fine yesterday. r']]);
  await input.fill('standup');
  await input.press('Enter');
  await until(async () => (await frame().locator('.count').innerText().catch(() => '')) === '45 results · 20 shown', '45 results');
  await frame().locator('[data-a=more]').click();
  await until(async () => (await frame().locator('.rowm').count()) === 40, 'the next page');
  await frame().locator('[data-a=more]').click();
  await until(async () => (await frame().locator('.rowm').count()) === 45, 'the last page');
  assert.strictEqual(await frame().locator('[data-a=more]').count(), 0);
  assert.strictEqual(await frame().locator('.count').innerText(), '45 results');
  await shot('search');
  await frame().locator('[data-a=sort][data-k=best]').click();
  await until(async () => /standup item 1:/.test((await texts('.rowm'))[0] || ''), 'the other order');
  assert.deepStrictEqual(slack.calls.filter((c) => c.method === 'search.messages').pop().params.sort, 'score');
  await input.fill('zzz-nothing');
  await input.press('Enter');
  await until(async () => /Nothing found/.test(await frame().locator('.empty').innerText().catch(() => '')), 'nothing found says so');
  // A result opens its thread.
  await input.fill('lunch');
  await input.press('Enter');
  await frame().locator('.rowm').first().click();
  await until(async () => (await shown()) === 'plugin:slack/thread?channel=D0JONAS&ts=p1900000100000001', 'the direct message');
  await until(async () => (await texts('.top .where'))[0] === '@Jonas Brandtacme', 'named by the person');
});

test('Slack refuses the token later: the view says so, and nothing else breaks', async () => {
  slack.mode.invalid = true;
  await openPane('plugin:slack/thread?channel=G0INFRA&ts=p1900000500000001');
  await until(async () => /Slack does not know this token|not connected/i.test(await frame().locator('.empty').innerText().catch(() => '')), 'the refusal is shown');
  slack.mode.invalid = false;
  await frame().locator('[data-a=retry]').click();
  await frame().locator('.msg').first().waitFor();
  assert.deepStrictEqual(await texts('.msg .who'), ['Priya']);
});

test('a phone: the thread reads in a narrow pane, and a reply takes the same two presses', async () => {
  await closeAll();
  const p = await t.newPage({ viewport: harness.PHONE });
  await p.evaluate(() => window.AM.phone('panes'));
  await t.api('/api/pane/open', { space: S, target: THREAD });
  await frame(p).locator('.msg').first().waitFor();
  const wide = await frame(p).locator('html').evaluate((e) => [e.scrollWidth, e.clientWidth]);
  assert.ok(wide[0] <= wide[1] + 1, `nothing wider than the pane (${wide})`);
  const small = await frame(p).locator('.top button, .top a.btn, .reply [data-a=send], .msg [data-a=investigate]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).filter((r) => r.width && (r.width < 32 || r.height < 32)).length);
  assert.strictEqual(small, 0, 'every control is big enough for a finger');
  await shot('thread-phone', p);
  const before = posts();
  const ta = frame(p).locator('.reply textarea');
  await ta.fill('From the phone.');
  await frame(p).locator('[data-a=send]').evaluate((b) => b.click());
  await until(() => frame(p).locator('.confirm [data-a=post]').count(), 'the question');
  assert.strictEqual(posts(), before);
  await shot('send-confirm-phone', p);
  await frame(p).locator('.confirm [data-a=post]').evaluate((b) => b.click());
  await until(() => posts() === before + 1, 'posted from the phone');
  assert.strictEqual(slack.posted[slack.posted.length - 1].text, 'From the phone.');
  await p.close();
});

test('the console stayed clean, and the token never reached a browser', async () => {
  assert.deepStrictEqual(t.errors.filter((e) => !/sandbox|Blocked a frame|Failed to load resource|net::ERR/i.test(e)), []);
  assert.ok(slack.calls.every((c) => c.auth), 'every call to Slack carried the token, from the server');
  assert.ok(!t.log().includes(slack.token), 'and the server\'s log does not have it');
});
