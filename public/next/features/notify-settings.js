// Push notifications on this device: the service worker, and the Notifications section of Settings.
// iOS gives push only to a Home Screen web app over https, and asks for permission only from a tap.

const DEVICE_KEY = 'aimeros.pushDevice';
const device = () => localStorage.getItem(DEVICE_KEY) || (localStorage.setItem(DEVICE_KEY, crypto.randomUUID()), localStorage.getItem(DEVICE_KEY));
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const keyBytes = (b64u) => Uint8Array.from(atob(b64u.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

// Why push cannot work here, or '' when it can.
export function unsupported() {
  if (!window.isSecureContext) return 'Notifications need aimeros over https.';
  if (isIOS() && !standalone()) return 'On iPhone, notifications work only in the Home Screen app: tap Share, then Add to Home Screen, and open aimeros from there.';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'This browser does not support push notifications.';
  return '';
}

// Registers the worker and follows its taps to a conversation. Called once at boot.
export function registerPush() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('service worker', e));
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data && e.data.aimeros === 'open' && e.data.url) {
      const u = new URL(e.data.url, location.href);
      if (u.origin === location.origin && u.hash) location.hash = u.hash;
    }
  });
}

const subscription = async () => {
  const reg = await navigator.serviceWorker.getRegistration('/');
  return reg ? reg.pushManager.getSubscription() : null;
};

export function mountNotifySettings(AM, box) {
  const why = unsupported();
  const render = (status, sub) => {
    if (!box.isConnected) return;
    const acts = why ? '' : sub
      ? '<button type="button" class="btn" data-push="test">Send a test</button><button type="button" class="btn" data-push="off">Disable</button>'
      : '<button type="button" class="btn pri" data-push="on">Enable</button>';
    box.innerHTML = `<p class="sintro">Agents can tell you about a long task done, a blocker or a failure while you are away. A tap opens that conversation. This applies to this device.</p>
      <div class="sgroup"><div class="srow"><div class="sl"><span class="sn">Push notifications</span><small class="st">${AM.ui.esc(status)}</small></div><div class="sc">${acts}</div></div></div>`;
  };

  async function refresh() {
    if (why) return render(why);
    try {
      const [sub, { devices }] = await Promise.all([subscription(), AM.get('/api/push/key')]);
      const others = devices - (sub ? 1 : 0);
      const perm = Notification.permission;
      render(sub ? `On for this device${others > 0 ? ` and ${others} other${others > 1 ? 's' : ''}` : ''}.`
        : perm === 'denied' ? 'Blocked for aimeros. Allow notifications for it in the system settings, then come back.'
        : `Off for this device.${devices ? ` ${devices} other device${devices > 1 ? 's get' : ' gets'} them.` : ''}`, sub);
    } catch (e) { render('Could not read the notification state: ' + e.message); }
  }

  async function enable() {
    // First thing in the tap: iOS asks only from a user gesture.
    const asked = Notification.requestPermission();
    render('Asking…');
    if (await asked !== 'granted') return refresh();
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    const { key } = await AM.get('/api/push/key');
    let sub = await reg.pushManager.getSubscription();
    // A subscription made for another server key cannot be reused.
    if (sub && sub.options.applicationServerKey && btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== key) { await sub.unsubscribe(); sub = null; }
    sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
    await AM.api('/api/push/subscribe', { subscription: sub.toJSON(), device: device(), label: navigator.userAgent.slice(0, 80) });
    AM.ui.toast('Notifications on');
  }

  async function disable() {
    const sub = await subscription();
    if (sub) {
      await AM.api('/api/push/unsubscribe', { endpoint: sub.endpoint });
      await sub.unsubscribe();
    }
    AM.ui.toast('Notifications off');
  }

  async function test() {
    const sub = await subscription();
    if (!sub) return refresh();
    const r = await AM.api('/api/notify', { title: 'aimeros', body: 'Test notification: push works on this device.', endpoint: sub.endpoint, space: AM.sel.space || undefined });
    AM.ui.toast(r.sent ? 'Sent' : r.removed ? 'This subscription expired: enable again' : 'The push service refused it');
  }

  box.onclick = (e) => {
    const b = e.target.closest('[data-push]');
    if (!b) return;
    const run = { on: enable, off: disable, test }[b.dataset.push];
    b.disabled = true;
    run().catch((err) => AM.ui.toast(err.message || 'Failed')).finally(refresh);
  };
  refresh();
}
