// In every frame of every page: answers the background's "what is selected here?", lets Esc stop reading aloud,
// and on the aimeros page itself, speaks for the extension (installed? which domains are unlocked? unlock one).
// On any other page's top frame it says only that it is installed, and passes on a click's request to connect.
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
  const version = () => chrome.runtime.getManifest().version;
  const post = (m) => window.postMessage({ aimeros: 'ext', ...m }, location.origin);
  const ask = (m) => chrome.runtime.sendMessage(m).catch((err) => ({ ok: false, error: err.message }));
  async function announce() {
    if (!alive() || !bridged) return;
    const [{ unlocked = [] }, shortcuts] = await Promise.all([chrome.storage.local.get('unlocked'), ask({ type: 'shortcuts' })]);
    if (bridged) post({ type: 'state', version: version(), unlocked, shortcuts: Array.isArray(shortcuts) ? shortcuts : [] });
  }
  // The address was set, changed or dropped (the options page, or a connect the user confirmed there).
  function setBase(base) {
    const now = !!base && base === location.origin;
    if (now === bridged) return;
    bridged = now;
    if (now) { document.documentElement.dataset.aimerosExtension = version(); announce(); }
    else { delete document.documentElement.dataset.aimerosExtension; post({ type: 'present', version: version() }); }
  }
  async function onPage(e) {
    const m = e.data;
    if (e.source !== window || !m || m.aimeros !== 'page' || !alive()) return;
    if (!bridged) {
      // Not this extension's AimerOS (or none set yet). Any page may learn the extension is here and its version,
      // nothing else. A request to connect goes on only from a click in the page, and only as far as a question
      // the extension asks in its own tab (background.js, options.js): the page cannot set the address.
      if (m.type === 'hello') post({ type: 'present', version: version() });
      else if (m.type === 'connect' && navigator.userActivation && navigator.userActivation.isActive) post({ type: 'connecting', ...(await ask({ type: 'pair' })) });
      return;
    }
    if (m.type === 'hello') { announce(); ask({ type: 'sync', soft: true }); }
    // The server's settings changed (the page saw it on its socket): read them now.
    else if (m.type === 'sync') ask({ type: 'sync' });
    else if (m.type === 'unlock') post({ type: 'unlocked', domain: m.domain, ...(await ask({ type: 'unlock', domain: m.domain })) });
  }
  async function bridge() {
    if (window.top !== window || !/^https?:$/.test(location.protocol)) return;
    addEventListener('message', (e) => { onPage(e).catch(() => {}); });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !alive()) return;
      if (changes.base) setBase(changes.base.newValue);
      if (changes.unlocked) announce();
    });
    setBase((await chrome.storage.local.get('base')).base);
  }
  bridge().catch(() => {});
})();
