// The target picker under a finger (public/next/pick-in.js, "a finger"): drag to aim with a dot above the finger,
// let go to choose, and only the bar's Use sends. A phone, with touches sent the way a screen sends them.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { open, PHONE } = require('./harness');

const SHOTS = process.env.PICK_SHOTS; // a folder to keep screenshots in, when asked
const AIM = 56;
let t, page, cdp, S0;
const ids = {};

const MD = `# Field notes

Opening paragraph about the made-up harbour.

## Boats

- The red skiff leaks a little
- The **blue** ketch is the fast one
- The barge never moves

| Boat | Berth |
| --- | --- |
| Skiff | 4 |
| Ketch | 9 |

## Weather

${Array.from({ length: 40 }, (_, i) => `Day ${i + 1}: wind from the west, a little rain.`).join('\n\n')}

The very last line of the notes.
`;
const HTML = `<!doctype html><title>Counter</title><body style="margin:0;font:16px sans-serif">
<h1 style="margin:20px">Counter</h1>
<p id="about" style="margin:20px">A page that counts the taps on its button.</p>
<button id="b" style="margin:20px;padding:20px 40px" onclick="this.textContent=+this.textContent+1">0</button>
<table style="margin:20px"><tr><td style="padding:14px">Skiff</td><td style="padding:14px">4</td></tr></table>
</body>`;

test.before(async () => {
  t = await open({ spaces: [{ name: '⚓ Harbour', tabs: 1 }], viewport: PHONE });
  page = t.page;
  S0 = t.spaces[0].id;
  cdp = await page.context().newCDPSession(page);
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
});
test.after(async () => { if (t) await t.stop(); });

const write = (rel, text) => { const f = path.join(t.folder, rel); fs.writeFileSync(f, text); return f; };
const node = (id) => `#view .pane[data-pane="${id}"]`;
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
const until = async (fn, what, ms = 4000) => {
  for (const end = Date.now() + ms; ;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 40));
  }
};
const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(x), y: Math.round(y) }] });
// A finger down at one place and dragged to another, still down. The aim is AIM above it.
async function dragTo(from, to) {
  await finger('touchStart', from.x, from.y);
  for (let i = 1; i <= 6; i++) await finger('touchMove', from.x + (to.x - from.x) * i / 6, from.y + (to.y - from.y) * i / 6);
}
const lift = () => finger('touchEnd');
const tap = async (x, y) => { await finger('touchStart', x, y); await lift(); };
const rect = (sel, frame) => (frame || page).locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; });
const count = (sel, frame) => (frame || page).locator(sel).count();
const tray = () => page.locator('#atts .att.ref').evaluateAll((els) => els.map((e) => e.title));
const picking = () => page.evaluate(() => document.body.classList.contains('picking'));
const under = (p) => ({ x: p.cx, y: p.cy + AIM }); // where a finger goes to aim at the middle of a thing
const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 3, `${what}: ${a} vs ${b}`);
async function show(id, sel) {
  await page.evaluate(() => window.AM.phone('panes'));
  await page.waitForSelector(`${node(id)}.on ${sel}`);
}
const startPick = async () => { await page.tap('#addr [data-target]'); assert.ok(await picking()); };

test('a drag aims above the finger: the outline and a tag are on what the dot is over, and nothing is sent', async () => {
  ids.notes = (await t.api('/api/pane/open', { space: S0, target: write('notes.md', MD) })).id;
  await show(ids.notes, '.doc li');
  await startPick();
  assert.match(await page.locator('.pickhint').textContent(), /dot above your finger/);
  await shot('0-hint');
  const li = await rect(`${node(ids.notes)} .doc li:nth-child(2)`), h1 = await rect(`${node(ids.notes)} .doc h1`);
  await dragTo(under(h1), under(li));
  await until(async () => Math.abs((await rect('[data-pickbox]')).y + 2 - li.y) <= 3, 'the outline settling on the item');
  const box = await rect('[data-pickbox]');
  near(box.x + 2, li.x, 'the outline starts where the item does');
  near(box.y + 2, li.y, 'the outline is on the item, not under the finger');
  near(box.h - 4, li.h, 'and is as tall');
  const dot = await rect('[data-pickaim]');
  near(dot.cx, li.cx, 'the dot is over the finger');
  near(dot.cy, li.cy, 'and 56px above it');
  const tag = await rect('[data-picktag]');
  assert.equal(await page.locator('[data-picktag]').textContent(), 'list item · The blue ketch is the fast…');
  assert.ok(tag.y + tag.h <= li.y, 'the tag sits above the item');
  assert.ok(tag.x >= 0 && tag.x + tag.w <= PHONE.width, 'and inside the screen');
  assert.equal(await count('.pickhint'), 0, 'the hint leaves with the first touch');
  assert.equal(await count('.pickbar'), 0);
  assert.deepEqual(await tray(), []);
  await shot('1-drag-aim');

  await lift();
  await page.waitForSelector('.pickbar');
  assert.equal(await page.locator('.pickbar small').textContent(), 'list item');
  assert.equal(await page.locator('.pickbar span').textContent(), 'The blue ketch is the fast one');
  assert.equal(await count('[data-pickbox][data-locked]'), 1, 'the choice keeps its outline');
  assert.equal(await count('[data-pickaim]'), 0);
  assert.equal(await count('[data-picktag]'), 0);
  assert.deepEqual(await tray(), [], 'letting go sends nothing');
  assert.ok(await picking());
  await shot('2-release-bar');
});

test('× lets go of the choice, a new drag aims again, and a tap chooses without sending', async () => {
  await page.tap('.pickbar [data-no]');
  assert.equal(await count('.pickbar'), 0);
  assert.equal(await count('[data-pickbox]'), 0);
  assert.ok(await picking(), 'still pointing');

  const p = await rect(`${node(ids.notes)} .doc p`);
  await tap(p.cx, p.cy + AIM);
  await page.waitForSelector('.pickbar');
  assert.equal(await page.locator('.pickbar small').textContent(), 'paragraph');
  await new Promise((r) => setTimeout(r, 500)); // the click a tap ends in has come and gone
  assert.deepEqual(await tray(), [], 'a tap sends nothing');
  assert.ok(await picking());

  // Dragging again takes the bar away and aims anew.
  const h2 = await rect(`${node(ids.notes)} .doc h2`);
  await dragTo(under(p), under(h2));
  assert.equal(await count('.pickbar'), 0);
  assert.equal(await page.locator('[data-picktag]').textContent(), 'heading · Boats');
  await lift();
  assert.equal(await page.locator('.pickbar span').textContent(), 'Boats');
});

test('Use sends what a click would have: the reference lands in the composer', async () => {
  const li = await rect(`${node(ids.notes)} .doc li:nth-child(2)`);
  await tap(li.cx, li.cy + AIM);
  await page.waitForSelector('.pickbar');
  await page.tap('.pickbar [data-use]');
  assert.deepEqual(await tray(), ['notes.md › Field notes › Boats › list item\nThe blue ketch is the fast one']);
  assert.ok(!(await picking()), 'the mode ends');
  assert.equal(await count('.pickbar'), 0);
  assert.equal(await count('[data-pickbox]'), 0);
  assert.equal(await page.evaluate(() => document.body.dataset.m), 'chat', 'and the phone is on the chat');
  await shot('3-use-composer');
  await page.tap('#atts .att.ref [data-unatt]');
});

test('a finger takes a table row where the mouse takes the cell, and a mouse still picks on its click', async () => {
  await show(ids.notes, '.doc td');
  await startPick();
  const td = await rect(`${node(ids.notes)} .doc tbody tr:nth-child(2) td`);
  await tap(td.cx, td.cy + AIM);
  await page.waitForSelector('.pickbar');
  assert.equal(await page.locator('.pickbar small').textContent(), 'table row');
  assert.equal(await page.locator('.pickbar span').textContent(), 'Ketch | 9');
  await shot('4-table-row');
  // The mouse, in the same mode: over it the outline, on the click the reference, no bar to say yes to.
  await new Promise((r) => setTimeout(r, 800));
  await page.mouse.move(td.cx, td.cy);
  await page.mouse.click(td.cx, td.cy);
  assert.deepEqual(await tray(), ['notes.md › Field notes › Boats › cell\nKetch']);
  assert.ok(!(await picking()));
  assert.equal(await count('.pickbar'), 0);
  await page.tap('#atts .att.ref [data-unatt]');
});

test('the pane holds still under a drag, and scrolls by itself when the finger is held at the bottom edge', async () => {
  await show(ids.notes, '.doc h1');
  await startPick();
  const pane = await rect(node(ids.notes));
  const top = () => page.locator(node(ids.notes)).evaluate((n) => n.scrollTop);
  assert.equal(await page.locator(node(ids.notes)).evaluate((n) => getComputedStyle(n).touchAction), 'none');
  await page.locator(node(ids.notes)).evaluate((n) => { n.scrollTop = 0; });
  await dragTo({ x: 200, y: pane.y + 400 }, { x: 200, y: pane.y + 200 });
  assert.equal(await top(), 0, 'a drag in the middle scrolls nothing');
  await finger('touchMove', 200, pane.y + pane.h - 20);
  await until(async () => (await top()) > 150, 'the pane scrolling under a held finger');
  await finger('touchMove', 200, pane.y + 300);
  const at = await top();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(await top(), at, 'away from the edge it stops');
  assert.match(await page.locator('[data-picktag]').textContent(), /^paragraph · Day \d+/);
  await lift();
  await page.waitForSelector('.pickbar');
  // Turning the target off clears everything.
  await page.tap('#addr [data-target]');
  assert.ok(!(await picking()));
  assert.equal(await count('.pickbar'), 0);
  assert.equal(await count('[data-pickbox]'), 0);
  assert.equal(await page.locator(node(ids.notes)).evaluate((n) => getComputedStyle(n).touchAction), 'auto');
  assert.deepEqual(await tray(), []);
});

test('a source file: the finger aims at a line', async () => {
  ids.code = (await t.api('/api/pane/open', { space: S0, target: write('tide.py', Array.from({ length: 30 }, (_, i) => `tide_${i + 1} = ${i * 3}`).join('\n') + '\n') })).id;
  await show(ids.code, 'pre.txt code, .cm-editor');
  await startPick();
  const pane = await rect(node(ids.code));
  await dragTo({ x: 120, y: pane.y + 300 }, { x: 120, y: pane.y + 200 });
  const said = await page.locator('[data-picktag]').textContent();
  assert.match(said, /^line (\d+) · tide_\1 = \d+$/);
  await lift();
  await page.waitForSelector('.pickbar');
  assert.equal(await page.locator('.pickbar small').textContent(), said.split(' · ')[0]);
  await page.tap('.pickbar [data-use]');
  const n = said.match(/^line (\d+)/)[1];
  assert.deepEqual(await tray(), [`tide.py › line ${n}\ntide_${n} = ${(n - 1) * 3}`]);
  await page.tap('#atts .att.ref [data-unatt]');
});

test('an html pane: the page aims and outlines, the app asks, and the tap never reaches the page', async () => {
  ids.count = (await t.api('/api/pane/open', { space: S0, target: write('count.html', HTML) })).id;
  await show(ids.count, 'iframe');
  const frame = page.frameLocator(`${node(ids.count)} iframe`);
  await frame.locator('#b').waitFor();
  await startPick();
  const off = await rect(`${node(ids.count)} iframe`);
  const b = await rect('#b', frame), about = await rect('#about', frame);
  await dragTo({ x: off.x + about.cx, y: off.y + about.cy + AIM }, { x: off.x + b.cx, y: off.y + b.cy + AIM });
  await until(async () => (await count('[data-picktag]', frame)) === 1, 'the tag in the page');
  assert.equal(await frame.locator('[data-picktag]').textContent(), 'button · 0');
  await until(async () => Math.abs((await rect('[data-pickbox]', frame)).y + 2 - b.y) <= 3, 'the outline settling on the button');
  assert.equal(await count('.pickbar'), 0);
  await shot('5-html-drag');
  await lift();
  await page.waitForSelector('.pickbar');
  assert.equal(await page.locator('.pickbar small').textContent(), 'button');
  assert.equal(await count('[data-pickbox][data-locked]', frame), 1);
  await shot('6-html-bar');
  assert.deepEqual(await tray(), []);

  await page.tap('.pickbar [data-no]');
  await until(async () => (await count('[data-pickbox]', frame)) === 0, 'the page letting go');
  assert.ok(await picking());

  // A row, not a cell, in the page too; then a tap on the button and Use.
  const td = await rect('td', frame);
  await tap(off.x + td.cx, off.y + td.cy + AIM);
  await until(async () => (await count('.pickbar')) === 1 && (await page.locator('.pickbar small').textContent()) === 'table row', 'the row in the bar');
  await tap(off.x + b.cx, off.y + b.cy + AIM);
  await until(async () => (await count('.pickbar')) === 1 && (await page.locator('.pickbar small').textContent()) === 'button', 'the button in the bar');
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(await tray(), []);
  await page.tap('.pickbar [data-use]');
  assert.deepEqual(await tray(), ['count.html › Counter › button\n0']);
  assert.ok(!(await picking()));
  await show(ids.count, 'iframe');
  assert.equal(await frame.locator('#b').textContent(), '0', 'no tap counted');
  assert.equal(await count('[data-pickbox]', frame), 0);
  // With the target off the page is a page again. (A click: headless Chrome makes none from a tap in this frame.)
  await frame.locator('#b').click();
  assert.equal(await frame.locator('#b').textContent(), '1');
});

test('no page threw', () => {
  assert.deepEqual(t.errors.filter((e) => !/Failed to load resource|net::ERR/i.test(e)), []);
});
