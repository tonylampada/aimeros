// Fork a conversation: the command that starts the same agent on a copy of a conversation, which leaves the
// original as it is (docs/internals.md, "Fork"). Nothing here runs anything: lib/routes/fork.js opens the tab.
const path = require('path');

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const IS_UUID = new RegExp(`^${UUID}$`, 'i');
const ROLLOUT = new RegExp(`^rollout-.*?(${UUID})\\.jsonl$`, 'i');
const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// A model as a CLI takes it: an id or an alias, "[1m]" included. Never a word that starts with a dash.
const MODEL = /^[a-z0-9][\w.:/[\]-]{0,79}$/i;
const NAMES = { 'claude-code': 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' };

const fail = (reason, extra) => ({ ok: false, reason, ...extra });

function argOf(argv, ...flags) {
  for (const flag of flags) {
    const i = argv.indexOf(flag);
    if (i >= 0 && argv[i + 1] != null) return argv[i + 1];
    const eq = argv.find((a) => typeof a === 'string' && a.startsWith(flag + '='));
    if (eq) return eq.slice(flag.length + 1);
  }
  return null;
}

// The id an agent knows a conversation by, from its transcript's file. Claude Code names the file after the
// session; a Codex rollout says its id in its first line (`session`, the session_meta payload) and at the end
// of its name.
function sessionId(kind, file, session) {
  if (!file) return null;
  const base = path.basename(file);
  if (kind === 'claude-code') {
    const id = base.replace(/\.jsonl$/, '');
    return IS_UUID.test(id) ? id : null;
  }
  if (kind === 'codex') {
    if (session && typeof session.id === 'string' && IS_UUID.test(session.id)) return session.id;
    const m = ROLLOUT.exec(base);
    return m ? m[1] : null;
  }
  return null;
}

// plan({kind, path, session, meta, argv}) → {ok: true, argv, id} or {ok: false, reason, hide?}.
// `kind` and `path` are the conversation's mapping (lib/transcript.js resolve), `meta` its transcript's
// {model, effort}, `argv` what its terminal was started with. `hide`: this kind of terminal never forks, so
// the menu does not offer it; any other refusal is an item that is there and disabled, with the reason.
function plan({ kind, path: file, session = null, meta = {}, argv = [] } = {}) {
  if (kind === 'antigravity') return fail('Antigravity cannot fork a conversation.', { hide: true });
  if (kind !== 'claude-code' && kind !== 'codex') return fail('Only an agent\'s conversation can be forked.', { hide: true });
  if (!file) return fail('Nothing to fork yet: send a first message.');
  const id = sessionId(kind, file, session);
  if (!id) return fail(`Could not tell which ${NAMES[kind]} session this is.`);
  const said = (...flags) => { const v = argOf(argv || [], ...flags); return v && MODEL.test(v) ? v : null; };
  const model = (meta && typeof meta.model === 'string' && MODEL.test(meta.model) ? meta.model : null) || said('--model', '-m');
  if (kind === 'claude-code') {
    const effort = [meta && meta.effort, argOf(argv || [], '--effort')].map((e) => String(e || '').toLowerCase()).find((e) => CLAUDE_EFFORTS.includes(e));
    return { ok: true, id, argv: ['claude', '--resume', id, '--fork-session', ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : [])] };
  }
  // Codex has no flag for the effort: the fork starts on its default.
  return { ok: true, id, argv: ['codex', 'fork', id, ...(model ? ['-m', model] : [])] };
}

// The fork's tab: the original's name with " (fork)", at most 80 characters as herdr keeps a name. '' when the
// original has no name of its own (only its agent's), so the fork is named the way any new tab is.
function forkName(title, kind) {
  const s = String(title || '').replace(/\s+/g, ' ').trim();
  if (!s || s === NAMES[kind]) return '';
  const tail = ' (fork)';
  const chars = [...s];
  return (chars.length + tail.length > 80 ? chars.slice(0, 80 - tail.length - 1).join('').trimEnd() + '…' : s) + tail;
}

// The folder the fork starts in, of `folders` (the original's own first). Claude Code finds a session only from
// the folder it was started in, and keeps that folder's name, every character that is no letter or digit turned
// into a dash, as the name of the transcript's folder: the first of `folders` that reads so, when one does.
function startFolder(kind, file, folders) {
  const list = (folders || []).filter((f) => typeof f === 'string' && f);
  if (kind === 'claude-code' && file) {
    const dir = path.basename(path.dirname(file));
    const hit = list.find((f) => f.replace(/[^a-zA-Z0-9]/g, '-') === dir);
    if (hit) return hit;
  }
  return list[0] || null;
}

module.exports = { plan, sessionId, forkName, startFolder };
