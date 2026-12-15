// Settings: the aimeros address (and access to it), the shortcuts, and the unlocked domains.
const S = globalThis.AimerosShared;
const $ = (id) => document.getElementById(id);
const status = (text, kind = '') => { $('status').textContent = text; $('status').className = 'status ' + kind; };

async function check(base) {
  if (!base) return status('Not set.', 'bad');
  if (!(await chrome.permissions.contains({ origins: [S.originPattern(base)] }))) return status('No access yet: press Connect.', 'bad');
  status('Checking…');
  try {
    const r = await fetch(base + '/api/state');
    if (!r.ok) throw new Error(`it answered ${r.status}`);
    const st = await r.json();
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
    const x = document.createElement('button'); x.textContent = '×'; x.title = `Lock ${d} again`; x.setAttribute('aria-label', `Remove ${d}`);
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

$('shortcuts').onclick = (e) => { e.preventDefault(); chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }); };
chrome.commands.getAll().then((all) => {
  for (const c of all) {
    if (c.name === 'send') $('kSend').textContent = c.shortcut || 'not set';
    if (c.name === 'read') $('kRead').textContent = c.shortcut || 'not set';
  }
});

(async () => {
  const { base } = await chrome.storage.local.get('base');
  if (base) $('base').value = base;
  check(base);
  drawDomains();
})();
