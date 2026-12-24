// Notices: the card that comes with a notification sound and says where it came from. features/sounds.js
// calls AM.notices.show for every sound it plays, so the rules are the sounds' own: the space's switch, the
// conversation being watched, one per event type every few seconds. Bottom right on the desk, just above the
// composer on the phone (the header and the tabs stay free). A card lasts LIFE ms, they stack, ✕ dismisses, a click opens
// the conversation. Each is drawn in its space's theme, like the space's row in the sidebar.
import { urlsIn } from '../links.js';

const LIFE = 6000;
const MAX = 4;
// The status dot and the words, by sound event.
const DOT = { reply: 'done', blocked: 'blocked', error: 'error', run: 'done', fail: 'error' };
const WORDS = { reply: 'finished', blocked: 'blocked', error: 'error', say: '', run: 'schedule ran', fail: 'schedule failed' };

export function mount(AM) {
  const { esc, icon, label, themeVars, themeOf } = AM.ui;
  const box = document.createElement('div');
  box.id = 'notices';
  box.setAttribute('aria-live', 'polite');
  document.body.appendChild(box);

  // Phone: rest on the composer's top edge, wherever the keyboard and a growing draft have put it.
  let watched = null;
  function place() {
    if (!AM.ui.isPhone()) { box.style.bottom = ''; return; }
    const comp = document.getElementById('composer');
    if (comp && comp !== watched && window.ResizeObserver) { watched = comp; new ResizeObserver(place).observe(comp); }
    const r = comp && comp.getClientRects().length ? comp.getBoundingClientRect() : null;
    box.style.bottom = r && r.height ? `${Math.max(12, Math.round(window.innerHeight - r.top + 8))}px` : '';
  }
  addEventListener('resize', place);
  if (window.visualViewport) visualViewport.addEventListener('resize', place);

  const spaces = () => (AM.state && AM.state.spaces) || [];
  const convOf = (address) => {
    for (const s of spaces()) { const c = s.convs.find((x) => x.address === address); if (c) return c; }
    return ((AM.state && AM.state.loose) || []).find((c) => c.address === address) || null;
  };
  const kind = (c) => (c && c.agent === 'claude-code' ? 'claude' : c && c.agent === 'codex' ? 'codex' : c && c.agent === 'antigravity' ? 'agy' : 'shell');

  // show({event, space, conv, text?}) for a conversation, show({event, space, sched}) for a schedule's run.
  function show({ event, space, conv = null, sched = null, text = '' }) {
    const sp = spaces().find((s) => s.id === space) || null;
    let c = conv ? convOf(conv) : null;
    if (sched) {
      // A run's own tab, while it is still open.
      const run = sched.last && (sched.runs || []).find((r) => r.id === sched.last.id);
      c = run && run.terminal ? convOf(run.terminal) : null;
      text = text || (sched.last && sched.last.summary) || '';
    }
    const dot = DOT[event] || (c && c.status) || '';
    const name = sched ? sched.name : c ? c.title : conv || '';
    const glyph = sched ? icon('clock') : icon(c && c.agent === 'codex' ? 'codex' : c && c.agent === 'antigravity' ? 'agy' : c && c.agent ? 'agent' : 'term');
    const el = document.createElement('div');
    el.className = 'notice';
    el.dataset.event = event;
    if (c) el.dataset.conv = c.address;
    el.setAttribute('role', 'button');
    el.tabIndex = 0;
    if (sp) el.style.cssText = themeVars(themeOf(sp));
    el.innerHTML = `<span class="aicon ${sched ? 'clock' : kind(c)}">${glyph}<span class="sd ${esc(dot)}"></span></span>`
      + `<div class="nb"><div class="n1">${sp ? `<span class="ns">${esc(label(sp.name) || 'Untitled')}</span><span class="na">›</span>` : ''}<span class="nc">${esc(name)}</span></div><div class="n2"></div></div>`
      + `<button class="nx" aria-label="Dismiss">${icon('x')}</button>`;
    const line = el.querySelector('.n2');
    // An address in the words is a link: one a plugin takes opens as its view, in the space the notice is from.
    const say = (more) => {
      const text = [WORDS[event], more].filter(Boolean).join(' · ');
      let h = '', at = 0;
      for (const u of urlsIn(text)) { h += `${esc(text.slice(at, u.start))}<a href="${esc(u.url)}" target="_blank" rel="noopener">${esc(u.url)}</a>`; at = u.end; }
      line.innerHTML = h + esc(text.slice(at));
    };
    if (sp) el.dataset.linkSpace = sp.id;
    say(text);
    // What it said: the start of the reply, once the server has read it.
    if (event === 'reply' && c) AM.get(`/api/reply?t=${encodeURIComponent(c.address)}`).then((r) => { if (r && r.text) say(r.text); }).catch(() => {});

    let timer = null;
    const close = () => { clearTimeout(timer); el.remove(); };
    const arm = () => { clearTimeout(timer); timer = setTimeout(close, LIFE); };
    el.onmouseenter = () => clearTimeout(timer); // read it at your own pace
    el.onmouseleave = arm;
    el.onclick = (e) => {
      close();
      if (e.target.closest('.nx, a[href]')) return;
      AM.ui.closeOverlays();
      document.body.classList.remove('drawer');
      if (c && convOf(c.address)) { AM.select({ conv: c.address }); if (AM.ui.isPhone()) AM.phone('chat'); }
      else if (sched) AM.emit('schedules.open');
      else if (sp) AM.select({ space: sp.id });
    };
    place();
    box.appendChild(el);
    while (box.children.length > MAX) box.firstElementChild.remove();
    arm();
    return el;
  }

  // Opening a conversation answers its notices.
  AM.on('select', () => { for (const el of [...box.children]) if (el.dataset.conv && el.dataset.conv === AM.sel.conv) el.remove(); });

  AM.notices = { show, clear: () => box.replaceChildren() };
}
