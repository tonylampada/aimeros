// Automatic pushes and presence (docs/notifications.md, "Automatic pushes"): the rule engine (lib/autopush.js)
// fed from the terminal list and the runner, sending through ctx.notify (lib/routes/notify.js).
const autopush = require('../autopush');
const presenceOf = require('../presence');
const push = require('../push');
const { resolve, Transcript } = require('../transcript');

// The agent's last reply, as plain text: the start of the push's body.
function lastReply(t) {
  const map = resolve(t);
  if (!map.path) return '';
  let tr;
  // A transcript that went away since it was found is no reply, not an error.
  try { tr = new Transcript(map.path, map.kind); tr.poll(); } catch { return ''; }
  for (let i = tr.items.length - 1; i >= 0; i--) {
    const it = tr.items[i];
    if (it.role === 'user') return '';
    if (it.role === 'assistant' && it.text && it.text.trim()) return it.text.replace(/[*_`#>]+/g, '');
  }
  return '';
}

module.exports = (ctx) => {
  const presence = ctx.presence || (ctx.presence = presenceOf.create());
  const settings = () => ctx.store.state.settings;
  const spaceById = (id) => ctx.model.state().spaces.find((s) => s.id === id) || null;

  const engine = autopush.create({
    looking: () => presence.looking(),
    rules: () => push.global(settings()),
    muted: ({ terminal, space }) => !push.of(settings(), spaceById(space || (terminal && ctx.model.spaceOf(terminal)))).on,
    reply: (address) => { const t = ctx.terminals().find((x) => x.address === address); return t ? lastReply(t) : ''; },
    send: ({ terminal, space, body, title }) => ctx.notify({ terminal: terminal || undefined, space: space || undefined, body, title }),
  });
  ctx.autopush = engine;

  setInterval(() => { try { engine.observe(ctx.terminals()); } catch (e) { console.error('autopush', e.message); } }, 1000).unref();
  // The runner comes from schedules.js, loaded after this file.
  queueMicrotask(() => ctx.runner && ctx.runner.on('notify', (run) => engine.scheduleEnded(run)));

  // The start of a conversation's last reply: the notice shown with a sound (features/notices.js) reads it.
  // Every open page asks at the same moment, and reading a long transcript is not free: one read serves them all.
  const replies = new Map(); // address → {at, text}
  ctx.route('GET', '/api/reply', ({ url }) => {
    const t = ctx.terminals().find((x) => x.address === url.searchParams.get('t'));
    if (!t) throw Object.assign(new Error('no such terminal'), { status: 404 });
    let r = replies.get(t.address);
    if (!r || Date.now() - r.at > 5000) {
      for (const [a, x] of replies) if (Date.now() - x.at > 5000) replies.delete(a);
      r = { at: Date.now(), text: autopush.clip(lastReply(t), 160) };
      replies.set(t.address, r);
    }
    return { text: r.text };
  });
  ctx.route('GET', '/api/presence', () => ({ looking: presence.looking(), pages: presence.list() }));
};
