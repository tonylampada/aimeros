// The extension's own page: the AimerOS address (and access to it), a page's request to connect, confirmed here,
// and the way to the rest, which lives in AimerOS (Settings → Extension): sites on or off, unlocked sites, shortcuts.
const S = globalThis.AimerosShared;
const T = globalThis.AimerosTheme;
const $ = (id) => document.getElementById(id);
const status = (text, kind = '') => {
  $('status').textContent = text; $('status').className = 'status ' + kind;
  $('conn').className = 'conn ' + (kind === 'ok' ? 'on' : kind === 'bad' ? 'off' : '');
};
// Where the rest of the settings are: the app, opened on that section (public/next/features/settings.js).
function drawMore(base) {
  const a = $('more');
  if (base) { a.href = base + '/?settings=extension'; a.removeAttribute('aria-disabled'); } else { a.removeAttribute('href'); a.setAttribute('aria-disabled', 'true'); }
}

// Resolves true when AimerOS answered.
async function check(base) {
  drawMore(base);
  if (!base) { status('Not set.', 'bad'); return false; }
  if (!(await chrome.permissions.contains({ origins: [S.originPattern(base)] }))) { status('No access yet: press Connect.', 'bad'); return false; }
  status('Checking…');
  try {
    T.font(base);
    const st = await T.refresh(base);
    const convs = st.spaces.reduce((n, s) => n + s.convs.filter((c) => c.agent && c.state === 'live').length, 0);
    $('keyBox').hidden = true;
    status(`Connected: ${st.spaces.length} spaces, ${convs} live conversations.`, 'ok');
    chrome.runtime.sendMessage({ type: 'sync' }).catch(() => {}); // its sites and unlocked domains, now
    return true;
  } catch (e) {
    // It answers, and wants a paired device: the code is typed below.
    $('keyBox').hidden = e.status !== 401;
    if (e.status === 401) { status('Not paired: type a pairing code below.', 'bad'); $('code').focus(); return false; }
    status(`Not reachable (${e.message}).`, 'bad');
    return false;
  }
}

// ---------- pairing: a code from AimerOS becomes this extension's key for that address ----------
$('keyForm').onsubmit = async (e) => {
  e.preventDefault();
  const { base } = await chrome.storage.local.get('base');
  const code = $('code').value.replace(/\D/g, '');
  if (!base || code.length !== 6) return status('The code has six digits.', 'bad');
  status('Pairing…');
  try {
    const r = await fetch(base + '/api/auth/claim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, as: 'key', name: 'Browser extension' }) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || !data.key) return status(data.error || `AimerOS answered ${r.status}.`, 'bad');
    const { keys = {} } = await chrome.storage.local.get('keys');
    await chrome.storage.local.set({ keys: { ...keys, [base]: data.key } });
    $('code').value = '';
    $('keyBox').hidden = true;
    await check(base);
  } catch (err) { status(`Not reachable (${err.message}).`, 'bad'); }
};

// From a click: the browser shows its access prompt only during a user gesture.
async function connect(base) {
  $('base').value = base;
  const granted = await chrome.permissions.request({ origins: [S.originPattern(base)] }).catch((err) => { status(err.message, 'bad'); return false; });
  await chrome.storage.local.set({ base });
  if (!granted) { status('Access was not granted.', 'bad'); drawMore(base); return false; }
  return check(base);
}
$('baseForm').onsubmit = async (e) => {
  e.preventDefault();
  const base = S.normalizeBase($('base').value);
  if (!base) return status('Not an http(s) address.', 'bad');
  await connect(base);
  drawPair();
};

// ---------- a page asked to connect (background.js keeps the request, with the origin it came from) ----------
// Nothing is connected until Connect is pressed here. A request goes stale after ten minutes.
const PAIR_MS = 10 * 60 * 1000, HOLD_MS = 800;
let shownPair = null, held = 0;
function holdConnect() {
  $('pairYes').disabled = true;
  clearTimeout(held);
  held = setTimeout(() => { $('pairYes').disabled = false; }, HOLD_MS);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('pair').hidden) holdConnect(); });
async function drawPair() {
  const [{ pair }, { base }] = await Promise.all([chrome.storage.session.get('pair'), chrome.storage.local.get('base')]);
  const ok = !!pair && S.normalizeBase(pair.origin) === pair.origin && Date.now() - pair.at < PAIR_MS && pair.origin !== base;
  $('pair').hidden = !ok;
  if (!ok) { shownPair = null; return null; }
  // A question that just appeared cannot be answered for a moment: the page that asked may have got the user
  // clicking, and the next click of that run must not land on Connect.
  if (shownPair !== pair.at) { shownPair = pair.at; holdConnect(); }
  $('pairOrigin').textContent = pair.origin;
  $('pairWas').textContent = base ? ` It is connected to ${base} now, and would leave it.` : '';
  return pair;
}
$('pairNo').onclick = async () => { await chrome.storage.session.remove('pair'); drawPair(); };
$('pairYes').onclick = async () => {
  const pair = await drawPair();
  if (!pair) return;
  const ok = await connect(pair.origin);
  await chrome.storage.session.remove('pair');
  await drawPair();
  if (!ok) return;
  // Back to the page that asked; a tab opened only for the question goes away.
  await chrome.tabs.update(pair.tabId, { active: true }).catch(() => {});
  if (location.hash === '#connect') { const me = await chrome.tabs.getCurrent(); if (me) chrome.tabs.remove(me.id).catch(() => {}); }
};
chrome.storage.onChanged.addListener((c, area) => { if (area === 'session' && c.pair) drawPair(); });

(async () => {
  $('version').textContent = 'v' + chrome.runtime.getManifest().version;
  await T.load();
  const { base } = await chrome.storage.local.get('base');
  if (base) $('base').value = base;
  drawPair();
  check(base);
})();
