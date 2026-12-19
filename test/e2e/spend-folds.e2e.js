// Usage by space, one space folded, on a phone: a terminal's sessions in one conversation row, a schedule's runs
// apart under Schedules (the claude -p its script ran counts for the run), what no terminal explains in one
// "Other" row, and long lists cut to six with "N more". All transcripts are made up.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

process.env.AIMEROS_SCHED_GRACE = '300';
const { open, PHONE } = require('./harness');
const { DIR } = require('../../lib/schedule');

const DAY = 86400e3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (ms) => new Date(ms).toISOString();
// One Claude transcript: who started it, the first prompt, one reply worth `usd` of Opus 5.5 input ($4 per 1M).
const transcript = ({ id, ms, cwd, entry = 'cli', prompt, usd }) => [
  JSON.stringify({ type: 'user', entrypoint: entry, timestamp: iso(ms), cwd, sessionId: id, message: { role: 'user', content: prompt } }),
  JSON.stringify({ type: 'assistant', entrypoint: entry, timestamp: iso(ms + 100), cwd, sessionId: id,
    message: { id: `msg_${id}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: (usd / 4) * 1e6, output_tokens: 0 } } }),
].join('\n') + '\n';

let t, page, proj, S;
const write = (name, o) => { const p = path.join(proj, `${name}.jsonl`); fs.writeFileSync(p, transcript({ id: name, cwd: t.folder, ...o })); return p; };
const mapTo = (m) => fs.writeFileSync(path.join(t.stateDir, 'test-transcripts.json'), JSON.stringify(m));

test.before(async () => {
  t = await open({ spaces: [{ name: '🧺 Home', tabs: 1 }], viewport: PHONE });
  page = t.page;
  S = t.spaces[0].id;
  proj = path.join(t.env.AIMEROS_CLAUDE_HOME, 'projects', '-w-home');
  fs.mkdirSync(proj, { recursive: true });
  const now = Date.now();
  const term = t.spaces[0].tabs[0].terminal;
  // The lead's terminal: three sessions (after /clear), the map moving from one to the next, a tick each.
  for (const [i, usd] of [[1, 8], [2, 4], [3, 2]]) {
    mapTo({ [term]: { path: write(`lead-${i}`, { ms: now - (4 - i) * 3600e3, prompt: `Session ${i} work`, usd }), kind: 'claude-code' } });
    await t.api('/api/test/spend');
  }
  // A shell schedule, run twice; each run's script calls claude -p in the folder while it runs.
  const dir = path.join(t.folder, DIR);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'ingest.sh'), '# every: every 6h\nsleep 1\necho ingested\n');
  for (const i of [1, 2]) {
    await t.api('/api/schedule/run', { schedule: 'ingest' });
    let runs = [];
    for (let k = 0; k < 100 && !(runs.length === i && runs[i - 1].ended); k++) { await sleep(150); runs = (await t.get('/api/schedule/runs?schedule=ingest')).runs; }
    assert.ok(runs[i - 1] && runs[i - 1].ended, 'the run ended');
    write(`ingest-${i}`, { ms: runs[i - 1].started + 100, entry: 'sdk-cli', prompt: `/brains Ingest the inbox ${iso(now).slice(0, 10)}`, usd: 3 });
  }
  // Nine claude -p from before any terminal, each asked something else: no terminal explains them.
  for (let i = 1; i <= 9; i++) write(`old-${i}`, { ms: now - 2 * DAY - i * 60e3, entry: 'sdk-cli', prompt: `Old job number ${'abcdefghi'[i - 1]}`, usd: i });
  await t.api('/api/test/spend');
});
test.after(async () => { if (t) await t.stop(); });

test('the API: one conversation for the terminal, the schedule with its two runs, the rest in other', async () => {
  const all = await t.get('/api/usage/spaces?days=7');
  const home = all.spaces.find((s) => s.id === S);
  assert.equal(Math.round(home.usd), 14 + 6 + 45);
  assert.equal(Math.round(home.sched), 6);
  assert.equal(Math.round(all.total.sched), 6);
  const one = await t.get(`/api/usage/spaces?days=7&space=${S}`);
  assert.equal(one.convs.length, 1);
  assert.deepEqual([one.convs[0].sessions, Math.round(one.convs[0].usd), one.convs[0].parts.length], [3, 14, 3]);
  assert.deepEqual(one.schedules.map((s) => [s.name, s.runs.length, Math.round(s.usd)]), [['ingest', 2, 6]]);
  assert.deepEqual(one.schedules[0].runs.map((r) => r.result), ['ok', 'ok']);
  assert.deepEqual([one.other.n, one.other.groups.length, Math.round(one.other.usd)], [9, 9, 45]);
});

test('the sheet on a phone: schedules apart in the total, the bar and the space; sections folded and opened on tap', async () => {
  await page.click('#hamb').catch(() => {});
  await page.click('#menu-btn');
  await page.click('#spend-btn');
  await page.waitForSelector('#spend .urow');
  assert.match(await page.locator('#spend .utot .ul').textContent(), /\$6\.00 schedules/);
  assert.match(await page.locator('#spend .usplit.usch').textContent(), /Schedules \$6\.00.*Conversations \$59\.00/);
  assert.match(await page.locator('#spend .urow .unm').first().textContent(), /Home.*\$6\.00 schedules/);
  assert.ok(await page.locator('#spend .ubarc .ustack i.sch').count() >= 1, 'a lighter segment for schedules');

  await page.click(`#spend .urow[data-space="${S}"]`);
  await page.waitForSelector('#spend [data-sec="schedules"]');
  assert.deepEqual(await page.locator('#spend .uh2 span:first-child').allTextContents(), ['Conversations', 'Schedules', 'Other']);
  // The terminal: one row, its three sessions under it on tap.
  const lead = page.locator('#spend .uconv[data-open^="t:"]');
  assert.equal(await lead.count(), 1);
  assert.match(await lead.locator('.ct').textContent(), / · 3 sessions$/);
  assert.equal(await lead.locator('.ca').textContent().then((s) => s.replace(/[▸▾]/, '')), '$14.00');
  await lead.click();
  await page.waitForFunction(() => document.querySelectorAll('#spend .uparts .uconv.part').length === 3);
  await lead.click();
  assert.equal(await page.locator('#spend .uparts').count(), 0);
  // The schedule: runs on tap.
  const sched = page.locator('#spend .uconv.sched');
  assert.equal(await sched.locator('.ct').textContent(), 'ingest');
  assert.match(await sched.locator('.cs').textContent(), /2 runs/);
  await sched.click();
  await page.waitForFunction(() => document.querySelectorAll('#spend .uconv.part.run').length === 2);
  assert.match(await page.locator('#spend .uconv.part.run .cs').first().textContent(), /ok/);
  // Other: one row; open, six groups and "3 more · $6.00"; that opens the rest.
  const other = page.locator('#spend .uconv.other');
  assert.match(await other.locator('.cs').textContent(), /9 transcripts · 9 claude -p/);
  await other.click();
  const groups = page.locator('#spend .uconv.other + .uparts .uconv.part');
  await page.waitForFunction(() => document.querySelectorAll('#spend .uconv.other + .uparts .uconv.part').length === 6);
  assert.equal(await groups.first().locator('.ct').textContent(), 'Old job number i');
  const more = page.locator('#spend .uconv.other + .uparts .uconv.more');
  assert.equal(await more.locator('.ct').textContent(), '3 more');
  assert.equal(await more.locator('.ca').textContent(), '$6.00');
  await more.click();
  await page.waitForFunction(() => document.querySelectorAll('#spend .uconv.other + .uparts .uconv.part').length === 9);
  const box = await page.locator('#spend').boundingBox();
  assert.ok(box.width <= PHONE.width && box.x >= 0, 'fits the phone');
  assert.deepEqual(t.errors, []);
});
