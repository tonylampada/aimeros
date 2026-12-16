// The service worker: context menus, shortcuts, reading aloud through the offscreen page, and the unlock rules.
importScripts('lib/shared.js');
const S = globalThis.AimerosShared;
const CONTENT = ['lib/shared.js', 'sites.js', 'capture.js', 'content.js', 'buttons.js'];

const local = (keys) => chrome.storage.local.get(keys);
const baseUrl = async () => (await local('base')).base || null;

// ---------- menus and shortcuts ----------
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({ id: 'send', title: 'Send to aimeros', contexts: ['selection', 'page', 'link', 'frame', 'image'] });
  chrome.contextMenus.create({ id: 'read', title: 'Read aloud with aimeros', contexts: ['selection'] });
  if (reason === 'install' && !(await baseUrl())) chrome.runtime.openOptionsPage();
  applyRules();
  injectOpenTabs();
});
chrome.runtime.onStartup.addListener(() => applyRules());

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
  chrome.runtime.sendMessage({ target: 'offscreen', type: 'speak', text, base }).catch(() => speaking(false));
}
async function stopSpeech() {
  chrome.runtime.sendMessage({ target: 'offscreen', type: 'stop' }).catch(() => {});
  await speaking(false);
}
function flash(title) {
  chrome.action.setBadgeText({ text: '!' });
  chrome.action.setTitle({ title });
  setTimeout(() => { chrome.action.setBadgeText({ text: '' }); chrome.action.setTitle({ title: 'Send to aimeros' }); }, 4000);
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

// The domain's rule goes in before the page hears of it, so the frame it reloads is let through.
async function unlock(domain) {
  const d = S.cleanDomain(domain);
  if (!d) return { ok: false, error: 'not a domain' };
  const { unlocked = [] } = await local('unlocked');
  const next = unlocked.includes(d) ? unlocked : [...unlocked, d].sort();
  await applyRules(next);
  await chrome.storage.local.set({ unlocked: next });
  return { ok: true, domain: d, unlocked: next };
}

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
    // The button on a Slack, WhatsApp or GitHub message: that message, captured by the page.
    case 'openSend': return answer(openSend({ ...msg.cap, url: (msg.cap && msg.cap.url) || (sender.tab && sender.tab.url), title: (sender.tab && sender.tab.title) || (msg.cap && msg.cap.title) }, sender.tab));
  }
});
