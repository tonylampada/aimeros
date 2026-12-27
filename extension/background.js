// The service worker: context menus, shortcuts, reading aloud through the offscreen page, the settings read from
// the AimerOS server (sites on or off, unlocked domains), the unlock rules, and a page's request to connect.
importScripts('lib/shared.js');
const S = globalThis.AimerosShared;
const CONTENT = ['lib/shared.js', 'sites.js', 'capture.js', 'content.js', 'buttons.js'];

const local = (keys) => chrome.storage.local.get(keys);
const baseUrl = async () => (await local('base')).base || null;

// ---------- menus and shortcuts ----------
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({ id: 'send', title: 'Send to AimerOS', contexts: ['selection', 'page', 'link', 'frame', 'image'] });
  chrome.contextMenus.create({ id: 'read', title: 'Read aloud with AimerOS', contexts: ['selection'] });
  if (reason === 'install' && !(await baseUrl())) chrome.runtime.openOptionsPage();
  applyRules();
  injectOpenTabs();
  watchSettings();
});
chrome.runtime.onStartup.addListener(() => { applyRules(); watchSettings(); });

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'send') {
    let cap = await captureFrame(tab.id, info.frameId || 0);
    cap = { url: info.frameUrl || info.pageUrl || tab.url, title: tab.title, ...cap };
    if (!cap.text && info.selectionText) cap.text = info.selectionText;
    if (!cap.text && info.linkUrl) cap.link = info.linkUrl;
    openSend(cap, tab);
  } else if (info.menuItemId === 'read') {
    const cap = await captureFrame(tab.id, info.frameId || 0);
    speak((cap && cap.text) || info.selectionText, tab.id);
  }
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (!tab) [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (command === 'send') openSend(await captureTab(tab), tab);
  else if (command === 'read') {
    if ((await chrome.storage.session.get('speaking')).speaking) return stopSpeech();
    const cap = await captureTab(tab);
    if (cap.text) speak(cap.text, tab.id);
    else flash('Select some text first');
  }
});

// ---------- capture ----------
// Content scripts reach only pages loaded after the extension was installed or updated: tabs open from before
// get them injected on install, and a frame that still does not answer is read directly.
const captureFrame = (tabId, frameId) => chrome.tabs.sendMessage(tabId, { type: 'capture' }, { frameId })
  .catch(() => null)
  .then((cap) => cap || chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, files: CONTENT })
    .then(() => chrome.tabs.sendMessage(tabId, { type: 'capture' }, { frameId }))
    .catch(() => null));
async function injectOpenTabs() {
  for (const tab of await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] })) {
    chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: CONTENT }).catch(() => {});
  }
}
// A shortcut does not say which frame: ask them all and take the one that holds a selection.
async function captureTab(tab) {
  if (!tab) return { text: '' };
  const plain = { text: '', url: tab.url, title: tab.title };
  if (!/^https?:|^file:/.test(tab.url || '')) return plain;
  const frames = (await chrome.webNavigation.getAllFrames({ tabId: tab.id }).catch(() => null)) || [{ frameId: 0 }];
  const caps = await Promise.all(frames.map((f) => captureFrame(tab.id, f.frameId)));
  const hit = caps.find((c) => c && c.text);
  return { ...plain, ...(caps[0] || {}), ...(hit || {}), url: (hit && hit.url) || tab.url, title: tab.title };
}

async function openSend(cap, tab) {
  if (tab && cap) {
    const gh = S.githubRef(tab.url, tab.title);
    if (gh) cap.github = gh;
  }
  await chrome.storage.session.set({ pending: { ...cap, at: Date.now() } });
  try { await chrome.action.openPopup(); } catch {
    chrome.windows.create({ url: 'send.html?window=1', type: 'popup', width: 480, height: 600 });
  }
}

// ---------- reading aloud ----------
async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['AUDIO_PLAYBACK'], justification: 'Read the selected text aloud' });
}
async function speaking(on, tabId) {
  const was = (await chrome.storage.session.get('speakTab')).speakTab;
  await chrome.storage.session.set({ speaking: on, speakTab: on ? tabId : null });
  const tell = on ? tabId : was;
  if (tell != null) chrome.tabs.sendMessage(tell, { type: 'speaking', on }).catch(() => {});
  chrome.action.setBadgeText({ text: on ? '▶' : '' });
}
async function speak(text, tabId) {
  text = String(text || '').trim();
  if (!text) return;
  const base = await baseUrl();
  if (!base) return chrome.runtime.openOptionsPage();
  await ensureOffscreen();
  await speaking(true, tabId);
  // The offscreen page has no storage of its own to read the key from.
  const auth = S.authHeaders((await local('keys')).keys, base);
  chrome.runtime.sendMessage({ target: 'offscreen', type: 'speak', text, base, auth }).catch(() => speaking(false));
}
async function stopSpeech() {
  chrome.runtime.sendMessage({ target: 'offscreen', type: 'stop' }).catch(() => {});
  await speaking(false);
}
function flash(title) {
  chrome.action.setBadgeText({ text: '!' });
  chrome.action.setTitle({ title });
  setTimeout(() => { chrome.action.setBadgeText({ text: '' }); chrome.action.setTitle({ title: 'Send to AimerOS' }); }, 4000);
}

// ---------- unlocked domains ----------
// One at a time: two overlapping updates would both add the same rule id.
let rulesQueue = Promise.resolve();
// `list`: the domains about to be stored, so the rule is in place before the page hears of them and reloads.
function applyRules(list) {
  rulesQueue = rulesQueue.catch(() => {}).then(async () => {
    const { base, unlocked: stored = [] } = await local(['base', 'unlocked']);
    const unlocked = Array.isArray(list) ? list : stored;
    const old = await chrome.declarativeNetRequest.getDynamicRules();
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: old.map((r) => r.id), addRules: S.rulesFor(unlocked, base) });
  });
  return rulesQueue;
}
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && (changes.unlocked || changes.base)) applyRules(); });

// ---------- the settings kept on the server ----------
// Sites on or off and the unlocked domains are AimerOS's (GET /api/extension → settings), the same for every
// connected browser. They are read when the browser starts, when the address is set, when the AimerOS page says they
// changed (content.js, at once), when a Slack, WhatsApp or GitHub tab opens, and once a minute. What was read is kept
// in chrome.storage.local ("sites", "unlocked"): the content scripts and the rules follow that copy, so they keep
// working while AimerOS is away.
const SYNC_EVERY_MIN = 1, SOFT_MS = 30000;
function watchSettings() {
  chrome.alarms.create('sync', { periodInMinutes: SYNC_EVERY_MIN });
  sync();
}
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'sync') sync(); });

async function server(base, path, body) {
  const auth = S.authHeaders((await local('keys')).keys, base); // this extension's key for that AimerOS (options.js pairs it)
  const r = await fetch(base + path, body === undefined ? { cache: 'no-store', headers: auth } : { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) throw new Error('not paired: open the extension\'s options and type a pairing code');
  if (!r.ok) throw new Error(data.error || `AimerOS answered ${r.status}`);
  return data;
}
// The server's settings become this browser's: the rule first, then the copy the pages and tabs follow.
async function adopt(theirs) {
  const diff = S.settingsDiff(await local(['sites', 'unlocked']), theirs);
  if (diff.unlocked) await applyRules(diff.unlocked);
  if (Object.keys(diff).length) await chrome.storage.local.set(diff);
}
async function pull() {
  const base = await baseUrl();
  if (!base) return { ok: false, error: 'not connected' };
  lastSync = Date.now();
  let { settings } = await server(base, '/api/extension');
  if (!settings) return { ok: false, error: 'this AimerOS is older than the extension' }; // the local copy stays in use
  // Once: what this browser had of its own from before 1.2.0 goes up. A server with nothing set takes it whole;
  // one that has settings keeps them and only adds this browser's unlocked domains.
  const mine = await local(['sites', 'unlocked', 'migrated']);
  if (!mine.migrated) {
    if (S.ownSettings(mine)) settings = await server(base, '/api/extension/migrate', { sites: mine.sites || {}, unlocked: mine.unlocked || [] });
    await chrome.storage.local.set({ migrated: true });
  }
  await adopt(settings);
  return { ok: true };
}
// One read at a time, and at most one more waiting behind it (it will see whatever changed meanwhile).
// `soft`: a tab that merely opened asks, and is answered from a read made in the last half minute.
let lastSync = 0, running = null, waiting = null;
function sync({ soft = false } = {}) {
  if (soft && (running || Date.now() - lastSync < SOFT_MS)) return running || Promise.resolve({ ok: true });
  if (!running) {
    running = pull().catch((e) => ({ ok: false, error: e.message })).finally(() => { running = null; });
    return running;
  }
  waiting ||= running.then(() => { waiting = null; return sync(); });
  return waiting;
}
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.base && changes.base.newValue) sync(); });

// From the AimerOS page's pane: the domain's rule goes in before the page hears of it, so the frame it reloads is
// let through; the server keeps the domain, and what it answers is what this browser holds.
async function unlock(domain) {
  const d = S.cleanDomain(domain);
  if (!d) return { ok: false, error: 'not a domain' };
  const { base, unlocked = [] } = await local(['base', 'unlocked']);
  if (!base) return { ok: false, error: 'not connected' };
  await applyRules(unlocked.includes(d) ? unlocked : [...unlocked, d].sort());
  try {
    const settings = await server(base, '/api/extension/unlock', { domain: d });
    await adopt(settings);
    return { ok: true, domain: d, unlocked: settings.unlocked };
  } catch (e) {
    await applyRules();
    return { ok: false, error: e.message };
  }
}

// ---------- a page asks to be this extension's AimerOS ----------
// The page only asks (content.js, on a click there). Its origin is taken from where the message came from, never
// from what it says, and nothing is saved here: the options page opens with the question, and only a click on its
// Connect button sets the address (options.js).
async function pairRequest(sender) {
  const tab = sender.tab;
  const origin = tab && sender.frameId === 0 ? S.normalizeBase(sender.origin || sender.url || tab.url) : null;
  if (!origin || !/^https?:/.test(origin)) return { ok: false, error: 'not a page that can connect' };
  if (origin === (await baseUrl())) return { ok: true, connected: true };
  await chrome.storage.session.set({ pair: { origin, tabId: tab.id, at: Date.now() } });
  const url = chrome.runtime.getURL('options.html');
  const open = (await chrome.runtime.getContexts({ contextTypes: ['TAB'] }).catch(() => [])).find((c) => String(c.documentUrl || '').startsWith(url) && c.tabId >= 0);
  if (open) {
    await chrome.tabs.update(open.tabId, { active: true }).catch(() => {});
    if (open.windowId >= 0) chrome.windows.update(open.windowId, { focused: true }).catch(() => {});
  } else await chrome.tabs.create({ url: url + '#connect', index: tab.index + 1, windowId: tab.windowId });
  return { ok: true, asked: true };
}

const shortcuts = async () => (await chrome.commands.getAll()).filter((c) => c.name === 'send' || c.name === 'read').map((c) => ({ name: c.name, description: c.description || '', shortcut: c.shortcut || '' }));

// A frame in the aimeros page that the browser refused (X-Frame-Options, frame-ancestors): tell the page.
chrome.webNavigation.onErrorOccurred.addListener(async (d) => {
  if (!d.frameId || !/BLOCKED_BY_RESPONSE|BLOCKED_BY_CSP/.test(d.error || '')) return;
  const base = await baseUrl();
  const tab = base && (await chrome.tabs.get(d.tabId).catch(() => null));
  if (tab && tab.url && tab.url.startsWith(base + '/')) chrome.tabs.sendMessage(d.tabId, { type: 'frameBlocked', url: d.url }, { frameId: 0 }).catch(() => {});
});

// ---------- messages from the extension's pages and content scripts ----------
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.target === 'offscreen') return;
  const answer = (p) => { Promise.resolve(p).then(reply, (e) => reply({ ok: false, error: e.message })); return true; };
  switch (msg.type) {
    case 'unlock': return answer(unlock(msg.domain));
    case 'stopSpeech': return answer(stopSpeech());
    case 'speechDone': speaking(false); if (msg.error) flash(msg.error); return;
    case 'captureActive': return answer(chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(async ([tab]) => {
      if (!tab) return null;
      const cap = await captureTab(tab);
      const gh = S.githubRef(tab.url, tab.title);
      return gh ? { ...cap, github: gh } : cap;
    }));
    case 'applyRules': return answer(applyRules());
    case 'sync': return answer(sync({ soft: !!msg.soft }));
    case 'pair': return answer(pairRequest(sender));
    case 'shortcuts': return answer(shortcuts());
    // The button on a Slack, WhatsApp or GitHub message: that message, captured by the page.
    case 'openSend': return answer(openSend({ ...msg.cap, url: (msg.cap && msg.cap.url) || (sender.tab && sender.tab.url), title: (sender.tab && sender.tab.title) || (msg.cap && msg.cap.title) }, sender.tab));
  }
});
