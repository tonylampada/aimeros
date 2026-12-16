// The "Send to aimeros" button on the sites lib/sites.js knows: in Slack's message toolbar, beside a WhatsApp
// message, in a GitHub comment's header. A click sends that whole message to the send panel. Top frame only.
(function () {
  if (window.top !== window || window.__aimerosButtons) return; // injected again after an update: once is enough
  const site = globalThis.AimerosSites && globalThis.AimerosSites.forHost(location.hostname);
  if (!site || !site.buttons) return;
  window.__aimerosButtons = true;
  site.buttons(document, (cap) => {
    chrome.runtime.sendMessage({ type: 'openSend', cap: { url: location.href, title: document.title, ...cap } }).catch(() => {});
  });
})();
