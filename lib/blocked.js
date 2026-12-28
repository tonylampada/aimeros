// The blocked card (docs/internals.md, "Blocked card"): what a blocked terminal is asking, and the ways out.
// Pure: the screen and the transcript come in as text. Two layers:
//   1. the screen (any harness): the menu on it, its prompt, the highlighted row, rows that take free text.
//      The buttons always come from here, so they match what the TUI accepts.
//   2. the transcript (Claude, Codex), when it says more: only the title and the body get better.
// A reader that fails gives null and the card falls back to the screen; nothing here hides the card.
const fs = require('fs');
const path = require('path');
const os = require('os');

const NUM = /^(\s*)(?:([❯›>▶])\s*)?(\d{1,2})[.)]\s+(\S.*)$/;
const MARKED = /^(\s*)([❯›>▶])\s+(\S.*)$/;
const RULE = /^[\s─━═╌┄▔▁_\-–—│|╭╮╰╯┌┐└┘]*$/;
const HOTKEY = /\s+\((?:[a-z]|esc|enter|tab|shift\+tab|ctrl\+\w)\)$/i;
// "tell Claude what…", "tell Antigravity CLI what…": a name of one to three words.
const FREE = /\btell (?:\w+ ){1,3}what\b|^type something|^something else|^other\b|^write-in\b|\btype (?:your|an?) (?:own )?answer/i;
// The hint that tab turns a "No" into a field: Claude says "tab to amend", Antigravity "tab Amend".
const AMEND = /\btab (?:to )?amend\b/i;
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const indent = (l) => l.length - l.trimStart().length;
const clip = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + '…' : s);
const home = (p) => (p ? String(p).replace(new RegExp('^' + os.homedir().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=/|$)'), '~') : p);

// ---------- layer 1: the screen ----------
// The menu nearest the bottom of the screen, or null. {rows: [{n, label, sub, sel}], prompt: [lines], hint,
// numbered}. A menu has two rows at least and is the last thing on screen but a few lines of hints, and
// either one row is highlighted or a hint says how to pick: a numbered list in the scrollback is not a menu.
function parseMenu(text) {
  const lines = String(text || '').split('\n').map((l) => l.replace(/\s+$/, ''));
  let end = lines.length;
  while (end && !lines[end - 1].trim()) end--;
  return numbered(lines, end) || unnumbered(lines, end);
}

function numbered(lines, end) {
  let last = -1;
  for (let i = end - 1; i >= Math.max(0, end - 40); i--) if (NUM.test(lines[i])) { last = i; break; }
  if (last < 0) return null;
  // Walk up: n-1 … 1, each within a few lines of the one below it.
  const at = [last];
  let n = +NUM.exec(lines[last])[3];
  while (n > 1) {
    let found = -1;
    for (let i = at[0] - 1; i >= Math.max(0, at[0] - 8); i--) {
      const m = NUM.exec(lines[i]);
      if (m && +m[3] === n - 1) { found = i; break; }
      if (m) return null;
    }
    if (found < 0) return null;
    at.unshift(found);
    n--;
  }
  if (at.length < 2) return null;
  const rows = at.map((i, k) => {
    const m = NUM.exec(lines[i]);
    const col = lines[i].length - m[4].length;
    // Lines below a row, indented to its label or further, until the next row: a description or a wrapped label.
    const stop = k + 1 < at.length ? at[k + 1] : end;
    const sub = [];
    for (let j = i + 1; j < stop; j++) {
      if (!lines[j].trim()) { if (k + 1 === at.length) break; continue; }
      if (indent(lines[j]) < col) break;
      sub.push(lines[j].trim());
    }
    return { n: +m[3], label: m[4].trim(), sub: sub.join(' ') || null, sel: !!m[2], line: i, subEnd: i + sub.length };
  });
  return finish(lines, end, rows, true);
}

// A menu without numbers: one highlighted row and its siblings at the same column, no blank line between.
function unnumbered(lines, end) {
  for (let i = end - 1; i >= Math.max(0, end - 25); i--) {
    const m = MARKED.exec(lines[i]);
    if (!m) continue;
    const col = lines[i].length - m[3].length;
    const sib = (j) => lines[j] && lines[j].trim() && !MARKED.test(lines[j]) && indent(lines[j]) === col && !RULE.test(lines[j]);
    let a = i, b = i;
    while (a > 0 && sib(a - 1)) a--;
    while (b + 1 < end && sib(b + 1)) b++;
    if (b === a) continue;
    const rows = [];
    for (let j = a; j <= b; j++) rows.push({ n: rows.length + 1, label: lines[j].replace(MARKED, '$3').trim(), sub: null, sel: j === i, line: j, subEnd: j });
    const menu = finish(lines, end, rows, false);
    if (menu && /\benter\b/i.test(menu.hint)) return menu;
    return null;
  }
  return null;
}

function finish(lines, end, rows, isNumbered) {
  const after = lines.slice(rows[rows.length - 1].subEnd + 1, end).filter((l) => l.trim() && !RULE.test(l));
  if (after.length > 6) return null;
  const hint = norm(after.join(' · '));
  if (!rows.some((r) => r.sel) && !/\b(enter|esc|select|confirm|navigate)\b/i.test(hint)) return null;
  // The prompt: the few lines just above the first row, up to a rule or a gap.
  const prompt = [];
  for (let i = rows[0].line - 1; i >= 0 && prompt.length < 4; i--) {
    const l = lines[i];
    if (!l.trim()) { if (prompt.length) break; continue; }
    if (RULE.test(l)) break;
    prompt.unshift(l.trim());
  }
  // What the dialog shows above its menu: from the last full rule above the first row (Claude opens a dialog
  // with one), else the 30 lines above it. A pending call is trusted only when this shows it.
  let from = Math.max(0, rows[0].line - 30);
  for (let i = rows[0].line - 1; i >= from; i--) if (/^\s*[─━]{20,}/.test(lines[i])) { from = i; break; }
  const near = lines.slice(from, end).join('\n');
  for (const r of rows) { delete r.line; delete r.subEnd; }
  return { rows, prompt, hint, numbered: isNumbered, near };
}

const cleanLabel = (l) => l.replace(HOTKEY, '').trim();
const optionId = (r) => `${r.n}. ${cleanLabel(r.label)}`;
// How a free-text row takes its text. amend: Claude's permission menu, tab opens a field on the row. after:
// Codex's "No, and tell Codex…" cancels, and the text goes in as the next message. inline: the row is a field
// once highlighted (Claude's "Type something", "Tell Claude what to change"; Antigravity's "No, and tell
// Antigravity CLI…" after tab). open: Antigravity's "Write-in...", where Enter on the row opens a field under the
// menu ("Your answer:", then "enter Submit"); once that field is open the row is inline.
function freeMode(menu, row, agent) {
  const label = cleanLabel(row.label);
  if (AMEND.test(menu.hint) && /^no\b/i.test(label)) return 'amend';
  if (!FREE.test(label)) return null;
  if (agent === 'codex' || /tell codex/i.test(label)) return 'after';
  if (/^write-in\b/i.test(label) && !/\benter submit\b/i.test(menu.hint)) return 'open';
  return 'inline';
}
function optionsOf(menu, agent) {
  if (!menu) return [];
  const sel = menu.rows.find((r) => r.sel) || menu.rows[0];
  return menu.rows.map((r) => ({
    id: optionId(r), n: r.n, label: cleanLabel(r.label), sub: r.sub, free: !!freeMode(menu, r, agent), primary: r === sel,
  }));
}

// ---------- layer 2: the transcript ----------
// The tail of a transcript file, as parsed lines. The first line is dropped when the read starts mid-file.
function readTail(file, max = 512 * 1024) {
  const size = fs.statSync(file).size;
  const start = Math.max(0, size - max);
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString('utf8').split('\n');
    if (start > 0) lines.shift();
    const out = [];
    for (const l of lines) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch {} }
    return out;
  } finally { fs.closeSync(fd); }
}

// Claude: the last tool_use of the main thread that has no tool_result yet. {name, input} or null.
function claudePending(rows) {
  const calls = [];
  const done = new Set();
  for (const o of rows) {
    if (!o || o.isSidechain) continue;
    const c = o.message && o.message.content;
    if (!Array.isArray(c)) continue;
    if (o.type === 'assistant') for (const b of c) { if (b && b.type === 'tool_use') calls.push(b); }
    else if (o.type === 'user') for (const b of c) { if (b && b.type === 'tool_result') done.add(b.tool_use_id); }
  }
  for (let i = calls.length - 1; i >= 0; i--) if (!done.has(calls[i].id)) return { name: calls[i].name, input: calls[i].input || {} };
  return null;
}

// Codex: the last call of the rollout with no output yet. {name: "exec"|"patch"|<tool>, cmd?, reason?, files?} or null.
const jsStr = (src, key) => {
  const m = new RegExp(`${key}\\s*:\\s*(["'\`])((?:\\\\.|(?!\\1)[^\\\\])*)\\1`, 's').exec(src || '');
  if (!m) return null;
  try { return JSON.parse('"' + m[2].replace(/\\'/g, "'").replace(/\\`/g, '`').replace(/"/g, '\\"').replace(/\\\\"/g, '\\"') + '"'); } catch { return m[2]; }
};
function patchFiles(src) {
  const text = String(src || '').replace(/\\n/g, '\n');
  return [...text.matchAll(/\*\*\* (?:Update|Add|Delete) File: ([^\n"]+)/g)].map((m) => m[1].trim());
}
function codexPending(rows) {
  const calls = [];
  const done = new Set();
  for (const o of rows) {
    if (!o || o.type !== 'response_item' || !o.payload) continue;
    const p = o.payload;
    if (/_call$/.test(p.type || '')) calls.push(p);
    else if (/_call_output$/.test(p.type || '')) done.add(p.call_id);
  }
  for (let i = calls.length - 1; i >= 0; i--) {
    const p = calls[i];
    if (done.has(p.call_id)) continue;
    const raw = p.arguments || p.input || p.action;
    let args = raw;
    try { args = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch {}
    if (typeof args === 'string') {
      if (/apply_patch/.test(p.name) || /\bapply_patch\s*\(/.test(args) || /\*\*\* Begin Patch/.test(args)) return { name: 'patch', files: patchFiles(args) };
      const cmd = jsStr(args, 'cmd') || jsStr(args, 'command');
      if (cmd) return { name: 'exec', cmd, reason: jsStr(args, 'justification') };
      return { name: p.name || 'tool' };
    }
    if (args && typeof args === 'object') {
      const c = args.cmd || args.command;
      const cmd = Array.isArray(c) ? (c.length >= 3 && /sh$/.test(c[0]) ? c[c.length - 1] : c.join(' ')) : c;
      if (cmd) return { name: 'exec', cmd: String(cmd), reason: args.justification || null };
      if (args.patch || args.input) return { name: 'patch', files: patchFiles(args.patch || args.input) };
    }
    return { name: p.name || p.type };
  }
  return null;
}

// Antigravity: the calls of the last reply that have no step yet. A call has no id; the steps after a reply
// answer its calls in order, and with several calls agy may ask about any of them first, so all that wait are
// returned: {name: "agy", calls: [{name, args}]}, or null.
function agyPending(rows) {
  let calls = null, done = 0;
  for (const o of rows) {
    if (!o || typeof o !== 'object') continue;
    if (o.type === 'PLANNER_RESPONSE') { calls = Array.isArray(o.tool_calls) ? o.tool_calls : null; done = 0; }
    else if (o.type === 'USER_INPUT') calls = null;
    else if (calls && (o.type === 'GENERIC' || o.source === 'MODEL')) done++;
  }
  const left = (calls || []).slice(done).filter((c) => c && typeof c === 'object')
    .map((c) => ({ name: String(c.name || ''), args: c.args && typeof c.args === 'object' ? c.args : {} }));
  return left.length ? { name: 'agy', calls: left } : null;
}

// The pending call of a transcript file, or null (no file, an unknown harness, anything unreadable).
function pendingOf(map) {
  try {
    if (!map || !map.path) return null;
    const rows = readTail(map.path);
    return map.kind === 'codex' ? codexPending(rows) : map.kind === 'claude-code' ? claudePending(rows) : map.kind === 'antigravity' ? agyPending(rows) : null;
  } catch { return null; }
}

// ---------- the card ----------
// {kind: "blocked"|"question", title, body, where, cmd, note, details: {label, text}, options, screen}.
// options: [{id, n, label, sub, free, primary, tag}]. screen: the last lines, when nothing on it could be read.
function describe({ screen = '', status = null, agent = null, cwd = null, pending = null } = {}) {
  const menu = parseMenu(screen);
  const options = optionsOf(menu, agent);
  const who = agent === 'codex' ? 'Codex' : agent === 'claude-code' ? 'Claude' : agent === 'antigravity' ? 'Antigravity' : 'It';
  const flat = norm(screen);
  const card = { kind: status && status.kind === 'question' ? 'question' : 'blocked', title: null, body: null, where: null, cmd: null, note: null, details: null, options, screen: null };
  const near = norm(menu ? menu.near : screen);
  const onScreen = (s) => !!s && near.includes(norm(s).slice(0, 40));
  const relative = (p) => (cwd && p && p.startsWith(cwd.replace(/\/$/, '') + '/') ? p.slice(cwd.replace(/\/$/, '').length + 1) : home(p));
  const prompt = menu ? menu.prompt : [];
  const ask = prompt.slice().reverse().find((l) => /\?\s*$/.test(l)) || prompt[prompt.length - 1] || null;
  const rest = (skip) => norm(prompt.filter((l) => l !== skip).join(' ')) || null;

  // The usage limit's menu.
  const limit = /(?:hit|reached) (?:your |the )?(.{1,40}?) (?:usage )?limit/i.exec(flat);
  if (menu && limit && /what do you want to do|limit to reset|usage credits|continue automatically/i.test(flat)) {
    const name = limit[1].replace(/^(weekly|daily|session|5-hour)\s+/i, '');
    const resets = /resets? (?:at |on )?([^·()\n]{3,40}?)(?:\s*\(|\s*·|$)/i.exec(screen);
    card.title = `Hit the ${name} limit`;
    card.body = (resets ? `Resets ${resets[1].trim()}. ` : '') + 'Pick one to go on:';
    return card;
  }
  // A new folder's trust question.
  // Claude: "trust this folder?"; Codex: "trust the files in this folder?"; Antigravity: "Do you trust the
  // contents of this project?".
  if (menu && /trust (?:this|the files in this) folder\?|trust the contents of this (?:project|folder|workspace)\?/i.test(flat)) {
    const folder = screen.split('\n').map((l) => l.trim()).find((l) => /^(\/|~\/)\S*$/.test(l));
    card.title = 'Trust this folder?';
    card.body = `${who} asks before it works in a folder it has not seen. Folder:`;
    card.where = home(folder || cwd);
    return card;
  }
  // What the transcript says is pending, when the screen shows that very thing.
  const p = pending;
  if (menu && p && agent === 'antigravity') {
    const calls = Array.isArray(p.calls) ? p.calls : [];
    const str = (v) => (typeof v === 'string' ? v : '');
    const run = calls.find((c) => c.name === 'run_command' && str(c.args.CommandLine) && onScreen(c.args.CommandLine.split('\n')[0]));
    if (run) {
      card.title = 'Permission to run a command';
      card.body = `${who} wants to run, in`;
      card.where = home(str(run.args.Cwd) || cwd);
      card.cmd = clip(run.args.CommandLine, 2000);
      return card;
    }
    for (const c of calls) {
      const qs = c.name === 'ask_question' && Array.isArray(c.args.questions) ? c.args.questions.filter((q) => q && str(q.question)) : [];
      const q = qs.find((x) => onScreen(x.question));
      if (!q) continue;
      card.kind = 'question';
      card.title = q.question;
      card.body = [qs.length > 1 ? `Question ${qs.indexOf(q) + 1} of ${qs.length}` : null, q.is_multi_select ? 'More than one can be picked in the terminal.' : null].filter(Boolean).join(' · ') || null;
      return card;
    }
  }
  if (menu && p && agent !== 'codex' && agent !== 'antigravity') {
    const i = p.input || {};
    if (p.name === 'AskUserQuestion' && Array.isArray(i.questions)) {
      const q = i.questions.find((x) => onScreen(x.question)) || (i.questions.length === 1 ? i.questions[0] : null);
      if (q) {
        card.kind = 'question';
        card.title = q.question;
        card.body = i.questions.length > 1 ? `${q.header || 'Question'} · ${i.questions.indexOf(q) + 1} of ${i.questions.length}` : null;
        for (const o of options) {
          const known = (q.options || []).find((x) => cleanLabel(x.label || '').replace(/\s*\(Recommended\)\s*$/i, '') === o.label.replace(/\s*\(Recommended\)\s*$/i, ''));
          if (/\(Recommended\)\s*$/i.test(o.label)) { o.label = o.label.replace(/\s*\(Recommended\)\s*$/i, ''); o.tag = 'Recommended'; }
          if (known && known.description) o.sub = known.description;
        }
        const rec = options.find((o) => o.tag === 'Recommended');
        if (rec) for (const o of options) o.primary = o === rec;
        return card;
      }
    }
    if (p.name === 'ExitPlanMode' && /plan/i.test(flat)) {
      card.title = 'Approve the plan';
      card.body = `${who} has a plan and asks to start:`;
      card.details = { label: firstLine(i.plan) || 'The plan', text: String(i.plan || '') };
      return card;
    }
    if (p.name === 'Bash' && i.command && onScreen(i.command.split('\n')[0])) {
      card.title = 'Permission to run a command';
      card.body = `${who} wants to run, in`;
      card.where = home(cwd);
      card.cmd = clip(String(i.command), 2000);
      return card;
    }
    const file = i.file_path || i.notebook_path;
    if (/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(p.name) && file && near.includes(path.basename(file))) {
      card.title = p.name === 'Write' ? 'Permission to write a file' : 'Permission to edit a file';
      card.body = `${who} wants to ${p.name === 'Write' ? 'write' : 'edit'}`;
      card.where = relative(file);
      card.cmd = clip(diffOf(p.name, i), 1200);
      return card;
    }
  }
  if (menu && p && agent === 'codex') {
    if (p.name === 'exec' && p.cmd && onScreen(p.cmd.split('\n')[0])) {
      card.title = 'Permission to run a command';
      card.body = `${who} wants to run, in`;
      card.where = home(cwd);
      card.cmd = clip(p.cmd, 2000);
      card.note = p.reason || null;
      return card;
    }
    if (p.name === 'patch' && (p.files || []).some((f) => near.includes(path.basename(f)))) {
      card.title = p.files.length > 1 ? 'Permission to edit files' : 'Permission to edit a file';
      card.body = `${who} wants to change, in`;
      card.where = home(cwd);
      card.cmd = p.files.join('\n');
      return card;
    }
  }
  // The screen alone.
  if (menu) {
    card.title = ask || (status && status.msg) || 'It is asking';
    card.body = rest(ask) || (status && status.msg && status.msg !== card.title ? status.msg : null);
    return card;
  }
  card.title = 'Waiting for you';
  card.body = "Couldn't tell what it's asking. Last lines of the screen:";
  card.screen = screen.split('\n').map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim() && !RULE.test(l)).slice(-12).join('\n');
  return card;
}
// ---------- an agent on its own setup ----------
// An agent that never ran on this machine, or is signed out, opens on screens of its own: a text style to pick,
// a way to sign in, a link to follow. It reports no status then, so hc does not call it blocked, and it has no
// transcript: the chat would be an empty page with a composer that types into a menu. The screen says where it
// is. Each entry is a line one of those screens shows, from its start, and what the agent wants there. Only
// known screens are listed, so that an ordinary screen is never taken for one (the same words inside a box of
// release notes are not a line's start): a screen that is missing here leaves the chat as it was.
const SETUP = [
  // Claude Code: the theme picker of a first run, the login method, the browser sign-in, the notes after it.
  [/^\s*Choose the text style that looks best with your terminal\s*$/im, 'It is on its first-run setup and asks which text style to use.'],
  [/^\s*Select login method:\s*$/im, 'It asks how you want to sign in.'],
  [/^\s*Browser didn't open\? Use the url below to sign in|^\s*Paste code here if prompted\s*>/im, 'It is waiting for you to sign in: open the link it shows, then paste the code there.'],
  [/^\s*Login successful\. Press Enter to continue|^\s*Security notes:\s*$[^]*Press Enter to continue/im, 'It is on its first-run setup and waits for Enter to go on.'],
  [/^\s*Use Claude Code's terminal setup\?/im, 'It is on its first-run setup and asks about its terminal settings.'],
  // Codex: its welcome, which is its sign-in, and the browser sign-in.
  [/^\s*Welcome to Codex\b[^]*^\s*(?:[›>❯]\s*)?1\. Sign in with ChatGPT/im, 'It asks how you want to sign in.'],
  [/^\s*Finish signing in via your browser|^\s*If the link doesn't open automatically, open the following link to authenticate/im, 'It is waiting for you to sign in: open the link it shows.'],
  // A folder's trust question asked before the agent reports anything (Codex asks it then).
  [/^\s*(?:Do you )?trust (?:this folder|the files in this folder|the contents of this (?:project|folder|workspace))\?/im, 'It asks whether to trust this folder before it works in it.'],
];
const SETUP_AGENTS = { 'claude-code': 'Claude', codex: 'Codex', antigravity: 'Antigravity' };
// Whether a terminal may be on such a screen: an agent that is alive and has reported no status yet.
const maySetup = (agent, state) => !state && Object.hasOwn(SETUP_AGENTS, agent);
// The card of an agent on its setup, or null: {kind: "setup", title, body, options: []}. It has no options:
// what these screens ask (an account, a code from a browser) is answered in the terminal.
function setup({ screen = '', agent = null } = {}) {
  if (!Object.hasOwn(SETUP_AGENTS, agent)) return null;
  // What is on the screen now, not what scrolled by: the last lines.
  const lines = String(screen).split('\n').map((l) => l.replace(/\s+$/, ''));
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const text = lines.slice(-60).join('\n');
  const hit = SETUP.find(([re]) => re.test(text));
  if (!hit) return null;
  return { kind: 'setup', title: `${SETUP_AGENTS[agent]} is waiting for you in the terminal`, body: hit[1], where: null, cmd: null, note: null, details: null, options: [], screen: null };
}

const firstLine = (s) => clip(String(s || '').split('\n').map((l) => l.replace(/^#+\s*/, '').trim()).find(Boolean), 80);
function diffOf(name, i) {
  if (name === 'Write') return String(i.content || '').split('\n').slice(0, 14).join('\n');
  const one = (o, n) => [...String(o || '').split('\n').map((l) => '- ' + l), ...String(n || '').split('\n').map((l) => '+ ' + l)].join('\n');
  if (name === 'MultiEdit' && Array.isArray(i.edits)) return i.edits.map((e) => one(e.old_string, e.new_string)).join('\n…\n');
  if (name === 'NotebookEdit') return String(i.new_source || '').split('\n').slice(0, 14).join('\n');
  return one(i.old_string, i.new_string);
}

module.exports = { setup, maySetup, parseMenu, optionsOf, freeMode, optionId, cleanLabel, readTail, claudePending, codexPending, agyPending, pendingOf, describe, AMEND };
