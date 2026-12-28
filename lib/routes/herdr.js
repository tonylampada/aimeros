// Herdr writes: spaces, tabs and conversation titles (docs/internals.md, "herdr" and "Routes").
// The doc is only ever written through herdr.mutate, and every edit looks its space and tab up again
// inside it, because mutate re-reads and runs the edit again on a conflict.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { firstTerminal } = require('../model');
const { deadTabs, terminalsOf } = require('../reap');

const RUN = { shell: [], claude: ['claude'], codex: ['codex'], agy: ['agy'] };
// The agents this machine can start, for "Start with" in New space: each is a program of that name on this
// server's PATH or in a folder agents are commonly installed into. AIMEROS_AGENTS_PATH names the folders instead.
const AGENTS = [['claude', 'Claude Code'], ['codex', 'Codex'], ['agy', 'Antigravity']];
function installedAgents(env = process.env) {
  const dirs = env.AIMEROS_AGENTS_PATH != null ? env.AIMEROS_AGENTS_PATH.split(path.delimiter)
    : [...String(env.PATH || '').split(path.delimiter), path.join(os.homedir(), '.local/bin'), '/usr/local/bin', '/opt/homebrew/bin'];
  const runs = (file) => { try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; } };
  return AGENTS.filter(([run]) => dirs.some((d) => d && runs(path.join(d, run)))).map(([run, name]) => ({ run, name }));
}
const fail = (status, message) => Object.assign(new Error(message), { status });

// A name as herdr keeps it: one line, trimmed, at most 80 characters.
function clean(v, what, { empty = false } = {}) {
  if (typeof v !== 'string' && !(empty && v == null)) throw fail(400, `${what} is text`);
  const s = (v || '').replace(/\s+/g, ' ').trim();
  if (!s && !empty) throw fail(400, `need ${what}`);
  if ([...s].length > 80) throw fail(400, `${what} is at most 80 characters`);
  return s;
}

// `ids` must name exactly what is there: a list that changed under the user is not reordered by guess.
function reorder(list, ids, what) {
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) throw fail(400, 'ids is a list of ids');
  const by = new Map(list.map((x) => [x.id, x]));
  if (ids.length !== list.length || new Set(ids).size !== ids.length || ids.some((id) => !by.has(id))) {
    throw fail(409, `the ${what} changed: reload and try again`);
  }
  return ids.map((id) => by.get(id));
}

const spaceIn = (doc, id) => {
  const sp = doc.spaces.find((s) => s.id === id);
  if (!sp) throw fail(404, 'no such space');
  return sp;
};
const tabIn = (sp, id) => {
  const tab = (sp.tabs || []).find((t) => t.id === id);
  if (!tab || typeof id !== 'string') throw fail(404, 'no such tab');
  return tab;
};

module.exports = (ctx) => {
  const { hc, herdr } = ctx;
  const by = (body) => ({ by: typeof body.terminal === 'string' && body.terminal ? body.terminal : 'user' });
  const label = (terminal, labels) => hc.call('terminal.label', { terminal, labels });
  // A finished or missing terminal is as dead as we wanted it.
  const kill = (terminal) => hc.call('terminal.kill', { terminal }).catch(() => {});

  // `hc ls` and today's UI name a terminal by its `where` label, so it follows the space's name and the tab's position.
  // Only the labels that are wrong are written.
  async function relabel(sp) {
    const known = new Map(ctx.terminals().map((t) => [t.address, (t.labels || {}).where]));
    const jobs = [];
    (sp.tabs || []).forEach((tab, i) => {
      const where = `${sp.name} / ${i + 1}`;
      for (const a of terminalsOf(tab.root)) if (known.get(a) !== where) jobs.push(label(a, { where }).catch(() => {}));
    });
    await Promise.all(jobs);
  }

  // The terminal has to exist before the tab that shows it, so it is started first and labelled with the tab's id.
  // `cwd`: a folder other than the space's (a fork starts where its original runs).
  async function startTab(sp, n, argv, { name = '', labels = {}, cwd = sp.folder } = {}) {
    const tab = herdr.newTab('');
    tab.name = name;
    let t;
    try {
      t = await hc.call('terminal.run', {
        argv, keep: !labels['aimeros.run'], no_parent: true, ...(cwd ? { cwd } : {}),
        labels: { ...labels, 'herdr.space': sp.id, 'herdr.tab': tab.id, where: `${sp.name} / ${n}` },
      });
    } catch (e) {
      if (e.data && e.data.kind === 'spawn_failed') throw fail(409, `could not start ${argv[0] || 'a shell'} in ${cwd || 'the core\'s folder'}`);
      throw e;
    }
    tab.root.children[0].content.terminal = t.address;
    return { tab, terminal: t.address };
  }
  // A write that fails must not leave a terminal running that no tab shows.
  async function commit(terminal, edit) {
    try { return await herdr.mutate(edit); } catch (e) { await kill(terminal); throw e; }
  }

  async function renameTab(spaceId, tabId, name) {
    const tab = await herdr.mutate((doc) => {
      const found = tabIn(spaceIn(doc, spaceId), tabId);
      found.name = name;
      return found;
    });
    // The label outranks the tab's name as the title, so one left behind would hide the rename.
    const t = firstTerminal(tab.root);
    if (t) await label(t, { 'aimeros.title': '' }).catch(() => {});
  }

  ctx.route('POST', '/api/space/rename', async ({ body }) => {
    const name = clean(body.name, 'name');
    const { id } = ctx.spaceFor(body);
    const sp = await herdr.mutate((doc) => Object.assign(spaceIn(doc, id), { name }));
    await relabel(sp);
    await ctx.refresh();
    ctx.act('space.rename', id, { ...by(body), name });
    return { ok: true };
  });

  ctx.route('POST', '/api/space/order', async ({ body }) => {
    await herdr.mutate((doc) => { doc.spaces = reorder(doc.spaces, body.ids, 'spaces'); });
    await ctx.refresh();
    ctx.act('space.order', null, by(body));
    return { ok: true };
  });

  ctx.route('GET', '/api/agents', () => ({ agents: installedAgents() }));

  // `run` is what the space's first tab starts, as in tab/new: a shell when it is not given. What is refused
  // is said in a sentence the New space form shows as it is.
  ctx.route('POST', '/api/space/new', async ({ body }) => {
    if (typeof body.name !== 'string' || !body.name.trim()) throw fail(400, 'Give the space a name.');
    const name = clean(body.name, 'name');
    const argv = RUN[body.run == null ? 'shell' : body.run];
    if (!Array.isArray(argv)) throw fail(400, 'run is shell, claude, codex or agy');
    const typed = typeof body.folder === 'string' ? body.folder.trim() : '';
    if (!typed) throw fail(400, 'A space needs a folder.');
    const folder = typed === '~' || typed.startsWith('~/') ? path.join(os.homedir(), typed.slice(1)) : typed;
    if (!path.isAbsolute(folder)) throw fail(400, 'Write the folder from its start, like /home/you/project or ~/project.');
    let found = null;
    try { found = fs.statSync(folder); } catch {}
    if (!found) throw fail(400, `There is no folder ${typed} on this computer.`);
    if (!found.isDirectory()) throw fail(400, `${typed} is a file, not a folder.`);
    const sp = { id: `sp${crypto.randomBytes(16).toString('hex')}`, name, folder: path.resolve(folder), tabs: [] };
    const { tab, terminal } = await startTab(sp, 1, argv);
    sp.tabs.push(tab);
    await commit(terminal, (doc) => { doc.spaces.push(sp); });
    await ctx.refresh();
    ctx.act('space.new', sp.id, { ...by(body), tab: tab.id, terminal });
    return { id: sp.id, tab: tab.id, terminal };
  });

  // A new tab at the end of a space, its terminal running argv in the space's folder.
  async function openTab(id, argv, opts) {
    const now = spaceIn(herdr.doc, id);
    const n = (now.tabs || []).length + 1;
    const { tab, terminal } = await startTab(now, n, argv, opts);
    const sp = await commit(terminal, (doc) => {
      const found = spaceIn(doc, id);
      found.tabs = (found.tabs || []).concat(tab);
      return found;
    });
    // The position and the name were read before the write: put the labels right when either moved in between.
    if (sp.tabs.length !== n || sp.name !== now.name) await relabel(sp);
    await ctx.refresh();
    return { tab: tab.id, terminal };
  }

  // Ends a tab's terminals and drops the tab. As in herdr, closing a space's last tab closes the space,
  // unless `keepSpace`: then the last tab stays and this resolves to {closed: false}.
  async function closeTab(id, tabId, { keepSpace = false } = {}) {
    // Checked before anything dies.
    const tab = tabIn(spaceIn(herdr.doc, id), tabId);
    if (keepSpace && spaceIn(herdr.doc, id).tabs.length < 2) return { closed: false, space_closed: false };
    await Promise.all(terminalsOf(tab.root).map(kill));
    let closed = false;
    const sp = await herdr.mutate((doc) => {
      closed = false;
      const found = spaceIn(doc, id);
      if (!(found.tabs || []).some((t) => t.id === tabId)) return found; // someone else removed it meanwhile
      found.tabs = found.tabs.filter((t) => t.id !== tabId);
      if (!found.tabs.length) { doc.spaces = doc.spaces.filter((s) => s.id !== id); closed = true; }
      return found;
    });
    if (closed) ctx.store.apply({ op: 'space.drop', space: id });
    else await relabel(sp);
    await ctx.refresh();
    return { closed: true, space_closed: closed };
  }
  // A tab whose terminals have all ended on their own (an `exit` typed in it, an agent that quit, `hc kill` from
  // elsewhere) closes as tab/close would, and takes the space with it when it was the last, as in herdr.
  // lib/reap.js decides; it is asked on every terminal refresh and so also at start, for what ended meanwhile.
  // Its list includes finished terminals, and a list that fails is no answer, never "all gone".
  const seen = new Set();
  const missing = new Map();
  let reaping = false;
  async function reap() {
    if (reaping) return [];
    reaping = true;
    try {
      await herdr.ready;
      let list;
      try { list = (await hc.call('terminal.list', { all: true })).terminals; } catch { return []; }
      const runTabs = new Set();
      for (const rs of Object.values(ctx.store.state.runs || {})) for (const r of rs || []) if (r.tab) runTabs.add(r.tab);
      const done = deadTabs({ doc: herdr.doc, list, seen, missing, runTabs });
      for (const t of list || []) seen.add(t.address);
      for (const { space, tab } of done) {
        const r = await closeTab(space, tab).catch(() => null);
        if (r) {
          console.log('reap: closed tab', tab, 'in', space, r.space_closed ? '(and the space)' : '');
          ctx.act('tab.close', space, { by: 'exit', tab, space_closed: r.space_closed });
        }
      }
      return done;
    } finally { reaping = false; }
  }
  ctx.tabs = { open: openTab, close: closeTab, reap };

  ctx.route('POST', '/api/tab/new', async ({ body }) => {
    const argv = RUN[body.run == null ? 'shell' : body.run];
    if (!Array.isArray(argv)) throw fail(400, 'run is shell, claude, codex or agy');
    const { id } = ctx.spaceFor(body);
    const made = await openTab(id, argv);
    ctx.act('tab.new', id, { ...by(body), ...made });
    return made;
  });

  ctx.route('POST', '/api/tab/rename', async ({ body }) => {
    const name = clean(body.name, 'name', { empty: true });
    const { id } = ctx.spaceFor(body);
    await renameTab(id, body.tab, name);
    await ctx.refresh();
    ctx.act('tab.rename', id, { ...by(body), tab: body.tab, name });
    return { ok: true };
  });

  ctx.route('POST', '/api/tab/order', async ({ body }) => {
    const { id } = ctx.spaceFor(body);
    const sp = await herdr.mutate((doc) => {
      const found = spaceIn(doc, id);
      found.tabs = reorder(found.tabs || [], body.ids, 'tabs');
      return found;
    });
    await relabel(sp);
    await ctx.refresh();
    ctx.act('tab.order', id, by(body));
    return { ok: true };
  });

  ctx.route('POST', '/api/tab/close', async ({ body }) => {
    const { id } = ctx.spaceFor(body);
    const { space_closed: closed } = await closeTab(id, body.tab);
    ctx.act('tab.close', id, { ...by(body), tab: body.tab, space_closed: closed });
    return { ok: true, space_closed: closed };
  });

  ctx.route('POST', '/api/conv/rename', async ({ body }) => {
    const terminal = body.terminal;
    if (!terminal || typeof terminal !== 'string') throw fail(400, 'need terminal');
    const title = clean(body.title, 'title', { empty: true });
    // A tab's own terminal is renamed as the tab, so herdr's tab strip shows the same name.
    let home = null;
    for (const sp of herdr.doc.spaces) {
      const tab = (sp.tabs || []).find((t) => firstTerminal(t.root) === terminal);
      if (tab) { home = { space: sp.id, tab: tab.id }; break; }
    }
    if (home) await renameTab(home.space, home.tab, title);
    else {
      try { await label(terminal, { 'aimeros.title': title }); } catch (e) {
        if (e.data && e.data.kind === 'not_found') throw fail(404, 'no such terminal');
        throw e;
      }
    }
    await ctx.refresh();
    ctx.act('conv.rename', home ? home.space : ctx.model.spaceOf(terminal), { terminal, title, ...(home ? { tab: home.tab } : {}) });
    return { ok: true };
  });
};
