// Usage limits (lib/usage.js): polled here, served at GET /api/usage, sent on /live as {type: "usage"}, and
// pushed once per window when one passes 90% (docs/notifications.md, "Automatic pushes").
const path = require('path');
const usageOf = require('../usage');
const push = require('../push');

const TICK = 60000;

module.exports = (ctx) => {
  // Under AIMEROS_TEST nothing of the user's is read: only a home the test names, and POST /api/test/usage.
  const test = !!process.env.AIMEROS_TEST;
  const homes = test
    ? { codexHome: process.env.AIMEROS_CODEX_HOME || null, claudeHome: process.env.AIMEROS_CLAUDE_HOME || null }
    : usageOf.homes();
  const rules = () => push.global(ctx.store.state.settings);
  const usage = usageOf.create({
    ...homes,
    file: path.join(ctx.STATE, 'usage.json'),
    // The account's limit, not a conversation's news: it goes out even while a page is in front.
    enabled: () => { const r = rules(); return r.on && r.usage; },
    notify: (body) => ctx.notify({ title: 'Usage limit', body, url: '/' }),
    changed: (u) => ctx.broadcast({ type: 'usage', usage: u }),
  });
  ctx.usage = usage;

  const poll = (opts) => usage.poll(opts).catch((e) => { console.error('usage', e.message); return usage.get(); });
  setTimeout(poll, 1500).unref();
  setInterval(poll, TICK).unref();

  // `?fresh=1` is the menu opening: Claude is asked again when the last answer is a minute old or more.
  ctx.route('GET', '/api/usage', async ({ url }) => ({ usage: await poll({ fresh: url.searchParams.has('fresh') }) }));
  if (test) ctx.route('POST', '/api/test/usage', ({ body }) => ({ usage: usage.set(body.usage) }));
};
