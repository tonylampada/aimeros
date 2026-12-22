// A drawing's file, as text and as shapes (docs/internals.md, "Diagrams"). No DOM and no Excalidraw in here,
// so the tests run it in node: what is read, what is written, and how a change on disk meets what is on the canvas.

const BG = '#ffffff';

// Reads a .excalidraw file. An empty file is an empty canvas; anything else that is not a scene throws, and
// the canvas does not open, so nothing is written over a file it could not read.
export function parseScene(text) {
  if (!String(text || '').trim()) return { elements: [], files: {}, appState: { viewBackgroundColor: BG, gridSize: null }, source: '' };
  let d;
  try { d = JSON.parse(text); } catch { throw new Error('This file is not valid JSON.'); }
  if (!d || typeof d !== 'object' || !Array.isArray(d.elements)) throw new Error('Not an Excalidraw drawing: it has no list of elements.');
  const a = d.appState && typeof d.appState === 'object' ? d.appState : {};
  return {
    elements: d.elements.filter((e) => e && typeof e === 'object'),
    files: d.files && typeof d.files === 'object' && !Array.isArray(d.files) ? d.files : {},
    appState: { viewBackgroundColor: typeof a.viewBackgroundColor === 'string' && a.viewBackgroundColor ? a.viewBackgroundColor : BG, gridSize: Number(a.gridSize) > 0 ? Number(a.gridSize) : null },
    source: typeof d.source === 'string' ? d.source : '',
  };
}

// What goes to disk: Excalidraw's own file format, so excalidraw.com, the VS Code extension and an agent all read
// it. Deleted shapes are left out, and so is everything that is one viewer's own (scroll, zoom, selection). Only
// the images a shape still shows are kept in `files`.
export function sceneText(elements, appState, files, source) {
  const live = (elements || []).filter((e) => e && !e.isDeleted);
  const used = {};
  for (const e of live) if (e.type === 'image' && e.fileId && files && files[e.fileId]) used[e.fileId] = files[e.fileId];
  return JSON.stringify({
    type: 'excalidraw',
    version: 2,
    source: source || 'aimeros',
    elements: live,
    appState: { gridSize: (appState && appState.gridSize) || null, viewBackgroundColor: (appState && appState.viewBackgroundColor) || BG },
    files: used,
  }, null, 2) + '\n';
}

export const emptyScene = () => sceneText([], null, null);

// Has a hand changed the scene? Excalidraw raises an element's `version` on every real change, so ids and
// versions, with the two things of the canvas that are saved, are the whole answer. Scrolling, zooming and
// selecting change none of it.
export function sceneKey(elements, appState) {
  let k = `${(appState && appState.viewBackgroundColor) || BG}|${(appState && appState.gridSize) || ''}`;
  for (const e of elements || []) k += `,${e.id}:${e.version}${e.isDeleted ? 'x' : ''}`;
  return k;
}

// The disk's shapes as they were read, by id: `raw` is the file's own elements, `restored` the same ones after
// Excalidraw filled in what was missing. A shape the file gave no id has '' here: it cannot be followed.
export function baseOf(raw, restored) {
  const byId = new Map();
  for (const e of raw || []) if (e && typeof e.id === 'string') byId.set(e.id, JSON.stringify(e));
  return new Map((restored || []).map((e) => [e.id, byId.get(e.id) || '']));
}

// The file changed on disk while the canvas is open. Shape by shape:
//   mine    the canvas, deleted shapes included (a delete is a shape with isDeleted and a higher version)
//   theirs  the disk now, restored; theirsBase = baseOf(its raw elements, theirs)
//   base    baseOf() of the disk as the canvas last had it
//   synced  id -> the version the canvas had when that shape was last the same as the disk's
// A shape no hand here touched since then follows the disk: changed, or gone. One changed here stays as it is
// here, also when the disk changed it too: the user's hand is the one that is live. A shape only one side has
// is that side's new one. With nothing changed here the result is the disk, whatever versions it carries (an
// agent that rewrites the file gives every shape version 1).
// → { elements, synced (for the result), dirty (the result is not what the disk has) }
export function mergeScene(mine, theirs, theirsBase, base, synced) {
  const mineById = new Map((mine || []).map((e) => [e.id, e]));
  const changedHere = (m) => synced.get(m.id) !== m.version;
  const out = [], next = new Map();
  let dirty = false;
  const there = new Set();
  for (const t of theirs || []) {
    there.add(t.id);
    const m = mineById.get(t.id);
    if (m && changedHere(m)) { out.push(m); dirty = true; continue; }
    const same = m && base.has(t.id) && base.get(t.id) !== '' && base.get(t.id) === theirsBase.get(t.id);
    const keep = same ? m : t; // the same shape: keep the canvas's own object, and what is selected stays so
    out.push(keep);
    next.set(keep.id, keep.version);
  }
  for (const m of mine || []) {
    if (there.has(m.id)) continue;
    if (base.has(m.id) && !changedHere(m)) continue; // they deleted it, and no hand here touched it since
    out.push(m);
    if (!m.isDeleted) dirty = true; // drawn here, or changed here after they deleted it
  }
  return { elements: out, synced: next, dirty };
}
