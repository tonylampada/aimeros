// herdr doc + terminals + aimeros's store → the one state the UI renders (docs/internals.md, "The state").
const { paneKinds } = require('./pane-files');
const path = require('path');
const { agentKind, windowTitle } = require('./transcript');
const { spaceVoice } = require('./voice');
const { workers } = require('./worker');

const AGENT_NAMES = { 'claude-code': 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' };

// The first terminal block of a tab, depth-first. Mods and second terminals are not drawn.
function firstTerminal(node) {
  if (!node) return null;
  if (node.content && node.content.terminal) return node.content.terminal;
  for (const c of node.children || []) {
    const t = firstTerminal(c);
    if (t) return t;
  }
  return null;
}

// A terminal's space: its own herdr.space label, else its nearest ancestor's. Null when the doc has no such space.
// A tab's terminal is in the space that holds the tab whatever its label says, so the tab strip and the tree agree.
function resolver({ doc, terminals }) {
  const by = new Map(terminals.map((t) => [t.address, t]));
  const known = new Set((doc.spaces || []).map((s) => s.id));
  const tabbed = new Map();
  for (const sp of doc.spaces || []) for (const tab of sp.tabs || []) { const a = firstTerminal(tab.root); if (a && !tabbed.has(a)) tabbed.set(a, sp.id); }
  return (address) => {
    const seen = new Set();
    for (let t = by.get(address); t && !seen.has(t.address); t = by.get(t.parent)) {
      seen.add(t.address);
      const id = tabbed.get(t.address) || (t.labels && t.labels['herdr.space']);
      if (id) return known.has(id) ? id : null;
    }
    return null;
  };
}
const spaceOf = (address, { doc, terminals }) => resolver({ doc, terminals })(address);

function build({ doc, terminals, state, says = [], unseen = {} }) {
  const by = new Map(terminals.map((t) => [t.address, t]));
  const where = resolver({ doc, terminals });
  const home = new Map(terminals.map((t) => [t.address, where(t.address)]));
  const hired = workers(terminals);
  const kids = new Map();
  for (const t of terminals) {
    if (!t.parent || !by.has(t.parent)) continue;
    if (!kids.has(t.parent)) kids.set(t.parent, []);
    kids.get(t.parent).push(t);
  }
  const conv = (t, depth, tab) => {
    const fg = t.foreground || null;
    const kind = agentKind(t);
    const agent = AGENT_NAMES[kind] ? kind : null;
    const fgName = fg ? path.basename((fg.argv || [])[0] || '') || fg.name || null : null;
    const shown = windowTitle(t);
    const title = (t.labels && t.labels['aimeros.title'])
      || (tab && tab.name)
      || t.name
      || (shown && !/^[\w.-]+@[\w.-]+:/.test(shown) ? shown : '')
      || AGENT_NAMES[agent]
      || fgName
      || t.address;
    return {
      address: t.address, tab: tab ? tab.id : null, parent: t.parent || null, depth, title, agent,
      state: t.state, status: (t.status && t.status.state) || null, status_ms: t.status_ms || null,
      says: says.filter((s) => s.to === t.address && !s.seen).length, cwd: (fg && fg.cwd) || t.cwd || null, fg: fgName,
      // lib/worker.js: started by an agent that is still there. It reports to that agent, not to the user: no sound,
      // no notice (features/sounds.js) and no unseen mark (lib/unseen.js).
      worker: hired.has(t.address),
      unseen: hired.has(t.address) ? null : unseen[t.address] || null,
    };
  };

  const placed = new Set();
  const spaces = (doc.spaces || []).map((sp) => {
    const mine = state.spaces[sp.id] || {};
    const convs = [];
    const walk = (t, depth, tab) => {
      if (placed.has(t.address) || home.get(t.address) !== sp.id) return;
      placed.add(t.address);
      convs.push(conv(t, depth, tab));
      for (const k of kids.get(t.address) || []) walk(k, depth + 1, null);
    };
    const tabs = (sp.tabs || []).map((tab) => ({ id: tab.id, name: tab.name || '', terminal: firstTerminal(tab.root) }));
    for (const tab of tabs) if (by.has(tab.terminal)) walk(by.get(tab.terminal), 0, tab);
    // In the space by label, but no tab shows it (a second block, a tab that was dropped): keep it reachable, after the tabs.
    const under = (t) => by.has(t.parent) && home.get(t.parent) === sp.id; // its parent will bring it
    for (const t of terminals) if (!under(t)) walk(t, 0, null);
    return {
      id: sp.id, name: sp.name || '', folder: sp.folder || '',
      theme: mine.theme || null, voice: spaceVoice(mine.voice), sounds: mine.sounds || null, push: mine.push || null,
      tabs, convs, panes: paneKinds(mine.panes || []), active: mine.active || null,
    };
  });
  const loose = terminals.filter((t) => !placed.has(t.address)).map((t) => conv(t, 0, null));
  return { theme: state.theme, spaces, loose };
}

// The live model: build() over whatever the server holds right now. `rev` goes up when the result changes.
// `extra` holds more keys for the state, each a function a feature sets (schedules: lib/routes/schedules.js).
function create({ herdr, store, terminals, says, unseen = () => ({}) }) {
  let rev = 0;
  let last = '';
  let cached = null;
  const extra = {};
  return {
    extra,
    state() {
      const built = build({ doc: herdr.doc, terminals: terminals(), state: store.state, says: says(), unseen: unseen() });
      for (const [k, fn] of Object.entries(extra)) built[k] = fn();
      const s = JSON.stringify(built);
      if (s !== last) { last = s; cached = { rev: ++rev, ...built }; }
      return cached;
    },
    spaceOf: (address) => spaceOf(address, { doc: herdr.doc, terminals: terminals() }),
  };
}

module.exports = { build, spaceOf, firstTerminal, create };
