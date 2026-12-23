// Model/effort switching from the web chat, by driving the agent's own TUI.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

const HOME = os.homedir();
const CLAUDE_SETTINGS = path.join(HOME, '.claude/settings.json');
const CODEX_MODELS = path.join(HOME, '.codex/models_cache.json');
const CODEX_CONFIG = path.join(HOME, '.codex/config.toml');
// AIMEROS_AGY_HOME: the tests' own, so none reads or writes the user's settings.
const AGY_SETTINGS = path.join(process.env.AIMEROS_AGY_HOME || path.join(HOME, '.gemini/antigravity-cli'), 'settings.json');

const CLAUDE_MODELS = [
  { id: 'claude-opus-5-5', label: 'Opus 5.5' },
  { id: 'claude-fable-5-2', label: 'Fable 5.2' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
];
const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

// Antigravity CLI. `agy models` prints "id<TAB>label" lines with the effort folded into both
// ("gemini-4-hydrogen-low", "Gemini Hydrogen (Low)"): one model per family here, its efforts beside it. The first
// effort agy lists for a family is the one a bare id gets.
const AGY_EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
function parseAgyModels(text) {
  const by = new Map();
  for (const line of String(text || '').split('\n')) {
    const m = /^(\S+)-([a-z]+)\t(.*?)(?:\s*\((\w+)\))?\s*$/.exec(line);
    if (!m || !AGY_EFFORTS.includes(m[2])) continue;
    if (!by.has(m[1])) by.set(m[1], { id: m[1], label: m[3].trim() || m[1], efforts: [], def: m[2] });
    const fam = by.get(m[1]);
    if (!fam.efforts.includes(m[2])) fam.efforts.push(m[2]);
  }
  for (const fam of by.values()) fam.efforts.sort((a, b) => AGY_EFFORTS.indexOf(a) - AGY_EFFORTS.indexOf(b));
  return [...by.values()];
}
// What agy 1.6.3 listed, for when `agy models` (a network call) cannot be run or says nothing.
const AGY_KNOWN = parseAgyModels(['gemini-helium', 'gemini-4-hydrogen'].flatMap((id) => ['high', 'xhigh', 'medium', 'low']
  .map((e) => `${id}-${e}\tGemini ${id.endsWith('helium') ? 'Helium' : 'Hydrogen'} (${e})`)).join('\n'));
let agy = { at: 0, failed: 0, models: null, busy: null };
// Asks agy for its list, at most every ten minutes; resolves when list('antigravity') is as fresh as that.
function loadAgy({ bin = process.env.AIMEROS_AGY || 'agy', ttl = 600e3, timeout = 12000 } = {}) {
  // A failed ask is asked again in a minute, and keeps the last list that worked.
  if (Date.now() - agy.at < ttl || Date.now() - agy.failed < Math.min(ttl, 60e3)) return Promise.resolve();
  if (!agy.busy) {
    agy.busy = new Promise((done) => {
      const env = { ...process.env, PATH: `${process.env.PATH || ''}:${path.join(HOME, '.local/bin')}` };
      execFile(bin, ['models'], { timeout, env, maxBuffer: 1 << 20 }, (err, stdout) => {
        const models = err ? [] : parseAgyModels(stdout);
        agy = models.length ? { at: Date.now(), failed: 0, models, busy: null } : { at: agy.at, failed: Date.now(), models: agy.models, busy: null };
        done();
      }).on('error', () => {});
    });
  }
  return agy.busy;
}

function list(kind) {
  if (kind === 'antigravity') return agy.models || AGY_KNOWN;
  if (kind === 'claude-code') return CLAUDE_MODELS.map((m) => ({ ...m, efforts: CLAUDE_EFFORTS }));
  if (kind === 'codex') {
    try {
      const d = JSON.parse(fs.readFileSync(CODEX_MODELS, 'utf8'));
      return (d.models || d).filter((m) => m.visibility === 'list')
        .map((m) => ({ id: m.slug, label: m.display_name || m.slug, efforts: (m.supported_reasoning_levels || []).map((r) => r.effort), def: m.default_reasoning_level }));
    } catch { return []; }
  }
  return [];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function screen(hc, t) { return (await hc.call('terminal.read', { terminal: t })).text || ''; }
async function until(hc, t, test, ms = 6000) {
  const end = Date.now() + ms;
  let s = '';
  while (Date.now() < end) {
    s = await screen(hc, t);
    if (test(s)) return s;
    await sleep(250);
  }
  return null;
}

// Claude: `/model <id>` and `/effort <level>` apply at once, but Claude also saves them as the
// default for new sessions. A switch from the phone is meant for this terminal only, so the
// user's settings.json is put back as it was once the TUI confirms.
async function switchClaude(hc, t, model, effort) {
  let before = null;
  try { before = fs.readFileSync(CLAUDE_SETTINGS, 'utf8'); } catch {}
  const steps = [];
  // The screen may still show an earlier confirmation, so wait for one more than there was.
  const count = (x, re) => (x.match(re) || []).length;
  async function run(cmd, okRe) {
    const bad = /Invalid|Unknown|not available|not supported/gi;
    const s0 = await screen(hc, t);
    const [ok0, bad0] = [count(s0, okRe), count(s0, bad)];
    await hc.call('terminal.send', { terminal: t, text: cmd });
    const s = await until(hc, t, (x) => count(x, okRe) > ok0 || count(x, bad) > bad0);
    if (!s || count(s, okRe) <= ok0) throw new Error(`Claude did not accept ${cmd}`);
    steps.push(cmd);
  }
  try {
    if (model) await run(`/model ${model}`, /Set model to/g);
    if (effort) await run(`/effort ${effort}`, new RegExp(`Set effort level to ${effort}`, 'gi'));
  } finally {
    if (before != null) {
      try { if (fs.readFileSync(CLAUDE_SETTINGS, 'utf8') !== before) fs.writeFileSync(CLAUDE_SETTINGS, before); } catch {}
    }
  }
  return { steps };
}

// Antigravity: `/model <id>` ("Model set to Gemini Hydrogen (Low)") and `/effort <level>` ("Effort set to low")
// apply at once, like Claude's. The id carries the effort, so a model and an effort go as one `/model`; the
// effort alone goes as `/effort`. Both also save the choice as agy's default for new sessions (`model` in its
// settings.json): that key is put back, and nothing else in the file is touched.
async function switchAgy(hc, t, model, effort) {
  let before = null;
  try { before = fs.readFileSync(AGY_SETTINGS, 'utf8'); } catch {}
  const steps = [];
  const count = (x, re) => (x.match(re) || []).length;
  async function run(cmd, okRe) {
    const bad = /Invalid|Unknown|not available|not supported|not recognized/gi;
    const s0 = await screen(hc, t);
    const [ok0, bad0] = [count(s0, okRe), count(s0, bad)];
    await hc.call('terminal.send', { terminal: t, text: cmd });
    const s = await until(hc, t, (x) => count(x, okRe) > ok0 || count(x, bad) > bad0);
    if (!s || count(s, okRe) <= ok0) throw new Error(`Antigravity did not accept ${cmd}`);
    steps.push(cmd);
  }
  if (model && !/^[\w.-]+$/.test(model)) throw new Error(`unknown Antigravity model ${model}`);
  if (effort && !AGY_EFFORTS.includes(effort)) throw new Error(`unknown effort ${effort}`);
  try {
    if (model) await run(`/model ${effort ? `${model}-${effort}` : model}`, /Model set to/g);
    else if (effort) await run(`/effort ${effort}`, new RegExp(`Effort set to ${effort}`, 'gi'));
  } finally {
    await sleep(300);
    restoreAgyDefault(before);
  }
  return { steps };
}
// Put agy's saved default model back to what `before` (the file's text, or null for no file) had.
function restoreAgyDefault(before, file = AGY_SETTINGS) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    if (text === before) return;
    const now = JSON.parse(text);
    let was = {};
    try { was = before == null ? {} : JSON.parse(before) || {}; } catch { return; } // it was not ours to read: leave it
    if (!now || typeof now !== 'object' || now.model === was.model) return;
    if ('model' in was) now.model = was.model; else delete now.model;
    const indent = (/^\{\r?\n([ \t]+)/.exec(text) || [])[1] || 0; // written back the way agy wrote it
    fs.writeFileSync(file, JSON.stringify(now, null, indent) + (text.endsWith('\n') ? '\n' : ''));
  } catch {}
}

// Rows of a codex picker: "› 3. GPT-6.2-Astra   desc" → {n, label, sel}.
function pickerRows(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    const m = /^\s*(›)?\s*(\d+)\.\s+(.+?)(?:\s{2,}.*)?$/.exec(line);
    if (m) rows.push({ n: +m[2], label: m[3].replace(/\s*\((current|default)\)\s*$/, '').trim(), sel: !!m[1] });
  }
  return rows;
}
const EFFORT_LABEL = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultra: 'Ultra', persistent: 'Persistent' };

// Move the › marker of the picker on screen to the row whose label matches, then return.
async function choose(hc, t, title, want) {
  const s = await until(hc, t, (x) => x.includes(title));
  if (!s) throw new Error(`codex picker "${title}" did not open`);
  const part = s.slice(s.lastIndexOf(title));
  const rows = pickerRows(part);
  const target = rows.find((r) => want(r.label));
  const cur = rows.find((r) => r.sel);
  if (!target || !cur) return { rows, target: null };
  const d = target.n - cur.n;
  if (d) await hc.call('terminal.keys', { terminal: t, keys: Array(Math.abs(d)).fill(d > 0 ? 'down' : 'up') });
  // Check the marker landed before confirming anything.
  const ok = await until(hc, t, (x) => { const r = pickerRows(x.slice(x.lastIndexOf(title))).find((y) => y.sel); return r && r.n === target.n; }, 3000);
  if (!ok) throw new Error(`could not move to "${target.label}" in the codex picker`);
  return { rows, target };
}

// Codex: `/model` opens a picker (model, then reasoning level). Drive it with arrow keys, reading
// the screen at each step; confirm the level with "s" (this session) so config.toml is left alone.
async function switchCodex(hc, t, model, effort) {
  const m = list('codex').find((x) => x.id === model);
  if (!m) throw new Error(`unknown codex model ${model}`);
  const norm = (s) => s.toLowerCase().replace(/[\s-]+/g, '');
  const esc = () => hc.call('terminal.keys', { terminal: t, keys: ['esc', 'esc'] }).catch(() => {});
  // Rows without an "s session" choice save to config.toml; the switch is for this terminal only.
  let before = null;
  try { before = fs.readFileSync(CODEX_CONFIG, 'utf8'); } catch {}
  try {
    await hc.call('terminal.send', { terminal: t, text: '/model' });
    const a = await choose(hc, t, 'Select Model', (l) => norm(l) === norm(m.label));
    if (!a.target) throw new Error(`${m.label} is not in codex's /model list`);
    await hc.call('terminal.keys', { terminal: t, keys: ['enter'] });
    const lvl = EFFORT_LABEL[effort || m.def] || 'Medium';
    const s = await until(hc, t, (x) => /Select Reasoning Level/.test(x) || !/Select Model/.test(x), 4000);
    if (s && /Select Reasoning Level/.test(s)) {
      let b = await choose(hc, t, 'Select Reasoning Level', (l) => l === lvl);
      if (!b.target) {
        // Max/Ultra sit behind "More reasoning…".
        b = await choose(hc, t, 'Select Reasoning Level', (l) => /^More reasoning/.test(l));
        if (!b.target) throw new Error(`no ${lvl} level for ${m.label}`);
        await hc.call('terminal.keys', { terminal: t, keys: ['enter'] });
        await sleep(400);
        b = await choose(hc, t, 'Reasoning', (l) => l === lvl);
        if (!b.target) throw new Error(`no ${lvl} level for ${m.label}`);
      }
      // "enter default · s session": s keeps the change to this session.
      const keysLine = await screen(hc, t);
      await hc.call('terminal.keys', { terminal: t, keys: [/s session/.test(keysLine) ? 's' : 'enter'] });
    }
    const done = await until(hc, t, (x) => !/Select (Model|Reasoning)/.test(x));
    if (!done) throw new Error('codex picker did not close');
    return { steps: ['/model', m.label, lvl] };
  } catch (e) {
    await esc();
    throw e;
  } finally {
    if (before != null) {
      await sleep(300);
      try { if (fs.readFileSync(CODEX_CONFIG, 'utf8') !== before) fs.writeFileSync(CODEX_CONFIG, before); } catch {}
    }
  }
}

module.exports = { list, loadAgy, parseAgyModels, switchClaude, switchCodex, switchAgy, restoreAgyDefault, pickerRows };
