// The plugin's Chrome: found on this machine, started headless with remote debugging on 127.0.0.1, watched, and
// started again when it dies. One per plugin. Agents and the pane both reach it through its debugging port.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { EventEmitter } = require('events');
const { Cdp } = require('./cdp');
const profiles = require('./profiles');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isExec = (f) => { try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile(); } catch { return false; } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// ---------- which program ----------
const NAMES = {
  chrome: ['google-chrome', 'google-chrome-stable'],
  chromium: ['chromium', 'chromium-browser'],
  brave: ['brave-browser', 'brave'],
  edge: ['microsoft-edge', 'microsoft-edge-stable'],
};
const MAC = {
  chrome: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  chromium: '/Applications/Chromium.app/Contents/MacOS/Chromium',
  brave: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  edge: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
};
function onPath(name, env = process.env) {
  const dirs = [...String(env.PATH || '').split(path.delimiter), '/usr/bin', '/usr/local/bin', '/snap/bin', '/opt/google/chrome', '/opt/homebrew/bin'];
  for (const d of dirs) if (d && isExec(path.join(d, name))) return path.join(d, name);
  return null;
}
// The Chromium that Playwright downloaded, the newest: a machine set up for agents usually has one.
function playwrights() {
  const out = [];
  for (const base of [path.join(os.homedir(), '.cache/ms-playwright'), path.join(os.homedir(), 'Library/Caches/ms-playwright')]) {
    let names = [];
    try { names = fs.readdirSync(base).filter((n) => /^chromium-\d+$/.test(n)); } catch { continue; }
    for (const n of names.sort((a, b) => +b.split('-')[1] - +a.split('-')[1])) {
      for (const rel of ['chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing']) {
        if (isExec(path.join(base, n, rel))) { out.push(path.join(base, n, rel)); break; }
      }
    }
  }
  return out;
}
function ofBrand(brand, env) {
  for (const n of NAMES[brand] || []) { const f = onPath(n, env); if (f) return f; }
  return MAC[brand] && isExec(MAC[brand]) ? MAC[brand] : null;
}
// find({ override, brand }) → { bin, brand } or null. `override` is the path the user set; `brand` is the browser a
// profile came from: its own program reads its cookies best, so it comes first.
function find({ override, brand, env = process.env } = {}) {
  const set = String(env.AIMEROS_BROWSER_BIN || override || '').trim();
  if (set) return isExec(set) ? { bin: set, brand: 'set' } : null;
  for (const b of [...(brand ? [brand] : []), 'chrome', 'chromium', 'brave', 'edge']) { const f = ofBrand(b, env); if (f) return { bin: f, brand: b }; }
  const pw = playwrights()[0];
  return pw ? { bin: pw, brand: 'playwright' } : null;
}
const versions = new Map(); // bin -> { text, major }
function version(bin) {
  if (versions.has(bin)) return Promise.resolve(versions.get(bin));
  return new Promise((ok) => {
    execFile(bin, ['--version'], { timeout: 8000, encoding: 'utf8' }, (err, out) => {
      const m = /(\d+)\.\d+\.\d+\.\d+/.exec(String(out || ''));
      const v = { text: String(out || '').trim().replace(/\s+/g, ' ').slice(0, 80) || path.basename(bin), major: m ? +m[1] : 0 };
      if (!err && m) versions.set(bin, v);
      ok(v);
    });
  });
}
const knownVersion = (bin) => versions.get(bin) || null;

// Chrome 136 and later ignores --remote-debugging-port when the user-data-dir is the browser's own default one.
const NO_DEBUG_IN_PLACE = 136;

// ---------- the one browser ----------
// new Chrome({ dataDir, config(), log }) where config() → { port, bin, profile, size: [w, h], flags }.
// Events: 'state' (starting, copying, up, down, failed, stopped), 'tabs', 'activity' (a tab was made or went
// somewhere), and every protocol event as 'cdp' (method, params, sessionId).
class Chrome extends EventEmitter {
  constructor({ dataDir, config, log }) {
    super();
    this.setMaxListeners(0);
    Object.assign(this, { dataDir, config, log, state: 'stopped', error: null, cdp: null, proc: null, pid: null, owned: false, info: null, sig: '', starting: null, stopping: false, tries: 0, timer: null, dead: false });
    this.tabs = new Map(); // targetId -> { id, title, url, opener }
    this.active = null; // the tab something last happened in
    this.record = path.join(dataDir, 'chrome.json');
    this.onExit = () => { if (this.owned && this.pid) try { process.kill(this.pid, 'SIGTERM'); } catch {} };
    process.on('exit', this.onExit);
  }

  set(state, error = null) { this.state = state; this.error = error; this.emit('state'); }
  kept() { try { return JSON.parse(fs.readFileSync(this.record, 'utf8')) || {}; } catch { return {}; } }
  keep(patch) { try { fs.writeFileSync(this.record, JSON.stringify({ ...this.kept(), ...patch })); } catch {} }
  get endpoint() { return `http://127.0.0.1:${(this.info && this.info.port) || this.wanted().port}`; }
  wanted() {
    const c = this.config();
    return { port: c.port, bin: c.bin || '', profile: c.profile || 'aimeros', size: c.size, flags: c.flags || '' };
  }
  signature(c = this.wanted()) { return JSON.stringify([c.port, c.bin, c.profile, c.size, c.flags]); }

  // Up, or on its way: resolves once the browser answers, rejects with what went wrong.
  ensure() {
    if (this.dead) return Promise.reject(new Error('the plugin was turned off'));
    if (this.state === 'up' && this.cdp && this.cdp.open) return Promise.resolve(this);
    if (!this.starting) {
      clearTimeout(this.timer);
      this.stopping = false;
      this.starting = this.start().then(() => { this.tries = 0; return this; }, (e) => {
        this.set('failed', e.message);
        throw e;
      }).finally(() => { this.starting = null; });
    }
    return this.starting;
  }

  async probe(port) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) }); return r.ok ? await r.json() : null; } catch { return null; }
  }
  async end(pid) {
    if (!pid || !alive(pid)) return;
    try { process.kill(pid, 'SIGTERM'); } catch {}
    for (let i = 0; i < 40 && alive(pid); i++) await sleep(100);
    if (alive(pid)) { try { process.kill(pid, 'SIGKILL'); } catch {} await sleep(200); }
  }
  // Is that process the Chrome this plugin started on that port? (A pid is reused; its command line is not.)
  ours(pid, port) {
    if (!pid || !alive(pid)) return Promise.resolve(false);
    return new Promise((ok) => execFile('ps', ['-p', String(pid), '-o', 'command='], { timeout: 4000, encoding: 'utf8' }, (err, out) => ok(!err && String(out).includes(`--remote-debugging-port=${port}`) && String(out).includes('--aimeros-browser'))));
  }

  async start() {
    const want = this.wanted(), sig = this.signature(want);
    this.set('starting');
    if (!(want.port >= 1024 && want.port <= 65535)) throw new Error(`the port must be between 1024 and 65535, not ${want.port}`);
    const profile = profiles.resolve(want.profile, this.dataDir);
    const found = find({ override: want.bin, brand: profile.browser });
    if (!found) throw new Error(want.bin ? `no program at ${want.bin}` : 'no Chrome or Chromium found on this machine');
    const ver = await version(found.bin);

    const was = this.kept();
    let up = await this.probe(want.port), adopt = false;
    if (up && was.pid && was.port === want.port && await this.ours(was.pid, want.port)) {
      if (was.sig === sig) adopt = true; // ours, left running by a server that went away: taken back
      else { await this.end(was.pid); up = await this.probe(want.port); }
    }
    if (!up) {
      if (profile.kind === 'live') {
        if (ver.major >= NO_DEBUG_IN_PLACE) throw new Error(`${ver.text} refuses remote debugging in its own profile folder (every version since ${NO_DEBUG_IN_PLACE} does): choose "Copy of ${profile.label.replace(/, in place$/, '')}" instead`);
        if (profiles.lockedBy(profile.dir)) throw new Error(`${profile.browserName} is open with this profile, and a profile runs in one browser at a time: close ${profile.browserName}, or choose the copy`);
      } else if (profile.kind === 'copy') {
        this.set('copying');
        await profiles.copy(profile);
        this.set('starting');
      }
      if (this.dead) throw new Error('the plugin was turned off');
      profiles.prepare(profile);
      const lock = profiles.lockedBy(profile.dir);
      if (lock && profile.kind !== 'live') {
        if (lock.pid === was.pid && await this.ours(was.pid, was.port)) await this.end(was.pid); // ours, on another port
        else throw new Error('another browser is running with this profile: close it, or choose another profile');
      }
      await this.launch(found.bin, want, profile);
      if (this.dead) { this.kill(); throw new Error('the plugin was turned off'); } // let go of while it was starting
      up = await this.probe(want.port);
      if (!up) throw new Error('Chrome started but its debugging port did not answer');
    } else if (adopt) { this.pid = was.pid; this.owned = true; }
    else { this.pid = null; this.owned = false; } // somebody else's browser on that port: used, never stopped

    const cdp = new Cdp(up.webSocketDebuggerUrl);
    await cdp.connect();
    if (this.dead) { cdp.close(); this.kill(); throw new Error('the plugin was turned off'); }
    this.cdp = cdp;
    this.sig = sig;
    this.info = { port: want.port, bin: this.owned ? found.bin : null, version: String(up.Browser || ver.text), profile: this.owned ? profile.label : null, profileKind: this.owned ? profile.kind : null, dir: this.owned ? profile.dir : null, external: !this.owned, since: Date.now() };
    this.tabs.clear(); this.active = null;
    cdp.on('event', (method, params, session) => this.heard(method, params, session));
    cdp.on('close', () => { if (this.cdp === cdp) this.lost('the browser went away'); });
    await cdp.send('Target.setDiscoverTargets', { discover: true });
    if (![...this.tabs.values()].length) {
      // Chrome answers the call before it has told of the tabs that are open.
      for (let i = 0; i < 20 && !this.tabs.size; i++) await sleep(50);
      if (!this.tabs.size) await cdp.send('Target.createTarget', { url: 'about:blank' }).catch(() => {});
    }
    if (this.owned && !adopt && await this.fit(want)) return this.restartNow();
    this.set('up');
    return this;
  }

  // The window is asked for by its outer size, and what a page gets is that less the browser's own top. How
  // much that is is measured once and kept; when the guess was off, the browser is started once more.
  async fit(want) {
    if (this.refit) { this.refit = false; return false; }
    const [, h] = want.size, first = [...this.tabs.keys()][0];
    if (!first) return false;
    let got = 0;
    try {
      const { sessionId } = await this.cdp.send('Target.attachToTarget', { targetId: first, flatten: true });
      const m = await this.cdp.send('Page.getLayoutMetrics', {}, sessionId);
      got = Math.round((m.cssVisualViewport || m.visualViewport || {}).clientHeight || 0);
      this.cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {});
    } catch { return false; }
    const inset = this.inset();
    if (!got || got === h) return false;
    const next = inset + (h - got);
    if (next < 0 || next > 400) return false;
    this.keep({ inset: next });
    this.refit = true;
    return true;
  }
  inset() { const n = this.kept().inset; return Number.isFinite(n) ? n : 87; }
  async restartNow() {
    await this.down();
    return this.start();
  }

  launch(bin, want, profile) {
    const [w, h] = want.size;
    const args = [
      '--headless=new', `--remote-debugging-port=${want.port}`, '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${profile.dir}`, ...(profile.folder ? [`--profile-directory=${profile.folder}`] : []),
      '--no-first-run', '--no-default-browser-check', '--hide-crash-restore-bubble', `--window-size=${w},${h + this.inset()}`,
      // A profile of the plugin's own keeps its cookies without the system's keyring, which a server has none of.
      // A copy of the user's profile needs that keyring to read the cookies it came with.
      ...(profile.kind === 'own' ? ['--password-store=basic'] : []),
      '--aimeros-browser', // nothing to Chrome: how the plugin knows its own process again
      ...String(want.flags || '').split(/\s+/).filter((f) => /^--[\w-]+(=\S*)?$/.test(f) && !/^--(remote-debugging|user-data-dir|profile-directory|headless)/.test(f)),
      'about:blank',
    ];
    return new Promise((ok, no) => {
      let done = false, tail = '';
      const end = (fn, v) => { if (!done) { done = true; fn(v); } };
      const proc = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'], detached: false });
      this.proc = proc; this.pid = proc.pid; this.owned = true;
      // Chrome's own complaints, kept only to say why it did not start (never a page's words: none is open yet).
      proc.stderr.on('data', (d) => { if (!done) tail = (tail + d).slice(-2000); });
      proc.on('error', (e) => end(no, new Error(e.code === 'ENOENT' ? `no program at ${bin}` : `could not start Chrome: ${e.message}`)));
      proc.on('exit', (code, sig) => {
        if (this.proc === proc) { this.proc = null; this.pid = null; }
        if (!done) {
          const why = /No usable sandbox|sandbox.*(not|failed)/i.test(tail) ? ': it could not set up its sandbox on this machine (add --no-sandbox to "Extra flags" only if you accept that)'
            : /profile appears to be in use|SingletonLock/i.test(tail) ? ': the profile is in use by another browser' : '';
          return end(no, new Error(`Chrome stopped as it started (${sig || `code ${code}`})${why}`));
        }
        if (this.owned && !this.stopping) this.lost('Chrome stopped');
      });
      this.keep({ pid: proc.pid, port: want.port, sig: this.signature(want) });
      (async () => {
        for (let i = 0; i < 150 && !done; i++) { if (await this.probe(want.port)) return end(ok); await sleep(200); }
        if (!done) { try { proc.kill('SIGKILL'); } catch {} end(no, new Error('Chrome did not open its debugging port in 30 s')); }
      })();
    });
  }

  heard(method, params, session) {
    if (method === 'Target.targetCreated' || method === 'Target.targetInfoChanged') {
      const t = params.targetInfo;
      if (!t || t.type !== 'page' || /^devtools:\/\//.test(t.url)) return;
      const was = this.tabs.get(t.targetId);
      this.tabs.set(t.targetId, { id: t.targetId, title: t.title || '', url: t.url || '', opener: t.openerId || null });
      // Something happened in that tab: it was made, or it went somewhere. The pane follows it.
      if (!was || was.url !== t.url) { this.active = t.targetId; this.emit('activity', t.targetId, !was); }
      this.emit('tabs');
    } else if (method === 'Target.targetDestroyed') {
      if (!this.tabs.delete(params.targetId)) return;
      if (this.active === params.targetId) this.active = [...this.tabs.keys()].pop() || null;
      this.emit('tabs');
    } else this.emit('cdp', method, params, session);
  }

  // Chrome tells of a tab's new address as it goes there, and of its title only then: a title the page sets a
  // moment later (most do) is asked for. → whether anything changed.
  async refresh() {
    if (!this.cdp || this.state !== 'up') return false;
    let list;
    try { list = (await this.cdp.send('Target.getTargets', {})).targetInfos || []; } catch { return false; }
    let changed = false;
    for (const t of list) {
      const was = this.tabs.get(t.targetId);
      if (!was || (was.title === (t.title || '') && was.url === (t.url || ''))) continue;
      this.tabs.set(t.targetId, { ...was, title: t.title || '', url: t.url || '' });
      changed = true;
    }
    if (changed) this.emit('tabs');
    return changed;
  }

  // It went away without being asked to: said, and started again, a little later each time it fails.
  lost(why) {
    if (this.state === 'down' || this.state === 'stopped' || this.stopping) return;
    const cdp = this.cdp;
    this.cdp = null;
    if (cdp) cdp.close();
    this.tabs.clear(); this.active = null;
    this.set('down', why);
    this.emit('tabs');
    clearTimeout(this.timer);
    const wait = Math.min(30000, 1000 * 2 ** Math.min(5, this.tries++));
    this.timer = setTimeout(() => { if (!this.stopping) this.ensure().catch(() => { if (!this.stopping) this.lost(this.error); }); }, wait);
    this.timer.unref();
  }

  async down() {
    const cdp = this.cdp, pid = this.pid, owned = this.owned;
    this.cdp = null;
    const was = this.stopping;
    this.stopping = true;
    if (cdp) cdp.close();
    if (owned) await this.end(pid);
    this.proc = null; this.pid = null;
    this.tabs.clear(); this.active = null;
    this.stopping = was;
  }
  async stop() {
    this.stopping = true;
    clearTimeout(this.timer);
    if (this.starting) await this.starting.catch(() => {});
    await this.down();
    this.stopping = true;
    this.set('stopped');
    this.emit('tabs');
  }
  // At once, for when the plugin is let go of: no waiting.
  kill() {
    this.stopping = true; this.dead = true;
    clearTimeout(this.timer);
    process.removeListener('exit', this.onExit);
    if (this.cdp) { this.cdp.close(); this.cdp = null; }
    if (this.owned && this.pid) {
      const pid = this.pid;
      try { process.kill(pid, 'SIGTERM'); } catch {}
      setTimeout(() => { if (alive(pid)) try { process.kill(pid, 'SIGKILL'); } catch {} }, 3000).unref();
    }
    this.state = 'stopped';
  }
  async restart() {
    await this.stop();
    return this.ensure();
  }
}

module.exports = { Chrome, find, version, knownVersion, playwrights, NO_DEBUG_IN_PLACE };
