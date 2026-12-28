// Fork a conversation: a new tab in the same space, in the same folder, where the same agent starts on a copy
// of the conversation so far (docs/internals.md, "Fork"). lib/fork.js says what to run; the tab is opened as
// tab/new opens one (lib/routes/herdr.js).
const { plan, forkName, startFolder } = require('../fork');
const { codexSessionMeta } = require('../transcript');

const fail = (status, message) => Object.assign(new Error(message), { status });

module.exports = (ctx) => {
  // What forking `terminal` would take: {t, space, conv, map, plan}. `plan` is lib/fork.js's answer, refused too
  // for a conversation that is in no space, since a tab has to go somewhere.
  function look(terminal) {
    if (!terminal || typeof terminal !== 'string') throw fail(400, 'need terminal');
    const t = ctx.terminals().find((x) => x.address === terminal || x.name === terminal);
    if (!t) throw fail(404, 'no such terminal');
    const chat = ctx.chatOf(t.address);
    const map = chat.map || {};
    const argv = (t.foreground && t.foreground.argv) || t.argv || [];
    let p = plan({ kind: map.kind, path: map.path, session: map.kind === 'codex' && map.path ? codexSessionMeta(map.path) : null, meta: chat.tr ? chat.tr.meta : {}, argv });
    const id = ctx.model.spaceOf(t.address);
    const state = ctx.model.state();
    const space = id && state.spaces.find((s) => s.id === id);
    if (p.ok && !space) p = { ok: false, reason: 'This conversation is in no space.' };
    const conv = space ? space.convs.find((c) => c.address === t.address) : null;
    return { t, space, conv, map, chat, plan: p };
  }

  ctx.route('GET', '/api/conv/fork', ({ url }) => {
    const { plan: p } = look(url.searchParams.get('terminal'));
    return p.ok ? { ok: true } : { ok: false, reason: p.reason, ...(p.hide ? { hide: true } : {}) };
  });

  // `terminal` is the conversation to fork; `by` the terminal that asked, when an agent did (the CLI).
  ctx.route('POST', '/api/conv/fork', async ({ body }) => {
    const { t, space, conv, map, chat, plan: p } = look(body.terminal);
    if (!p.ok) throw fail(409, p.reason);
    // The original's name, when it has one somebody gave it (a title label, its tab's name, its terminal's), else
    // the transcript's own title. A window title is the agent's to set: with none of those the fork's tab has no
    // name and shows its own window title, as any new tab does.
    const tab = conv && conv.tab ? space.tabs.find((x) => x.id === conv.tab) : null;
    const name = forkName((t.labels && t.labels['aimeros.title']) || (tab && tab.name) || t.name || (chat.meta && chat.meta.title), map.kind);
    const cwd = startFolder(map.kind, map.path, [(t.foreground && t.foreground.cwd) || t.cwd, space.folder]);
    const made = await ctx.tabs.open(space.id, p.argv, { name, ...(cwd ? { cwd } : {}) });
    const by = typeof body.by === 'string' && body.by ? body.by : 'user';
    ctx.act('conv.fork', space.id, { by, from: t.address, ...made });
    return { ...made, space: space.id, from: t.address, name };
  });
};
