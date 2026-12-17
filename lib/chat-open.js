// What a socket gets when it starts watching a chat: the whole chat, or, for a page that already holds a copy,
// only what changed since. Pure: server.js gives it the transcript and what the page's `watch` said.
const WHOLE = 400; // items in a whole chat: the newest ones

// tr: the Transcript, or null when the terminal has none. file: its path, or null.
// held: {path, rev, boot} as the page's watch said it, or null.
// → {rev, items} for the whole chat, {since, rev, items} for the items past the page's rev (added or changed).
function opening(tr, file, boot, held) {
  const rev = tr ? tr.rev : 0;
  // The page's rev counts only on the same file read by the same server run (revs start again with the server)
  // and past the last time the file was read again from its start (items the page holds may be gone from it).
  const same = tr && held && held.boot === boot && held.path === file
    && Number.isInteger(held.rev) && held.rev >= (tr.floor || 0) && held.rev <= rev;
  if (same) {
    const items = tr.items.filter((i) => i.rev > held.rev);
    if (items.length <= WHOLE) return { since: held.rev, rev, items };
  }
  return { rev, items: tr ? tr.items.slice(-WHOLE) : [] };
}

module.exports = { opening, WHOLE };
