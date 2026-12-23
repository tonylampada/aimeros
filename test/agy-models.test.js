// Antigravity CLI's model and effort (lib/models.js; docs/internals.md, "Antigravity CLI"): the list from
// `agy models`, and a switch typed into the TUI. No real agy runs: the stand-in (fixtures/blocked/fake-agy.js)
// answers `/model` and `/effort` the way agy 1.6.3 does, and saves the default as agy does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const models = require('../lib/models');
const { boot } = require('./helpers/core');

const FAKE = path.join(__dirname, 'fixtures', 'blocked', 'fake-agy.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('agy models: one model per family with its efforts in order; the first listed is the default', () => {
  const out = 'Fetching available models...\ngemini-helium-high\tGemini Helium (High)\ngemini-helium-xhigh\tGemini Helium (XHigh)\ngemini-helium-medium\tGemini Helium (Medium)\ngemini-helium-low\tGemini Helium (Low)\n'
    + 'gemini-4-hydrogen-low\tGemini Hydrogen (Low)\nclaude-opus-5-5-medium\tClaude Opus 5.5 (Medium)\nnot a model line\nno-effort\tSome Label\n\n';
  assert.deepEqual(models.parseAgyModels(out), [
    { id: 'gemini-helium', label: 'Gemini Helium', efforts: ['low', 'medium', 'high', 'xhigh'], def: 'high' },
    { id: 'gemini-4-hydrogen', label: 'Gemini Hydrogen', efforts: ['low'], def: 'low' },
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', efforts: ['medium'], def: 'medium' },
  ]);
  assert.deepEqual(models.parseAgyModels(''), []);
  assert.deepEqual(models.parseAgyModels(null), []);
  // Before agy was asked, or when it cannot be: what agy 1.6.3 listed.
  assert.deepEqual(models.list('antigravity').map((m) => [m.id, m.label, m.def]), [['gemini-helium', 'Gemini Helium', 'high'], ['gemini-4-hydrogen', 'Gemini Hydrogen', 'high']]);
});

test('loadAgy: the list comes from `agy models`; an agy that is missing or fails keeps the last list', async () => {
  await models.loadAgy({ bin: path.join(os.tmpdir(), 'no-such-agy'), ttl: 0 });
  assert.equal(models.list('antigravity').length, 2, 'the known list stands');
  const bin = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'am-agy-')), 'agy');
  fs.copyFileSync(FAKE, bin);
  fs.chmodSync(bin, 0o755);
  await models.loadAgy({ bin, ttl: 0 });
  assert.deepEqual(models.list('antigravity').map((m) => m.label), ['Gemini Helium', 'Gemini Hydrogen', 'Gemini Neon']);
  await models.loadAgy({ bin: path.join(os.tmpdir(), 'no-such-agy'), ttl: 0 });
  assert.equal(models.list('antigravity').length, 3);
});

test('restoreAgyDefault: only the saved model goes back; what else changed in the file stays', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'am-agy-')), 'settings.json');
  const write = (o) => { const t = JSON.stringify(o, null, 2); fs.writeFileSync(file, t); return t; };
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  // No default before: the key agy added is removed, the folder it trusted meanwhile is kept.
  let before = write({ trustedWorkspaces: ['/w/a'] });
  write({ model: 'Gemini Hydrogen (Low)', trustedWorkspaces: ['/w/a', '/w/b'] });
  models.restoreAgyDefault(before, file);
  assert.deepEqual(read(), { trustedWorkspaces: ['/w/a', '/w/b'] });
  assert.match(fs.readFileSync(file, 'utf8'), /^\{\n  "trustedWorkspaces"/, 'written the way agy writes it');
  // A default before: it is back.
  before = write({ model: 'Gemini Helium (High)', trustedWorkspaces: ['/w/a'] });
  write({ model: 'Gemini Hydrogen (Low)', trustedWorkspaces: ['/w/a'] });
  models.restoreAgyDefault(before, file);
  assert.equal(read().model, 'Gemini Helium (High)');
  // Nothing changed, the model did not change, no file before, a file that is not JSON: nothing is written.
  const same = fs.readFileSync(file, 'utf8');
  const mtime = fs.statSync(file).mtimeMs;
  models.restoreAgyDefault(same, file);
  models.restoreAgyDefault(JSON.stringify({ model: 'Gemini Helium (High)' }), file);
  models.restoreAgyDefault('not json', file);
  assert.deepEqual([fs.readFileSync(file, 'utf8'), fs.statSync(file).mtimeMs], [same, mtime]);
  models.restoreAgyDefault(null, file);
  assert.deepEqual(read(), { trustedWorkspaces: ['/w/a'] }, 'there was no file before, so no default');
  fs.writeFileSync(file, '{broken');
  assert.doesNotThrow(() => models.restoreAgyDefault(before, file));
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken');
  assert.doesNotThrow(() => models.restoreAgyDefault(before, path.join(os.tmpdir(), 'nowhere', 'settings.json')));
});

test('routes: the sheet\'s list and current model, a switch of model and effort, of effort alone, a refused one, and the default put back', { timeout: 60000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-agy-'));
  const agy = path.join(dir, 'agy');
  fs.copyFileSync(FAKE, agy);
  fs.chmodSync(agy, 0o755);
  process.env.AIMEROS_AGY = agy; // what the server asks for `agy models`
  t.after(() => { delete process.env.AIMEROS_AGY; });
  const s = await boot({ spaces: [{ name: 'Agy', tabs: 1, argv: [process.execPath, agy, '--save-default', '--model', 'gemini-4-hydrogen-low'] }] });
  t.after(() => s.stop());
  const term = s.spaces[0].tabs[0].terminal;
  const read = async () => (await s.hc.call('terminal.read', { terminal: term })).text;
  const until = async (re, ms = 8000) => { const end = Date.now() + ms; let x; while (Date.now() < end) { x = await read(); if (re.test(x)) return x; await sleep(100); } assert.fail(`screen never matched ${re}:\n${x}`); };
  const post = (body) => fetch(s.url + '/api/model', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  // The user's own default and a trusted folder, in the test's agy home.
  const settings = path.join(path.dirname(s.stateDir), 'agy', 'settings.json');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  const mine = JSON.stringify({ model: 'Gemini Helium (XHigh)', trustedWorkspaces: ['/home/dev/repos/devbot'] }, null, 2);
  fs.writeFileSync(settings, mine);
  // hc names the foreground a moment after the start: wait until the server calls it an Antigravity terminal.
  for (let i = 0; i < 50; i++) {
    await s.api('/api/test/status', { terminal: term, status: 'idle' });
    if ((await s.get('/api/state')).spaces[0].convs[0].agent === 'antigravity') break;
    await sleep(100);
  }
  await s.hc.call('terminal.keys', { terminal: term, keys: ['ctrl+t'] });
  await until(/\? for shortcuts/);

  // Before any reply: the list agy gave, and what it was started with.
  let m = await s.get(`/api/models?t=${term}`);
  assert.equal(m.kind, 'antigravity');
  assert.deepEqual(m.models.map((x) => [x.id, x.efforts.join(',')]), [['gemini-helium', 'low,medium,high,xhigh'], ['gemini-4-hydrogen', 'low,medium,high,xhigh'], ['gemini-neon', 'low,medium,high,xhigh']]);
  assert.deepEqual(m.current, { model: 'gemini-4-hydrogen', effort: 'low' });

  // A transcript: the chip reads its last reply.
  const log = path.join(s.folder, 'agy.jsonl');
  fs.copyFileSync(path.join(__dirname, 'fixtures', 'agy', 'chat.jsonl'), log);
  fs.writeFileSync(path.join(s.stateDir, 'test-transcripts.json'), JSON.stringify({ [term]: { path: log, kind: 'antigravity' } }));
  const chip = async () => { const c = (await s.get(`/api/chat?t=${term}`)).meta; return [c.model, c.effort]; };
  assert.deepEqual(await chip(), ['Gemini Hydrogen', 'Low']);

  // Model and effort: one `/model` with agy's full id. The chip follows at once; the saved default is back.
  let r = await post({ t: term, model: 'gemini-helium', effort: 'medium' });
  assert.deepEqual([r.status, await r.json()], [200, { steps: ['/model gemini-helium-medium'] }]);
  await until(/Model set to Gemini Helium \(Medium\)/);
  assert.deepEqual(await chip(), ['Gemini Helium', 'Medium']);
  assert.deepEqual((await s.get(`/api/models?t=${term}`)).current, { model: 'gemini-helium', effort: 'medium' });
  assert.equal(fs.readFileSync(settings, 'utf8'), mine, 'the default for new sessions is the user\'s again');

  // Effort alone: `/effort`.
  r = await post({ t: term, model: null, effort: 'xhigh' });
  assert.deepEqual([r.status, await r.json()], [200, { steps: ['/effort xhigh'] }]);
  await until(/Effort set to xhigh/);
  assert.deepEqual(await chip(), ['Gemini Helium', 'Xhigh']);
  assert.equal(fs.readFileSync(settings, 'utf8'), mine);

  // The same switch again is seen as a new confirmation, not the one already on screen.
  r = await post({ t: term, model: null, effort: 'xhigh' });
  assert.equal(r.status, 200);
  assert.equal(((await read()).match(/Effort set to xhigh/g) || []).length, 2);

  // What agy refuses is an error, said as one, and nothing changes.
  r = await post({ t: term, model: 'gemini-nope', effort: 'low' });
  assert.equal(r.status, 502);
  assert.match((await r.json()).message, /Antigravity did not accept \/model gemini-nope-low/);
  await until(/Invalid model "gemini-nope-low"/);
  r = await post({ t: term, model: 'x; rm -rf', effort: 'low' });
  assert.equal(r.status, 502, 'a model id is one word');
  r = await post({ t: term, model: null, effort: 'silly' });
  assert.equal(r.status, 502);
  assert.deepEqual(await chip(), ['Gemini Helium', 'Xhigh']);
  assert.equal(fs.readFileSync(settings, 'utf8'), mine);

  // The next reply says what it ran on: the chip is the transcript's again.
  fs.appendFileSync(log, JSON.stringify({ step_index: 30, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: new Date().toISOString(), model: 'gemini-helium-xhigh', input_tokens: 10, cache_read_tokens: 0, output_tokens: 2, content: 'ok' }) + '\n');
  assert.deepEqual(await chip(), ['Gemini Helium', 'Xhigh']);
  const items = (await s.get(`/api/chat?t=${term}`)).items;
  assert.equal(items.filter((i) => i.role === 'event' && /Model changed to Gemini Helium · xhigh/.test(i.text)).length, 1, 'the change is a notice in the chat');

  await s.api('/api/test/status', { terminal: term, status: null });
});
