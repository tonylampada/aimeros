// The Slack plugin in a real browser, on a stand-in for Slack's Web API (test/fixtures/slack/fake-slack.js: the
// workspace "acme", made-up people and words): its setup notes in Settings, a thread from a link in the chat,
// pointing at a message, a draft an agent leaves and the reply only the user's two presses post, the inbox,
// search, a GitHub link that opens the GitHub plugin (on the stand-in for gh), Investigate into the
// conversation beside the pane (a stand-in agent that keeps what it was told), a followed thread, a channel as
// a conversation (by its link, its name, older messages, new ones by themselves, a message to it), reactions
// and the workspace's own emoji, a draft written in Markdown (shown as Slack will show it, posted as Slack's
// formatted text), the files of a draft (a picture pasted, a file dropped or picked, each with its ✕; sent with
// the words as one message; an agent's picture; the limits; a token without the scope), and a phone.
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
const CHANNEL_LINK = 'https://acme.slack.com/archives/C0DEPLOYS';
const CHANNEL = 'plugin:slack/channel?channel=C0DEPLOYS';
const GENERAL = 'plugin:slack/channel?channel=C0GEN';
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
// Where a channel's pane is scrolled: at the newest, and how far from the top.
const scroll = (p = page) => frame(p).locator('.scr').evaluate((s) => ({ top: s.scrollTop, end: s.scrollHeight - s.scrollTop - s.clientHeight < 80 }));
// Files handed to the view the way a browser does it, made in the view's own page: [{ name, type, b64 | size }].
// how: 'paste' (the clipboard, on what has the focus) or 'drop' (dragged over `sel`, then dropped) → for a drop,
// whether the box said it would take them while they were over the pane.
const give = (how, files, sel = '.reply textarea', p = page) => frame(p).locator(sel).evaluate((el, a) => {
  const dt = new DataTransfer();
  for (const f of a.files) dt.items.add(new File([f.b64 ? Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0)) : new Uint8Array(f.size)], f.name, { type: f.type || '' }));
  if (a.how === 'paste') return el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
  const over = !!document.querySelector('.reply.drop');
  el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  return over;
}, { how, files });
// Made-up files: the stand-in's pixel as a screenshot, and a page.
const PIC = { name: 'image.png', type: 'image/png', b64: fake.PNG.toString('base64') };
const PDF = Buffer.from('%PDF-1.4\n% a made-up page\n%%EOF\n');
// A longer one: more than a view sends in one request, so it goes in three pieces.
const LONG_PDF = Buffer.concat([PDF, Buffer.alloc(1536 * 1024, 32)]), LONG_SIZE = `${(LONG_PDF.length / 1048576).toFixed(1)} MB`;
const chips = (p = page) => frame(p).locator('.reply .atts .af').evaluateAll((els) => els.map((e) => (e.classList.contains('img') ? `[${e.querySelector('img').alt}]` : `${e.querySelector('.an').textContent} ${e.querySelector('small').textContent}`)));
const keptFiles = () => { try { return fs.readdirSync(path.join(t.env.AIMEROS_STATE, 'plugins', 'slack', 'files')); } catch { return []; } };
const draftOf = async (q) => (await t.get(`/api/plugins/slack/${q.includes('ts=') ? 'thread' : 'channel'}/state?${q}`)).draft;
const rx = (msg) => msg.locator('.rx').evaluateAll((els) => els.map((e) => [e.dataset.name, e.textContent.replace(/\s+/g, ' ').trim(), e.classList.contains('mine')]));

test.before(async () => {
  slack = await fake.start();
  // Read by the server the harness starts: where Slack is, how often followed threads are asked, and the stand-in gh.
  Object.assign(process.env, { AIMEROS_SLACK_API: slack.url, AIMEROS_SLACK_POLL_MS: '300', AIMEROS_SLACK_CHANNEL_MS: '500', AIMEROS_GH: path.join(FIX, 'fake-gh.js'), FAKE_GH_STORY: 'courier', FAKE_GH_STATE: path.join(tmp, 'gh-state.json') });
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
  assert.match(copied, /^display_information:\n  name: AimerOS\n[\s\S]*oauth_config:\n  scopes:\n    user:\n      - channels:history\n[\s\S]*      - chat:write\n      - files:write\n      - usergroups:read\nsettings:/);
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
  await until(() => page.evaluate(() => AM.plugins.list().some((p) => p.id === 'slack' && p.links.length === 3)), 'the page knows the addresses Slack takes');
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
  assert.match(await img.getAttribute('src'), /^\/v\/[0-9a-f]{16}\.[\w-]{43}\/api\/plugins\/slack\/file\?id=F0SHOT&v=thumb$/);
  // A quote and a block of code; a bot's attachment; a channel, a link, a file to download and one kept elsewhere.
  const second = frame().locator('.msg').nth(1);
  assert.strictEqual(await second.locator('blockquote').textContent(), 'retries exhausted after 5 attempts');
  assert.match(await second.locator('pre').textContent(), /^ERR queue: timeout after 30000ms\n {2}at Worker\.poll/);
  assert.match(await frame().locator('.msg').nth(2).innerText(), /deploy-bot[\s\S]*APP[\s\S]*Rollback started[\s\S]*courier → v2\.4\.0/i);
  const fourth = frame().locator('.msg').nth(3);
  assert.strictEqual(await fourth.locator('.tx .at.ch').textContent(), '#general');
  // What the view asks for by itself goes by the signature in its address (docs/plugins.md, "Addresses").
  assert.match(await fourth.locator('a.file[download]').getAttribute('href'), /^\/v\/[0-9a-f]{16}\.[\w-]{43}\/api\/plugins\/slack\/file\?id=F0NOTES&v=full$/);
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

test('a channel: its link in the chat opens it as a conversation, the newest at the bottom, with its topic; its name and its id are the same pane', async () => {
  await closeAll();
  await t.api('/api/say', { to: T0, text: `echo look at ${CHANNEL_LINK}` });
  await page.locator(`#msgs a[href="${CHANNEL_LINK}"]`).last().click();
  await until(async () => (await shown()) === CHANNEL, 'the channel is the pane shown');
  assert.deepStrictEqual(outside, [], 'nothing left for the browser');
  await frame().locator('.msg').first().waitFor();
  assert.match((await texts('.top .where'))[0], /^#deploysDeploys and rollbacks +Runbook: https:\/\/runbooks\.example\/courier$/);
  assert.strictEqual(await frame().locator('.top .topic img.emo').getAttribute('alt'), ':acme-ship:', 'the topic\'s emoji is a picture too');
  // Its own messages, oldest first, and the pane is at the newest. Replies are not here: a message says how many.
  assert.deepStrictEqual(await texts('.msg .who'), ['Ines Calder', 'Jonas Brandt', 'Robin Vale', 'deploy-bot']);
  const ts = await frame().locator('.msgs > [data-ts]').evaluateAll((els) => els.map((e) => Number(e.dataset.ts)));
  assert.deepStrictEqual([ts.length, ts], [5, [...ts].sort((a, b) => a - b)]);
  assert.strictEqual((await scroll()).end, true);
  assert.deepStrictEqual((await texts('.thr b')), ['6 replies', '230 replies'], 'the four of the story, and the two the tests above added');
  assert.match((await texts('.thr'))[0], /^6 replies ?Last reply Mar 17, 2030, \d\d:\d\d$/);
  assert.match((await texts('.sys'))[0], /^@Priya has joined the channel/);
  assert.match((await texts('.sep.day'))[0], /^Mar 17, 2030$/);
  // Who wrote through an app is the person; an app's own message is the app.
  const mine = frame().locator('.msg').nth(2), bot = frame().locator('.msg').nth(3);
  assert.deepStrictEqual([await mine.locator('.tag').count(), await bot.locator('.tag').textContent()], [0, 'APP']);
  // The workspace's own emoji are pictures, through the backend; another name of a common one is that one.
  const emo = mine.locator('.tx img.emo');
  assert.deepStrictEqual(await emo.evaluateAll((els) => els.map((e) => [e.getAttribute('src').replace(/^\/v\/[0-9a-f]{16}\.[\w-]{43}\//, '/v/…/'), e.alt])), [['/v/…/api/plugins/slack/emoji?name=acme-ship', ':acme-ship:'], ['/v/…/api/plugins/slack/emoji?name=shipped', ':shipped:']]);
  await until(() => emo.evaluateAll((els) => els.every((i) => i.complete && i.naturalWidth > 0)), 'the pictures came');
  assert.match(await mine.locator('.tx').textContent(), /^v2\.4\.2 is out {3}👍 :not-ours:$/);
  assert.deepStrictEqual(await rx(mine), [['acme-ship', '2', false], ['tada', '🎉 1', true]]);
  assert.strictEqual(await mine.locator('.rx img.emo').count(), 1);
  assert.ok(slack.pictures.length >= 1 && slack.pictures.every((x) => !x.auth), 'no token went for a picture');
  const html = await frame().locator('html').evaluate((e) => e.outerHTML);
  assert.ok(!html.includes(slack.token) && !html.includes(`${slack.base}/files/`) && !html.includes(`${slack.base}/emoji/`), 'no token and no address of Slack\'s in the view');
  await until(async () => (await page.locator('.ptabs .ptab.on').innerText()).trim() === '#deploys', 'the pane is named by the channel');
  await shot('channel');
  // By its name and by its id: the pane that is open.
  assert.strictEqual(await cli('slack', 'channel', '#deploys'), await cli('slack', 'channel', 'C0DEPLOYS'));
  assert.deepStrictEqual(await panes(), [CHANNEL]);
  await frame().locator('.top [data-a=ext]').click();
  await until(() => outside.includes(CHANNEL_LINK), `"Open in Slack" went to the channel (got ${JSON.stringify(outside)})`);
  outside.length = 0;
});

test('a channel: its thread opens from "N replies", and the thread\'s channel leads back; a message is pointable and can be investigated', async () => {
  await frame().locator('.thr').first().click();
  await until(async () => (await shown()) === THREAD, 'the thread is a pane of its own');
  await frame().locator('.msg.root').waitFor();
  await frame().locator('.top .where [data-chan]').click();
  await until(async () => (await shown()) === CHANNEL, 'back on the channel');
  assert.deepStrictEqual((await panes()).sort(), [CHANNEL, THREAD].sort());
  // Pointing at a message of the channel.
  await page.evaluate(() => { window.__refs = []; });
  await until(() => frame().locator('html').evaluate(() => !!window.aimerosPick), 'the eye');
  await page.click('#addr [data-target]');
  const msg = frame().locator('.msg').nth(1);
  await msg.locator('.tx').hover();
  await msg.locator('.tx').click({ position: { x: 20, y: 8 } });
  const ref = await until(() => page.evaluate(() => window.__refs[0]), 'a reference');
  assert.match(ref.label, /^Slack · #deploys · Jonas Brandt · [A-Z][a-z]{2} \d{1,2}, 2030, \d\d:\d\d$/);
  assert.deepStrictEqual([ref.kind, ref.text, ref.url, ref.src], ['slack message', 'Load test notes, run by run', 'https://acme.slack.com/archives/C0DEPLOYS/p1900001000000001', CHANNEL]);
  await shot('channel-pick-ref');
  while (await page.locator('#atts .att.ref [data-unatt]').count()) await page.locator('#atts .att.ref [data-unatt]').first().click();
  const n = heard().filter((l) => /pane-ref/.test(l)).length;
  await frame().locator('.msg').nth(2).locator('[data-a=investigate]').click();
  const line = await until(() => heard().filter((l) => /pane-ref/.test(l))[n], 'the agent read the line');
  assert.match(line, /^Investigate this Slack message: <pane-ref pane="#deploys" src="plugin:slack\/channel\?channel=C0DEPLOYS" kind="slack message" label="Slack · #deploys · Robin Vale · [^"]+" url="https:\/\/acme\.slack\.com\/archives\/C0DEPLOYS\/p1900001500000001">v2\.4\.2 is out/);
});

test('a channel: older messages come going up, and the place is kept; a new message shows by itself; scrolled up, a button says so', async () => {
  await openPane(GENERAL);
  await until(async () => (await frame().locator('.msg').count()) === 40, 'the newest forty');
  assert.match((await texts('.msg .tx')).pop(), /standup item 45:/);
  assert.strictEqual(await frame().locator('[data-a=older]').count(), 1);
  assert.strictEqual((await scroll()).end, true);
  // Up: the page before comes by itself, and what was on screen stays where it was.
  await frame().locator('.scr').evaluate((s) => { s.scrollTop = 0; });
  await until(async () => (await frame().locator('.msg').count()) === 46, 'the six before them');
  assert.ok((await scroll()).top > 100, 'the pane did not jump to the top of what came');
  assert.deepStrictEqual([await frame().locator('[data-a=older]').count(), (await texts('.msgs > .sep')).includes('The beginning of #general')], [0, true]);
  assert.match((await texts('.msg .tx'))[0], /^who is U0ROBIN in the audit log\?$/);
  const ts = await frame().locator('.msg').evaluateAll((els) => els.map((e) => Number(e.dataset.ts)));
  assert.deepStrictEqual(ts, [...ts].sort((a, b) => a - b), 'oldest first, all the way');
  await shot('channel-older');
  // At the newest, someone writes: it shows without a refresh, and the pane stays at the newest.
  await frame().locator('.scr').evaluate((s) => { s.scrollTop = s.scrollHeight; });
  slack.post('C0GEN', { user: 'U0PRIYA', text: 'Lunch is here :tada:' });
  await until(async () => (await texts('.msg .tx')).pop() === 'Lunch is here 🎉', 'the new message shows by itself');
  assert.deepStrictEqual([await frame().locator('.msg').count(), (await scroll()).end, await frame().locator('.newm').isHidden()], [47, true, true]);
  // Reading older ones, another arrives: the place is kept, and a button leads to it.
  await frame().locator('.scr').evaluate((s) => { s.scrollTop = 200; });
  slack.post('C0GEN', { user: 'U0JONAS', text: 'Save me a slice.' });
  await until(() => frame().locator('.newm').isVisible(), '"New messages"');
  assert.strictEqual((await scroll()).end, false);
  await shot('channel-new-messages');
  await frame().locator('.newm').click();
  await until(async () => (await scroll()).end && (await frame().locator('.newm').isHidden()), 'at the newest');
  assert.strictEqual((await texts('.msg .tx')).pop(), 'Save me a slice.');
  // Hidden, it asks Slack nothing; and it never marked anything as read.
  await openPane(CHANNEL);
  await new Promise((r) => setTimeout(r, 700));
  const n = slack.calls.filter((c) => c.method === 'conversations.history' && c.params.channel === 'C0GEN').length;
  await new Promise((r) => setTimeout(r, 1500));
  assert.strictEqual(slack.calls.filter((c) => c.method === 'conversations.history' && c.params.channel === 'C0GEN').length, n, 'a pane that is not on screen does not ask');
  assert.deepStrictEqual(slack.calls.filter((c) => /mark/.test(c.method)), []);
});

test('a channel\'s name opens it: a #channel in a message, and the channel of a row in search', async () => {
  await openPane(THREAD);
  await frame().locator('.msg').nth(3).locator('.tx .at.ch').click();
  await until(async () => (await shown()) === GENERAL, 'the channel a message named');
  await openPane('plugin:slack/search');
  const input = frame().locator('.find input');
  await input.fill('lunch?');
  await input.press('Enter');
  await until(async () => (await texts('.rowm .rh .in'))[0] === '@Jonas Brandt', 'the row');
  await frame().locator('.rowm .rh .in').first().click();
  await until(async () => (await shown()) === 'plugin:slack/channel?channel=D0JONAS', 'the direct message, as a conversation (not the message\'s thread)');
  await until(async () => /^@Jonas Brandt/.test((await texts('.top .where'))[0] || ''), 'named by the person');
  assert.deepStrictEqual(await texts('.msg .tx'), ['lunch?']);
  assert.deepStrictEqual(outside, []);
  // A row of search shows the workspace's emoji as a picture too.
  await openPane('plugin:slack/search');
  await input.fill('v2.4.2');
  await input.press('Enter');
  await until(async () => (await frame().locator('.rowm .sn img.emo').count()) === 2, 'the pictures in the row');
  assert.deepStrictEqual(await texts('.rowm .rh b'), ['Robin Vale']);
});

test('a message to the channel: the agent leaves a draft; only Send and then Post message post it, once, as the user', async () => {
  await openPane(CHANNEL);
  const before = posts();
  assert.match(await cli('slack', 'draft', 'deploys', 'Shipping v2.4.3 at noon.'), /^Draft left in the pane of #deploys\. Nothing was posted/);
  const ta = frame().locator('.reply textarea');
  await until(async () => (await ta.inputValue()) === 'Shipping v2.4.3 at noon.', 'the draft shows in the pane that is open');
  assert.strictEqual((await panes()).filter((u) => u === CHANNEL).length, 1, 'the same pane');
  assert.deepStrictEqual([await frame().locator('.reply .from').innerText(), await frame().locator('.reply .as').innerText(), await ta.getAttribute('placeholder')], ['Draft from the agent. Read it, change it, then send it yourself.', 'Posts as Robin Vale in #deploys', 'Message…']);
  assert.strictEqual(posts(), before, 'nothing was posted');
  await shot('channel-draft-from-agent');
  await ta.fill('Shipping v2.4.3 at noon. :acme-ship:');
  await until(async () => ((await t.get('/api/plugins/slack/channel/state?channel=C0DEPLOYS')).draft || {}).by === 'user', 'the edit is kept');
  await frame().locator('[data-a=send]').click();
  await frame().locator('.confirm [data-a=post]').waitFor();
  assert.match(await frame().locator('.confirm p').innerText(), /^Post this message in #deploys as Robin Vale\? Everyone in the channel sees it/);
  assert.strictEqual(await frame().locator('.confirm [data-a=post]').innerText(), 'Post message');
  assert.strictEqual(posts(), before, 'Send alone posts nothing');
  await shot('channel-send-confirm');
  await frame().locator('.confirm [data-a=cancel]').click();
  await new Promise((r) => setTimeout(r, 300));
  assert.deepStrictEqual([await frame().locator('.confirm').isHidden(), posts()], [true, before]);
  await frame().locator('[data-a=send]').click();
  await frame().locator('.confirm [data-a=post]').click();
  await until(() => posts() === before + 1, 'the message is posted');
  assert.deepStrictEqual(slack.posted[slack.posted.length - 1], { channel: 'C0DEPLOYS', text: 'Shipping v2.4.3 at noon. :acme-ship:' }, 'to the channel, not to a thread');
  await until(async () => /^Shipping v2\.4\.3 at noon\./.test((await texts('.msg .tx')).pop()), 'it shows at the bottom');
  const last = frame().locator('.msg').last();
  assert.deepStrictEqual([await last.locator('.who').textContent(), await last.locator('.tag').count(), await last.locator('.tx img.emo').count(), (await scroll()).end, await ta.inputValue()], ['Robin Vale', 0, 1, true, ''], 'the user\'s, not the app\'s that carried it');
  assert.strictEqual((await t.get('/api/plugins/slack/channel/state?channel=C0DEPLOYS')).draft, null);
  await new Promise((r) => setTimeout(r, 700));
  assert.strictEqual(posts(), before + 1, 'once');
});

test('reactions: a tap puts yours on one or takes it back; "add a reaction" picks one, by name, the workspace\'s too; a refusal goes back', async () => {
  const first = frame().locator('.msg').first();
  assert.deepStrictEqual(await rx(first), [['eyes', '👀 2', true], ['+1', '👍 1', false]]);
  const n = slack.reacted.length;
  // On one somebody else put: yours joins it. Again: taken back. No question either time.
  await first.locator('.rx[data-name="+1"]').click();
  await until(async () => JSON.stringify((await rx(first))[1]) === JSON.stringify(['+1', '👍 2', true]), 'it shows at once');
  await until(() => slack.reacted.length === n + 1, 'Slack was told');
  assert.deepStrictEqual(slack.reacted[n], { channel: 'C0DEPLOYS', ts: slack.ROOT, name: '+1', on: true });
  await new Promise((r) => setTimeout(r, 800));
  assert.deepStrictEqual((await rx(first))[1], ['+1', '👍 2', true], 'and stays when Slack is asked again');
  await first.locator('.rx[data-name="+1"]').click();
  await until(async () => JSON.stringify((await rx(first))[1]) === JSON.stringify(['+1', '👍 1', false]), 'taken back');
  await until(() => slack.reacted.length === n + 2, 'Slack was told');
  assert.deepStrictEqual(slack.reacted[n + 1], { channel: 'C0DEPLOYS', ts: slack.ROOT, name: '+1', on: false });
  // Another one: the list, with the common ones and the workspace's own; found by name.
  await first.locator('.mh [data-a=rx-add]').click();
  const pick = frame().locator('#pick');
  await pick.locator('.pe[data-own]').first().waitFor();
  assert.deepStrictEqual(await pick.locator('h3').evaluateAll((els) => els.map((e) => e.textContent)), ['Common', 'This workspace']);
  assert.deepStrictEqual(await pick.locator('.pe[data-own]').evaluateAll((els) => els.map((e) => e.dataset.name)), ['acme-ship', 'shipped']);
  await until(() => pick.locator('.pe[data-own] img').evaluateAll((els) => els.length === 2 && els.every((i) => i.complete && i.naturalWidth > 0)), 'their pictures');
  await shot('reaction-picker');
  await pick.locator('input').fill('ship');
  await until(async () => JSON.stringify(await pick.locator('.pe').evaluateAll((els) => els.map((e) => e.dataset.name))) === JSON.stringify(['ship', 'shipped', 'acme-ship']), 'found by name');
  await shot('reaction-picker-search');
  await pick.locator('.pe[data-name=acme-ship]').click();
  await until(async () => (await pick.count()) === 0, 'the list closed');
  await until(async () => JSON.stringify((await rx(first))[2]) === JSON.stringify(['acme-ship', '1', true]), 'the reaction is on the message');
  assert.strictEqual(await first.locator('.rx[data-name=acme-ship] img.emo').count(), 1, 'as its picture');
  await until(() => slack.reacted.length === n + 3, 'Slack was told');
  assert.deepStrictEqual(slack.reacted[n + 2], { channel: 'C0DEPLOYS', ts: slack.ROOT, name: 'acme-ship', on: true });
  // The last ones used come first next time; Escape closes.
  await first.locator('.rxs [data-a=rx-add]').click();
  await until(async () => JSON.stringify(await pick.locator('h3').evaluateAll((els) => els.map((e) => e.textContent))) === JSON.stringify(['Recent', 'Common', 'This workspace']), 'recent ones');
  assert.strictEqual(await pick.locator('.pg').first().locator('.pe').first().getAttribute('data-name'), 'acme-ship');
  await pick.locator('input').press('Escape');
  await until(async () => (await pick.count()) === 0, 'closed');
  // Slack refuses (a token that may not react): what showed goes back, and the view says why.
  slack.mode.missing = { 'reactions.add': 'reactions:write' };
  await first.locator('.rx[data-name="+1"]').click();
  await until(async () => /^Not added: the token lacks the scope reactions:write/.test(await toast()), 'the refusal is said');
  assert.deepStrictEqual((await rx(first))[1], ['+1', '👍 1', false], 'back to what it was');
  delete slack.mode.missing;
  await shot('reactions');
  // The same in a thread.
  await openPane(THREAD);
  const root = frame().locator('.msg.root');
  await until(async () => (await rx(root)).length === 3, 'the thread has them');
  await root.locator('.rx[data-name=eyes]').click();
  await until(async () => JSON.stringify((await rx(root))[0]) === JSON.stringify(['eyes', '👀 1', false]), 'mine is taken back');
  await until(() => slack.reacted.some((r) => r.name === 'eyes' && r.on === false), 'Slack was told');
  await root.locator('.rx[data-name=eyes]').click();
  await until(async () => JSON.stringify((await rx(root))[0]) === JSON.stringify(['eyes', '👀 2', true]), 'and put again');
  assert.strictEqual(posts(), slack.posted.length, 'a reaction posts no message');
});

// A daily update as an agent writes one: a title, a list, a sub-list, named links, bold, the workspace's emoji.
const EOD = ['🏡 EOD', '',
  '* 🤖 devbot: went after the **quality** of what the bots hand us to review',
  '  * the [reviewer guides](https://runbooks.example/guide.md) they attach were walls of text ([example](https://runbooks.example/s/abc))',
  '  * bots were testing UI changes on pages with made-up data :acme-ship:',
  '* 🔧 rfslot: I have a WIP ([courier#482](https://github.com/kestrel-labs/courier/pull/482)) that runs it there',
  '* 👀 code reviews'].join('\n');
test('a draft in Markdown: the pane shows it as Slack will, Write brings the words back, and it is posted as formatted text', async () => {
  await openPane(THREAD);
  await frame().locator('.msg').first().waitFor();
  const before = posts(), n = await frame().locator('.msg').count();
  assert.match(await cli('slack', 'draft', LINK, EOD), /^Draft left in the pane of the thread in #deploys\. Nothing was posted/);
  const box = frame().locator('.reply'), pv = box.locator('.pv'), ta = box.locator('textarea');
  const mode = () => box.locator('[data-a=mode]').evaluateAll((els) => els.filter((e) => e.getAttribute('aria-selected') === 'true').map((e) => e.textContent));
  // It is to be read first: the box shows it as Slack will, the sub-items under their item, no mark of Markdown.
  await until(async () => (await pv.locator('ul.rl.in1 li').count()) === 2, 'the draft shows as a list with its sub-list');
  assert.deepStrictEqual(await pv.locator('.rl').evaluateAll((els) => els.map((e) => [e.tagName, e.className, e.children.length])), [['UL', 'rl in0', 1], ['UL', 'rl in1', 2], ['UL', 'rl in0', 2]]);
  assert.deepStrictEqual(await pv.locator('a').evaluateAll((els) => els.map((a) => [a.textContent.trim(), a.getAttribute('href')])),
    [['reviewer guides', 'https://runbooks.example/guide.md'], ['example', 'https://runbooks.example/s/abc'], ['courier#482', 'https://github.com/kestrel-labs/courier/pull/482']]);
  assert.deepStrictEqual([await pv.locator('b').innerText(), await pv.locator('img.emo').getAttribute('alt'), await pv.locator('.rs').innerText()], ['quality', ':acme-ship:', '🏡 EOD\n\n']);
  assert.doesNotMatch(await pv.innerText(), /\*|\]\(|:acme-ship:/);
  const left = await pv.locator('.rl > li:first-child').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
  assert.ok(left[1] >= left[0] + 12 && left[2] === left[0], `the sub-list is set in under its item (${left})`);
  assert.deepStrictEqual([await ta.isHidden(), await mode(), await box.locator('.from').innerText(), posts()], [true, ['Preview'], 'Draft from the agent. Read it, change it, then send it yourself.', before]);
  await shot('draft-formatted');
  // Write: the words as they were written. A change is the user's, and the preview follows it.
  await box.locator('[data-a=mode][data-m=write]').click();
  assert.deepStrictEqual([await ta.inputValue(), await pv.isHidden(), await mode()], [EOD, true, ['Write']]);
  assert.ok((await ta.evaluate((e) => e.getBoundingClientRect().height)) > 100, 'the box is as tall as its words');
  await ta.fill(EOD.replace('👀 code reviews', '👀 code reviews: ~~none~~ *three*'));
  await until(async () => (await t.get(`/api/plugins/slack/thread/state?channel=C0DEPLOYS&ts=${slack.ROOT}`)).draft.by === 'user', 'the edit is kept');
  assert.strictEqual(await box.locator('.from').isHidden(), true);
  await shot('draft-formatted-write');
  await box.locator('[data-a=mode][data-m=read]').click();
  await until(async () => (await pv.locator('s').count()) === 1 && !(await pv.isHidden()), 'the preview has the change');
  assert.deepStrictEqual([await pv.locator('s').innerText(), await pv.locator('i').innerText(), await ta.isHidden()], ['none', 'three', true]);
  // Send asks over the words as they will be posted, even from Write; Cancel posts nothing.
  await box.locator('[data-a=mode][data-m=write]').click();
  await box.locator('[data-a=send]').click();
  await box.locator('.confirm [data-a=post]').waitFor();
  assert.deepStrictEqual([await pv.isHidden(), await ta.isHidden(), await pv.locator('ul.rl.in1 li').count(), posts()], [false, true, 2, before]);
  assert.match(await box.locator('.confirm p').innerText(), /^Post this reply in #deploys as Robin Vale\?/);
  await shot('send-confirm-formatted');
  await box.locator('.confirm [data-a=cancel]').click();
  assert.deepStrictEqual([await box.locator('.confirm').isHidden(), posts()], [true, before]);
  await box.locator('[data-a=send]').click();
  await box.locator('.confirm [data-a=post]').click();
  await until(() => posts() === before + 1, 'the reply is posted');
  // What Slack got: one rich_text block (the stand-in refuses a shape that is not Slack's), the sub-list a list
  // of its own one level in, the links as links; and the same in mrkdwn as the text.
  const sent = slack.posted[slack.posted.length - 1], parts = sent.blocks[0].elements;
  assert.deepStrictEqual([sent.channel, sent.thread_ts, sent.blocks.length, sent.blocks[0].type], ['C0DEPLOYS', slack.ROOT, 1, 'rich_text']);
  assert.deepStrictEqual(parts.map((e) => [e.type, e.style, e.indent, e.elements.length]), [['rich_text_section', undefined, undefined, 1], ['rich_text_list', 'bullet', 0, 1], ['rich_text_list', 'bullet', 1, 2], ['rich_text_list', 'bullet', 0, 2]]);
  assert.deepStrictEqual(parts[2].elements[0].elements.filter((e) => e.type === 'link'), [{ type: 'link', url: 'https://runbooks.example/guide.md', text: 'reviewer guides' }, { type: 'link', url: 'https://runbooks.example/s/abc', text: 'example' }]);
  assert.deepStrictEqual([parts[1].elements[0].elements[1], parts[2].elements[1].elements[1], parts[3].elements[1].elements.slice(1)],
    [{ type: 'text', text: 'quality', style: { bold: true } }, { type: 'emoji', name: 'acme-ship' }, [{ type: 'text', text: 'none', style: { strike: true } }, { type: 'text', text: ' ' }, { type: 'text', text: 'three', style: { italic: true } }]]);
  assert.match(sent.text, /^🏡 EOD\n\n• 🤖 devbot: went after the \*quality\* of [^\n]+\n {4}◦ the <https:\/\/runbooks\.example\/guide\.md\|reviewer guides> /);
  // The thread shows the reply as it was posted, with its list; and the box is empty, a plain box again.
  const last = frame().locator('.msg').last();
  await until(async () => (await frame().locator('.msg').count()) === n + 1 && (await last.locator('.tx ul.rl.in1 li').count()) === 2, 'the reply shows in the thread, as a list');
  assert.deepStrictEqual([await last.locator('.who').textContent(), await last.locator('.tx .rl').count(), await last.locator('.tx a.chip.gh').count(), await last.locator('.tx img.emo').count(), await last.locator('.tx s').innerText()], ['Robin Vale', 3, 1, 1, 'none']);
  await until(async () => (await ta.inputValue()) === '' && !(await ta.isHidden()), 'the box is empty');
  assert.deepStrictEqual([await box.locator('.modes').isHidden(), await pv.isHidden(), (await t.get(`/api/plugins/slack/thread/state?channel=C0DEPLOYS&ts=${slack.ROOT}`)).draft], [true, true, null]);
  await shot('thread-formatted');
  // Words with no formatting have no preview: the box is all there is, as before.
  await ta.fill('Thanks, see https://runbooks.example/courier :tada:');
  await new Promise((r) => setTimeout(r, 900));
  assert.deepStrictEqual([await box.locator('.modes').isHidden(), await pv.isHidden(), await ta.isHidden()], [true, true, false]);
  await ta.fill('Thanks, see **this**');
  await until(async () => !(await box.locator('.modes').isHidden()), 'with formatting, the way to the preview is there');
  assert.deepStrictEqual([await mode(), await ta.isHidden()], [['Write'], false], 'and typing is never interrupted by it');
  await ta.fill('');
  await until(async () => (await t.get(`/api/plugins/slack/thread/state?channel=C0DEPLOYS&ts=${slack.ROOT}`)).draft === null && (await box.locator('.modes').isHidden()), 'nothing is left waiting');
  assert.strictEqual(posts(), before + 1, 'once');
});

test('a draft that names people: the preview shows each mention and the box says who is notified and which @ stays text', async () => {
  await openPane(THREAD);
  await frame().locator('.msg').first().waitFor();
  const before = posts();
  assert.match(await cli('slack', 'draft', LINK, 'Hi @Ines Calder and @priya, can you look? @zed @channel'), /It names @Ines Calder, @Priya: they are notified when the user sends it\./);
  const box = frame().locator('.reply'), pv = box.locator('.pv'), who = box.locator('.who');
  await until(async () => (await pv.locator('.at').count()) === 2, 'the two mentions show as mentions');
  assert.deepStrictEqual(await pv.locator('.at').evaluateAll((els) => els.map((e) => [e.textContent, e.dataset.user])), [['@Ines Calder', 'U0INES'], ['@Priya', 'U0PRIYA']]);
  assert.match(await pv.innerText(), /@zed @channel$/);
  assert.deepStrictEqual((await who.innerText()).split('\n').filter(Boolean), ['Notifies @Ines Calder, @Priya', '@zed stays text and notifies no one: nobody here has this name.', '@channel stays text and notifies no one: a whole channel is notified only by typing it in Slack.']);
  assert.strictEqual(posts(), before, 'nothing is posted by a draft');
  await box.locator('[data-a=mode][data-m=write]').click();
  await box.locator('textarea').fill('');
  await until(async () => await who.isHidden(), 'with no words, nothing is said of names');
});

test('typing @ in the box lists the people it may be; the keys or a press write a name only that one answers to', async () => {
  await openPane(THREAD);
  const box = frame().locator('.reply'), ta = box.locator('textarea'), ac = box.locator('.ac'), who = box.locator('.who');
  await box.locator('[data-a=mode][data-m=write]').click().catch(() => {});
  await ta.fill('');
  await ta.pressSequentially('hi @noo');
  await until(async () => (await ac.locator('.ao').count()) === 2, 'the two Noors are listed');
  assert.deepStrictEqual(await ac.locator('.ao b').allInnerTexts(), ['Noor', 'Noor - Field']);
  assert.ok(await ac.locator('.ao').first().evaluate((el) => { const r = el.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.top >= 0 && !!top && el.contains(top); }), 'the list is over the messages, in sight');
  await ta.press('ArrowDown');
  assert.strictEqual(await ac.locator('.ao.on b').innerText(), 'Noor - Field');
  await ta.press('Enter');
  assert.strictEqual(await ta.inputValue(), 'hi @Noor - Field ');
  assert.strictEqual(await ac.count(), 0, 'the list is put away');
  await ta.pressSequentially('and @noor');
  await until(async () => (await ac.locator('.ao').count()) === 2, 'listed again');
  await ac.locator('.ao').first().dispatchEvent('pointerdown');
  assert.strictEqual(await ta.inputValue(), 'hi @Noor - Field and @Noor Haddad ');
  await until(async () => (await who.innerText()).trim() === 'Notifies @Noor - Field, @Noor', 'both are named, and nothing stays text');
  await ta.pressSequentially('@pri');
  await until(async () => (await ac.locator('.ao').count()) === 1, 'one Priya');
  await ta.press('Escape');
  assert.strictEqual(await ac.count(), 0, 'Esc puts the list away');
  assert.strictEqual(await ta.inputValue(), 'hi @Noor - Field and @Noor Haddad @pri', 'and the words stay');
  // A group of people is in the list too, and is said to be one.
  await ta.fill('');
  await ta.pressSequentially('**all** of @cour');
  await until(async () => (await ac.locator('.ao').count()) === 1, 'the group is listed');
  assert.strictEqual(await ac.locator('.ao').innerText().then((x) => x.replace(/\s+/g, ' ').trim()), '@ courier-team Courier team · 3 people');
  await ta.press('Tab');
  assert.strictEqual(await ta.inputValue(), '**all** of @courier-team ');
  await until(async () => (await who.innerText()).trim() === 'Notifies @courier-team (a group of 3)', 'the pane says a group is notified');
  await box.locator('[data-a=mode][data-m=read]').click();
  assert.deepStrictEqual(await box.locator('.pv .at').allInnerTexts(), ['@courier-team']);
  await box.locator('[data-a=mode][data-m=write]').click();
  await ta.fill('');
});

test('a formatted draft on a narrow pane, at the largest text: the preview and the posted list fit, and the presses are the same', async () => {
  await closeAll();
  const p = await t.newPage({ viewport: { width: 360, height: 780 } });
  await p.evaluate(() => { window.AM.ui.setTextScale(1.6); window.AM.phone('panes'); });
  await t.api('/api/pane/open', { space: S, target: THREAD });
  const box = frame(p).locator('.reply'), pv = box.locator('.pv');
  await until(async () => (await frame(p).locator('.msg').last().locator('.tx ul.rl.in1 li').count()) === 2, 'the reply posted before shows, as a list');
  const deep = '1. first `code` and a long address https://runbooks.example/courier/timeouts/and/a/very/long/path/that/does/not/break\n   - under it, **bold**\n     - and under that\n       1. four deep\n2. second\n\n> quoted\n\n```\na line of code that is much longer than a narrow pane is wide, as code often is\n```';
  await cli('slack', 'draft', LINK, deep);
  await until(async () => (await pv.locator('.rl').count()) === 5 && !(await pv.isHidden()), 'the draft shows as Slack will show it');
  assert.deepStrictEqual(await pv.locator('.rl').evaluateAll((els) => els.map((e) => [e.tagName, e.className, e.getAttribute('start')])), [['OL', 'rl in0', null], ['UL', 'rl in1', null], ['UL', 'rl in2', null], ['OL', 'rl in3', null], ['OL', 'rl in0', '2']]);
  const fits = async () => {
    const wide = await frame(p).locator('html').evaluate((e) => [e.scrollWidth, e.clientWidth]);
    assert.ok(wide[0] <= wide[1] + 1, `nothing wider than the pane (${wide})`);
    // Only a block of code scrolls sideways, inside itself.
    const over = await frame(p).locator('.pv, .pv .rl, .pv .rs, .pv blockquote, .msg .tx, .msg .tx .rl, .reply .modes').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className));
    assert.deepStrictEqual(over, [], 'and nothing in it scrolls sideways');
  };
  await fits();
  assert.strictEqual(await frame(p).locator('html').evaluate((e) => getComputedStyle(e).getPropertyValue('--ts').trim()), '1.6');
  const small = await box.locator('[data-a=mode], [data-a=send]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).filter((r) => r.width < 36 || r.height < 36).length);
  assert.strictEqual(small, 0, 'every control is big enough for a finger');
  assert.ok((await box.evaluate((e) => e.getBoundingClientRect().height)) <= 780 * 0.75, 'the box leaves room for the thread');
  await shot('draft-formatted-phone', p);
  await box.locator('[data-a=mode][data-m=write]').evaluate((b) => b.click());
  await until(async () => !(await box.locator('textarea').isHidden()), 'Write shows the words');
  assert.strictEqual(await box.locator('textarea').inputValue(), deep);
  await fits();
  const before = posts();
  await box.locator('[data-a=send]').evaluate((b) => b.click());
  await until(() => box.locator('.confirm [data-a=post]').count(), 'the question');
  assert.deepStrictEqual([await pv.isHidden(), posts()], [false, before]);
  await fits();
  await shot('send-confirm-formatted-phone', p);
  await box.locator('.confirm [data-a=post]').evaluate((b) => b.click());
  await until(() => posts() === before + 1, 'posted from the phone');
  assert.deepStrictEqual(slack.posted[slack.posted.length - 1].blocks[0].elements.map((e) => [e.type, e.style, e.indent, e.offset]),
    [['rich_text_list', 'ordered', 0, undefined], ['rich_text_list', 'bullet', 1, undefined], ['rich_text_list', 'bullet', 2, undefined], ['rich_text_list', 'ordered', 3, undefined], ['rich_text_list', 'ordered', 0, 1], ['rich_text_section', undefined, undefined, undefined], ['rich_text_quote', undefined, undefined, undefined], ['rich_text_section', undefined, undefined, undefined], ['rich_text_preformatted', undefined, undefined, undefined]]);
  await until(async () => (await frame(p).locator('.msg').last().locator('.tx ol.rl.in3 li').count()) === 1, 'it shows in the thread');
  await fits();
  await p.close();
});

test('files with a reply: a pasted picture, a dropped file and a picked one wait beside the words, each with its ✕; Send says how many, and they go as one message', async () => {
  await closeAll();
  await t.api('/api/plugins/slack/draft', { channel: 'C0DEPLOYS', ts: slack.ROOT, text: '' });
  await openPane(THREAD);
  const ta = frame().locator('.reply textarea'), Q = `channel=C0DEPLOYS&ts=${slack.ROOT}`;
  await ta.waitFor();
  assert.deepStrictEqual([await frame().locator('.reply .atts').isHidden(), await frame().locator('[data-a=send]').isDisabled()], [true, true]);
  // Pasted: a screenshot in the clipboard, with the cursor in the box.
  await ta.click();
  await give('paste', [PIC]);
  await until(async () => (await chips()).join() === '[image.png]', 'the pasted picture is in the box');
  await until(() => frame().locator('.reply .af.img img').evaluate((i) => i.complete && i.naturalWidth > 0), 'and is shown as itself, from the draft kept on the server');
  assert.strictEqual(await frame().locator('[data-a=send]').isDisabled(), false, 'a picture alone can be sent');
  // Dropped: anywhere on the pane, and the box says it takes it.
  assert.strictEqual(await give('drop', [{ name: 'notes.txt', type: 'text/plain', b64: Buffer.from('rollback at 14:05').toString('base64') }], '.msgs'), true);
  await until(async () => (await chips()).join() === '[image.png],notes.txt 17 B', 'the dropped file is in the box, by its name');
  assert.strictEqual(await frame().locator('.reply.drop').count(), 0);
  // Picked: the paperclip opens the device's own chooser.
  fs.writeFileSync(path.join(tmp, 'report.pdf'), LONG_PDF);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), frame().locator('.reply [data-a=attach]').click()]);
  assert.strictEqual(chooser.isMultiple(), true);
  await chooser.setFiles(path.join(tmp, 'report.pdf'));
  await until(async () => (await chips()).length === 3 && !(await frame().locator('.reply .af.up').count()), 'the picked file is in the box');
  assert.deepStrictEqual(await chips(), ['[image.png]', 'notes.txt 17 B', `report.pdf ${LONG_SIZE}`]);
  assert.deepStrictEqual([(await draftOf(Q)).files.map((f) => [f.name, f.image]), keptFiles().length], [[['image.png', true], ['notes.txt', false], ['report.pdf', false]], 3], 'kept with the draft, on the server');
  await shot('reply-files');
  // ✕ takes one off: gone from the box, the draft and the disk.
  await frame().locator('.reply .af', { hasText: 'notes.txt' }).locator('[data-a=detach]').click();
  await until(async () => (await chips()).length === 2, 'the file is taken off');
  assert.deepStrictEqual([await chips(), (await draftOf(Q)).files.length, keptFiles().length], [['[image.png]', `report.pdf ${LONG_SIZE}`], 2, 2]);
  // One that is too large says so, and nothing of it is sent.
  const asked = slack.calls.length;
  await give('drop', [{ name: 'recording.mov', type: 'video/quicktime', size: 21 * 1024 * 1024 }]);
  await until(async () => (await frame().locator('.reply .ferr').innerText()) === 'recording.mov is 21.0 MB: a file here is 20 MB at most.', 'the limit is said');
  assert.deepStrictEqual([(await chips()).length, keptFiles().length], [2, 2]);
  await shot('reply-file-too-large');
  // The words, with formatting and a person named; Send asks over what will go, and says how many files.
  await ta.fill('**Done**, @Ines Calder: the graph and the report.');
  assert.strictEqual(await frame().locator('.reply .ferr').isHidden(), true, 'typing takes the complaint away');
  const before = slack.posted.length, said = posts();
  await frame().locator('[data-a=send]').click();
  await frame().locator('.confirm [data-a=post]').waitFor();
  assert.match(await frame().locator('.confirm p').innerText(), /^Post this reply with 2 files in #deploys as Robin Vale\? Everyone in the conversation sees it/);
  assert.deepStrictEqual([await frame().locator('.reply [data-a=attach]').isDisabled(), await frame().locator('.reply [data-a=detach]').first().isDisabled(), await frame().locator('.reply .pv').innerText()], [true, true, 'Done, @Ines Calder: the graph and the report.'], 'what is confirmed is what was read');
  assert.deepStrictEqual([slack.posted.length, slack.uploads.length], [before, 0], 'Send alone sends nothing, not even the files');   // (the first files of this run)
  await shot('reply-files-confirm');
  await frame().locator('.confirm [data-a=cancel]').click();
  assert.strictEqual(await frame().locator('.reply [data-a=attach]').isDisabled(), false);
  await frame().locator('[data-a=send]').click();
  await frame().locator('.confirm [data-a=post]').click();
  await until(() => slack.posted.length === before + 1, 'the reply is posted');
  const m = slack.posted[before];
  assert.deepStrictEqual([m.channel, m.thread_ts, m.files.map((f) => [f.name, f.size])], ['C0DEPLOYS', slack.ROOT, [['image.png', fake.PNG.length], ['report.pdf', LONG_PDF.length]]]);
  assert.ok(JSON.stringify(m.blocks).includes('{"type":"user","user_id":"U0INES"}') && JSON.stringify(m.blocks).includes('"bold":true'), 'the mention and the formatting went with the files');
  assert.ok(slack.uploads.filter((u) => u.done).length === 2 && slack.uploads[0].bytes.equals(fake.PNG) && slack.uploads[1].bytes.equals(LONG_PDF), 'the bytes Slack got are the ones that were attached, the pieces in their order');
  assert.strictEqual(posts(), said, 'one message: nothing was posted beside it');
  // The thread shows it, with its picture and its file; the box and this machine keep nothing of it.
  const last = frame().locator('.msg').last();
  await until(async () => (await last.locator('.files .pic img').count()) === 1 && (await last.locator('.files a.file').count()) === 1, 'the reply shows in the thread with its files');
  await until(() => last.locator('.pic img').evaluate((i) => i.complete && i.naturalWidth > 0), 'its picture comes through the backend');
  assert.deepStrictEqual([await ta.inputValue(), await frame().locator('.reply .atts').isHidden(), await draftOf(Q), keptFiles()], ['', true, null, []]);
  await shot('reply-files-posted');
  await new Promise((r) => setTimeout(r, 3200));   // the second look at the thread, a moment later
  assert.deepStrictEqual([slack.posted.length, await frame().locator('.msg').last().locator('.files .pic img').count()], [before + 1, 1], 'once');
});

test('files with a message to a channel: the agent leaves a picture with its draft; ten files at most, said when it is hit; they go as one message', async () => {
  await closeAll();
  await t.api('/api/plugins/slack/channel/draft', { channel: 'C0DEPLOYS', text: '' });
  await openPane(CHANNEL);
  await frame().locator('.reply textarea').waitFor();
  fs.writeFileSync(path.join(t.folder, 'p95.png'), fake.PNG);
  const sent = slack.uploads.length;
  assert.match(await cli('slack', 'draft', 'deploys', 'The graph after the fix:', '--file', 'p95.png'), /^Draft left in the pane of #deploys with a file \(p95\.png\)\. Nothing was posted/);
  const ta = frame().locator('.reply textarea'), Q = 'channel=C0DEPLOYS';
  await until(async () => (await ta.inputValue()) === 'The graph after the fix:' && (await chips()).join() === '[p95.png]', 'the agent\'s draft shows, with its picture');
  assert.deepStrictEqual([await frame().locator('.reply .from').innerText(), await frame().locator('.reply .af').getAttribute('title')], ['Draft from the agent. Read it, change it, then send it yourself.', `p95.png · ${fake.PNG.length} B · from the agent`]);
  assert.deepStrictEqual([slack.uploads.length, (await panes()).filter((u) => u === CHANNEL).length], [sent, 1], 'nothing went to Slack');
  await shot('channel-draft-file-from-agent');
  // Ten files a message: eleven more are dropped, nine go and the box says why the rest did not.
  await give('drop', Array.from({ length: 11 }, (_, i) => ({ ...PIC, name: `shot-${i + 1}.png` })), '.scr');
  await until(async () => (await chips()).length === 10 && !(await frame().locator('.reply .af.up').count()), 'nine more are attached');
  assert.strictEqual(await frame().locator('.reply .ferr').innerText(), 'A message takes 10 files at most: the rest were left out.');
  assert.deepStrictEqual([(await draftOf(Q)).files.length, keptFiles().length], [10, 10]);
  await give('paste', [PIC]);
  await until(async () => (await frame().locator('.reply .ferr').innerText()) === 'A message takes 10 files at most.', 'one more is refused');
  await shot('channel-files-limit');
  // The agent's picture and one more are taken off; the rest go with the words.
  for (const name of ['p95.png', 'shot-9.png']) await frame().locator(`.reply .af[title^="${name}"] [data-a=detach]`).click();
  await until(async () => (await chips()).length === 8, 'two are taken off');
  assert.strictEqual(await frame().locator('.reply .from').isVisible(), true, 'the words are still the agent\'s');
  const before = slack.posted.length, said = posts();
  await frame().locator('[data-a=send]').click();
  await frame().locator('.confirm [data-a=post]').waitFor();
  assert.match(await frame().locator('.confirm p').innerText(), /^Post this message with 8 files in #deploys as Robin Vale\? Everyone in the channel sees it/);
  await frame().locator('.confirm [data-a=post]').click();
  await until(() => slack.posted.length === before + 1, 'the message is posted');
  const m = slack.posted[before];
  assert.deepStrictEqual([m.channel, m.thread_ts, m.text, m.blocks, m.files.map((f) => f.name)], ['C0DEPLOYS', undefined, 'The graph after the fix:', undefined, [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `shot-${i}.png`)], 'to the channel, the words as its comment');
  assert.strictEqual(posts(), said);
  const last = frame().locator('.msg').last();
  await until(async () => (await last.locator('.files .pic').count()) === 8, 'it shows at the bottom with its pictures');
  assert.deepStrictEqual([await last.locator('.tx').innerText(), await ta.inputValue(), await chips(), await draftOf(Q), keptFiles(), (await scroll()).end], ['The graph after the fix:', '', [], null, [], true]);
});

test('files without the scope: the pane works as before; attaching says which scope to add and where, and goes once it is added', async () => {
  await closeAll();
  slack.mode.scopes = fake.SCOPES.filter((x) => x !== 'files:write');
  await openPane(GENERAL);
  const ta = frame().locator('.reply textarea');
  await ta.waitFor();
  assert.ok((await texts('.msg .tx')).length > 5, 'the channel reads');
  await ta.click();
  await give('paste', [PIC]);
  const why = /^image\.png was not attached: a file needs the scope files:write, which the token lacks: in the app's page \(api\.slack\.com\/apps\) add it under OAuth & Permissions → User Token Scopes, reinstall the app to the workspace, and paste the token again in Settings → Plugins → Slack if it changed\. Everything else works without it$/;
  await until(async () => why.test(await frame().locator('.reply .ferr').innerText()), 'the missing scope is said, and how to add it');
  assert.deepStrictEqual([await chips(), keptFiles(), await draftOf('channel=C0GEN')], [[], [], null], 'nothing was kept');
  await shot('files-missing-scope');
  // Words alone still go.
  const said = posts();
  await ta.fill('No picture, then.');
  await frame().locator('[data-a=send]').click();
  await frame().locator('.confirm [data-a=post]').click();
  await until(() => posts() === said + 1, 'a message with no file is posted as before');
  // Settings names the scope. Once it is added in Slack, a file goes: nothing is restarted.
  const h = (await t.get('/api/plugins?health=1')).plugins.find((x) => x.id === 'slack').health;
  assert.deepStrictEqual([h.ok, h.title], [false, 'The token lacks the scope files:write']);
  slack.mode.scopes = null;
  await give('paste', [PIC]);
  await until(async () => (await chips()).join() === '[image.png]', 'the picture is attached');
  assert.strictEqual(await frame().locator('.reply .ferr').isHidden(), true);
  await frame().locator('.reply [data-a=detach]').click();
  await until(async () => (await chips()).length === 0 && !keptFiles().length, 'and taken off again');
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

test('a phone: a channel reads in a narrow pane, a reaction and a message take the same presses, and the list of emoji fits', async () => {
  await closeAll();
  const p = await t.newPage({ viewport: harness.PHONE });
  await p.evaluate(() => window.AM.phone('panes'));
  await t.api('/api/pane/open', { space: S, target: CHANNEL });
  await frame(p).locator('.msg').first().waitFor();
  const wide = await frame(p).locator('html').evaluate((e) => [e.scrollWidth, e.clientWidth]);
  assert.ok(wide[0] <= wide[1] + 1, `nothing wider than the pane (${wide})`);
  const small = await frame(p).locator('.top button, .top a.btn, .reply [data-a=send], .msg .ib, .thr, .rx, .rxa').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).filter((r) => r.width && (r.width < 32 || r.height < 32)).length);
  assert.strictEqual(small, 0, 'every control is big enough for a finger');
  assert.strictEqual((await scroll(p)).end, true);
  await shot('channel-phone', p);
  // A reaction, by a tap.
  const first = frame(p).locator('.msg').first(), n = slack.reacted.length;
  await first.locator('.rx[data-name="+1"]').evaluate((b) => b.click());
  await until(() => slack.reacted.length === n + 1 && slack.reacted[n].name === '+1' && slack.reacted[n].on, 'a reaction from the phone');
  await first.locator('.mh [data-a=rx-add]').evaluate((b) => b.click());
  await frame(p).locator('#pick .pe[data-own]').first().waitFor();
  const box = await frame(p).locator('#pick .pk').evaluate((e) => { const r = e.getBoundingClientRect(); return [r.left >= 0, r.right <= innerWidth + 1, r.bottom <= innerHeight + 1, r.height <= innerHeight * 0.71]; });
  assert.deepStrictEqual(box, [true, true, true, true], 'the list is a sheet inside the pane');
  await shot('reaction-picker-phone', p);
  await frame(p).locator('#pick [data-a=pick-close].ic').evaluate((b) => b.click());
  // A message to the channel: Send asks, Post message posts.
  const before = posts();
  await frame(p).locator('.reply textarea').fill('From the phone, to the channel.');
  await frame(p).locator('[data-a=send]').evaluate((b) => b.click());
  await until(() => frame(p).locator('.confirm [data-a=post]').count(), 'the question');
  assert.strictEqual(posts(), before);
  await frame(p).locator('.confirm [data-a=post]').evaluate((b) => b.click());
  await until(() => posts() === before + 1, 'posted from the phone');
  assert.deepStrictEqual(slack.posted[slack.posted.length - 1], { channel: 'C0DEPLOYS', text: 'From the phone, to the channel.' });
  await p.close();
});

test('a phone: the draft\'s files are the ones the desk attached; one is picked, one taken off, and they go with the same two presses', async () => {
  await closeAll();
  slack.mode.scopes = null;
  await t.api('/api/plugins/slack/channel/draft', { channel: 'C0GEN', text: 'From the desk.' });
  // The desk attaches a picture (a pane's request: a browser is behind it).
  const r = await page.evaluate((body) => fetch('/api/plugins/slack/attach', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((x) => x.status), { channel: 'C0GEN', name: 'desk.png', size: fake.PNG.length, at: 0, data: fake.PNG.toString('base64') });
  assert.strictEqual(r, 200);
  const p = await t.newPage({ viewport: harness.PHONE });
  await p.evaluate(() => window.AM.phone('panes'));
  await t.api('/api/pane/open', { space: S, target: GENERAL });
  await frame(p).locator('.msg').first().waitFor();
  await until(async () => (await chips(p)).join() === '[desk.png]', 'the phone shows the file the desk attached');
  await until(async () => (await scroll(p)).end, 'and the channel is still at its newest message, over a taller box');
  await until(() => frame(p).locator('.reply .af.img img').evaluate((i) => i.complete && i.naturalWidth > 0), 'as a picture');
  // Picked: a phone has no paste and no drag.
  await frame(p).locator('.reply input[type=file]').setInputFiles([{ name: 'photo.png', mimeType: 'image/png', buffer: fake.PNG }, { name: 'report.pdf', mimeType: 'application/pdf', buffer: PDF }]);
  await until(async () => (await chips(p)).length === 3 && !(await frame(p).locator('.reply .af.up').count()), 'the picked files are in the box');
  assert.deepStrictEqual(await chips(p), ['[desk.png]', '[photo.png]', `report.pdf ${PDF.length} B`]);
  const wide = await frame(p).locator('html').evaluate((e) => [e.scrollWidth, e.clientWidth]);
  assert.ok(wide[0] <= wide[1] + 1, `nothing wider than the pane (${wide})`);
  const small = await frame(p).locator('.reply [data-a=attach], .reply [data-a=send]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).filter((b) => b.width < 32 || b.height < 32).length);
  assert.strictEqual(small, 0, 'the paperclip is big enough for a finger');
  // The ✕ is small on its picture, and takes a finger around it.
  const reach = await frame(p).locator('.reply .af .ax').evaluateAll((els) => els.map((e) => { const b = e.getBoundingClientRect(), cx = b.left + b.width / 2, cy = b.top + b.height / 2; return [[cx - 17, cy], [cx, cy + 17], [cx + 6, cy - 6]].every(([x, y]) => document.elementFromPoint(x, y) === e); }));
  assert.deepStrictEqual(reach, [true, true, true]);
  const inside = await frame(p).locator('.reply .af').evaluateAll((els) => els.every((e) => { const b = e.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth; }));
  assert.strictEqual(inside, true);
  await shot('files-phone', p);
  await frame(p).locator('.reply .af[title^="photo.png"] [data-a=detach]').evaluate((b) => b.click());
  await until(async () => (await chips(p)).length === 2, 'one is taken off');
  const before = slack.posted.length;
  await frame(p).locator('[data-a=send]').evaluate((b) => b.click());
  await until(() => frame(p).locator('.confirm [data-a=post]').count(), 'the question');
  assert.match(await frame(p).locator('.confirm p').innerText(), /^Post this message with 2 files in #general as Robin Vale\?/);
  await shot('files-confirm-phone', p);
  await frame(p).locator('.confirm [data-a=post]').evaluate((b) => b.click());
  await until(() => slack.posted.length === before + 1, 'posted from the phone');
  assert.deepStrictEqual([slack.posted[before].channel, slack.posted[before].text, slack.posted[before].files.map((f) => f.name)], ['C0GEN', 'From the desk.', ['desk.png', 'report.pdf']]);
  await until(async () => (await chips(p)).length === 0 && !keptFiles().length, 'and nothing of it is kept');
  await p.close();
});

test('the console stayed clean, and the token never reached a browser', async () => {
  assert.deepStrictEqual(t.errors.filter((e) => !/sandbox|Blocked a frame|Failed to load resource|net::ERR/i.test(e)), []);
  // (The bytes of a file go to the address Slack gave for them, which is their ticket: no token goes with them.)
  assert.ok(slack.calls.every((c) => (c.method === 'upload' ? !c.auth : c.auth)), 'every call to Slack carried the token, from the server');
  assert.ok(slack.uploads.length > 0 && slack.uploads.every((u) => !u.auth), 'the bytes of a file went without it');
  assert.ok(slack.pictures.every((x) => !x.auth), 'and a picture anyone may have was fetched without it');
  assert.ok(!t.log().includes(slack.token), 'and the server\'s log does not have it');
});
