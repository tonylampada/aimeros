// The send popup: what was captured, where it goes (a live conversation, or a new one in a space), and a prompt.
const S = globalThis.AimerosShared;
const $ = (id) => document.getElementById(id);
const asWindow = new URLSearchParams(location.search).has('window');
if (asWindow) document.body.classList.add('window');
let base, cap;

const status = (text, kind = '') => { $('status').textContent = text; $('status').className = 'status ' + kind; };
const close = () => window.close();

async function api(path, body) {
  const r = await fetch(base + path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  let out = null;
  try { out = await r.json(); } catch {}
  if (!r.ok) throw new Error((out && (out.message || out.error)) || `aimeros answered ${r.status}`);
  return out;
}

async function capture() {
  const { pending } = await chrome.storage.session.get('pending');
  await chrome.storage.session.remove('pending');
  if (pending && Date.now() - pending.at < 20000) return pending;
  return (await chrome.runtime.sendMessage({ type: 'captureActive' })) || {};
}

function drawCapture() {
  $('quote').textContent = cap.text || '';
  $('quote').hidden = !cap.text;
  const bits = [cap.author, cap.github && `${cap.github.kind === 'pull' ? 'PR' : 'Issue'} #${cap.github.number}`, cap.title || cap.url].filter(Boolean);
  $('src').textContent = bits.join(' · ');
  $('src').title = cap.url || '';
}

function option(value, text) { const o = document.createElement('option'); o.value = value; o.textContent = text; return o; }
async function drawDestinations() {
  const sel = $('dest');
  const spaces = S.destinations(await api('/api/state'));
  sel.replaceChildren();
  for (const sp of spaces) {
    const g = document.createElement('optgroup');
    g.label = sp.name;
    for (const c of sp.convs) g.append(option('t:' + c.address, `${c.title}  ·  ${c.agent === 'codex' ? 'Codex' : 'Claude'}${c.status === 'working' ? ' · working' : ''}`));
    g.append(option(`new:${sp.id}:claude`, '＋ New Claude conversation'));
    g.append(option(`new:${sp.id}:codex`, '＋ New Codex conversation'));
    sel.append(g);
  }
  const { lastDest } = await chrome.storage.local.get('lastDest');
  if (lastDest && [...sel.options].some((o) => o.value === lastDest)) sel.value = lastDest;
  if (!spaces.length) { sel.append(option('', 'No spaces in aimeros')); $('send').disabled = true; }
}

async function send(e) {
  e.preventDefault();
  const dest = $('dest').value, prompt = $('prompt').value;
  if (!dest) return;
  const text = S.buildMessage({ ...cap, prompt });
  if (!text.trim()) return status('Nothing to send.', 'bad');
  $('send').disabled = true;
  status('Sending…');
  try {
    if (dest.startsWith('t:')) {
      const r = await api('/api/send', { t: dest.slice(2), text });
      status(r.queued ? 'Queued: it is mid-turn.' : 'Sent.', 'ok');
    } else {
      const [, space, run] = dest.split(':');
      await api('/api/tab/new', { space, run, prompt: text });
      status('Started.', 'ok');
    }
    await chrome.storage.local.set({ lastDest: dest });
    setTimeout(close, 700);
  } catch (err) {
    status(err.message === 'Failed to fetch' ? 'aimeros is not reachable, or the extension has no access to it (Settings).' : err.message, 'bad');
    $('send').disabled = false;
  }
}

async function main() {
  base = (await chrome.storage.local.get('base')).base;
  $('setup').onclick = () => { chrome.runtime.openOptionsPage(); close(); };
  if (!base) { $('need').hidden = false; return; }
  $('form').hidden = false;
  $('form').onsubmit = send;
  $('prompt').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(e); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  cap = await capture();
  drawCapture();
  $('prompt').focus();
  try { await drawDestinations(); } catch (err) {
    status(err.message === 'Failed to fetch' ? 'aimeros is not reachable, or the extension has no access to it (Settings).' : err.message, 'bad');
    $('send').disabled = true;
  }
}
main();
