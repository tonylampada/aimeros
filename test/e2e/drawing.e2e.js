// A diagram pane (features/viewers/drawing.js): a .excalidraw file on a canvas that saves itself, on a desk and
// on a phone, with a mouse and with a finger. Every scene here is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { open, PHONE } = require('./harness');

let t, page, phone, S;
test.before(async () => {
  t = await open({ spaces: [{ name: 'Draw', tabs: 1 }] });
  page = t.page;
  page.setDefaultTimeout(8000);
  S = t.spaces[0].id;
});
test.after(async () => { await t?.stop(); });

const el = (id, type, x, y, more = {}) => ({ id, type, x, y, width: 160, height: 90, backgroundColor: '#a5d8ff', fillStyle: 'solid', ...more });
const scene = (elements, more = {}) => JSON.stringify({ type: 'excalidraw', version: 2, source: 'test', elements, appState: { viewBackgroundColor: '#ffffff' }, files: {}, ...more });
const file = (rel) => path.join(t.folder, rel);
const write = (rel, text) => { fs.writeFileSync(file(rel), text); return file(rel); };
const read = (rel) => JSON.parse(fs.readFileSync(file(rel), 'utf8'));
const show = async (rel, text) => (await t.api('/api/pane/open', { space: S, target: text == null ? file(rel) : write(rel, text) })).id;
const pane = (id, p = page) => p.locator(`#view .pane.on[data-pane="${id}"]`);
const until = async (fn, what, ms = 8000) => {
  for (const end = Date.now() + ms; ;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 60));
  }
};
// The canvas, once Excalidraw is up and has nothing to save.
async function canvas(id, p = page) {
  const pn = pane(id, p);
  await pn.locator('.dr[data-state="clean"]').waitFor({ timeout: 20000 });
  const c = pn.frameLocator('iframe.drframe').locator('canvas.interactive');
  await c.waitFor();
  return c;
}
// The shapes on the canvas, as the canvas has them.
const shapes = (id, p = page) => pane(id, p).locator('iframe.drframe').evaluate((f) => f.drawing.api.getSceneElements().map((e) => ({ id: e.id, type: e.type, x: Math.round(e.x), y: Math.round(e.y), text: e.text })));
// Where a point of the scene is on the page.
const at = (id, x, y, p = page) => pane(id, p).locator('iframe.drframe').evaluate((f, [sx, sy]) => {
  const s = f.drawing.api.getAppState(), r = f.getBoundingClientRect();
  return { x: r.left + s.offsetLeft + (sx + s.scrollX) * s.zoom.value, y: r.top + s.offsetTop + (sy + s.scrollY) * s.zoom.value };
}, [x, y]);
const saved = (id, p = page) => pane(id, p).locator('.dr[data-state="clean"]').waitFor();

test('a diagram opens on a canvas without touching its file; a drawn shape and a moved one are saved to it', async () => {
  const id = await show('flow.excalidraw', scene([el('box', 'rectangle', 100, 100), el('dot', 'ellipse', 400, 100)]));
  const before = fs.readFileSync(file('flow.excalidraw'), 'utf8');
  const c = await canvas(id);
  assert.deepEqual((await shapes(id)).map((e) => e.id), ['box', 'dot']);
  // Nothing loaded outside the frame: the app's own window has no React and no Excalidraw.
  assert.equal(await page.evaluate(() => typeof window.React + typeof window.ExcalidrawLib), 'undefinedundefined');

  // Draw a rectangle under the two.
  await c.click({ position: { x: 5, y: 5 } }); // the canvas takes the keys
  await page.keyboard.press('r');
  const a = await at(id, 100, 300), b = await at(id, 260, 380);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
  await until(() => read('flow.excalidraw').elements.length === 3, 'the new shape is on disk');
  const made = read('flow.excalidraw');
  assert.equal(made.type, 'excalidraw');
  assert.equal(made.version, 2);
  assert.equal(made.source, 'test');
  assert.deepEqual(Object.keys(made.appState).sort(), ['gridSize', 'viewBackgroundColor']);
  assert.deepEqual(made.files, {});
  const rect = made.elements[2];
  assert.equal(rect.type, 'rectangle');
  assert.ok(Math.abs(rect.x - 100) < 3 && Math.abs(rect.width - 160) < 3, 'drawn where the mouse went');
  await saved(id);

  // Move the ellipse: press inside it and drag.
  await page.keyboard.press('v');
  const from = await at(id, 480, 145), to = await at(id, 480, 345);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await until(() => Math.abs(read('flow.excalidraw').elements.find((e) => e.id === 'dot').y - 300) < 3, 'the move is on disk');
  assert.equal(read('flow.excalidraw').elements.find((e) => e.id === 'box').y, 100);
  await saved(id);

  // Selecting and scrolling are not changes: nothing more is written.
  const stamp = fs.statSync(file('flow.excalidraw')).mtimeMs;
  const p = await at(id, 150, 130);
  await page.mouse.click(p.x, p.y);
  await page.mouse.wheel(0, 120);
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(fs.statSync(file('flow.excalidraw')).mtimeMs, stamp);
  assert.notEqual(fs.readFileSync(file('flow.excalidraw'), 'utf8'), before);
  assert.deepEqual(t.errors, []);
});

test('opening and looking writes nothing, even to a file an agent wrote by hand', async () => {
  // No versions, no seeds, one shape without an id: Excalidraw fills these in, on the canvas only.
  const text = '{"type":"excalidraw","elements":[{"type":"rectangle","id":"a","x":0,"y":0,"width":90,"height":60},{"type":"text","x":10,"y":10,"width":50,"height":25,"text":"hello","fontSize":20}]}';
  const id = await show('byhand.excalidraw', text);
  await canvas(id);
  assert.deepEqual((await shapes(id)).map((e) => e.type), ['rectangle', 'text']);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(fs.readFileSync(file('byhand.excalidraw'), 'utf8'), text);
  assert.equal(await pane(id).locator('.dr').getAttribute('data-state'), 'clean');
});

test('a change on disk shows on the canvas; with a change of ours not yet saved, both are kept', async () => {
  const id = await show('plan.excalidraw', scene([el('one', 'rectangle', 0, 0), el('two', 'rectangle', 300, 0)]));
  const c = await canvas(id);
  // An agent rewrites the file: one moved, two gone, three new. Every version is 1, as agents write them.
  write('plan.excalidraw', scene([el('one', 'rectangle', 0, 200), el('three', 'ellipse', 300, 200)]));
  await until(async () => JSON.stringify(await shapes(id)) === JSON.stringify([{ id: 'one', type: 'rectangle', x: 0, y: 200 }, { id: 'three', type: 'ellipse', x: 300, y: 200 }]), 'the canvas follows the disk');
  // Following the disk is not a change: nothing is written back.
  const theirs = fs.readFileSync(file('plan.excalidraw'), 'utf8');
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(fs.readFileSync(file('plan.excalidraw'), 'utf8'), theirs);

  // We move `one`, and before that is saved the disk gets a fourth shape and loses `three`.
  await c.click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('v');
  const from = await at(id, 80, 245), to = await at(id, 80, 445);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 4 });
  write('plan.excalidraw', scene([el('one', 'rectangle', 0, 200), el('four', 'diamond', 600, 200)]));
  await new Promise((r) => setTimeout(r, 500)); // the pane hears of it with the mouse still down
  assert.ok((await shapes(id)).some((e) => e.id === 'three'), 'nothing moves under the hand');
  await page.mouse.up();
  await until(() => { const d = read('plan.excalidraw').elements; return d.length === 2 && Math.abs(d.find((e) => e.id === 'one').y - 400) < 3 && d.some((e) => e.id === 'four'); }, 'ours and theirs are both on disk');
  assert.deepEqual((await shapes(id)).map((e) => e.id).sort(), ['four', 'one']);
  await saved(id);
});

test('a file that stops being a drawing keeps the canvas and is not written over until the user says so', async () => {
  const id = await show('risky.excalidraw', scene([el('keep', 'rectangle', 0, 0)]));
  await canvas(id);
  write('risky.excalidraw', 'not json at all');
  const pn = pane(id);
  await pn.locator('.ebanner:visible', { hasText: 'no longer a drawing' }).waitFor();
  assert.deepEqual((await shapes(id)).map((e) => e.id), ['keep']);
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(fs.readFileSync(file('risky.excalidraw'), 'utf8'), 'not json at all');
  await pn.getByRole('button', { name: 'Save this canvas over the file on disk' }).click();
  await until(() => { try { return read('risky.excalidraw').elements[0].id === 'keep'; } catch { return false; } }, 'overwritten');
  await pn.locator('.ebanner').waitFor({ state: 'hidden' });
});

test('Source turns the canvas to the file as JSON and back; a file that is no drawing says so and still opens as source', async () => {
  const id = await show('src.excalidraw', scene([el('s1', 'rectangle', 0, 0)]));
  await canvas(id);
  const pn = pane(id);
  await pn.getByRole('button', { name: 'Edit the file as JSON' }).click();
  await pn.locator('.cm-editor').waitFor();
  assert.match(await pn.locator('.cm-content').evaluate((e) => e.closest('.cm-editor').text()), /"s1"/);
  await pn.getByRole('button', { name: 'Show the rendered file' }).click();
  await canvas(id);
  assert.deepEqual((await shapes(id)).map((e) => e.id), ['s1']);

  const bad = await show('bad.excalidraw', '{"type":"excalidraw"}');
  const bp = pane(bad);
  await bp.locator('.pnote', { hasText: 'Not an Excalidraw drawing' }).waitFor();
  await bp.locator('.vflip button').click();
  await bp.locator('.cm-editor').waitFor();
  assert.equal(fs.readFileSync(file('bad.excalidraw'), 'utf8'), '{"type":"excalidraw"}');
});

test('the canvas follows the theme, dark and light', async () => {
  const id = await show('theme.excalidraw', scene([el('t1', 'rectangle', 0, 0)]));
  await canvas(id);
  const themed = (dark) => pane(id).frameLocator('iframe.drframe').locator(dark ? '.excalidraw.theme--dark' : '.excalidraw:not(.theme--dark)');
  await themed(true).waitFor();
  await t.api('/api/theme', { theme: 'github-light' });
  await themed(false).waitFor();
  // A space's own theme counts too.
  await t.api('/api/space/theme', { space: S, theme: 'nord' });
  await themed(true).waitFor();
  await t.api('/api/space/theme', { space: S, theme: null });
  await themed(false).waitFor();
  await t.api('/api/theme', { theme: 'aimeros' });
  await themed(true).waitFor();
  // The theme is how it is shown, not what is drawn: nothing was saved.
  assert.equal(await pane(id).locator('.dr').getAttribute('data-state'), 'clean');
});

test('New diagram, from the + and from the Files pane, makes a file in the space folder and opens its canvas', async () => {
  page.once('dialog', (d) => d.accept('sketch'));
  await page.locator('#panestrip [data-add]').click();
  await page.locator('#adder [data-new="drawing"]').click();
  await until(() => fs.existsSync(file('sketch.excalidraw')), 'the file is made');
  assert.deepEqual(read('sketch.excalidraw').elements, []);
  const tab = page.locator('#panestrip .ptab.on', { hasText: 'sketch.excalidraw' });
  await tab.waitFor();
  const id = await tab.getAttribute('data-pane');
  await canvas(id);
  // The same name again is the next free one, never the same file.
  page.once('dialog', (d) => d.accept('sketch'));
  await t.api('/api/pane/open', { space: S, target: 'files' });
  await page.locator('#view .pane.on .fnew').click();
  await until(() => fs.existsSync(file('sketch-2.excalidraw')), 'the second file is made');
  await page.locator('#panestrip .ptab.on', { hasText: 'sketch-2.excalidraw' }).waitFor();
});

test('the target picker refers to the selected shape by its words and id', async () => {
  const id = await show('pick.excalidraw', scene([
    el('gate', 'rectangle', 0, 0, { boundElements: [{ type: 'text', id: 'gate-label' }] }),
    { id: 'gate-label', type: 'text', x: 20, y: 30, width: 120, height: 25, text: 'Gate check', fontSize: 20, fontFamily: 1, textAlign: 'center', verticalAlign: 'middle', containerId: 'gate' },
  ]));
  const c = await canvas(id);
  await c.click({ position: { x: 5, y: 5 } });
  const p = await at(id, 10, 10);
  await page.mouse.click(p.x, p.y);
  await page.locator('#addr [data-target]').click();
  const veil = pane(id).locator('.pickveil');
  await veil.getByText('Reference the selected shape').waitFor();
  await veil.click();
  const chip = page.locator('.rf', { hasText: 'Gate check' });
  await chip.waitFor();
  assert.match(await chip.textContent(), /pick\.excalidraw.*shape/);
});

test('an image put on the canvas is kept inside the file, and leaves it with the shape that showed it', async () => {
  const id = await show('pic.excalidraw', scene([el('frame', 'rectangle', 0, 0)]));
  const c = await canvas(id);
  await c.click({ position: { x: 5, y: 5 } });
  // What a paste ends as: the image's bytes in the canvas's files, and a shape that shows them.
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  await pane(id).locator('iframe.drframe').evaluate((f, dataURL) => {
    const { api } = f.drawing, lib = f.contentWindow.ExcalidrawLib;
    api.addFiles([{ id: 'img1', mimeType: 'image/png', dataURL, created: 1 }, { id: 'unused', mimeType: 'image/png', dataURL, created: 1 }]);
    const [img] = lib.restoreElements([{ id: 'photo', type: 'image', fileId: 'img1', status: 'saved', x: 200, y: 0, width: 80, height: 80, scale: [1, 1], version: 1 }], null);
    api.updateScene({ elements: [...api.getSceneElements(), img] });
  }, png);
  await until(() => read('pic.excalidraw').files.img1, 'the image is in the file');
  assert.deepEqual(Object.keys(read('pic.excalidraw').files), ['img1'], 'only what a shape shows');
  assert.equal(read('pic.excalidraw').files.img1.dataURL, png);
  await saved(id);
  // Closed and opened again, the image comes back from the file.
  await t.api('/api/pane/close', { space: S, pane: id });
  const again = await show('pic.excalidraw');
  const c2 = await canvas(again);
  assert.deepEqual((await shapes(again)).map((e) => e.type), ['rectangle', 'image']);
  assert.equal(await pane(again).locator('iframe.drframe').evaluate((f) => Object.keys(f.drawing.api.getFiles()).join()), 'img1');
  // Deleted, it takes its bytes with it.
  await c2.click({ position: { x: 5, y: 5 } });
  await pane(again).locator('iframe.drframe').evaluate((f) => {
    const { api } = f.drawing;
    api.updateScene({ elements: api.getSceneElements().map((e) => (e.id === 'photo' ? { ...e, isDeleted: true, version: e.version + 1 } : e)) });
  });
  await until(() => read('pic.excalidraw').elements.length === 1, 'the image shape is gone from the file');
  assert.deepEqual(read('pic.excalidraw').files, {});
});

test('closing the pane right after a change still saves it', async () => {
  const id = await show('quick.excalidraw', scene([el('q', 'rectangle', 0, 0)]));
  const c = await canvas(id);
  await c.click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('r');
  const a = await at(id, 0, 200), b = await at(id, 100, 260);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 3 });
  await page.mouse.up();
  await page.locator(`#panestrip .ptab[data-pane="${id}"] [data-close]`).click(); // no question asked: it saves itself
  await until(() => read('quick.excalidraw').elements.length === 2, 'the last change went out with the pane');
  await pane(id).waitFor({ state: 'detached' });
});

test('when the editor cannot load, the pane says so, offers the source, and the file is untouched', async () => {
  const text = scene([el('safe', 'rectangle', 0, 0)]);
  const id = await show('offline.excalidraw', text);
  const lone = await t.newPage({});
  lone.setDefaultTimeout(8000);
  await lone.route('**/excalidraw.production.min.js', (r) => r.abort());
  await lone.reload();
  await lone.waitForSelector('body[data-ready="1"]');
  await lone.locator(`#panestrip .ptab[data-pane="${id}"]`).click();
  const pn = pane(id, lone);
  await pn.locator('.pnote', { hasText: 'could not be loaded' }).waitFor();
  assert.equal(await pn.locator('.pnote a').getAttribute('download'), 'offline.excalidraw');
  await pn.locator('.vflip button').click();
  await pn.locator('.cm-editor').waitFor();
  assert.match(await pn.locator('.cm-content').evaluate((e) => e.closest('.cm-editor').text()), /"safe"/);
  assert.equal(fs.readFileSync(file('offline.excalidraw'), 'utf8'), text);
  await lone.close();
  t.errors.length = 0; // the refused script is the one error this meant to cause
});

test('on a phone: a finger draws a shape and drags one, and the file follows', async () => {
  const id = await show('thumb.excalidraw', scene([el('card', 'rectangle', 40, 60)]));
  phone = await t.newPage({ viewport: PHONE });
  phone.setDefaultTimeout(8000);
  await phone.tap('#mseg [data-m="panes"]');
  await phone.locator(`#panestrip .ptab[data-pane="${id}"]`).tap();
  await canvas(id, phone);
  const frame = pane(id, phone).frameLocator('iframe.drframe');
  // The page does not scroll sideways, and the canvas has the room under the bar.
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const box = await pane(id, phone).locator('iframe.drframe').boundingBox();
  assert.ok(box.width >= PHONE.width - 2 && box.height > 400, 'the canvas fills the pane');

  const cdp = await phone.context().newCDPSession(phone);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x: Math.round(x), y: Math.round(y), id: 1 })) });
  const drag = async (a, b) => {
    await touch('touchStart', [[a.x, a.y]]);
    for (let i = 1; i <= 6; i++) await touch('touchMove', [[a.x + (b.x - a.x) * i / 6, a.y + (b.y - a.y) * i / 6]]);
    await touch('touchEnd', []);
  };
  // Draw an ellipse under the card with one finger.
  await frame.locator('[data-testid="toolbar-ellipse"]').tap({ force: true });
  await drag(await at(id, 60, 260, phone), await at(id, 200, 340, phone));
  await until(() => read('thumb.excalidraw').elements.some((e) => e.type === 'ellipse'), 'the finger-drawn shape is on disk');
  await saved(id, phone);
  // Drag the card down.
  await frame.locator('[data-testid="toolbar-selection"]').tap({ force: true });
  await drag(await at(id, 120, 105, phone), await at(id, 120, 205, phone));
  await until(() => Math.abs(read('thumb.excalidraw').elements.find((e) => e.id === 'card').y - 160) < 4, 'the dragged shape is on disk');
  // The desk, looking at the same file, follows the phone.
  await page.locator(`#panestrip .ptab[data-pane="${id}"]`).click();
  await until(async () => (await shapes(id)).some((e) => e.type === 'ellipse'), 'the other window follows');
  assert.deepEqual(t.errors, []);
});
