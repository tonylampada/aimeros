const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { open } = require('./harness');

let t;
test.before(async () => {
  t = await open({ path: '/', spaces: [{ name: 'First', tabs: 1 }, { name: 'Work', tabs: 2 }] });
});
test.after(() => t?.stop());

test('a bash tab drives the panes of its own space through the CLI', async () => {
  const { page, folder, url, env } = t;
  const space = t.spaces[1];
  const terminal = space.tabs[1].terminal;
  const cli = path.resolve(__dirname, '../../bin/aimeros');
  const send = (args) => execFileSync('hc', ['send', terminal, `AIMEROS_URL=${url} AIMEROS_STATE="${env.AIMEROS_STATE}" node "${cli}" ${args}`], { env });
  page.setDefaultTimeout(5000);
  await page.click(`[data-space="${space.id}"]`);
  for (const name of ['notes', 'plan']) fs.writeFileSync(path.join(folder, name + '.md'), '# ' + name);
  await t.api('/api/pane/open', { space: space.id, target: path.join(folder, 'notes.md') });
  const heading = (name) => page.locator('#view .pane.on h1', { hasText: name }).waitFor();
  await heading('notes');
  await t.api('/api/tab/rename', { space: space.id, tab: space.tabs[1].id, name: 'Writer' });
  await page.locator('.htab .tt', { hasText: 'Writer' }).waitFor();
  send(`pane open "${folder}/plan.md"`);
  await page.locator('.toast', { hasText: 'Writer opened plan.md' }).waitFor();
  await heading('plan');
  send('pane switch notes.md');
  await heading('notes');
  send('pane close notes.md');
  await heading('plan');
  assert.deepEqual(await page.locator('.ptab .tt').allTextContents(), ['plan.md']);
  assert.deepEqual(t.errors, []);
});

test('old terminal links resolve the space and replace the hash, including on hashchange', async () => {
  const { id, tabs } = t.spaces[1];
  const address = tabs[1].terminal;
  const page = await t.newPage({ path: '/#/t/' + address });
  assert.equal(page.url(), `${t.url}/#/s/${id}/${address}/term`);
  await page.goto(`${t.url}/#/t/${address}/chat`);
  await page.waitForURL(`${t.url}/#/s/${id}/${address}/chat`, { timeout: 3000 });
  await page.locator('#chat.on').waitFor();
});
