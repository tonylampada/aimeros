#!/usr/bin/env node
// A stand-in for an agent's permission menu, for the blocked card's tests: drawn the way Claude Code draws one,
// driven by the same keys (up, down, enter; tab on "No" opens a field). It prints what was picked.
// The key "x" swaps to another question, so a test can make a card stale; ctrl+r asks the first one again.
// A test runs it as the terminal's own program (boot's `argv`), not from a shell: a shell is the user's, its
// startup takes what their .bashrc takes, and a command typed while this still runs is read by this.
const MENUS = [
  { prompt: 'Do you want to proceed?', head: [' Bash command', '', ' npm test --silent'], rows: ['Yes', "Yes, and don't ask again for npm test", 'No'], hint: 'tab to amend · esc to cancel' },
  { prompt: 'Do you want to make this edit to notes.md?', head: [' Edit file', ' notes.md'], rows: ['Yes', 'No'], hint: 'tab to amend · esc to cancel' },
];
let menu = 0, sel = 0, field = null, done = null;
const out = (s) => process.stdout.write(s);
function draw() {
  out('\x1b[2J\x1b[H');
  out('fake agent\r\n\r\n');
  if (done) { out(done + '\r\n\r\n> '); return; }
  const m = MENUS[menu];
  out('─'.repeat(40) + '\r\n');
  for (const l of m.head) out(l + '\r\n');
  out('\r\n ' + m.prompt + '\r\n');
  m.rows.forEach((r, i) => {
    const label = field != null && i === sel ? 'No, and tell Claude what to do differently' + (field ? ': ' + field : '') : r;
    out(` ${i === sel ? '❯' : ' '} ${i + 1}. ${label}\r\n`);
  });
  out('\r\n ' + (field != null ? 'enter to send · esc to cancel' : m.hint) + '\r\n');
}
process.stdin.setRawMode(true);
process.stdin.on('data', (b) => {
  let s = b.toString('utf8').replace(/\x1b\[20[01]~/g, '');
  if (s.includes('\x03')) process.exit(0);
  if (s.includes('\x12')) { menu = 0; sel = 0; field = null; done = null; return draw(); }
  if (done) return;
  const m = MENUS[menu];
  if (field != null) {
    for (const ch of s) {
      if (ch === '\r' || ch === '\n') { done = `told: ${field}`; break; }
      if (ch === '\x7f') field = field.slice(0, -1);
      else if (ch >= ' ') field += ch;
    }
    return draw();
  }
  while (s) {
    if (s.startsWith('\x1b[A')) { sel = Math.max(0, sel - 1); s = s.slice(3); }
    else if (s.startsWith('\x1b[B')) { sel = Math.min(m.rows.length - 1, sel + 1); s = s.slice(3); }
    else if (s[0] === '\r' || s[0] === '\n') { done = `picked: ${sel + 1}. ${m.rows[sel]}`; break; }
    else if (s[0] === '\t') { if (/^No/.test(m.rows[sel])) field = ''; s = s.slice(1); }
    else if (s[0] === 'x') { menu = (menu + 1) % MENUS.length; sel = 0; s = s.slice(1); }
    else if (s[0] === '\x03') process.exit(0);
    else s = s.slice(1);
  }
  draw();
});
draw();
