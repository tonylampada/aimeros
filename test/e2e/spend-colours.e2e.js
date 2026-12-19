// Usage by space on a phone: the colours match the legend. Nine made-up spaces (three on the same theme, two on
// near purples) and Unassigned, served in place of GET /api/usage/spaces: six spaces in colour, one apart from the
// other, the same colour in the chart's segments, the row's bar and the swatch by its name; the rest one grey Others;
// schedules hatched; a tap on a segment or a row picks that space out in both.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { open, PHONE } = require('./harness');

const SHOTS = process.env.AIMEROS_SHOTS; // a folder for screenshots, to look at
let t, page;
const N = 14;
const days = Array.from({ length: N }, (_, i) => { const d = new Date(Date.now() - (N - 1 - i) * 86400e3); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
const space = (id, name, theme, usd, sched = 0) => {
  const byDay = days.map((_, i) => (usd / N) * (0.5 + ((i * 7 + id.length) % 5) / 4));
  const k = usd / byDay.reduce((a, b) => a + b, 0);
  const b = byDay.map((v) => v * k);
  return { id, name, theme, closed: false, usd, sched, claude: usd * 0.9, codex: usd * 0.1, tokens: usd * 1e5, unpriced: 0, byDay: b, schedByDay: b.map((v) => (sched / usd) * v) };
};
const SPACES = [
  space('s1', '🧠 Aimeros', 'aimeros', 400, 60),
  space('s2', '🧪 platbrain', 'aimeros', 300),
  space('s3', '🏹 Bows', 'aimeros', 200, 40),
  space('s4', '🧛 Fangs', 'dracula', 150),
  space('s5', '❄️ Frost', 'nord', 100),
  space('s6', '📦 Export', null, 80, 10),
  space('s7', '🪴 Garden', 'nord', 30),
  space('s8', '🧾 Bills', null, 20, 5),
  space('s9', '🐚 Shells', null, 10),
  { ...space('_none', 'Unassigned', null, 5), none: true },
];
const total = { usd: 0, sched: 0, claude: 0, codex: 0, tokens: 0, unpriced: 0, byDay: days.map(() => 0) };
for (const s of SPACES) { for (const k of ['usd', 'sched', 'claude', 'codex', 'tokens']) total[k] += s[k]; s.byDay.forEach((v, i) => { total.byDay[i] += v; }); }

// sRGB "rgb(r, g, b)" → OKLab ×100.
function oklab(css) {
  const [r, g, b] = css.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [100 * (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s), 100 * (1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s), 100 * (0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s)];
}

test.before(async () => {
  t = await open({ spaces: [{ name: '🧺 Home', tabs: 1 }], viewport: PHONE });
  page = t.page;
  await page.route('**/api/usage/spaces?*', (r) => r.fulfill({ json: { days, total, spaces: SPACES } }));
  await page.click('#hamb').catch(() => {});
  await page.click('#menu-btn');
  await page.click('#spend-btn');
  await page.waitForSelector('#spend .urow');
});
test.after(async () => { if (t) await t.stop(); });

const bg = (loc) => loc.evaluate((e) => getComputedStyle(e).backgroundColor);

test('six spaces in colour and one grey Others; each row wears its segments\' colour; all six apart', async () => {
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: path.join(SHOTS, 'spend-colours-plain.png') }); }
  const keys = await page.locator('#spend .urow[data-row]').evaluateAll((rs) => rs.map((r) => r.dataset.row));
  assert.deepEqual(keys, ['s1', 's2', 's3', 's4', 's5', 's6', '_others']);
  assert.match(await page.locator('#spend .urow[data-row="_others"] .unm').textContent(), /Others/);
  const seen = [];
  for (const k of keys) {
    const sw = await bg(page.locator(`#spend .urow[data-row="${k}"] .usw`));
    const track = await bg(page.locator(`#spend .urow[data-row="${k}"] .utrack i`).first());
    const segs = await page.locator(`#spend .ustack i[data-k="${k}"]`).evaluateAll((is) => [...new Set(is.map((i) => getComputedStyle(i).backgroundColor))]);
    assert.deepEqual(segs, [sw], `${k}: segments in the swatch's colour`);
    assert.equal(track, sw, `${k}: the row's bar in the swatch's colour`);
    seen.push([k, oklab(sw)]);
  }
  for (let i = 0; i < seen.length; i++) for (let j = i + 1; j < seen.length; j++) {
    const [a, p] = seen[i], [b, q] = seen[j];
    assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) >= 15, `${a} and ${b} look alike`);
  }
  // Claude/Codex only in words.
  assert.equal(await page.locator('#spend .usplit i').count(), 0);
  assert.match(await page.locator('#spend .usplit').textContent(), /Claude \$1,166.*Codex \$130/);
});

test('schedules: the same colour hatched, in the bars, the rows and one key line', async () => {
  const hatched = await page.locator('#spend .ustack i.sch').evaluateAll((is) => is.map((i) => [i.dataset.k, getComputedStyle(i).backgroundImage]));
  assert.deepEqual([...new Set(hatched.map(([k]) => k))].sort(), ['_others', 's1', 's3', 's6']);
  for (const [, img] of hatched) assert.match(img, /repeating-linear-gradient/);
  const s1 = await bg(page.locator('#spend .urow[data-row="s1"] .usw'));
  assert.equal(await bg(page.locator('#spend .ustack i.sch[data-k="s1"]').first()), s1);
  assert.match(await page.locator('#spend .urow[data-row="s1"] .utrack i.sch').evaluate((e) => getComputedStyle(e).backgroundImage), /repeating-linear-gradient/);
  assert.match(await page.locator('#spend .ukey .usw.sch').evaluate((e) => getComputedStyle(e).backgroundImage), /repeating-linear-gradient/);
  assert.match(await page.locator('#spend .ukey').textContent(), /hatched = schedules \$115/);
});

test('a tap on a segment picks its space out in the list, and its day uses the same swatches', async () => {
  await page.locator('#spend .ubarc').last().locator('i[data-k="s4"]').first().click();
  assert.equal(await page.locator('#spend .urow.on').getAttribute('data-row'), 's4');
  assert.equal(await page.locator('#spend .urow.dim').count(), 6);
  const tip = await page.locator('#spend .utip div').evaluateAll((ds) => ds.map((d) => [d.textContent.trim().split(' $')[0], getComputedStyle(d.querySelector('.usw')).backgroundColor]));
  for (const [name, c] of tip) {
    const k = name.startsWith('Others') ? '_others' : SPACES.find((s) => s.name.endsWith(name)).id;
    assert.equal(c, await bg(page.locator(`#spend .urow[data-row="${k}"] .usw`)), name);
  }
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'spend-colours-segment.png') });
  await page.locator('#spend .ubarc').last().locator('i[data-k="s4"]').first().click();
  assert.equal(await page.locator('#spend .urow.on').count(), 0);
});

test('a tap on a row picks its segments out; Others opens to its spaces', async () => {
  await page.click('#spend .urow[data-row="s2"]');
  assert.equal(await page.locator('#spend .uchart.hl').count(), 1);
  const on = await page.locator('#spend .ustack i.on').evaluateAll((is) => [...new Set(is.map((i) => i.dataset.k))]);
  assert.deepEqual(on, ['s2']);
  assert.match(await page.locator('#spend .urow.on .upct').textContent(), /open/);
  await page.click('#spend .urow[data-row="_others"]');
  assert.deepEqual(await page.locator('#spend .umembers .urow .unm').allTextContents(), ['Garden', 'Bills', 'Shells', 'Unassigned']);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'spend-colours.png'), fullPage: true });
  const box = await page.locator('#spend').boundingBox();
  assert.ok(box.width <= PHONE.width && box.x >= 0, 'fits the phone');
  assert.deepEqual(t.errors, []);
});
