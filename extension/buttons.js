// The "Send to aimeros" button on the sites lib/sites.js knows: in Slack's message toolbar, beside a WhatsApp
// message, in a GitHub comment's header. A click sends that whole message to the send panel. Top frame only.
// A site turned off (AimerOS → Settings → Extension) loses its buttons at once, and gets them back when turned on,
// without a reload. A tab of such a site asks the background to read the settings again as it opens.
(function () {
  if (window.top !== window || window.__aimerosButtons) return; // injected again after an update: once is enough
  const S = globalThis.AimerosSites;
  if (!S || !S.nameFor(location.hostname)) return;
  window.__aimerosButtons = true;
  // Buttons left by the scripts of the extension before a reload or update: dead, so make way for this one's.
  for (const b of document.querySelectorAll('[data-aimeros]')) b.remove();
  let started = false;
  const apply = () => {
    const site = S.forHost(location.hostname);
    if (site) {
      if (started || !site.buttons) return;
      started = true;
      site.buttons(document, (cap) => {
        chrome.runtime.sendMessage({ type: 'openSend', cap: { url: location.href, title: document.title, ...cap } }).catch(() => {});
      });
    } else {
      // Off: the toolbar buttons go; WhatsApp's floating one is kept hidden (its hover handler stays quiet while off).
      for (const b of document.querySelectorAll('[data-aimeros]')) { if (b.classList.contains('aimeros-float')) b.style.display = 'none'; else b.remove(); }
    }
  };
  S.onChange(apply);
  S.ready.then(apply);
  chrome.runtime.sendMessage({ type: 'sync', soft: true }).catch(() => {});
})();
