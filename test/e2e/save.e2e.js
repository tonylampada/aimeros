// A picture or a video of the conversation opens over it and closes again (features/lightbox.js), and a file is
// saved the way the device saves one (save.js): the browser's download on a desk, the share sheet on a phone,
// the app itself inside the app. The transcript is a stand-in (<state>/test-transcripts.json, AIMEROS_TEST).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { open, PHONE } = require('./harness');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const fixture = (name) => path.resolve(__dirname, '../fixtures/panes', name);
const line = (o) => JSON.stringify({ timestamp: new Date().toISOString(), ...o }) + '\n';

let t, page, phone, A, png, clip, notes;
test.before(async () => {
  t = await open({ spaces: [{ name: 'Files', tabs: 1 }] });
  page = t.page;
  A = t.spaces[0].tabs[0].terminal;
  const put = async (name, data) => (await (await fetch(`${t.url}/api/upload?t=${A}&name=${name}`, { method: 'POST', body: data })).json()).path;
  png = await put('dot.png', PNG);
  clip = await put('clip.webm', fs.readFileSync(fixture('demo.webm')));
  notes = await put('notes.txt', 'nominal');
  const file = path.join(t.folder, 'a.jsonl');
  fs.writeFileSync(file, line({ type: 'user', uuid: 'u1', message: { role: 'user', content: `look at these\n\n${png}\n${clip}\n${notes}` } })
    + line({ type: 'assistant', uuid: 'a1', message: { content: [{ type: 'text', text: `Here it is again:\n\n![the dot](/api/file?p=${encodeURIComponent(png)})` }] } }));
  fs.writeFileSync(path.join(t.stateDir, 'test-transcripts.json'), JSON.stringify({ [A]: { path: file, kind: 'claude-code' } }));
  phone = await t.newPage({ viewport: PHONE });
  for (const p of [page, phone]) {
    p.setDefaultTimeout(6000);
    await p.evaluate((conv) => window.AM.select({ conv, mode: 'chat' }), A);
    await p.locator('#msgs .th-img img').waitFor();
  }
});
test.after(async () => { if (t) await t.stop(); });

const box = (p = page) => p.locator('#lightbox');
const closed = (p = page) => box(p).waitFor({ state: 'hidden' });
// The share sheet of a phone, stood in: what it was handed, and how it answers.
const sheet = (p, answer) => p.evaluate((how) => {
  window.shared = [];
  navigator.canShare = (d) => !!(d && d.files && d.files.length);
  navigator.share = async (d) => {
    if (how.length) throw new DOMException('no', how.shift());
    window.shared.push(...d.files.map((f) => ({ name: f.name, type: f.type, size: f.size })));
  };
}, answer || []);
const shared = (p) => p.evaluate(() => window.shared);

test('a picture of the conversation opens over it, and closes by its button, by Esc and by a click beside it', async () => {
  const pages = t.context.pages().length, url = page.url();
  await page.click('#msgs .th-img');
  await box().waitFor();
  assert.equal(await box().locator('.lname').textContent(), 'dot.png');
  assert.equal(await box().locator('img').evaluate((img) => img.decode().then(() => img.naturalWidth)), 1);
  assert.deepEqual([t.context.pages().length, page.url()], [pages, url], 'no tab opened, and the page stayed');
  await box().getByLabel('Close').click();
  await closed();
  await page.click('#msgs .th-img');
  await page.keyboard.press('Escape');
  await closed();
  await page.click('#msgs .th-img');
  await box().locator('.lstage').click({ position: { x: 20, y: 20 } });
  await closed();
});

test('a click on the picture makes it bigger, and another fits it again', async () => {
  await page.click('#msgs .th-img');
  const img = box().locator('img');
  const fit = await img.evaluate((e) => e.offsetWidth);
  await img.click();
  assert.ok(await img.evaluate((e) => e.offsetWidth) > fit);
  await img.click();
  assert.equal(await img.evaluate((e) => e.offsetWidth), fit);
  await page.keyboard.press('Escape');
});

test('a picture the agent wrote opens the same way', async () => {
  await page.click('#msgs .a img');
  await box().waitFor();
  assert.match(await box().locator('img').getAttribute('src'), /\/api\/file\?p=/);
  await page.keyboard.press('Escape');
  await closed();
});

test('an attached video plays there, asked for in byte ranges', async () => {
  await page.click('#msgs .th-doc[data-video]');
  assert.equal(await box().locator('.lname').textContent(), 'clip.webm');
  assert.ok(await box().locator('video').evaluate(async (v) => { if (!v.readyState) await new Promise((r) => { v.onloadedmetadata = r; }); return v.duration > 0; }));
  await page.keyboard.press('Escape');
  await closed();
  assert.equal(await box().locator('video').count(), 0, 'closed, it holds nothing that could go on playing');
  const r = await fetch(`${t.url}/api/file?p=${encodeURIComponent(clip)}`, { headers: { range: 'bytes=0-9' } });
  assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('content-range'), (await r.arrayBuffer()).byteLength],
    [206, 'video/webm', `bytes 0-9/${fs.statSync(fixture('demo.webm')).size}`, 10]);
});

test('on a desk, Save is the download of the browser: the picture, an attached file, a PDF, a file with no preview, any file of a pane', async () => {
  const saves = async (click) => { const [d] = await Promise.all([page.waitForEvent('download'), click()]); return d.suggestedFilename(); };
  await page.click('#msgs .th-img');
  assert.equal(await saves(() => box().getByText('Save').click()), 'dot.png');
  await page.keyboard.press('Escape');
  assert.equal(await saves(() => page.click('#msgs .th-doc[data-save]')), 'notes.txt');
  const space = t.spaces[0].id;
  await t.api('/api/pane/open', { space, target: fixture('report.pdf') });
  assert.equal(await saves(() => page.locator('#view .pane.on .tools a', { hasText: 'Download' }).click()), 'report.pdf');
  assert.equal(await saves(() => page.getByLabel('Save to this device').click()), 'report.pdf');
  await t.api('/api/pane/open', { space, target: fixture('unknown.bin') });
  assert.equal(await saves(() => page.locator('#view .pane.on a', { hasText: 'Download file' }).click()), 'unknown.bin');
});

test('on a phone, Save hands the file to the share sheet', async () => {
  await sheet(phone);
  await phone.tap('#msgs .th-img');
  await box(phone).getByText('Save').tap();
  await phone.waitForFunction(() => window.shared.length === 1);
  assert.deepEqual(await shared(phone), [{ name: 'dot.png', type: 'image/png', size: PNG.length }]);
  await box(phone).getByLabel('Close').tap();
  await closed(phone);
  await sheet(phone);
  await t.api('/api/pane/open', { space: t.spaces[0].id, target: fixture('report.pdf') });
  await phone.tap('#mseg [data-m="panes"]');
  await phone.locator('#view .pane.on .tools a', { hasText: 'Download' }).tap();
  await phone.waitForFunction(() => window.shared.length === 1);
  await phone.getByLabel('Save to this device').tap();
  await phone.waitForFunction(() => window.shared.length === 2);
  const pdf = { name: 'report.pdf', type: 'application/pdf', size: fs.statSync(fixture('report.pdf')).size };
  assert.deepEqual(await shared(phone), [pdf, pdf]);
  await phone.tap('#mseg [data-m="chat"]');
});

test('a sheet that refuses because the fetch took too long keeps the file for the next tap; one closed without saving says nothing', async () => {
  await sheet(phone, ['NotAllowedError', 'AbortError']);
  await phone.tap('#msgs .th-img');
  await box(phone).getByText('Save').tap();
  await phone.locator('.toast', { hasText: 'Tap again to save' }).waitFor();
  await box(phone).getByText('Save').tap(); // closed without saving
  await box(phone).getByText('Save').tap();
  await phone.waitForFunction(() => window.shared.length === 1);
  assert.equal(await phone.locator('.toast').count(), 1);
  await box(phone).getByLabel('Close').tap();
});

test('inside the app, the app is asked to save, with the whole address', async () => {
  await phone.evaluate(() => { window.posts = []; window.aimerosShell = { save: true, post: (m) => window.posts.push(m) }; });
  await phone.tap('#msgs .th-img');
  await box(phone).getByText('Save').tap();
  assert.deepEqual(await phone.evaluate(() => window.posts), [{ type: 'save', url: `${t.url}/api/file?p=${encodeURIComponent(png)}`, name: 'dot.png' }]);
  await phone.evaluate(() => { delete window.aimerosShell; });
  await box(phone).getByLabel('Close').tap();
  assert.deepEqual(t.errors, []);
});
