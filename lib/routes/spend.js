// Usage by space (lib/spend.js, lib/ledger.js): the index kept fresh, the ledger written as terminals are
// resolved, and GET /api/usage/spaces for the sheet (features/spend.js).
const fs = require('fs');
const path = require('path');
const spend = require('../spend');
const ledgers = require('../ledger');
const usageOf = require('../usage');
const { resolve, agentKind } = require('../transcript');

const TICK = 60e3;
const BACKFILL_EVERY = 10 * 60e3;

module.exports = (ctx) => {
  // Under AIMEROS_TEST nothing of the user's is read: only the homes the test names, and the terminal →
  // transcript map in <state>/test-transcripts.json (as server.js reads it for the chat).
  const test = !!process.env.AIMEROS_TEST;
  const homes = test
    ? { codexHome: process.env.AIMEROS_CODEX_HOME || null, claudeHome: process.env.AIMEROS_CLAUDE_HOME || null }
    : usageOf.homes();
  const index = spend.open({ file: path.join(ctx.STATE, 'spend-index.json'), ...homes });
  const ledger = ledgers.open(path.join(ctx.STATE, 'spend-ledger.json'));
  const fakeMap = () => { try { return JSON.parse(fs.readFileSync(path.join(ctx.STATE, 'test-transcripts.json'), 'utf8')); } catch { return {}; } };

  // A live terminal's transcript, in the space of the terminal at the top of its parent chain.
  function note(t, map, title) {
    if (!t || !map || !map.path || !map.exact) return;
    const by = new Map(ctx.terminals().map((x) => [x.address, x]));
    let top = t;
    const seen = new Set();
    while (top.parent && by.has(top.parent) && !seen.has(top.parent)) { seen.add(top.address); top = by.get(top.parent); }
    const space = ctx.model.spaceOf(top.address) || ctx.model.spaceOf(t.address);
    if (!space) return;
    ledger.record(map.path, { space, terminal: t.address, title: title || (ledger.get(map.path) || {}).title || t.name || null,
      agent: map.kind === 'codex' ? 'codex' : 'claude', parent: t.parent || null });
  }
  // Every live agent terminal, each asked again every few minutes (a Claude terminal moves to a new transcript
  // on /clear). resolve() reads /proc, so a tick asks a few terminals at most, a turn apart.
  const asked = new Map();
  const AGAIN = 5 * 60e3, PER_TICK = 6;
  async function recordLive() {
    const st = ctx.model.state();
    ledger.spaces(st.spaces);
    const titles = new Map();
    for (const sp of st.spaces) for (const c of sp.convs) titles.set(c.address, c.title);
    const fake = test ? fakeMap() : null;
    let n = 0;
    for (const t of ctx.terminals()) {
      if (t.state === 'finished') continue;
      if (!fake && !['claude-code', 'codex'].includes(agentKind(t))) continue;
      if (!fake && Date.now() - (asked.get(t.address) || 0) < AGAIN) continue;
      if (!fake && n++ >= PER_TICK) break;
      asked.set(t.address, Date.now());
      let map;
      try { map = fake ? fake[t.address] && { ...fake[t.address], exact: true } : resolve(t); } catch { map = null; }
      note(t, map, titles.get(t.address));
      await new Promise((r) => setImmediate(r));
    }
  }
  // What was never resolved live: guessed from hc's finished terminals.
  let backfillAt = 0;
  async function backfill(force) {
    if (!force && Date.now() - backfillAt < BACKFILL_EVERY) return;
    backfillAt = Date.now();
    const files = index.files();
    const open = [...new Set(Object.entries(files).map(([p, f]) => f.conv || p))].filter((c) => !ledger.get(c) && files[c]);
    if (!open.length) return;
    let all = [];
    try { all = (await ctx.hc.call('terminal.list', { all: true })).terminals; } catch {}
    const rest = [];
    for (const c of open) {
      const g = ledgers.guess(files[c], all);
      if (!g) { rest.push(c); continue; }
      ledger.nameSpace(g.space, g.spaceName);
      const t = all.find((x) => x.address === g.terminal);
      ledger.record(c, { space: g.space, terminal: g.terminal, title: (t && (t.labels && t.labels['aimeros.title'] || t.name)) || null,
        agent: files[c].kind === 'codex' ? 'codex' : 'claude', parent: g.parent }, { exact: false });
    }
    // No terminal explains it: the space its folder points to.
    for (const c of rest) {
      const g = ledgers.byFolder(files[c], { convs: ledger.data.convs, files, spaces: ledger.data.spaces });
      if (g) ledger.record(c, { space: g.space, agent: files[c].kind === 'codex' ? 'codex' : 'claude' }, { exact: false });
    }
  }
  // Transcripts of schedule runs: the runs the store still keeps, matched once and kept in the ledger.
  function attributeRuns() {
    const runs = [];
    for (const r of Object.values((ctx.store.state && ctx.store.state.runs) || {})) for (const x of r) if (x.terminal || x.transcript) runs.push(x);
    if (!runs.length) return;
    const files = index.files();
    const oldest = Math.min(...runs.map((r) => r.started || Infinity)) - 60e3;
    for (const [p, f] of Object.entries(files)) {
      const c = f.conv || p;
      if (c !== p || (f.last || 0) < oldest) continue;
      const e = ledger.get(c);
      if (e && e.run) continue;
      const r = ledgers.runOf(c, f, e, runs);
      if (r) ledger.markRun(c, r, { agent: f.kind === 'codex' ? 'codex' : 'claude' });
    }
  }
  let busy = null;
  function tick({ force = false } = {}) {
    busy ||= (async () => {
      try { await recordLive(); } catch (e) { console.error('spend ledger', e.message); }
      await index.scan();
      await backfill(force);
      try { attributeRuns(); } catch (e) { console.error('spend runs', e.message); }
      ledger.save();
    })().catch((e) => console.error('spend', e.message)).finally(() => { busy = null; });
    return busy;
  }
  // server.js tells what it resolves for an open chat: note(terminal, map).
  ctx.spend = { index, ledger, note };
  setTimeout(tick, test ? 200 : 3000).unref();
  setInterval(tick, TICK).unref();

  // ?days=7|14|30, and ?space=<id> for one space ("_none": what no space claims). The first full index takes
  // a while: until it is done the answer is {indexing: true} after a short wait, and the page asks again.
  ctx.route('GET', '/api/usage/spaces', async ({ url }) => {
    const days = [7, 14, 30].includes(+url.searchParams.get('days')) ? +url.searchParams.get('days') : 14;
    const space = url.searchParams.get('space') || null;
    const last = index.stats.last;
    if (!last || Date.now() - last.at > 20e3) {
      const t = tick();
      if (!last) await Promise.race([t, new Promise((r) => setTimeout(r, 1500))]);
      else await t;
    }
    if (!index.stats.last) return { indexing: true, days };
    const live = new Set(ctx.terminals().filter((t) => t.state !== 'finished').map((t) => t.address));
    const runs = {};
    for (const r of Object.values((ctx.store.state && ctx.store.state.runs) || {})) for (const x of r) runs[x.id] = x;
    return { ...spend.summarize({ files: index.files(), ledger: ledger.data, days, live, space, runs }), updated: index.stats.last.at };
  });
  if (test) ctx.route('POST', '/api/test/spend', async () => { await tick({ force: true }); return { stats: index.stats, ledger: ledger.data }; });
};
