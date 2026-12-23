#!/usr/bin/env node
// A stand-in for Antigravity CLI's menus, for the blocked card's tests: drawn the way agy 1.6.3 draws them and
// driven by the same keys. Three screens, "x" goes to the next and ctrl+r back to the first:
//   0 a command's permission (up, down, enter; tab on "No, cancel" turns the row into a field),
//   1 a question (enter on "Write-in..." opens "Your answer:"),
//   2 the folder trust question (no numbers).
// It prints what was picked or typed. A test runs it as the terminal's own program, under the name `agy`.
// ctrl+t leaves the menus for agy's idle prompt, where `/model <id>` and `/effort <level>` answer as agy does
// ("Model set to …", "Effort set to …", "Invalid …"); with --save-default they also save the choice as the
// default, `model` in ../agy/settings.json from the terminal's folder (boot()'s AIMEROS_AGY_HOME), as agy does in
// its own home. `agy models` prints a list and exits.
const RULE = '─'.repeat(60);
const SCREENS = [
  { kind: 'perm', head: ['Command', RULE, '', 'Requesting permission for:', '   npm test --silent', ''], prompt: 'Run this command?', rows: ['Yes, run command', "Yes, and always allow in this conversation for commands that start with 'npm test'", 'No, cancel'], hint: '↑/↓ Navigate · tab Amend · ctrl+g edit/expand command' },
  { kind: 'ask', head: ['Question', RULE, ''], prompt: 'Question 1/1: Which colour for the button?', rows: ['Red', 'Blue', 'Write-in...'], hint: '↑/↓ Navigate · enter Select · esc Skip' },
  { kind: 'trust', head: ['Accessing workspace:', '', '/home/dev/repos/devbot', ''], prompt: 'Do you trust the contents of this project?', rows: ['Yes, I trust this folder', 'No, exit'], hint: '↑/↓ Navigate · enter Confirm' },
];
const FAMILIES = [['gemini-helium', 'Gemini Helium'], ['gemini-4-hydrogen', 'Gemini Hydrogen'], ['gemini-neon', 'Gemini Neon']];
const LEVELS = ['high', 'xhigh', 'medium', 'low'];
const cap = (e) => (e === 'xhigh' ? 'XHigh' : e[0].toUpperCase() + e.slice(1));
const IDS = FAMILIES.flatMap(([id, label]) => LEVELS.map((e) => [`${id}-${e}`, label, e]));
if (process.argv[2] === 'models') {
  process.stdout.write('Fetching available models...\n' + IDS.map(([id, label, e]) => `${id}\t${label} (${cap(e)})`).join('\n') + '\n');
  process.exit(0);
}
let at = 0, sel = 0, field = null, done = null;
let prompt = null, log = [], cur = ['Gemini Hydrogen', 'low']; // prompt: the line being typed at the idle prompt
const out = (s) => process.stdout.write(s);
function saveDefault() {
  if (!process.argv.includes('--save-default')) return;
  const fs = require('fs'), path = require('path');
  const file = path.join(process.cwd(), '..', 'agy', 'settings.json');
  let now = {};
  try { now = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ ...now, model: `${cur[0]} (${cap(cur[1])})` }, null, 2));
}
function command(line) {
  const [name, arg = ''] = line.trim().split(/\s+/);
  if (name === '/model') {
    const hit = IDS.find(([id]) => id === arg) || (FAMILIES.find(([id]) => id === arg) ? [arg, FAMILIES.find(([id]) => id === arg)[1], 'high'] : null);
    if (!hit) return log.push('> /model', `  ⎿  Invalid model "${arg}" (available: ${IDS.map(([id]) => id).join(', ')})`);
    cur = [hit[1], hit[2]];
    saveDefault();
    return log.push('> /model', `  ⎿  Model set to ${cur[0]} (${cap(cur[1])})`);
  }
  if (name === '/effort') {
    if (!['none', 'low', 'medium', 'high', 'xhigh', 'max'].includes(arg)) return log.push('> /effort', `  ⎿  Invalid effort "${arg}" (valid: none, low, medium, high, xhigh, max)`);
    cur = [cur[0], arg];
    saveDefault();
    return log.push('> /effort', `  ⎿  Effort set to ${arg}`);
  }
  log.push(`> ${line}`, '', '  (a reply)', '');
}
function draw() {
  out('\x1b[2J\x1b[H');
  out('Antigravity CLI (stand-in)\r\n\r\n');
  if (prompt != null) {
    for (const l of log.slice(-30)) out(l + '\r\n');
    out(`${RULE}\r\n> ${prompt}\r\n${RULE}\r\n? for shortcuts${' '.repeat(30)}${cur[0]} · ${cur[1]}\r\n`);
    return;
  }
  if (done) { out(done + '\r\n\r\n> \r\n'); return; }
  const m = SCREENS[at];
  for (const l of m.head) out(l + '\r\n');
  out(m.prompt + '\r\n\r\n');
  m.rows.forEach((r, i) => {
    const amend = m.kind === 'perm' && field != null && i === sel;
    const label = amend ? 'No, and tell Antigravity CLI what to do differently' : r;
    out(`${i === sel ? '>' : ' '} ${m.kind === 'trust' ? '' : `${i + 1}. `}${label}\r\n`);
    if (amend) out(`    > ${field}\r\n`);
  });
  if (m.kind === 'ask' && field != null) out(`\r\n  Your answer: ${field}\r\n\r\n`);
  const hint = field != null ? (m.kind === 'ask' ? 'enter Submit · esc Back' : 'enter Submit') : m.kind === 'ask' && sel === 2 ? '↑/↓ Navigate · enter Write-in · esc Skip' : m.hint;
  out(`\r\n  ${hint}\r\nesc to cancel${' '.repeat(40)}Gemini Hydrogen · low\r\n`);
}
process.stdin.setRawMode(true);
process.stdin.on('data', (b) => {
  let s = b.toString('utf8').replace(/\x1b\[20[01]~/g, '');
  if (s.includes('\x03')) process.exit(0);
  if (s.includes('\x12')) { at = 0; sel = 0; field = null; done = null; prompt = null; return draw(); }
  if (s.includes('\x14')) { prompt = ''; s = s.replace(/\x14/g, ''); }
  if (prompt != null) {
    for (const ch of s) {
      if (ch === '\r' || ch === '\n') { if (prompt.trim()) command(prompt); prompt = ''; }
      else if (ch === '\x7f') prompt = prompt.slice(0, -1);
      else if (ch >= ' ') prompt += ch;
    }
    return draw();
  }
  if (done) return;
  const m = SCREENS[at];
  if (field != null) {
    for (const ch of s) {
      if (ch === '\r' || ch === '\n') { done = `${m.kind === 'ask' ? 'wrote' : 'told'}: ${field}`; break; }
      if (ch === '\x7f') field = field.slice(0, -1);
      else if (ch >= ' ') field += ch;
    }
    return draw();
  }
  while (s) {
    if (s.startsWith('\x1b[A')) { sel = Math.max(0, sel - 1); s = s.slice(3); }
    else if (s.startsWith('\x1b[B')) { sel = Math.min(m.rows.length - 1, sel + 1); s = s.slice(3); }
    else if (s[0] === '\r' || s[0] === '\n') {
      if (m.kind === 'ask' && sel === 2) { field = ''; s = s.slice(1); continue; }
      done = `picked: ${m.rows[sel]}`; break;
    }
    else if (s[0] === '\t') { if (m.kind === 'perm' && /^No/.test(m.rows[sel])) field = ''; s = s.slice(1); }
    else if (s[0] === 'x') { at = (at + 1) % SCREENS.length; sel = 0; s = s.slice(1); }
    else s = s.slice(1);
  }
  draw();
});
draw();
