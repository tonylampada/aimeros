// Settings: the aimeros address (and access to it), the shortcuts, the sites on or off, and the unlocked domains.
const S = globalThis.AimerosShared;
const T = globalThis.AimerosTheme;
const $ = (id) => document.getElementById(id);
const status = (text, kind = '') => {
  $('status').textContent = text; $('status').className = 'status ' + kind;
  $('conn').className = 'conn ' + (kind === 'ok' ? 'on' : kind === 'bad' ? 'off' : '');
};
// The theme it wears, and a few of its colours.
function drawTheme() {
  const t = S.themeFor(T.cache);
  $('themeName').textContent = T.cache ? `${t.name}, from aimeros (Settings → Theme there)` : "aimeros's default, until it connects";
  $('swatch').innerHTML = ['bg', 's2', 'acc', 'ok', 'warn'].map((k) => `<i style="background:${t[k]}"></i>`).join('');
}

async function check(base) {
  if (!base) return status('Not set.', 'bad');
  if (!(await chrome.permissions.contains({ origins: [S.originPattern(base)] }))) return status('No access yet: press Connect.', 'bad');
  status('Checking…');
  try {
    T.font(base);
    const st = await T.refresh(base);
    drawTheme();
    const convs = st.spaces.reduce((n, s) => n + s.convs.filter((c) => c.agent && c.state === 'live').length, 0);
    status(`Connected: ${st.spaces.length} spaces, ${convs} live conversations.`, 'ok');
  } catch (e) {
    status(`Not reachable (${e.message}).`, 'bad');
  }
}

$('baseForm').onsubmit = async (e) => {
  e.preventDefault();
  const base = S.normalizeBase($('base').value);
  if (!base) return status('Not an http(s) address.', 'bad');
  $('base').value = base;
  // Asked from the click itself: the browser shows its prompt only during a user gesture.
  const granted = await chrome.permissions.request({ origins: [S.originPattern(base)] }).catch((err) => { status(err.message, 'bad'); return false; });
  await chrome.storage.local.set({ base });
  if (!granted) return status('Access was not granted.', 'bad');
  check(base);
};

async function drawDomains() {
  const { unlocked = [] } = await chrome.storage.local.get('unlocked');
  const ul = $('domains');
  ul.replaceChildren();
  if (!unlocked.length) { const li = document.createElement('li'); li.className = 'none'; li.textContent = 'None yet. Unlock one here, or from the browser pane.'; ul.append(li); }
  for (const d of unlocked) {
    const li = document.createElement('li');
    const name = document.createElement('span'); name.textContent = d;
    const x = document.createElement('button'); x.className = 'ib'; x.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>'; x.title = `Lock ${d} again`; x.setAttribute('aria-label', `Remove ${d}`);
    x.onclick = async () => {
      const now = (await chrome.storage.local.get('unlocked')).unlocked || [];
      await chrome.storage.local.set({ unlocked: now.filter((v) => v !== d) });
    };
    li.append(name, x);
    ul.append(li);
  }
}
$('addForm').onsubmit = async (e) => {
  e.preventDefault();
  const r = await chrome.runtime.sendMessage({ type: 'unlock', domain: $('domain').value });
  if (r && r.ok) $('domain').value = '';
  else status((r && r.error) || 'Could not unlock it.', 'bad');
};
chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.unlocked) drawDomains(); });

// Slack, WhatsApp, GitHub: on unless turned off (chrome.storage.local "sites"); open tabs follow at once (sites.js).
const toggles = () => [...document.querySelectorAll('#sites input[data-site]')];
async function drawSites() {
  const { sites = {} } = await chrome.storage.local.get('sites');
  for (const el of toggles()) el.checked = sites[el.dataset.site] !== false;
}
for (const el of toggles()) {
  el.onchange = async () => {
    const { sites = {} } = await chrome.storage.local.get('sites');
    await chrome.storage.local.set({ sites: { ...sites, [el.dataset.site]: el.checked } });
  };
}
chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.sites) drawSites(); });
drawSites();

$('shortcuts').onclick = (e) => { e.preventDefault(); chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }); };
chrome.commands.getAll().then((all) => {
  for (const c of all) {
    if (c.name === 'send') $('kSend').textContent = c.shortcut || 'not set';
    if (c.name === 'read') $('kRead').textContent = c.shortcut || 'not set';
  }
});

(async () => {
  $('version').textContent = 'v' + chrome.runtime.getManifest().version;
  await T.load();
  drawTheme();
  const { base } = await chrome.storage.local.get('base');
  if (base) $('base').value = base;
  check(base);
  drawDomains();
})();
