// Links a plugin takes (docs/plugins.md, "Links"): with GitHub on, a click on a github.com address that is one
// of its views opens that view in a pane instead of leaving: in the chat, a markdown pane, an html pane (a
// sandbox), a plugin's own view, the terminal and a notice. Cmd or Ctrl+click, an address with no view, and
// the plugin's switch leave it to the browser. GitHub is a stand-in (test/fixtures/github), the story made up.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const FIX = path.join(__dirname, '..', 'fixtures', 'github');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'am-links-'));
Object.assign(process.env, { AIMEROS_GH: path.join(FIX, 'fake-gh.js'), FAKE_GH_STORY: 'courier', FAKE_GH_STATE: path.join(tmp, 'state.json') }); // read by the server the harness starts
const { open, PHONE } = require('./harness');

const GH = 'https://github.com/kestrel-labs/courier';
const PR = 'plugin:github/pr?n=482&repo=kestrel-labs/courier', ISSUE = 'plugin:github/issue?n=467&repo=kestrel-labs/courier', LIST = 'plugin:github/prs?repo=kestrel-labs/courier';
const anchor = (file) => crypto.createHash('sha256').update(file).digest('hex');
let t, page, S, A;
const outside = []; // the addresses that left for the browser: a new tab the test never lets reach the network
const until = async (f, what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end;) { if (await f()) return; await new Promise((r) => setTimeout(r, 60)); }
  assert.fail(`never: ${what}`);
};
const panes = (p = page) => p.evaluate((id) => AM.state.spaces.find((s) => s.id === id).panes.map((x) => x.url), S);
const shown = (p = page) => p.evaluate(() => { const n = document.querySelector('#view .pane.on'); const s = AM.space(); const x = n && s.panes.find((q) => q.id === n.dataset.pane); return x ? x.url : null; });
const frame = (p = page) => p.frameLocator('#view .pane.on.plugin iframe');
const closeAll = async () => { for (const p of await page.evaluate((id) => AM.state.spaces.find((s) => s.id === id).panes.map((x) => x.id), S)) await t.api('/api/pane/close', { space: S, pane: p }); await until(async () => (await panes()).length === 0, 'the panes closed'); };
const watch = async (ctx) => {
  await ctx.route(/^https:\/\/(www\.)?github\.com\//, (r) => r.fulfill({ contentType: 'text/html', body: '<title>github</title>' }));
  // A new tab is an address that left. Its address is known once it starts loading; it never reaches the network.
  ctx.on('page', async (p) => {
    try { if (!/^https?:/.test(p.url())) await p.waitForURL(/^https?:/, { timeout: 3000 }); } catch {}
    outside.push(p.url());
    p.close().catch(() => {});
  });
};
const left = async (url) => { await until(() => outside.includes(url), `${url} opened in the browser (got ${JSON.stringify(outside)})`); outside.length = 0; };
const patch = (settings) => fetch(`${t.url}/api/plugin/settings`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'github', settings }) });
const say = async (text) => { await t.api('/api/say', { to: A, text }); };
const said = (href, p = page) => p.locator(`#msgs a[href="${href}"]`).last();

test.before(async () => {
  t = await open({ spaces: [{ name: '📦 Courier', tabs: 1 }] });
  page = t.page; S = t.spaces[0].id; A = t.spaces[0].tabs[0].terminal;
  await watch(t.context);
  await t.api('/api/plugin/enable', { id: 'github', on: true });
  await page.evaluate((x) => AM.select(x), { conv: A, mode: 'chat' });
  await until(() => page.evaluate(() => AM.plugins.list().some((p) => p.id === 'github' && p.links.length === 4)), 'the page knows the addresses GitHub takes');
});
test.after(async () => { if (t) await t.stop(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('chat: a pull request\'s address opens its view in a pane; the address of a file or a comment lands on it', async () => {
  await say(`Review ${GH}/pull/482 please. The file: ${GH}/pull/482/files#diff-${anchor('src/queue/backoff.ts')}R12 and the comment: ${GH}/pull/482#discussion_r9104`);
  await said(`${GH}/pull/482`).click();
  await until(async () => (await shown()) === PR, 'the pull request is the pane shown');
  await frame().locator('.ph h1').waitFor();
  assert.match(await frame().locator('.ph h1').innerText(), /Retry with jittered backoff/);
  assert.deepStrictEqual(outside, [], 'nothing left for the browser');
  assert.strictEqual(await frame().locator('.tab.on').getAttribute('data-t'), 'conv');

  // The same pull request again, by a file's address: the same pane, on that file and line.
  await said(`${GH}/pull/482/files#diff-${anchor('src/queue/backoff.ts')}R12`).click();
  await frame().locator('.tab.on[data-t=files]').waitFor();
  await frame().locator('.df[data-file="1"] .fn b', { hasText: 'backoff.ts' }).waitFor();
  await until(() => frame().locator('[data-f="1"][data-n="12"]').first().isVisible(), 'line 12 of backoff.ts is on screen');
  assert.deepStrictEqual(await panes(), [PR], 'one pane for one pull request');

  // And by a review comment's: its thread, which was resolved and folded, is open and on screen.
  await said(`${GH}/pull/482#discussion_r9104`).click();
  await until(() => frame().locator('[data-thread="T_notbefore"] .tc').first().isVisible().catch(() => false), 'the thread of that comment is open');
  assert.deepStrictEqual([await panes(), outside], [[PR], []]);
});

test('Cmd or Ctrl+click, and an address that is no view, go to GitHub', async () => {
  await say(`The repository ${GH} and its runs ${GH}/actions/runs/7, a new one ${GH}/pull/new/main, and elsewhere https://example.com/kestrel-labs/courier/pull/482`);
  const before = await panes();
  await said(`${GH}/pull/482`).click({ modifiers: ['Control'] });
  await left(`${GH}/pull/482`);
  await said(`${GH}/pull/482`).click({ modifiers: ['Meta'] });
  await left(`${GH}/pull/482`);
  for (const u of [GH, `${GH}/actions/runs/7`, `${GH}/pull/new/main`]) { await said(u).click(); await left(u); }
  assert.strictEqual(await page.evaluate(() => AM.plugins.linkFor('https://example.com/kestrel-labs/courier/pull/482')), null, 'another host is nobody\'s');
  assert.deepStrictEqual(await panes(), before, 'no pane was opened');
});

test('a markdown pane and an html pane: an issue and the list open here; the sandboxed page says only the address', async () => {
  fs.writeFileSync(path.join(t.folder, 'notes.md'), `# Notes\n\nSee [the issue](${GH}/issues/467#issuecomment-9115) and [the code](${GH}/blob/main/README.md).\n`);
  const md = (await t.api('/api/pane/open', { space: S, target: path.join(t.folder, 'notes.md') })).id;
  const doc = page.locator(`#view .pane[data-pane="${md}"] .doc`);
  await doc.locator('a', { hasText: 'the issue' }).click();
  await until(async () => (await shown()) === ISSUE, 'the issue is the pane shown');
  await frame().locator('.ph h1').waitFor();
  assert.deepStrictEqual(outside, []);
  await t.api('/api/pane/switch', { space: S, pane: md });
  await doc.locator('a', { hasText: 'the code' }).click();
  await left(`${GH}/blob/main/README.md`);

  fs.writeFileSync(path.join(t.folder, 'board.html'), `<!doctype html><title>board</title><a id="list" href="${GH}/pulls">open pull requests</a> <a id="repo" target="_blank" href="${GH}">the repository</a>`);
  const html = (await t.api('/api/pane/open', { space: S, target: path.join(t.folder, 'board.html') })).id;
  const inner = page.frameLocator(`#view .pane[data-pane="${html}"] iframe`);
  await inner.locator('#list').waitFor();
  await page.waitForTimeout(300); // the page asks for the patterns as it loads
  await inner.locator('#list').click();
  await until(async () => (await shown()) === LIST, 'the list is the pane shown');
  await frame().locator('[data-a=open-pr]').first().waitFor();
  assert.deepStrictEqual(outside, []);
  // The app opens only what is a plugin's view, whatever a page in a pane says.
  await page.evaluate(() => { for (const f of document.querySelectorAll('#view .pane iframe:not(.plframe)')) f.contentWindow.postMessage({ aimeros: 'nothing' }, '*'); });
  assert.strictEqual(await page.evaluate(() => AM.plugins.openLink('https://example.com/x')), false);
  await t.api('/api/pane/switch', { space: S, pane: html });
  await inner.locator('#list').click({ modifiers: ['Control'] });
  await left(`${GH}/pulls`);
  await inner.locator('#repo').click();
  await left(GH);
});

test('a plugin\'s own view: the issue a pull request closes opens beside it, and "Open on GitHub" goes to GitHub', async () => {
  await closeAll();
  await said(`${GH}/pull/482`).click();
  await frame().locator('.ph h1').waitFor();
  const cited = frame().locator(`a[href="${GH}/issues/467"]`).first();
  await cited.click();
  await until(async () => (await shown()) === ISSUE, 'the issue is the pane shown');
  assert.deepStrictEqual([await panes(), outside], [[PR, ISSUE], []]);
  await frame().locator('.ph h1').waitFor();
  // The pull request this issue names goes back to the pane that is already there.
  await frame().locator('.card.linked[data-a=open-pr]').click();
  await until(async () => (await shown()) === PR, 'the pull request is shown again');
  assert.deepStrictEqual(await panes(), [PR, ISSUE]);
  await frame().locator(`a[href="${GH}/issues/467"]`).first().click({ modifiers: ['Control'] });
  await left(`${GH}/issues/467`);
  await frame().locator('.ph [data-a=ext]').click();
  await left(`${GH}/pull/482`);
  await page.locator('#addr [data-popout]').click();
  await left(`${GH}/pull/482`);
});

test('the terminal: an address on the screen is a link', async () => {
  await closeAll();
  await page.evaluate((x) => AM.select(x), { conv: A, mode: 'term' });
  // Keys typed before the shell is ready are lost: wait for its prompt, and say it again if it did not take.
  const rows = () => page.evaluate(() => [...document.querySelectorAll('#xterm .xterm-rows > div')].map((x) => x.textContent));
  await until(async () => (await rows()).some((r) => /\$\s*$/.test(r)), 'the shell\'s prompt');
  for (let i = 0; i < 3 && !(await rows()).some((r) => r.startsWith(`see ${GH}/tree/main`)); i++) {
    await page.click('#xterm');
    await page.keyboard.type(`clear; printf 'see %s\\n' ${GH}/issues/467 ${GH}/tree/main`);
    await page.keyboard.press('Enter');
    await until(async () => (await rows()).some((r) => r.startsWith(`see ${GH}/tree/main`)), 'the addresses are on the screen', 3000).catch(() => {});
  }
  // The cell under an address: xterm draws rows as DOM, each as wide as its columns.
  const cell = (text) => page.evaluate((needle) => {
    const rows = [...document.querySelectorAll('#xterm .xterm-rows > div')], r = rows.findIndex((x) => x.textContent.startsWith('see ') && x.textContent.includes(needle));
    if (r < 0) return null;
    const row = rows[r].getBoundingClientRect(), span = [...rows[r].children].find((x) => x.textContent.trim().length > 3), line = rows[r].textContent;
    const w = span.getBoundingClientRect().width / span.textContent.length;
    return { x: row.left + (line.indexOf(needle) + needle.length - 2.5) * w, y: row.top + row.height / 2 };
  }, text);
  let at;
  await until(async () => (at = await cell(`${GH}/issues/467`)), 'the address is on the screen');
  await page.mouse.move(at.x, at.y); await page.waitForTimeout(250);
  await page.mouse.down(); await page.mouse.up();
  await until(async () => (await shown()) === ISSUE, 'the issue is the pane shown');
  assert.deepStrictEqual(outside, []);
  await page.mouse.move(at.x, at.y + 60); await page.waitForTimeout(150);
  await page.mouse.move(at.x, at.y); await page.waitForTimeout(250);
  await page.keyboard.down('Control'); await page.mouse.down(); await page.mouse.up(); await page.keyboard.up('Control');
  await left(`${GH}/issues/467`);
  at = await cell(`${GH}/tree/main`);
  await page.mouse.move(at.x, at.y); await page.waitForTimeout(250);
  await page.mouse.down(); await page.mouse.up();
  await left(`${GH}/tree/main`);
  await page.evaluate((x) => AM.select(x), { conv: A, mode: 'chat' });
});

test('a notice: the address in it opens the view, and the click is not "go to the conversation"', async () => {
  await closeAll();
  await page.evaluate(({ space, conv, url }) => AM.notices.show({ event: 'say', space, conv, text: `Ready for review: ${url}.` }), { space: S, conv: A, url: `${GH}/pull/482` });
  const link = page.locator(`.notice a[href="${GH}/pull/482"]`);
  await link.waitFor();
  assert.match(await page.locator('.notice .n2').innerText(), /Ready for review: https:\/\/github\.com\/kestrel-labs\/courier\/pull\/482\.$/);
  await link.click();
  await until(async () => (await shown()) === PR, 'the pull request is the pane shown');
  assert.deepStrictEqual(outside, []);
});

test('the plugin\'s switch "Open GitHub links here": off, every address goes to GitHub again; the plugin off, too', async () => {
  await closeAll();
  await patch({ links: false });
  await until(() => page.evaluate(() => AM.plugins.linkFor('https://github.com/kestrel-labs/courier/pull/482') === null), 'the page let go of the addresses');
  await said(`${GH}/pull/482`).click();
  await left(`${GH}/pull/482`);
  assert.deepStrictEqual(await panes(), []);
  await patch({ links: true });
  await until(() => page.evaluate(() => !!AM.plugins.linkFor('https://github.com/kestrel-labs/courier/pull/482')), 'the page takes them again');
  await t.api('/api/plugin/enable', { id: 'github', on: false });
  await until(() => page.evaluate(() => AM.plugins.linkFor('https://github.com/kestrel-labs/courier/pull/482') === null), 'off: nothing is taken');
  await said(`${GH}/pull/482`).click();
  await left(`${GH}/pull/482`);
  await t.api('/api/plugin/enable', { id: 'github', on: true });
  await until(() => page.evaluate(() => !!AM.plugins.linkFor('https://github.com/kestrel-labs/courier/pull/482')), 'on again');
});

test('a phone: a tap on the address in the chat shows the pull request, on the right comment', async () => {
  await closeAll();
  const phone = await t.newPage({ viewport: PHONE, hasTouch: true });
  await watch(phone.context());
  await phone.evaluate((x) => AM.select(x), { conv: A, mode: 'chat' });
  await say(`One more: [that comment](${GH}/pull/482#discussion_r9104)`);
  await said(`${GH}/pull/482#discussion_r9104`, phone).tap();
  await until(async () => (await shown(phone)) === PR, 'the pull request is the pane shown');
  await until(() => frame(phone).locator('[data-thread="T_notbefore"] .tc').first().isVisible().catch(() => false), 'the thread of that comment is on screen');
  assert.ok(await frame(phone).locator('body.phone').count(), 'drawn for a phone');
  assert.deepStrictEqual(outside, []);
  await phone.context().close();
  assert.deepStrictEqual(t.errors.filter((e) => !/sandbox|Blocked a frame|Failed to load resource|net::ERR/i.test(e)), [], 'the console stayed clean');
});
