// In every frame of every page: answers the background's "what is selected here?", lets Esc stop reading aloud,
// and on the aimeros page itself, speaks for the extension (installed? which domains are unlocked? unlock one).
(function () {
  // After the extension is reloaded or updated, this copy in an already open tab loses chrome.*: it then does nothing
  // (the new copy takes over) instead of throwing "Extension context invalidated".
  const alive = () => !!(globalThis.chrome && chrome.runtime && chrome.runtime.id);
  let speaking = false;
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg.type === 'capture') { reply(globalThis.AimerosCapture.capture(window)); return; }
    if (msg.type === 'speaking') { speaking = !!msg.on; return; }
    if (msg.type === 'frameBlocked' && bridged) { post({ type: 'blocked', url: msg.url }); return; }
  });
  addEventListener('keydown', (e) => {
    if (speaking && e.key === 'Escape' && alive()) chrome.runtime.sendMessage({ type: 'stopSpeech' }).catch(() => {});
  }, true);

  // ---------- the aimeros page ----------
  // Only the top frame of the page whose origin the user set, and only messages that page posts to itself:
  // a site in a pane is another window, so it cannot unlock anything.
  let bridged = false;
  const post = (m) => window.postMessage({ aimeros: 'ext', ...m }, location.origin);
  async function announce() {
    if (!alive()) return;
    const { unlocked = [] } = await chrome.storage.local.get('unlocked');
    post({ type: 'state', version: chrome.runtime.getManifest().version, unlocked });
  }
  async function bridge() {
    if (window.top !== window) return;
    const { base } = await chrome.storage.local.get('base');
    if (!base || base !== location.origin) return;
    bridged = true;
    document.documentElement.dataset.aimerosExtension = chrome.runtime.getManifest().version;
    addEventListener('message', async (e) => {
      const m = e.data;
      if (e.source !== window || !m || m.aimeros !== 'page' || !alive()) return;
      if (m.type === 'hello') announce();
      else if (m.type === 'unlock') {
        const r = await chrome.runtime.sendMessage({ type: 'unlock', domain: m.domain }).catch((err) => ({ ok: false, error: err.message }));
        post({ type: 'unlocked', domain: m.domain, ...r });
      }
    });
    chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.unlocked) announce(); });
    announce();
  }
  bridge().catch(() => {});
})();
