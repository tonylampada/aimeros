// Boot: open the socket, wait for the first state, mount every feature, then say the page is ready.
// Tests wait for body[data-ready].
import { AM, start } from '/assets/core.js';
import * as layout from '/assets/features/layout.js';
import * as sidebar from '/assets/features/sidebar.js';
import * as tabs from '/assets/features/tabs.js';
import * as chat from '/assets/features/chat.js';
import * as blocked from '/assets/features/blocked.js';
import * as welcome from '/assets/features/welcome.js';
import * as plugins from '/assets/features/plugins.js';
import * as panes from '/assets/features/panes.js';
import * as settings from '/assets/features/settings.js';
import * as schedules from '/assets/features/schedules.js';
import * as spend from '/assets/features/spend.js';
import * as files from '/assets/features/files.js';
import * as git from '/assets/features/git.js';
import * as browser from '/assets/features/browser.js';
import * as sounds from '/assets/features/sounds.js';
import * as notices from '/assets/features/notices.js';
import * as presence from '/assets/features/presence.js';
import * as keys from '/assets/features/keys.js';
import * as island from '/assets/features/island.js';
import * as call from '/assets/features/call.js';

const $ = (s) => document.querySelector(s);
window.AM = AM; // for the console and for tests

// What belongs to the frame and to no feature: the static icons, the socket dot, and on the phone the
// header's chat/panes switch with its pane count.
function shell() {
  document.querySelectorAll('[data-icon]').forEach((e) => { e.innerHTML = AM.ui.icon(e.dataset.icon); });
  document.querySelectorAll('[data-logo]').forEach((e) => { e.innerHTML = AM.ui.logo(); });
  $('#conn').classList.add('on');
  AM.on('conn', (up) => $('#conn').classList.toggle('on', up));
  $('#mseg').onclick = (e) => { const b = e.target.closest('button'); if (b) AM.phone(b.dataset.m); };
  AM.on('phone', (m) => $('#mseg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.m === m)));
  const count = () => { const sp = AM.space(); $('#mseg-count').textContent = sp && sp.panes.length ? sp.panes.length : ''; };
  AM.on('state', count); AM.on('select', count); count();
}

await start();
shell();
for (const [name, f] of Object.entries({ layout, sidebar, tabs, chat, welcome, blocked, plugins, panes, settings, schedules, spend, files, git, browser, notices, sounds, presence, keys, island, call })) {
  try { f.mount(AM); } catch (e) { console.error(`mount ${name}`, e); }
}
// The first `theme` went out before anything was listening.
AM.emit('theme', AM.ui.theme());
document.body.dataset.ready = '1';
