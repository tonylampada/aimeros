// Which Chrome profile the plugin's browser runs with (the "Profile" setting).
//   aimeros                  a profile of the plugin's own, in its data folder (the default)
//   <any other name>         another profile of the plugin's own, made the first time it is chosen
//   copy:<browser>/<folder>  a copy of one of the user's profiles, kept in the plugin's data folder
//   live:<browser>/<folder>  that profile itself, in its own place (only a browser older than 136 allows it)
// The user's profiles are found by reading each browser's `Local State` (profile.info_cache: name and e-mail)
// and its Default / Profile N folders. Nothing else of them is read, and nothing of them is ever written.
const fs = require('fs');
const os = require('os');
const path = require('path');

const isDir = (d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };
const slug = (s) => String(s).normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'profile';

// The user-data-dirs this machine may have: [{ key, name, dir }], only the ones that are there.
// AIMEROS_BROWSER_PROFILES names them instead ("chrome=/a/dir:brave=/b/dir"): a test's stand-ins. Under a test
// with none named, there are none: a test never reads a real profile.
const BROWSERS = { chrome: 'Chrome', chromium: 'Chromium', brave: 'Brave', edge: 'Edge' };
function roots(env = process.env) {
  let list;
  if (env.AIMEROS_BROWSER_PROFILES != null) {
    list = String(env.AIMEROS_BROWSER_PROFILES).split(path.delimiter).filter(Boolean).map((x) => { const i = x.indexOf('='); return i > 0 ? { key: x.slice(0, i), dir: x.slice(i + 1) } : null; }).filter(Boolean);
  } else if (env.AIMEROS_TEST) list = [];
  else {
    const h = os.homedir();
    list = process.platform === 'darwin'
      ? [
        { key: 'chrome', dir: path.join(h, 'Library/Application Support/Google/Chrome') },
        { key: 'chromium', dir: path.join(h, 'Library/Application Support/Chromium') },
        { key: 'brave', dir: path.join(h, 'Library/Application Support/BraveSoftware/Brave-Browser') },
        { key: 'edge', dir: path.join(h, 'Library/Application Support/Microsoft Edge') },
      ]
      : [
        { key: 'chrome', dir: path.join(h, '.config/google-chrome') },
        { key: 'chromium', dir: path.join(h, '.config/chromium') },
        { key: 'chromium', dir: path.join(h, 'snap/chromium/common/chromium') },
        { key: 'brave', dir: path.join(h, '.config/BraveSoftware/Brave-Browser') },
        { key: 'edge', dir: path.join(h, '.config/microsoft-edge') },
      ];
  }
  const seen = new Set();
  return list.filter((r) => /^[a-z]+$/.test(r.key) && isDir(r.dir) && !seen.has(r.key) && seen.add(r.key)).map((r) => ({ key: r.key, name: BROWSERS[r.key] || r.key, dir: r.dir }));
}

// The profiles of those folders: [{ browser, browserName, root, folder, name, email }].
function existing(env = process.env) {
  const out = [];
  for (const r of roots(env)) {
    let cache = {};
    try { cache = (JSON.parse(fs.readFileSync(path.join(r.dir, 'Local State'), 'utf8')).profile || {}).info_cache || {}; } catch {}
    let folders = [];
    try { folders = fs.readdirSync(r.dir).filter((f) => (f === 'Default' || /^Profile \d+$/.test(f)) && isDir(path.join(r.dir, f))); } catch {}
    const n = (f) => (f === 'Default' ? 0 : +f.slice(8));
    for (const folder of folders.sort((a, b) => n(a) - n(b))) {
      const info = cache[folder] && typeof cache[folder] === 'object' ? cache[folder] : {};
      const str = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 80) : '');
      out.push({ browser: r.key, browserName: r.name, root: r.dir, folder, name: str(info.name) || folder, email: str(info.user_name) });
    }
  }
  return out;
}

const said = (p) => `${p.browserName} · ${p.name}${p.email ? ` (${p.email})` : ''}`;
const own = (dataDir) => path.join(dataDir, 'profiles');
const copies = (dataDir) => path.join(dataDir, 'copies');
// The plugin's own named profiles: the folders it made, by the name each was given.
function named(dataDir) {
  const out = [];
  let names = [];
  try { names = fs.readdirSync(own(dataDir)).sort(); } catch {}
  for (const f of names) {
    let name = f;
    try { name = String(JSON.parse(fs.readFileSync(path.join(own(dataDir), f, '.aimeros-profile.json'), 'utf8')).name || f); } catch {}
    if (isDir(path.join(own(dataDir), f))) out.push({ folder: f, name });
  }
  return out;
}

// What the setting's select offers. `inPlace` says whether a profile may be used where it is: (browser key) → bool.
function options(dataDir, { env = process.env, inPlace = () => false } = {}) {
  const out = [{ value: 'aimeros', label: 'AimerOS (new, dedicated)' }];
  for (const p of named(dataDir)) out.push({ value: p.name, label: `${p.name} (dedicated)` });
  for (const p of existing(env)) {
    const id = `${p.browser}/${p.folder}`;
    let when = '';
    try { when = new Date(JSON.parse(fs.readFileSync(path.join(copyDir(dataDir, p.browser, p.folder), '.aimeros-profile.json'), 'utf8')).at).toISOString().slice(0, 10); } catch {}
    out.push({ value: `copy:${id}`, label: `Copy of ${said(p)}${when ? `, copied ${when}` : ''}` });
    if (inPlace(p.browser)) out.push({ value: `live:${id}`, label: `${said(p)}, in place (with ${p.browserName} closed)` });
  }
  return out;
}
const copyDir = (dataDir, browser, folder) => path.join(copies(dataDir), `${browser}-${slug(folder)}`);

// The setting's value → where Chrome is to run:
//   { kind: 'own' | 'copy' | 'live', label, dir (the user-data-dir), folder? (--profile-directory), browser?, source? }
// It throws, with words for the user, when the value names a profile that is not there.
function resolve(value, dataDir, env = process.env) {
  const v = String(value == null ? '' : value).trim() || 'aimeros';
  const m = /^(copy|live):([a-z]+)\/(.+)$/.exec(v);
  if (!m) {
    if (v === 'aimeros') return { kind: 'own', label: 'AimerOS', dir: path.join(dataDir, 'profile') };
    if (/[:/\\]/.test(v) || v.startsWith('.')) throw new Error(`"${v}" is not a profile: a name has no ":" and no "/"`);
    return { kind: 'own', label: v, name: v, dir: path.join(own(dataDir), slug(v)) };
  }
  const p = existing(env).find((x) => x.browser === m[2] && x.folder === m[3]);
  if (!p) throw new Error(`the profile ${m[2]}/${m[3]} is no longer on this machine: choose another in Settings → Plugins → Browser`);
  if (m[1] === 'live') return { kind: 'live', label: `${said(p)}, in place`, dir: p.root, folder: p.folder, browser: p.browser, browserName: p.browserName };
  return { kind: 'copy', label: `copy of ${said(p)}`, dir: copyDir(dataDir, p.browser, p.folder), folder: p.folder, browser: p.browser, browserName: p.browserName, source: p };
}

// A profile of the plugin's own is a folder with its name written in it.
function prepare(r) {
  fs.mkdirSync(r.dir, { recursive: true, mode: 0o700 });
  if (r.kind === 'own' && r.name) {
    const mark = path.join(r.dir, '.aimeros-profile.json');
    if (!fs.existsSync(mark)) fs.writeFileSync(mark, JSON.stringify({ name: r.name, at: Date.now() }));
  }
}

// What a copy leaves behind: what Chrome makes again by itself, and what belongs to the running browser.
const SKIP = new Set(['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GrShaderCache', 'ShaderCache', 'GraphiteDawnCache',
  'CacheStorage', 'ScriptCache', 'Media Cache', 'Application Cache', 'blob_storage', 'BrowserMetrics', 'Crashpad', 'optimization_guide_model_store',
  'optimization_guide_hint_cache_store', 'Safe Browsing', 'component_crx_cache', 'extensions_crx_cache', 'SingletonLock', 'SingletonSocket', 'SingletonCookie', 'RunningChromeVersion', 'lockfile']);
// Copies one of the user's profiles into the plugin's data folder: `Local State` (it holds what the cookies'
// key is wrapped with on some systems) and the profile's folder. The source is only read. A copy that is
// already there is left as it is. → whether it copied now.
async function copy(r) {
  const mark = path.join(r.dir, '.aimeros-profile.json');
  if (fs.existsSync(mark)) return false;
  const from = r.source.root, tmp = `${r.dir}.copying`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true, mode: 0o700 });
  const filter = (src) => {
    if (SKIP.has(path.basename(src))) return false;
    try { const st = fs.lstatSync(src); return st.isFile() || st.isDirectory(); } catch { return false; } // no sockets, no links
  };
  try {
    try { await fs.promises.copyFile(path.join(from, 'Local State'), path.join(tmp, 'Local State')); } catch {}
    await fs.promises.cp(path.join(from, r.folder), path.join(tmp, r.folder), { recursive: true, filter, errorOnExist: false, force: true });
    fs.writeFileSync(path.join(tmp, '.aimeros-profile.json'), JSON.stringify({ from: `${r.browser}/${r.folder}`, at: Date.now() }));
    fs.rmSync(r.dir, { recursive: true, force: true });
    fs.renameSync(tmp, r.dir);
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw new Error(`could not copy the profile: ${e.code || e.message}`);
  }
  return true;
}

// Is a browser running with this user-data-dir? Chrome keeps `SingletonLock` there: a link named "<host>-<pid>".
function lockedBy(dir) {
  let to = '';
  try { to = fs.readlinkSync(path.join(dir, 'SingletonLock')); } catch { return null; }
  const m = /^(.*)-(\d+)$/.exec(to);
  if (!m) return null;
  if (m[1] !== os.hostname()) return { pid: +m[2], host: m[1] };
  try { process.kill(+m[2], 0); return { pid: +m[2], host: m[1] }; } catch (e) { return e.code === 'EPERM' ? { pid: +m[2], host: m[1] } : null; }
}

module.exports = { roots, existing, options, resolve, prepare, copy, lockedBy, slug, said };
