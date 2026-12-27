// Settings → Devices (lib/auth.js, docs/internals.md "Pairing"): the devices paired with this AimerOS, each
// with its name, when it was paired and last seen, Rename and Revoke; this device's own Sign out; and "Pair new",
// which shows a code and its QR code for one more device. The list is the server's and redraws itself: a device
// paired or revoked anywhere comes as a `devices` message on the live socket.
import { row, group, note } from './settings-kit.js';

const when = (ms) => (ms ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
function ago(ms) {
  if (!ms) return 'never';
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 120) return 'now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return when(ms);
}
// The server's rows of 0 and 1 (lib/qr.js) as a picture: dark on white, with its quiet border, whatever the theme.
function qrSvg(rows) {
  const quiet = 3, n = rows.length + quiet * 2;
  let d = '';
  rows.forEach((r, y) => { for (let x = 0; x < r.length; x++) if (r[x] === '1') d += `M${x + quiet} ${y + quiet}h1v1h-1z`; });
  return `<svg class="devqr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="QR code of the pairing link"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000" stroke="none"/></svg>`;
}

let live = null; // the section on screen: { box, draw, stop }

export function mountDeviceSettings(AM, box) {
  const { esc, toast } = AM.ui;
  if (live) live.stop();
  let data = null, failed = '', renaming = null, arming = null, armTimer = null, code = null, tick = null, gone = false;
  const me = { box, stop() { gone = true; clearInterval(tick); clearTimeout(armTimer); if (live === me) live = null; } };
  live = me;
  const alive = () => !gone && box.isConnected;

  // `quiet`: the list changed somewhere else. A name being typed is not drawn over.
  async function load(quiet) {
    try { data = await AM.get('/api/auth/devices'); failed = ''; } catch (e) { failed = e.message || 'Could not read the devices'; }
    if (!alive()) return;
    // The code on screen was used: the new device is in the list.
    if (code && data && data.devices.some((d) => !code.before.includes(d.id))) {
      const fresh = data.devices.find((d) => !code.before.includes(d.id));
      endCode();
      toast(`Paired ${fresh.name}`);
    }
    if (!(quiet && renaming)) draw();
  }
  me.load = load;
  function endCode() { clearInterval(tick); tick = null; code = null; }
  // A button that asks once more before it acts: pressed again within four seconds, it does.
  function armed(key, act) {
    if (arming === key) { clearTimeout(armTimer); arming = null; return act(); }
    arming = key;
    clearTimeout(armTimer);
    armTimer = setTimeout(() => { arming = null; if (alive()) draw(); }, 4000);
    draw();
  }

  function deviceRow(d) {
    const mine = d.id === data.current, local = d.kind === 'local';
    const meta = `${local ? 'The CLI, agents and programs on the computer AimerOS runs on' : `Paired ${esc(when(d.created))}`} · seen ${esc(ago(d.seen))}`;
    if (renaming === d.id) {
      return row(`<form class="devname" data-rename-form="${esc(d.id)}"><input class="field" name="name" value="${esc(d.name)}" maxlength="60" aria-label="Device name" autocomplete="off"><button class="btn pri" type="submit">Save</button><button class="btn" type="button" data-cancel>Cancel</button></form>`, '', { cls: 'devrow' });
    }
    const buttons = `<button class="btn" type="button" data-rename-device="${esc(d.id)}">Rename</button>`
      + (local ? '' : mine ? `<button class="btn${arming === 'out' ? ' bad' : ''}" type="button" data-signout>${arming === 'out' ? 'Sign out?' : 'Sign out this device'}</button>`
        : `<button class="btn${arming === d.id ? ' bad' : ''}" type="button" data-revoke="${esc(d.id)}">${arming === d.id ? 'Revoke?' : 'Revoke'}</button>`);
    return row(`${esc(d.name)}${mine ? ' <i class="devme">this device</i>' : ''}`, buttons, { sub: note(meta), cls: 'devrow' });
  }
  function pairBlock() {
    if (!code) {
      return group(row('Pair a new device', '<button class="btn pri" type="button" data-pair>Pair new</button>',
        { sub: note('Shows a six-digit code and its QR code, good for five minutes and for one device. On this AimerOS\'s computer, <code>aimeros pair</code> does the same.') }), { title: 'New device' });
    }
    const left = Math.max(0, Math.ceil((code.expires - Date.now()) / 1000));
    return group(`<div class="devpair">
      ${qrSvg(code.qr)}
      <div class="devpairtext">
        <div class="devcode" aria-label="Pairing code">${esc(code.code.slice(0, 3))} ${esc(code.code.slice(3))}</div>
        <small>On the new device, <b>scan the QR code</b>, or open AimerOS there and <b>type the code</b>.</small>
        <small class="devlink">${esc(code.url)}</small>
        <small>Good for one device, for <span data-left>${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</span>.</small>
        <div><button class="btn" type="button" data-pair-done>Done</button></div>
      </div></div>`, { title: 'New device' });
  }
  function draw() {
    if (!alive()) return;
    if (!data) { box.innerHTML = `<div class="devs">${note(failed ? esc(failed) : 'Reading the devices…')}</div>`; return; }
    const off = data.auth === 'off' ? `<p class="devoff">Pairing is off (<code>AIMEROS_AUTH=off</code>): anyone who reaches this AimerOS gets in, and no key is asked for.</p>` : '';
    const devices = data.devices.filter((d) => d.kind !== 'local'), local = data.devices.filter((d) => d.kind === 'local');
    box.innerHTML = `<div class="devs">${off}
      ${pairBlock()}
      ${group(devices.length ? devices.map(deviceRow).join('') : row('No device is paired yet', '', { sub: note('Pair this browser with a code to see it here.') }), { title: 'Paired devices' })}
      ${local.length ? group(local.map(deviceRow).join(''), { title: 'This AimerOS\'s computer' }) : ''}
      ${note('A paired device keeps a key that only it and this AimerOS know. Revoke takes the key away at once: the device is back on the pairing page, and what it had open stops.')}</div>`;
    const input = box.querySelector('.devname input');
    if (input) { input.focus(); input.select(); }
  }

  box.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    try {
      if (b.dataset.pair != null) {
        const before = (data ? data.devices : []).map((d) => d.id);
        const r = await AM.api('/api/auth/pair', {});
        code = { ...r, before };
        clearInterval(tick);
        tick = setInterval(() => {
          if (!alive() || !code) return clearInterval(tick);
          if (Date.now() >= code.expires) { endCode(); return draw(); }
          const left = Math.ceil((code.expires - Date.now()) / 1000), n = box.querySelector('[data-left]');
          if (n) n.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
        }, 1000);
        draw();
      } else if (b.dataset.pairDone != null) { endCode(); draw(); }
      else if (b.dataset.renameDevice) { renaming = b.dataset.renameDevice; draw(); }
      else if (b.dataset.cancel != null) { renaming = null; draw(); }
      else if (b.dataset.revoke) armed(b.dataset.revoke, async () => { await AM.api('/api/auth/revoke', { id: b.dataset.revoke }); await load(); });
      else if (b.dataset.signout != null) armed('out', async () => { await AM.api('/api/auth/signout', {}); location.reload(); });
    } catch {} // AM.api said why
  };
  box.onsubmit = async (e) => {
    const f = e.target.closest('[data-rename-form]');
    if (!f) return;
    e.preventDefault();
    try { await AM.api('/api/auth/rename', { id: f.dataset.renameForm, name: f.elements.name.value }); renaming = null; await load(); } catch {}
  };
  draw();
  load();
}

// A device paired, renamed or revoked anywhere: the section on screen reads the list again.
export function watchDevices(AM) {
  AM.on('live', (msg) => { if (msg.type === 'devices' && live && live.box.isConnected) live.load(true); });
}
