// A scratch herdr-core, seeded, with a real aimeros server on it (docs/internals.md, "Tests").
// Nothing here reaches the user's live core: the scratch env replaces this process's own before any `hc` starts.
const { spawn, execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { Hc } = require('../../lib/hc');

const ROOT = path.join(__dirname, '..', '..');
const hex = () => crypto.randomBytes(16).toString('hex');
// What a seeded tab runs when the test names no program: bash, reading no startup file (see core()).
const SHELL = ['bash', '--norc', '--noprofile'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// lib/hc.js restarts its `hc connect` when it exits; a test has to end it for good.
function closeHc(hc) {
  hc.proc.removeAllListeners('exit');
  hc.proc.kill();
}

// A test that is killed (the runner's timeout, Ctrl-C) never reaches its own stop(). What it started is ended here,
// synchronously and newest first, so a server is gone before its core stops and cannot start the core again.
const last = [];
process.on('exit', () => { for (const end of last.splice(0).reverse()) try { end(); } catch {} });
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(1));
const atExit = (end) => { last.push(end); return () => { const i = last.indexOf(end); if (i >= 0) last.splice(i, 1); }; };
// guard(child): a child process that does not outlive the test.
function guard(child) {
  child.once('exit', atExit(() => child.kill('SIGKILL')));
  return child;
}

// core(): a private herdr-core and a client on it. It starts on first use.
async function core() {
  // Short on purpose: the core's socket path has to fit in 108 bytes.
  const dir = fs.mkdtempSync('/tmp/am-');
  for (const d of ['state', 'config', 'run']) fs.mkdirSync(path.join(dir, d));
  const session = 'am' + crypto.randomBytes(4).toString('hex');
  // The shell of this core, for a tab that names no program: bash with nobody's startup files. The user's
  // .bashrc can take a minute (pyenv waits that long for a lock a killed shell left), and a test's shell
  // has to have its prompt in the time bash takes to start, whatever this machine's owner keeps in theirs.
  const shell = path.join(dir, 'shell');
  fs.writeFileSync(shell, `#!/bin/sh\nexec ${SHELL.join(' ')} "$@"\n`, { mode: 0o755 });
  for (const k of Object.keys(process.env)) if (k.startsWith('HC_')) delete process.env[k];
  Object.assign(process.env, {
    HC_SESSION: session, SHELL: shell,
    XDG_STATE_HOME: path.join(dir, 'state'), XDG_CONFIG_HOME: path.join(dir, 'config'), XDG_RUNTIME_DIR: path.join(dir, 'run'),
  });
  const env = { ...process.env };
  const hc = new Hc();
  await hc.call('server.status', {});
  if (!fs.existsSync(path.join(dir, 'run', 'herdr-core', `${session}.sock`))) {
    closeHc(hc);
    throw new Error('the scratch core did not start where it should: refusing to go on');
  }
  const cli = (...args) => execFileSync('hc', args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 });
  let stopped = false;
  // Synchronous, so it also runs as a killed test exits.
  function end() {
    if (stopped) return;
    stopped = true;
    closeHc(hc);
    // A kept terminal outlives its core, so each one is killed before the core stops.
    try { for (const t of JSON.parse(cli('ls')).terminals) try { cli('kill', t.address); } catch {} } catch {}
    try { cli('server', 'stop'); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const settled = atExit(end);
  async function stop() {
    if (stopped) return;
    try {
      const { terminals } = await hc.call('terminal.list', {});
      await Promise.all(terminals.map((t) => hc.call('terminal.kill', { terminal: t.address }).catch(() => {})));
    } catch {}
    end();
    settled();
  }
  return { hc, env, dir, stop };
}

// Every scratch server wants a device's key (lib/gate.js). A test's own fetch() to one of them carries that
// server's local key, the one its CLI uses, so a test asks as a paired program without saying so. `t.raw` is
// the fetch that adds nothing, for a test about who gets in.
const servers = new Map(); // origin -> () => its local key
const plainFetch = globalThis.fetch;
globalThis.fetch = (input, init = {}) => {
  const href = typeof input === 'string' ? input : input instanceof URL ? input.href : (input && input.url) || '';
  for (const [origin, key] of servers) {
    if (href !== origin && !href.startsWith(origin + '/')) continue;
    const headers = new Headers(init.headers || (typeof input === 'object' && input.headers) || {});
    if (!headers.has('authorization') && key()) headers.set('authorization', `Bearer ${key()}`);
    return plainFetch(input, { ...init, headers });
  }
  return plainFetch(input, init);
};

function freePort() {
  return new Promise((ok, no) => {
    const s = net.createServer();
    s.on('error', no);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
  });
}

// boot({spaces: [{name, tabs, argv}]}): `argv` is what each tab of that space runs, bash when not given: a bash
// that reads no startup file, so its prompt is there as soon as bash is. A test that needs a program on the
// screen still gives it here: a command typed while a program runs is read by that program.
// `fresh`: a core the Herdr app has never written to, so there is no `herdr-app` doc at all.
async function boot({ spaces: want = [{ name: '📦 Export', tabs: 1 }], env: extra = {}, fresh = false } = {}) {
  const c = await core();
  const { hc } = c;
  const folder = path.join(c.dir, 'work');
  const stateDir = path.join(c.dir, 'aimeros');
  fs.mkdirSync(folder);
  const pluginsDir = path.join(c.dir, 'plugins');
  fs.mkdirSync(pluginsDir);
  let server, url = null;
  let log = '';
  async function stop() {
    servers.delete(url);
    if (server && server.exitCode == null) {
      const gone = new Promise((r) => server.once('exit', r));
      server.kill();
      await gone;
    }
    await c.stop();
  }
  try {
    const doc = { spaces: [] };
    const spaces = [];
    for (const w of want) {
      const sp = { id: `sp${hex()}`, name: w.name, folder, tabs: [] };
      const seeded = { id: sp.id, name: sp.name, folder, tabs: [] };
      for (let n = 1; n <= (w.tabs == null ? 1 : w.tabs); n++) {
        const id = `tb${hex()}`;
        const t = await hc.call('terminal.run', {
          argv: w.argv || SHELL, cwd: folder, keep: true, no_parent: true,
          labels: { 'herdr.space': sp.id, 'herdr.tab': id, where: `${w.name} / ${n}` },
        });
        sp.tabs.push({ id, name: '', root: { id, type: 'row', children: [{ id: `p${hex()}`, type: 'block', content: { terminal: t.address } }] } });
        seeded.tabs.push({ id, terminal: t.address });
      }
      doc.spaces.push(sp);
      spaces.push(seeded);
    }
    if (!fresh) await hc.call('doc.set', { name: 'herdr-app', value: doc, version: 0 });

    const port = await freePort();
    url = `http://127.0.0.1:${port}`;
    const env = {
      ...c.env, AIMEROS_PORT: String(port), AIMEROS_HOST: '127.0.0.1', AIMEROS_STATE: stateDir,
      AIMEROS_HC_STATE: path.join(c.dir, 'state', 'herdr-core'), AIMEROS_URL: url,
      AIMEROS_TEST: '1', // POST /api/test/status: a shell here has no agent status of its own
      // Usage limits (lib/usage.js): empty homes, so nothing of the user's is read. POST /api/test/usage sets the figures.
      AIMEROS_CODEX_HOME: path.join(c.dir, 'codex'), AIMEROS_CLAUDE_HOME: path.join(c.dir, 'claude'),
      // Antigravity: a home of the test's own, and no `agy models` unless the test names a stand-in (lib/models.js).
      AIMEROS_AGY_HOME: path.join(c.dir, 'agy'), AIMEROS_AGY: process.env.AIMEROS_AGY || path.join(c.dir, 'no-agy'),
      // Plugins (lib/plugins.js): a folder of the test's own in place of ~/.aimeros/plugins, and no real `gh`
      // unless the test names a stand-in (plugins/github).
      AIMEROS_PLUGINS: pluginsDir, AIMEROS_GH: process.env.AIMEROS_GH || path.join(c.dir, 'no-gh'),
      ...extra, // a test's own, e.g. AIMEROS_AUTH=off
    };
    // This server's own key (lib/auth.js), written when it first starts.
    const key = () => { try { return fs.readFileSync(path.join(stateDir, 'local.key'), 'utf8').trim(); } catch { return ''; } };
    servers.set(url, key);
    const start = () => {
      server = guard(spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] }));
      server.stdout.on('data', (d) => { log += d; });
      server.stderr.on('data', (d) => { log += d; });
    };
    start();

    const reply = async (r) => {
      const text = await r.text();
      let out;
      try { out = JSON.parse(text); } catch { out = text; }
      if (!r.ok) throw Object.assign(new Error((out && out.error) || `${r.status}`), { status: r.status, body: out });
      return out;
    };
    const get = (p) => fetch(url + p).then(reply);
    const api = (p, body) => fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }).then(reply);

    // Up means: it answers, and it has seen the seeded doc and every seeded terminal.
    const tabs = spaces.reduce((n, s) => n + s.tabs.length, 0);
    const up = async () => {
      for (let i = 0; ; i++) {
        if (server.exitCode != null) throw new Error(`aimeros exited ${server.exitCode}:\n${log}`);
        try {
          const s = await get('/api/state');
          if (s.spaces.length === spaces.length && s.spaces.reduce((n, sp) => n + sp.convs.length, 0) === tabs) break;
        } catch {}
        if (i > 300) throw new Error(`aimeros did not come up:\n${log}`);
        await sleep(50);
      }
    };
    await up();
    // The same server again, as after a deploy: same port, same state folder, same core.
    const restart = async () => {
      const gone = new Promise((r) => server.once('exit', r));
      server.kill();
      await gone;
      start();
      await up();
    };
    // `auth`: the header a websocket or a bare request needs; `raw`: fetch with nothing added.
    return { url, spaces, hc, api, get, env, stateDir, folder, pluginsDir, stop, restart, log: () => log, key, raw: plainFetch, get auth() { return { authorization: `Bearer ${key()}` }; } };
  } catch (e) {
    await stop();
    throw e;
  }
}

module.exports = { boot, core, closeHc, guard };
