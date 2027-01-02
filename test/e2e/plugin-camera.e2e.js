// The camera, for a plugin's view (docs/plugins.md, "Device permissions"): a view that named `camera` asks the
// app's page for it through the bridge and is handed still pictures, only while its pane is the one showing;
// a view that did not is refused, and no frame is ever given the camera itself.
//
// The camera is Chrome's stand-in for one: a moving test card, given without a question.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { open, FAKE_CAMERA } = require('./harness');

let t, page, S;
const FRAME = '#view .pane.on.plugin iframe';
const frame = (p = page) => p.frameLocator(FRAME);
const inView = (f, arg, p = page) => frame(p).locator('body').evaluate(f, arg);
const until = async (f, what, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end;) { try { const v = await f(); if (v) return v; } catch {} await new Promise((r) => setTimeout(r, 60)); }
  assert.fail(`never: ${what}`);
};
const seen = () => inView(() => window.__cam);
// What the app's page holds of the camera: the video it plays in, and whether its track is live.
const held = () => page.evaluate(() => { const v = document.querySelector('body > video'); return v ? v.srcObject.getTracks().map((x) => `${x.kind} ${x.readyState}`) : null; });
const view = async (name) => { await t.api('/api/pane/open', { space: S, target: `plugin:lens/${name}` }); await until(async () => (await frame().locator('#out').textContent()) === name, `the ${name} view is up`); };

// A plugin of the user's with two views: one asked for the camera, one for nothing.
const PAGE = (name) => `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>lens</title><img id="pic"><p id="out">…</p>
  <script src="/assets/aimeros-plugin.js"></script><script>
  (async () => {
    const A = window.aimeros, C = window.__cam = { frames: [], on: [], errors: [] };
    A.on('frame', (f) => { C.frames.push({ width: f.width, height: f.height, at: f.at, head: f.jpeg.slice(0, 23), chars: f.jpeg.length }); document.getElementById('pic').src = f.jpeg; });
    A.on('camera', (on) => C.on.push(on));
    A.on('cameraError', (e) => C.errors.push(e));
    window.start = async (o) => { try { return await A.camera.start(o); } catch (e) { return 'refused ' + e.status + ': ' + e.message; } };
    window.stop = () => A.camera.stop();
    await A.ready;
    window.policy = document.featurePolicy ? document.featurePolicy.allowsFeature('camera') : null;
    document.getElementById('out').textContent = '${name}';
  })();
  </script>`;
const LENS = {
  'plugin.json': JSON.stringify({ id: 'lens', name: 'Lens', version: '0.0.1', description: 'Looks through the camera.', contributes: { views: { eye: { title: 'Eye', permissions: ['camera'] }, blind: { title: 'Blind' } } } }),
  'views/eye.html': PAGE('eye'),
  'views/blind.html': PAGE('blind'),
};

test.before(async () => {
  t = await open({ spaces: [{ name: '📷 Lens', tabs: 1 }], args: FAKE_CAMERA });
  page = t.page; S = t.spaces[0].id;
  for (const [name, body] of Object.entries(LENS)) {
    fs.mkdirSync(path.dirname(path.join(t.pluginsDir, 'lens', name)), { recursive: true });
    fs.writeFileSync(path.join(t.pluginsDir, 'lens', name), body);
  }
  await t.api('/api/plugin/enable', { id: 'lens' });
});
test.after(async () => { if (t) await t.stop(); });

test('a view that did not ask for the camera is refused it, and the device is never asked', async () => {
  await page.evaluate(() => { window.__asked = 0; const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = (c) => { window.__asked++; window.__constraints = c; return real(c); }; });
  await view('blind');
  assert.strictEqual(await inView(() => window.start()), 'refused 0: this view did not ask for "camera" (views.blind.permissions in plugin.json)');
  assert.strictEqual(await page.evaluate(() => window.__asked), 0);
  assert.strictEqual(await held(), null);
  // Nor the clipboard, which is a name of its own ("clipboard", A.clipboard.read): the browser is not asked.
  await page.evaluate(() => { window.__clips = 0; navigator.clipboard.readText = () => { window.__clips++; return Promise.resolve('not for this view'); }; });
  assert.strictEqual(await inView(() => window.aimeros.clipboard.read().then(() => 'read', (e) => 'refused ' + e.status + ': ' + e.message)), 'refused 0: this view did not ask for "clipboard" (views.blind.permissions in plugin.json)');
  assert.strictEqual(await page.evaluate(() => window.__clips), 0);
});

test('a view that asked gets still pictures from the page: JPEGs of the size it named, of now', async () => {
  await view('eye');
  assert.strictEqual(await page.locator(FRAME).getAttribute('allow'), null, 'the frame itself is given nothing');
  assert.strictEqual(await inView(() => window.policy), false, 'and could not open the camera by itself');
  assert.deepStrictEqual(await seen(), { frames: [], on: [], errors: [] }, 'nothing before the view asks');
  assert.strictEqual(await held(), null);
  const t0 = Date.now();
  assert.strictEqual(await inView(() => window.start({ size: 320, every: 300 })), true);
  const c = await page.evaluate(() => window.__constraints);
  assert.deepStrictEqual([c.audio, c.video.facingMode], [false, { ideal: 'environment' }], 'the rear camera, and no sound');
  await until(async () => (await seen()).frames.length >= 3, 'pictures arrive');
  const s = await seen(), f = s.frames[0];
  assert.deepStrictEqual([s.on, s.errors], [[true], []]);
  assert.strictEqual(f.head, 'data:image/jpeg;base64,');
  assert.strictEqual(Math.max(f.width, f.height), 320, 'the longer side is what the view asked for');
  assert.ok(f.at >= t0 && f.at <= Date.now() && f.chars > 1000 && f.chars < 700 * 1024, JSON.stringify(f));
  assert.ok(s.frames[2].at - s.frames[1].at >= 250, 'no more often than asked');
  await until(() => inView((el, w) => document.getElementById('pic').naturalWidth === w, f.width), 'the picture is a picture');
  assert.deepStrictEqual(await held(), ['video live'], 'one camera, held by the page, with no microphone');
});

test('the camera is open only while that pane is the one showing', async () => {
  // Another pane in front: the camera is closed, not just unread, and the view is told.
  await t.api('/api/pane/open', { space: S, target: 'plugin:lens/blind' });
  await until(async () => (await held()) === null, 'the camera is closed');
  await t.api('/api/pane/open', { space: S, target: 'plugin:lens/eye' });
  // Back in front, it opens again by itself: the view still wants it.
  await until(async () => (await seen()).on.join() === 'true,false,true', 'the view heard both');
  const n = (await seen()).frames.length;
  await until(async () => (await seen()).frames.length > n, 'pictures arrive again');
  assert.deepStrictEqual(await held(), ['video live']);
  // The whole page hidden (another tab, the phone locked): closed as well.
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await until(async () => (await held()) === null, 'closed while the page is hidden');
  await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
  await until(async () => (await held()) !== null, 'and open again when it shows');
});

test('stop closes it: no picture after, and the device\'s camera is let go', async () => {
  assert.strictEqual(await inView(() => window.stop()), true);
  assert.strictEqual(await held(), null);
  const n = (await seen()).frames.length;
  await new Promise((r) => setTimeout(r, 800));
  assert.strictEqual((await seen()).frames.length, n);
});

test('without ImageCapture the picture comes from the video, and a video that stands still gives none', async () => {
  await page.evaluate(() => { window.__IC = window.ImageCapture; delete window.ImageCapture; });
  assert.strictEqual(await inView(() => window.start({ size: 200, every: 250, facing: 'user' })), true);
  assert.deepStrictEqual((await page.evaluate(() => window.__constraints)).video.facingMode, { ideal: 'user' });
  const n = (await seen()).frames.length;
  await until(async () => (await seen()).frames.length >= n + 2, 'pictures arrive from the video');
  assert.strictEqual(Math.max((await seen()).frames.at(-1).width, (await seen()).frames.at(-1).height), 200);
  // The video is held still (the iPhone app does it to every video of the page during a call): the last
  // picture is not handed on again under a new time.
  await page.evaluate(() => { const v = document.querySelector('body > video'); v.play = () => Promise.resolve(); v.pause(); });
  await new Promise((r) => setTimeout(r, 400));
  const still = (await seen()).frames.length;
  await new Promise((r) => setTimeout(r, 1000));
  assert.strictEqual((await seen()).frames.length, still, 'nothing new, so nothing sent');
  await inView(() => window.stop());
  await page.evaluate(() => { window.ImageCapture = window.__IC; });
  // The same with a browser that can take a picture straight from the camera: while it can, the pictures
  // keep coming though the video stands still; when it cannot, the still video is not used in its place.
  assert.strictEqual(await inView(() => window.start({ size: 200, every: 250 })), true);
  const m = (await seen()).frames.length;
  await until(async () => (await seen()).frames.length > m, 'pictures arrive');
  await page.evaluate(() => { const v = document.querySelector('body > video'); v.play = () => Promise.reject(new DOMException('held', 'NotAllowedError')); v.pause(); });
  const held0 = (await seen()).frames.length;
  await until(async () => (await seen()).frames.length >= held0 + 2, 'pictures keep coming straight from the camera');
  await page.evaluate(() => { window.__grab = ImageCapture.prototype.grabFrame; ImageCapture.prototype.grabFrame = () => Promise.reject(new Error('no picture')); });
  await new Promise((r) => setTimeout(r, 500));
  const none = (await seen()).frames.length;
  await new Promise((r) => setTimeout(r, 1000));
  assert.strictEqual((await seen()).frames.length, none, 'no picture of now: none sent');
  await page.evaluate(() => { ImageCapture.prototype.grabFrame = window.__grab; });
  await inView(() => window.stop());
});

test('a refusal is told as one: the user said no, or there is no camera', async () => {
  await page.evaluate(() => { window.__real = navigator.mediaDevices.getUserMedia; navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')); });
  assert.strictEqual(await inView(() => window.start()), 'refused 403: the camera was refused');
  assert.deepStrictEqual((await seen()).errors, [{ code: 'denied', message: 'Permission denied' }]);
  await page.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Requested device not found', 'NotFoundError')); });
  assert.strictEqual(await inView(() => window.start()), 'refused 503: no camera: Requested device not found');
  assert.strictEqual(await held(), null);
  // Asked again once it is allowed, it opens: a refusal is not remembered.
  await page.evaluate(() => { navigator.mediaDevices.getUserMedia = window.__real; });
  assert.strictEqual(await inView(() => window.start({ size: 160 })), true);
  // The pane closed with the camera open: it is let go.
  const id = await page.locator('#view .pane.on.plugin').getAttribute('data-pane');
  await t.api('/api/pane/close', { space: S, pane: id });
  await until(async () => (await held()) === null, 'closed with its pane');
});

test('Settings → Plugins says the view sees through the camera, and the console stayed clean', async () => {
  await page.evaluate(() => AM.emit('settings.open', { section: 'plugins' }));
  await page.click('#plugins .prow[data-plugin="lens"] .pgo');
  await page.waitForSelector('#plugins .pcard[data-plugin="lens"]');
  assert.deepStrictEqual(await page.locator('#plugins .pcard[data-plugin="lens"] .pview .pkind').allTextContents(), ["Sees through the device's camera", '']);
  await page.click('#settings [data-dismiss]');
  assert.deepStrictEqual(t.errors, []);
});
