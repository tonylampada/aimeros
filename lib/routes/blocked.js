// The blocked card's routes (docs/internals.md, "Blocked card"). The card says why a terminal is blocked and
// offers the screen's own ways out; a tap sends the keys that pick one. Nothing here answers on its own: keys go
// only from POST /api/blocked/answer, and only after the screen was read again and still shows that option.
const B = require('../blocked');
const { agentKind, resolve } = require('../transcript');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });

module.exports = (ctx) => {
  const { hc } = ctx;
  const screenOf = async (t) => (await hc.call('terminal.read', { terminal: t })).text || '';
  const statusOf = (term) => (term && term.status) || null;
  // Tests (AIMEROS_TEST): server.js gives the statuses POST /api/test/status set, which terminal.get does not know.
  async function getTerm(t) {
    const term = await hc.call('terminal.get', { terminal: t });
    if (ctx.fakeStatus && ctx.fakeStatus.has(term.address)) {
      const st = ctx.fakeStatus.get(term.address);
      term.status = st ? { ...(term.status || {}), state: st } : null;
    }
    return term;
  }
  const blocked = (term) => term && term.state === 'live' && statusOf(term) && statusOf(term).state === 'blocked';
  // server.js may give the transcript map its own way (tests); else lib/transcript.js finds it.
  const mapOf = (term) => (ctx.mapOf ? ctx.mapOf(term) : resolve(term));

  // An agent that has reported nothing yet may be on its own setup (lib/blocked.js, "an agent on its own setup").
  const maySetup = (term) => !!term && term.state === 'live' && B.maySetup(agentKind(term), statusOf(term) && statusOf(term).state);

  // The card of a terminal now: what it is blocked on, or the setup it is sitting on, or null.
  async function card(t) {
    const term = await getTerm(t);
    if (!blocked(term)) {
      if (!maySetup(term)) return null;
      const found = B.setup({ screen: await screenOf(t), agent: agentKind(term) });
      return found && { t: term.address, ...found };
    }
    const screen = await screenOf(t);
    const agent = agentKind(term);
    let pending = null;
    try { pending = B.pendingOf(mapOf(term)); } catch {}
    const cwd = (term.foreground && term.foreground.cwd) || term.cwd;
    return { t: term.address, ...B.describe({ screen, status: statusOf(term), agent, cwd, pending }) };
  }

  // Read the screen until test(menu) holds, for up to ms. Returns the menu, or null.
  async function until(t, test, ms = 2500) {
    const end = Date.now() + ms;
    for (;;) {
      const menu = B.parseMenu(await screenOf(t));
      if (test(menu)) return menu;
      if (Date.now() > end) return null;
      await sleep(120);
    }
  }
  const selOf = (menu) => menu && (menu.rows.find((r) => r.sel) || null);

  // One answer at a time per terminal: two taps must not interleave their keys.
  const busy = new Set();
  async function answer({ t, option, text }) {
    if (!t || !option) throw fail(400, 'need t and option');
    if (busy.has(t)) throw fail(409, 'Already answering.', { reason: 'busy' });
    busy.add(t);
    try {
      const term = await getTerm(t);
      if (!blocked(term)) throw fail(409, 'It is no longer waiting.', { reason: 'gone' });
      const agent = agentKind(term);
      const menu = B.parseMenu(await screenOf(t));
      const row = menu && menu.rows.find((r) => B.optionId(r) === option);
      if (!row) throw fail(409, 'The question changed.', { reason: 'stale' });
      const mode = B.freeMode(menu, row, agent);
      if (mode && !String(text || '').trim()) throw fail(400, 'This one needs a few words.');
      // Move the highlight to the row, and see it land there before anything confirms.
      const sel = selOf(menu) || menu.rows[0];
      const d = row.n - sel.n;
      if (d) {
        await hc.call('terminal.keys', { terminal: t, keys: Array(Math.abs(d)).fill(d > 0 ? 'down' : 'up') });
        const at = await until(t, (m) => { const s = selOf(m); return !!s && s.n === row.n; });
        if (!at) throw fail(409, 'Could not reach that option. Open the terminal.', { reason: 'stale' });
      }
      if (!mode) {
        await hc.call('terminal.keys', { terminal: t, keys: ['enter'] });
        return { ok: true };
      }
      if (mode === 'amend') {
        // Tab turns the row into a field ("No, and tell Claude what to do differently").
        await hc.call('terminal.keys', { terminal: t, keys: ['tab'] });
        const open = await until(t, (m) => !m || !B.AMEND.test(m.hint) || B.cleanLabel((selOf(m) || {}).label || '') !== B.cleanLabel(row.label));
        if (!open) throw fail(409, 'The text field did not open. Open the terminal.', { reason: 'stale' });
        await hc.call('terminal.send', { terminal: t, text: String(text), force: true });
        return { ok: true };
      }
      if (mode === 'after') {
        // Codex: "No, and tell Codex what to do differently" cancels; the words go in as the next message.
        await hc.call('terminal.keys', { terminal: t, keys: ['enter'] });
        const end = Date.now() + 5000;
        let now = null;
        while (Date.now() < end) {
          now = await getTerm(t);
          if (!blocked(now)) break;
          await sleep(150);
        }
        if (blocked(now)) throw fail(409, 'It is still waiting. Open the terminal.', { reason: 'stale' });
        await hc.call('terminal.send', { terminal: t, text: String(text) });
        return { ok: true };
      }
      if (mode === 'open') {
        // Antigravity's "Write-in...": Enter on the row opens a field under the menu, and its hint turns to
        // "enter Submit". The words go in only once that is seen.
        await hc.call('terminal.keys', { terminal: t, keys: ['enter'] });
        const open = await until(t, (m) => !!m && /\benter submit\b/i.test(m.hint));
        if (!open) throw fail(409, 'The text field did not open. Open the terminal.', { reason: 'stale' });
        await hc.call('terminal.send', { terminal: t, text: String(text), force: true });
        return { ok: true };
      }
      // inline: the highlighted row is the field.
      await hc.call('terminal.send', { terminal: t, text: String(text), force: true });
      return { ok: true };
    } finally { busy.delete(t); }
  }

  ctx.blocked = { card, answer, maySetup };

  ctx.route('GET', '/api/blocked', async ({ url }) => {
    const t = url.searchParams.get('t');
    if (!t) throw fail(400, 'need t');
    try { return { t, card: await card(t) }; } catch (e) {
      if (e.data && e.data.kind === 'not_found') throw fail(404, 'no such terminal');
      throw e;
    }
  });

  ctx.route('POST', '/api/blocked/answer', async ({ body, res }) => {
    try { return await answer(body); } catch (e) {
      if (e.status === 409) {
        res.writeHead(409, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: e.message, reason: e.reason || 'stale' }));
        return undefined;
      }
      throw e;
    }
  });
};
