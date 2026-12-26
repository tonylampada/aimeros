// ctx.tell in a real browser (docs/plugins.md, "The backend"): an agent opens a plugin's view with the plugin's
// verb; the user presses a button in the view; the view's backend route types a line into that agent's
// conversation. The agent is a stand-in (test/fixtures/plugins/claude) that keeps what it was told.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { open, pointerIn, PHONE } = require('./harness');

const BIN = path.join(__dirname, '..', '..', 'bin', 'aimeros');
const HEARD = path.join(os.tmpdir(), `am-tell-e2e-${process.pid}.txt`);
const STANDIN = path.join(__dirname, '..', 'fixtures', 'plugins', 'claude');
let t, page, agent;
const cli = (...args) => new Promise((ok, no) => {
  execFile(process.execPath, [BIN, ...args], { env: { ...t.env, HC_TERMINAL_ID: agent }, cwd: t.folder }, (err, stdout, stderr) => (err ? no(new Error(stderr || err.message)) : ok(stdout.trim())));
});
const PANE = '#view .pane.on.plugin';
const frame = (p = page) => p.frameLocator(`${PANE} iframe`);
const until = async (f, what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end;) { try { if (await f()) return; } catch {} await new Promise((r) => setTimeout(r, 60)); }
  assert.fail(`never: ${what}`);
};
const heard = () => { try { return fs.readFileSync(HEARD, 'utf8').split('\n').filter(Boolean); } catch { return []; } };

// A plugin of the user's: a view with one button, and a route that tells the agent behind the pane.
const NUDGE = {
  'plugin.json': JSON.stringify({
    id: 'nudge', name: 'Nudge', version: '0.0.1', description: 'Tells the agent that opened it.',
    contributes: { views: { card: { title: 'Nudge' } }, backend: 'backend.js', cli: { verbs: { card: { view: 'card', args: ['topic'] } } } },
  }),
  'backend.js': `exports.routes = (r, ctx) => {
    r.get('/who', async ({ query }) => ({ agent: await ctx.agent({ pane: query.pane }) }));
    r.post('/nudge', async ({ body }) => ctx.tell({ pane: body.pane }, 'The user pressed ' + body.topic + '. Your turn: aimeros nudge card done'));
  };`,
  'views/card.html': `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>nudge</title>
    <link rel="stylesheet" href="/assets/aimeros-plugin.css"><p id="who">…</p><button id="go">Nudge</button><p id="out"></p>
    <script src="/assets/aimeros-plugin.js"></script><script>
    (async () => {
      const A = window.aimeros; await A.ready;
      const { agent } = await A.get('/who', { pane: A.pane.id });
      document.getElementById('who').textContent = agent ? 'with ' + agent.name : 'with nobody';
      document.getElementById('go').onclick = async () => {
        const out = document.getElementById('out');
        try { const a = await A.post('/nudge', { pane: A.pane.id, topic: A.params.topic }); out.textContent = 'told ' + a.name; }
        catch (e) { out.textContent = 'refused ' + e.status + ': ' + e.message; }
      };
    })();
    </script>`,
};

test.before(async () => {
  fs.rmSync(HEARD, { force: true });
  t = await open({ spaces: [{ name: '🤝 Pair', tabs: 1, argv: [process.execPath, STANDIN, HEARD] }] });
  page = t.page;
  agent = t.spaces[0].tabs[0].terminal;
  for (const [name, body] of Object.entries(NUDGE)) {
    fs.mkdirSync(path.dirname(path.join(t.pluginsDir, 'nudge', name)), { recursive: true });
    fs.writeFileSync(path.join(t.pluginsDir, 'nudge', name), body);
  }
  await t.api('/api/plugin/enable', { id: 'nudge' });
  // hc learns a terminal's foreground program by sampling it: on a busy machine the stand-in is not yet known
  // as an agent when the first view asks, and a view asks once. Wait until it is, as it always is in real use.
  await until(async () => {
    const fg = ((await t.hc.call('terminal.get', { terminal: agent })) || {}).foreground || {};
    return /(^|[\s/])claude(\s|$)/.test([fg.name, ...(fg.argv || [])].join(' '));
  }, 'hc sees the stand-in agent', 20000);
});
test.after(async () => { if (t) await t.stop(); fs.rmSync(HEARD, { force: true }); });

test('the agent opens the view; a press in it is typed into that agent\'s conversation and sent', async () => {
  const id = await cli('nudge', 'card', 'start');
  await page.waitForSelector(`${PANE}[data-pane="${id}"] iframe`);
  await until(async () => (await frame().locator('#who').textContent()) === 'with Claude Code', 'the view knows which agent it is with');
  await pointerIn(page, frame().locator('#go')); // the view has only just loaded
  await frame().locator('#go').click();
  await until(async () => (await frame().locator('#out').textContent()) === 'told Claude Code', 'the route answered');
  await until(() => heard().includes('The user pressed start. Your turn: aimeros nudge card done'), 'the agent read the line');
  // It is on that conversation's terminal, as if typed there.
  assert.match((await t.hc.call('terminal.read', { terminal: agent })).text, /told: The user pressed start\. Your turn: aimeros nudge card done/);
});

test('a pane the user opened has no agent behind it: the view is told so, and nothing is typed', async () => {
  await t.api('/api/pane/open', { space: t.spaces[0].id, target: 'plugin:nudge/card?topic=alone' });
  await until(async () => (await frame().locator('#who').textContent().catch(() => '')) === 'with nobody', 'no agent behind this pane');
  await pointerIn(page, frame().locator('#go'));
  await frame().locator('#go').click();
  await until(async () => /^refused 409: no agent opened this pane/.test(await frame().locator('#out').textContent()), 'the refusal reaches the view');
  assert.deepStrictEqual(heard(), ['The user pressed start. Your turn: aimeros nudge card done']);
});

test('on a phone: the same press, by touch', async () => {
  const p = await t.newPage({ viewport: PHONE });
  await p.evaluate(() => window.AM.phone('panes'));
  await cli('nudge', 'card', 'phone');
  await p.waitForSelector(`${PANE} iframe`);
  await until(async () => (await frame(p).locator('#who').textContent().catch(() => '')) === 'with Claude Code', 'the view on the phone');
  await pointerIn(p, frame(p).locator('#go'));
  await frame(p).locator('#go').click();
  await until(() => heard().includes('The user pressed phone. Your turn: aimeros nudge card done'), 'told from the phone');
  await p.close();
});

test('the console stayed clean', () => {
  assert.deepStrictEqual(t.errors.filter((e) => !/Failed to load resource/.test(e)), []);
});
