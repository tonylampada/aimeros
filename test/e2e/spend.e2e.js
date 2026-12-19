// Usage by space in a real browser, on a phone: the foot menu's item with its sparkline, the sheet with the
// spaces ranked, a day's breakdown, one space's conversations and back. The transcripts are made up and live in
// the scratch homes (AIMEROS_CLAUDE_HOME / AIMEROS_CODEX_HOME); <state>/test-transcripts.json says which
// terminal holds which, as the chat tests do.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { open, PHONE } = require('./harness');

const HOUR = 3600e3, DAY = 86400e3;
let t, page;
const iso = (ms) => new Date(ms).toISOString();
const claudeLines = (id, ms, model, i, o, cw, cr, cwd = '/w/bows') => JSON.stringify({ type: 'assistant', timestamp: iso(ms), cwd, sessionId: id,
  message: { id: `msg_${id}_${ms}`, model, role: 'assistant', content: [{ type: 'text', text: 'ok' }],
    usage: { input_tokens: i, output_tokens: o, cache_creation_input_tokens: cw, cache_read_input_tokens: cr } } });

test.before(async () => {
  t = await open({ spaces: [{ name: '🏹 Bows', tabs: 1 }, { name: '📦 Export', tabs: 1 }], viewport: PHONE });
  page = t.page;
  const now = Date.now();
  const proj = path.join(t.env.AIMEROS_CLAUDE_HOME, 'projects', '-w-bows');
  fs.mkdirSync(proj, { recursive: true });
  const bows = path.join(proj, 'aaaa-bows.jsonl');
  // Bows: $4 + $20 of Opus 5.5 today, $8 yesterday (1M input each = $4).
  fs.writeFileSync(bows, [
    claudeLines('aaaa-bows', now - HOUR, 'claude-opus-5-5', 1e6, 1e6, 0, 0),
    claudeLines('aaaa-bows', now - DAY, 'claude-opus-5-5', 2e6, 0, 0, 0),
  ].join('\n') + '\n');
  // Nobody's (a folder no space has): $1 of Haiku 4.5.
  fs.writeFileSync(path.join(proj, 'bbbb-lost.jsonl'), claudeLines('bbbb-lost', now - HOUR, 'claude-haiku-4-5', 1e6, 0, 0, 0, '/w/nobody') + '\n');
  // Export: a Codex rollout, $2 + $10 of gpt-6-sol today.
  const d = new Date(now), pad = (n) => String(n).padStart(2, '0');
  const cdir = path.join(t.env.AIMEROS_CODEX_HOME, 'sessions', String(d.getFullYear()), pad(d.getMonth() + 1), pad(d.getDate()));
  fs.mkdirSync(cdir, { recursive: true });
  const roll = path.join(cdir, 'rollout-x-cccc.jsonl');
  fs.writeFileSync(roll, [
    JSON.stringify({ timestamp: iso(now - HOUR), type: 'session_meta', payload: { id: 'cccc', cwd: '/w/export', source: 'cli' } }),
    JSON.stringify({ timestamp: iso(now - HOUR), type: 'turn_context', payload: { model: 'gpt-6-sol' } }),
    JSON.stringify({ timestamp: iso(now - HOUR), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 1e6, cached_input_tokens: 0, output_tokens: 1e6 } } } }),
  ].join('\n') + '\n');
  const [a, b] = t.spaces.map((s) => s.tabs[0].terminal);
  fs.writeFileSync(path.join(t.stateDir, 'test-transcripts.json'), JSON.stringify({ [a]: { path: bows, kind: 'claude-code' }, [b]: { path: roll, kind: 'codex' } }));
  await t.api('/api/test/spend');
});
test.after(async () => { if (t) await t.stop(); });

test('the API: spaces ranked by cost, Unassigned last, with the Claude/Codex split', async () => {
  const r = await t.get('/api/usage/spaces?days=7');
  assert.deepEqual(r.spaces.map((s) => [s.name, Math.round(s.usd)]), [['🏹 Bows', 32], ['📦 Export', 12], ['Unassigned', 1]]);
  assert.equal(Math.round(r.total.claude), 33);
  assert.equal(Math.round(r.total.codex), 12);
});

test('the menu has Usage by space under Schedules, with a sparkline', async () => {
  await page.click('#hamb').catch(() => {});
  await page.click('#menu-btn');
  assert.deepEqual(await page.locator('#sidemenu button').allTextContents(), ['Schedules', 'Usage by space', 'Settings']);
  await page.waitForFunction(() => document.querySelectorAll('#spend-btn .uspark i').length === 14);
});

test('the sheet: total, split, a bar per day, the spaces ranked; a day shows its breakdown', async () => {
  await page.click('#spend-btn');
  await page.waitForSelector('#spend .urow');
  assert.equal(await page.locator('#spend .uv').textContent(), '$45.00');
  assert.match(await page.locator('#spend .usplit').textContent(), /Claude \$33\.00.*Codex \$12\.00/);
  assert.equal(await page.locator('#spend .ubarc').count(), 14);
  assert.deepEqual(await page.locator('#spend .urow .unm').allTextContents(), ['Bows', 'Export', 'Unassigned']);
  assert.deepEqual(await page.locator('#spend .urow .upct').allTextContents(), ['71%', '27%', '2%']);
  // Fits the phone: nothing wider than the screen.
  const box = await page.locator('#spend').boundingBox();
  assert.ok(box.width <= PHONE.width && box.x >= 0);
  // Today's bar: its breakdown, biggest first.
  await page.locator('#spend .ubarc').last().click();
  const tip = await page.locator('#spend .utip').textContent();
  assert.match(tip, /\$37\.00/);
  assert.ok(tip.indexOf('Bows') < tip.indexOf('Export') && tip.indexOf('Export') < tip.indexOf('Unassigned'));
  await page.locator('#spend .utip').click();
  assert.equal(await page.locator('#spend .utip').count(), 0);
  // 30 days: 30 bars, same total.
  await page.click('#spend [data-days="30"]');
  await page.waitForFunction(() => document.querySelectorAll('#spend .ubarc').length === 30);
});

test('one space: its bars, tokens by kind, its conversations; back to all', async () => {
  // A row: the first tap picks it out, the second opens it.
  await page.click('#spend .urow[data-row]:first-child');
  await page.waitForSelector('#spend .urow.on .uopen');
  await page.click('#spend .urow[data-row]:first-child');
  await page.waitForSelector('#spend .uconv');
  assert.match(await page.locator('#spend .mh').textContent(), /Bows/);
  assert.equal(await page.locator('#spend .uv').textContent(), '$32.00');
  assert.deepEqual(await page.locator('#spend .utok b').allTextContents(), ['3M', '1M', '0', '0']);
  assert.equal(await page.locator('#spend .uconv').count(), 1);
  assert.equal(await page.locator('#spend .uconv .ca').textContent(), '$32.00');
  assert.match(await page.locator('#spend .uconv .cs').textContent(), /Opus 5\.5 · 2 requests/);
  assert.match(await page.locator('#spend .ufoot').textContent(), /estimate at API list prices/);
  await page.click('#spend [data-back]');
  await page.waitForSelector('#spend .urow');
  assert.equal(await page.locator('#spend .urow').count(), 3);
  await page.click('#spend [data-dismiss]');
  assert.equal(await page.locator('#spend').count(), 0);
  assert.deepEqual(t.errors, []);
});
