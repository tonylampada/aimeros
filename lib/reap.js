// Which tabs have died on their own (docs/internals.md, "Tabs that end on their own"). Pure: the caller reads,
// this decides, the caller closes through the same path as POST /api/tab/close.
//
// deadTabs({doc, list, seen, missing, runTabs, now, grace}) → [{space, tab}]
//   doc      herdr's doc
//   list     `terminal.list {all: true}`: live and finished. Null when the list failed: then nothing is dead.
//   seen     Set of addresses that were ever in a list. A terminal that was there and is no longer was removed.
//   missing  Map address → when it was first found missing from the list, kept by the caller across calls.
//   runTabs  Set of tab ids a schedule run opened: the runner keeps a failed run's tab for its output and closes
//            a passing one itself, so these are never closed here.
//   grace    ms a terminal never seen in any list may stay missing before it counts as gone: a tab can reach
//            the doc before the list that shows its terminal.
// A tab is dead when it holds at least one terminal and every one is finished or gone. A tab with no terminal
// at all (only mods, such as a markdown viewer) is never dead. A finished terminal labelled `aimeros.run` keeps
// its tab, and so does one on another machine (`machine/t7`), which this list does not cover.
function terminalsOf(node) {
  if (!node) return [];
  const own = node.content && node.content.terminal ? [node.content.terminal] : [];
  return own.concat(...(node.children || []).map(terminalsOf));
}

function deadTabs({ doc, list, seen = new Set(), missing = new Map(), runTabs = new Set(), now = Date.now(), grace = 60000 }) {
  // A failed or empty list says nothing about the terminals: a core that is down or starting over lists none.
  if (!Array.isArray(list) || !list.length || !doc || !Array.isArray(doc.spaces)) return [];
  const by = new Map(list.map((t) => [t.address, t]));
  for (const a of [...missing.keys()]) if (by.has(a)) missing.delete(a);
  const dead = (a) => {
    if (typeof a !== 'string' || a.includes('/')) return false;
    const t = by.get(a);
    if (t) return t.state === 'finished' && !(t.labels || {})['aimeros.run'];
    if (seen.has(a)) return true;
    if (!missing.has(a)) missing.set(a, now);
    return now - missing.get(a) >= grace;
  };
  const out = [];
  for (const sp of doc.spaces) {
    for (const tab of sp.tabs || []) {
      if (!tab || runTabs.has(tab.id)) continue;
      const ts = terminalsOf(tab.root);
      // Every terminal is looked at (no short cut), so each missing one starts its grace now.
      if (ts.length && ts.map(dead).every(Boolean)) out.push({ space: sp.id, tab: tab.id });
    }
  }
  return out;
}

module.exports = { deadTabs, terminalsOf };
