// Push notifications on this device: the service worker, and the Notifications section of Settings.
import { row, group, source, note } from './settings-kit.js';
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

// The global switch for pushes from spaces (GET /api/settings → push, and the live `settings` message). Default on.
let pushGlobal = { on: true };
export const globalPush = () => pushGlobal;
export function trackPush(AM) {
  const update = (settings) => { if (settings) pushGlobal = { on: true, ...settings.push }; };
  AM.get('/api/settings').then(update).catch(() => {});
  AM.on('live', (m) => { if (m.type === 'settings') update(m.settings); });
}

const save = (AM, path, body) => fetch(path, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Could not save'); return d; });

// The space scope: only whether this space may push (PATCH /api/space/push). The devices are global.
function mountSpacePush(AM, box, space) {
  const own = space.push && space.push.on != null ? space.push.on : null;
  const on = own ?? pushGlobal.on;
  box.innerHTML = group(row('Push notifications', `<input type="checkbox" class="tog" name="spush"${on ? ' checked' : ''}>`,
    { sub: source(space, own != null, 'push') || '' })) + `<p class="sintro">Off, agents in this space send no push; <code>aimeros notify</code> answers that it is muted.</p>`;
  const put = (push, msg) => save(AM, '/api/space/push', { space: space.id, push }).then(() => AM.ui.toast(msg)).catch((e) => AM.ui.toast(e.message));
  box.onchange = (e) => { if (e.target.name === 'spush') put({ on: e.target.checked }, e.target.checked ? 'Notifications on for this space' : 'Notifications muted for this space'); };
  box.onclick = (e) => { if (e.target.closest('[data-unset="push"]')) put(null, 'Using the global setting'); };
}

export function mountNotifySettings(AM, box, space) {
  if (space) return mountSpacePush(AM, box, space);
  const why = unsupported();
  const render = (status, sub) => {
    if (!box.isConnected) return;
    const acts = why ? '' : sub
      ? '<button type="button" class="btn" data-push="test">Send a test</button><button type="button" class="btn" data-push="off">Disable</button>'
      : '<button type="button" class="btn pri" data-push="on">Enable</button>';
    box.innerHTML = `<p class="sintro">Agents can tell you about a long task done, a blocker or a failure while you are away. A tap opens that conversation.</p>
      <div class="sgroup"><div class="srow"><div class="sl"><span class="sn">Push notifications</span><small class="st">${AM.ui.esc(status)}</small></div><div class="sc">${acts}</div></div></div>
      ${group(row('From every space', `<input type="checkbox" class="tog" name="gpush"${pushGlobal.on ? ' checked' : ''}>`, { sub: note('A space can mute itself, or stay on, in its own scope.') }))}`;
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

  box.onchange = (e) => {
    if (e.target.name !== 'gpush') return;
    save(AM, '/api/settings', { push: { on: e.target.checked } })
      .then(() => AM.ui.toast(e.target.checked ? 'Notifications on for every space' : 'Notifications muted for every space'))
      .catch((err) => AM.ui.toast(err.message));
  };
  box.onclick = (e) => {
    const b = e.target.closest('[data-push]');
    if (!b) return;
    const run = { on: enable, off: disable, test }[b.dataset.push];
    b.disabled = true;
    run().catch((err) => AM.ui.toast(err.message || 'Failed')).finally(refresh);
  };
  refresh();
}
