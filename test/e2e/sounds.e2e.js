// Notification sounds: which sound a change asks for, with the player stubbed (features/sounds.js).
const test = require('node:test');
const assert = require('node:assert');
const { open } = require('./harness');

let t, page;
test.before(async () => {
  t = await open({ spaces: [{ name: '📦 Export', tabs: 2 }, { name: '⌨️ Review', tabs: 1 }] });
  page = t.page;
  await page.evaluate(() => { window.played = []; AM.sounds.player = (name, volume, event) => window.played.push({ name, event }); });
});
test.after(async () => { if (t) await t.stop(); });

const term = (s, i = 0) => t.spaces[s].tabs[i].terminal;
// A state push where these terminals carry these statuses, as the server would send it.
const statuses = (map) => page.evaluate((m) => {
  const st = structuredClone(AM.state);
  for (const sp of st.spaces) for (const c of sp.convs) if (c.address in m) c.status = m[c.address];
  AM.state = st;
  AM.emit('state', st);
}, map);
const played = () => page.evaluate(() => window.played.splice(0));
const patch = (path, body) => page.evaluate(([p, b]) => fetch(p, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json()), [path, body]);
const settled = (on) => page.waitForFunction((v) => AM.sounds.global.on === v, on);
// The burst guard holds one event type for a few seconds; tests that play the same type twice wait it out.
const gap = () => page.waitForTimeout(4100);

test('off by default: a finished turn plays nothing', async () => {
  await statuses({ [term(1)]: 'working' });
  await statuses({ [term(1)]: 'done' });
  assert.deepEqual(await played(), []);
});

test('on: a reply elsewhere dings, a blocked agent knocks, an aimeros say chimes', async () => {
  await page.click(`.sprow[data-space="${t.spaces[0].id}"]`);
  await page.waitForFunction((a) => AM.sel.conv === a, term(0));
  await patch('/api/settings', { sounds: { on: true, reply: 'ding', blocked: 'knock', say: 'chime' } });
  await settled(true);
  await statuses({ [term(1)]: 'working' });
  await statuses({ [term(1)]: 'done' });
  await statuses({ [term(0, 1)]: 'blocked' });
  await t.api('/api/say', { to: term(1), text: 'look here' });
  await page.waitForFunction(() => window.played.length >= 3);
  assert.deepEqual(await played(), [{ name: 'ding', event: 'reply' }, { name: 'knock', event: 'blocked' }, { name: 'chime', event: 'say' }]);
});

test('the conversation open and in focus stays quiet; a burst plays once', async () => {
  await gap();
  assert.ok(await page.evaluate(() => document.hasFocus()), 'the test page has focus');
  await statuses({ [term(0)]: 'working' });
  await statuses({ [term(0)]: 'done' });
  assert.deepEqual(await played(), [], 'the open conversation');
  await statuses({ [term(1)]: 'working', [term(0, 1)]: 'working' });
  await statuses({ [term(1)]: 'done', [term(0, 1)]: 'idle' });
  assert.deepEqual(await played(), [{ name: 'ding', event: 'reply' }], 'two replies at once: one sound');
});

test('a silent space plays nothing; its override of one sound plays that one; Same as global returns', async () => {
  await gap();
  const review = t.spaces[1].id;
  await patch('/api/space/sounds', { space: review, sounds: { on: false } });
  await page.waitForFunction((id) => AM.state.spaces.find((s) => s.id === id).sounds?.on === false, review);
  await statuses({ [term(1)]: 'working' });
  await statuses({ [term(1)]: 'done' });
  assert.deepEqual(await played(), []);
  await patch('/api/space/sounds', { space: review, sounds: { on: null, reply: 'pop' } });
  await page.waitForFunction((id) => AM.state.spaces.find((s) => s.id === id).sounds?.reply === 'pop', review);
  await statuses({ [term(1)]: 'working' });
  await statuses({ [term(1)]: 'done' });
  assert.deepEqual(await played(), [{ name: 'pop', event: 'reply' }]);
});

test('Settings → Sounds: the switch saves, a preview plays through the real synth, a space can go silent', async () => {
  await page.click('#menu-btn'); await page.click('#settings-btn');
  await page.click('#settings [data-section="sounds"]');
  await page.click('#settings [data-scope="global"]');
  await page.waitForSelector('#sounds .pv [data-preview="chime"]');
  assert.equal(await page.locator('#sounds .pv button').count(), 6);
  await page.uncheck('#sounds [name=on]');
  await settled(false);
  await page.check('#sounds [name=on]');
  await settled(true);
  await page.selectOption('#sounds select[name=fail]', 'ping');
  await page.waitForFunction(() => AM.sounds.global.fail === 'ping');
  // the preview goes through WebAudio, not the stubbed player
  await page.click('#sounds [data-preview="chime"]');
  assert.equal(await page.evaluate(() => window.played.length), 0);
  await page.click('#settings [data-scope="space"]');
  await page.check('#sounds [name=silent]');
  const space = t.spaces[0].id;
  await page.waitForFunction((id) => AM.state.spaces.find((s) => s.id === id).sounds?.on === false, space);
  await page.click('#sounds [data-reset]');
  await page.waitForFunction((id) => !AM.state.spaces.find((s) => s.id === id).sounds, space);
});

test('no errors in the console', () => assert.deepEqual(t.errors, []));
