// Workers (docs/notifications.md, "Workers"): a conversation an agent started (`hc run` from its own terminal)
// is that agent's business while the agent is there to hear about it, so the user is not told: no push
// (lib/autopush.js), no unseen mark (lib/unseen.js), no sound or notice (`convs[].worker` in the state,
// features/sounds.js). This is the one place that says which conversations those are.
//
// workers(terminals) takes `terminal.list` → the Set of addresses whose `parent` is a live terminal: in the
// list and not `finished`. A parent that is gone leaves an orphan, a normal conversation again: nobody else
// would hear about it.
function workers(terminals) {
  const live = new Set();
  for (const t of terminals || []) if (t && t.address && t.state !== 'finished') live.add(t.address);
  const out = new Set();
  for (const t of terminals || []) if (t && t.address && t.parent && live.has(t.parent)) out.add(t.address);
  return out;
}

module.exports = { workers };
