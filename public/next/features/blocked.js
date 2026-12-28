// The blocked card (docs/internals.md, "Blocked card"): while the conversation on screen is blocked, a card takes
// the composer's place, says why, and offers the screen's own options. A tap POSTs /api/blocked/answer, which
// reads the screen again before any key goes. The card follows `{type: "blocked", t, card}` on the live socket
// (sent to the page watching that chat) and asks GET /api/blocked once when it first shows.
// A card of kind "setup" comes the same way for an agent that has reported no status yet and sits on its own
// first-run or sign-in screen: it has no options, only the way to the terminal.
export function mount(AM) {
  const $ = (s) => document.querySelector(s);
  const esc = AM.ui.esc;
  const el = document.createElement('div');
  el.id = 'blocked';
  el.hidden = true;
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', 'Waiting for you');
  $('#dock').after(el);

  const cards = new Map(); // address -> card (null: not blocked)
  let shown = null; // {t, json} on screen
  let sending = null; // the option id being sent
  let answered = null; // the address answered from here, until its card goes
  const drafts = new Map(); // `${t}|${option id}` -> text in a free-text field
  let asked = null; // the address GET /api/blocked was last asked for, this blocked spell
  let drawnAt = 0; // when the card on screen last changed what it asks

  const sel = () => AM.sel;
  const term = (t) => (AM.terminals || []).find((x) => x.address === t);
  const isBlocked = (t) => { const x = term(t); return !!(x && x.state === 'live' && x.status === 'blocked'); };
  // Only the server knows an agent is on its setup (it read the screen); the card holds while the agent has
  // still reported nothing, so one kept from before does not outlive the setup.
  const isSetup = (t) => { const x = term(t), c = cards.get(t); return !!(c && c.kind === 'setup' && x && x.state === 'live' && !x.status); };

  async function fetchCard(t) {
    asked = t;
    try {
      const r = await AM.get('/api/blocked?t=' + encodeURIComponent(t));
      if (r && r.t === t) { cards.set(t, r.card || null); render(); }
    } catch {}
  }

  AM.on('live', (m) => {
    if (m.type === 'blocked') { cards.set(m.t, m.card || null); render(); }
    else if (m.type === 'terminals') render();
  });
  AM.on('select', render);
  AM.on('state', render);

  function render() {
    const s = sel();
    const t = s && s.conv;
    const on = !!(t && s.mode !== 'term' && (isBlocked(t) || isSetup(t)));
    if (!on) {
      if (t && !isBlocked(t) && !isSetup(t)) { cards.delete(t); if (asked === t) asked = null; }
      if (answered && answered === t && !isBlocked(t)) { answered = null; AM.ui.toast('✓ Answered'); }
      hide();
      return;
    }
    let card = cards.get(t);
    if (card === undefined && asked !== t) fetchCard(t);
    if (!card) card = { kind: 'blocked', title: 'Waiting for you', body: 'Reading the screen…', options: [], loading: true };
    const json = JSON.stringify(card);
    if (shown && shown.t === t && shown.json === json && !el.hidden) return;
    draw(t, card);
    shown = { t, json };
    drawnAt = Date.now();
  }

  function hide() {
    if (el.hidden) return;
    el.hidden = true;
    el.innerHTML = '';
    shown = null;
    $('#chat').classList.remove('blk');
  }

  function draw(t, card) {
    const keepFocus = document.activeElement && el.contains(document.activeElement) ? document.activeElement.dataset.opt : null;
    const q = card.kind === 'question', setup = card.kind === 'setup';
    const opts = card.options || [];
    const buttons = opts.filter((o) => !o.free);
    const free = opts.filter((o) => o.free);
    // Short answers (Yes, No) sit side by side; longer ones take a row each.
    const short = buttons.length >= 2 && buttons.every((o) => o.label.length <= 14 && !o.sub);
    const btn = (o) => `<button class="bo${o.primary ? ' p' : ''}" data-opt="${esc(o.id)}"${sending ? ' disabled' : ''}>
      <span class="k">${esc(o.n)}</span><span class="bl">${esc(o.label)}${o.tag ? ` <em>${esc(o.tag)}</em>` : ''}${o.sub ? `<small>${esc(o.sub)}</small>` : ''}</span>${sending === o.id ? '<span class="spin"></span>' : ''}</button>`;
    const field = (o) => `<form class="bf" data-opt="${esc(o.id)}">
      <span class="k">${esc(o.n)}</span>
      <textarea rows="1" data-opt="${esc(o.id)}" placeholder="${esc(/^no(, cancel)?$/i.test(o.label) ? 'No, and say what to do instead' : o.label)}…" enterkeyhint="send"${sending ? ' disabled' : ''}>${esc(drafts.get(t + '|' + o.id) || '')}</textarea>
      <button type="submit" class="bs" aria-label="Send" ${sending ? 'disabled' : ''}><svg><use href="#i-up"/></svg></button></form>`;
    el.innerHTML = `<div class="bh">
        <span class="pill${q ? ' q' : ''}">${q ? 'Question' : setup ? 'Setup' : 'Blocked'}</span>
        <span class="bt">${esc(card.title || 'Waiting for you')}</span>
        <button class="bterm" data-term aria-label="Open the terminal"><svg><use href="#i-term"/></svg>terminal</button>
      </div>
      ${card.body || card.where ? `<div class="why">${esc(card.body || '')}${card.where ? ` <code>${esc(card.where)}</code>` : ''}${card.body && /in$/.test(card.body) && card.where ? ':' : ''}</div>` : ''}
      ${card.cmd ? `<pre class="cmd">${esc(card.cmd)}</pre>` : ''}
      ${card.note ? `<div class="why note">${esc(card.note)}</div>` : ''}
      ${card.details ? `<details class="plan"><summary>${esc(card.details.label)}</summary><pre>${esc(card.details.text)}</pre></details>` : ''}
      ${card.screen ? `<pre class="cmd scr">${esc(card.screen)}</pre>` : ''}
      ${buttons.length ? `<div class="opts${short ? ' row' : ''}">${buttons.map(btn).join('')}</div>` : ''}
      ${free.map(field).join('')}
      ${!opts.length && !card.loading ? '<div class="opts row"><button class="bo p" data-term>Open terminal</button></div>' : ''}`;
    el.dataset.kind = card.kind;
    el.hidden = false;
    $('#chat').classList.add('blk');
    for (const ta of el.querySelectorAll('textarea')) {
      const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; };
      ta.addEventListener('input', () => { drafts.set(t + '|' + ta.dataset.opt, ta.value); grow(); });
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer:fine)').matches) { e.preventDefault(); ta.form.requestSubmit(); }
      });
      grow();
      if (keepFocus && ta.dataset.opt === keepFocus) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
    }
    document.documentElement.style.setProperty('--dockh', el.offsetHeight + 'px');
  }

  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-term]')) { AM.select({ mode: 'term' }); return; }
    const b = e.target.closest('button.bo[data-opt]');
    if (b && !sending) pick(b.dataset.opt);
  });
  el.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target.closest('form.bf');
    if (!f || sending) return;
    const text = f.querySelector('textarea').value.trim();
    if (!text) { f.querySelector('textarea').focus(); return; }
    pick(f.dataset.opt, text);
  });

  async function pick(option, text) {
    const t = shown && shown.t;
    if (!t) return;
    sending = option;
    redraw();
    try {
      const r = await fetch('/api/blocked/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ t, option, text }) });
      const out = await r.json().catch(() => ({}));
      if (r.status === 409) {
        AM.ui.toast(out.reason === 'gone' ? 'Already answered.' : `${out.error || 'It changed.'} Showing what it asks now.`);
        cards.delete(t);
        await fetchCard(t);
      } else if (!r.ok) {
        AM.ui.toast(out.error || out.message || 'Could not answer.');
      } else {
        answered = t;
        if (text) drafts.delete(t + '|' + option);
      }
    } catch { AM.ui.toast('Could not answer.'); }
    sending = null;
    redraw();
  }
  function redraw() {
    if (!shown) return;
    const card = cards.get(shown.t);
    if (card) draw(shown.t, card);
  }

  // Keys (keys.js): a digit picks the option with that number, Enter the highlighted one. Only a key the user
  // pressed counts (the actions are `trusted`), only while the card is on screen and the focus is in no field
  // (the registry's rule for keys that type), and never within a moment of the card coming up or changing: a key
  // already on its way down was meant for something else. The server reads the screen again before any key goes.
  const options = () => (shown && !el.hidden && !sending && Date.now() - drawnAt > 400 && (cards.get(shown.t) || {}).options) || [];
  AM.keys.handle('blocked.pick', {
    when: () => !el.hidden,
    run(e) {
      const o = options().find((x) => String(x.n) === e.key);
      if (!o) return false;
      if (!o.free) return void pick(o.id);
      const ta = [...el.querySelectorAll('form.bf textarea')].find((x) => x.dataset.opt === o.id);
      if (ta) ta.focus(); // this one takes words: the field, not an answer
    },
  });
  AM.keys.handle('blocked.primary', {
    when: () => !el.hidden,
    run() {
      const o = options().find((x) => x.primary && !x.free);
      if (!o) return false;
      pick(o.id);
    },
  });

  new ResizeObserver(() => { if (!el.hidden) document.documentElement.style.setProperty('--dockh', el.offsetHeight + 'px'); }).observe(el);
  render();
}
