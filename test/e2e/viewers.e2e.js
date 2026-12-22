const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { open, PHONE } = require('./harness');

let t, pages, space;
test.before(async () => {
  t = await open();
  space = t.spaces[0].id;
  const phone = await t.newPage({ viewport: PHONE });
  await phone.tap('#mseg [data-m="panes"]');
  pages = [t.page, phone];
  for (const page of pages) page.setDefaultTimeout(5000);
});
test.after(async () => { await t?.stop(); });

const target = (name) => path.resolve(__dirname, '../fixtures/panes', name);
const show = (name) => t.api('/api/pane/open', { space, target: target(name) });
function viewer(name, check) {
  test(name + ' on desktop and phone', async () => {
    const { id } = await show(name);
    for (const page of pages) {
      const pane = page.locator(`#view .pane.on[data-pane="${id}"]`);
      await pane.waitFor();
      await check(pane, page);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
  });
}

// Text and code open in the editor (viewers/editor.js); it scrolls in its own .cm-scroller.
const scroller = (pane) => pane.locator('.cm-scroller');
viewer('notes.txt', async (pane) => assert.match(await pane.locator('.cm-content').textContent(), /nominal/));
viewer('flight.log', async (pane) => {
  await pane.locator('.cm-editor').waitFor();
  await scroller(pane).evaluate(e => { e.scrollTop = 300; });
});
viewer('flight.md', async (pane) => {
  await pane.locator('th').first().waitFor();
  await pane.locator('.hljs-keyword').waitFor();
  await pane.locator('audio').waitFor();
  for (const sel of ['.diagram', 'img[alt="Altitude"]']) await pane.locator(sel).evaluate(img => img.decode());
  assert.match(await pane.locator('a').getAttribute('href'), /\/f\/flight.log$/);
});
viewer('guide/frontmatter.md', async (pane, page) => {
  await pane.locator('.frontmatter').waitFor();
  assert.deepEqual(await pane.locator('dt').allTextContents(), ['name', 'description', 'allowed-tools']);
  assert.match(await pane.locator('dd').nth(1).textContent(), /colon: and literal <b>markup<\/b> followed by/);
  assert.equal(await pane.locator('hr, .frontmatter b').count(), 0);
  assert.deepEqual(await pane.locator('h1,h2').allTextContents(), ['Browser guide', 'Before the flight', 'Flight notes']);
  assert.ok(await pane.evaluate(el => el.scrollWidth <= el.clientWidth));
  const url = page.url();
  await pane.getByText('Jump to flight notes').click();
  assert.equal(page.url(), url);
  if (page.viewportSize().width === PHONE.width) assert.ok(await pane.evaluate(el => el.scrollTop > 0));
});
test('follow a relative Markdown link into a TOML document', async () => {
  await pages[1].getByText('Read the report', { exact: true }).tap();
  for (const page of pages) {
    const doc = page.locator('#view .pane.on .doc');
    await doc.getByRole('heading', { name: 'Flight report' }).waitFor();
    assert.deepEqual(await doc.locator('dt').allTextContents(), ['title', 'draft']);
    await doc.locator('img').evaluate(img => img.decode());
  }
});
viewer('flight.html', async (pane) => {
  const frame = pane.frameLocator('iframe');
  await frame.getByText('Launch → Cruise → Land').waitFor();
  await frame.locator('img').evaluate(img => img.decode());
});
viewer('altitude.svg', async (pane) => {
  const img = pane.locator('img');
  await img.evaluate(el => el.decode());
  await img.click();
  await pane.locator('.zoomed').waitFor();
});
// A drawing opens on its canvas (viewers/drawing.js; test/e2e/drawing.e2e.js draws on it). Looking writes nothing.
viewer('scene.excalidraw', async (pane) => {
  const before = fs.readFileSync(target('scene.excalidraw'), 'utf8');
  await pane.locator('.dr[data-state="clean"]').waitFor({ timeout: 20000 });
  await pane.frameLocator('iframe.drframe').locator('canvas.interactive').waitFor();
  assert.deepEqual(await pane.locator('iframe.drframe').evaluate(f => f.drawing.api.getSceneElements().map(e => e.id)), ['box', 'dot']);
  assert.equal(fs.readFileSync(target('scene.excalidraw'), 'utf8'), before);
});
viewer('flight.csv', async (pane) => {
  assert.equal(await pane.locator('td').nth(2).textContent(), 'Clear, light wind');
  assert.equal(await pane.locator('td').nth(5).textContent(), 'First line\nSecond line');
});
viewer('flight.tsv', async (pane) => assert.equal(await pane.locator('th').nth(1).textContent(), 'Duration'));
// Highlighted: some span in a line is coloured differently from the line itself.
const colours = (pane) => pane.locator('.cm-line').evaluateAll(ls => new Set(ls.flatMap(l => [...l.querySelectorAll('span')].map(s => getComputedStyle(s).color)).filter(c => c !== getComputedStyle(ls[0]).color)).size);
for (const name of ['flight.json', 'flight.jsonl', 'flight.js', 'flight.diff']) viewer(name, async (pane) => {
  await pane.locator('.cm-line span').first().waitFor();
  assert.ok(await colours(pane) >= (name.endsWith('diff') ? 2 : 1));
});
viewer('unknown.bin', async (pane) => assert.equal(await pane.locator('a').getAttribute('download'), 'unknown.bin'));
viewer('report.pdf', async (pane) => {
  await pane.locator('canvas').waitFor();
  await pane.getByLabel('Next page').click();
  await pane.getByText('2 / 2').waitFor();
});
for (const name of ['demo.webm', 'tone.wav']) viewer(name, async (pane) => {
  await pane.locator('video,audio').evaluate(async el => {
    if (!el.readyState) await new Promise(resolve => el.onloadedmetadata = resolve);
    await new Promise(resolve => { el.onseeked = resolve; el.currentTime = 1.5; });
  });
});
test('switching back keeps scroll, page and seek positions', async () => {
  for (const name of ['flight.log', 'report.pdf', 'demo.webm', 'tone.wav']) {
    const { id } = await show(name);
    for (const page of pages) {
      const pane = page.locator(`#view .pane.on[data-pane="${id}"]`);
      if (name.endsWith('log')) assert.equal(await scroller(pane).evaluate(e => e.scrollTop), 300);
      else if (name.endsWith('pdf')) await pane.getByText('2 / 2').waitFor();
      else assert.equal(await pane.locator('video,audio').evaluate(el => el.currentTime), 1.5);
    }
  }
  assert.deepEqual(t.errors, []);
});
