// The aimeros CLI, minus the I/O: argv → request details, and the server's reply → the lines to print.
// bin/aimeros does the fetch, the printing and the exit code (docs/internals.md, "CLI").
const os = require('os');
const path = require('path');
const { SPACE_KEYS, SPACE_HINT } = require('./voice');
const qr = require('./qr');

const BUILTIN_PANES = ['files', 'git', 'browser', 'schedules'];

const USAGE = `usage:
  aimeros pane open <path|url|files|git|browser|schedules> [--title <t>] [--background] [--space <s>]   prints the pane id
                                                             a .excalidraw path that does not exist yet opens as a new, empty diagram
  aimeros pane list [--json] [--space <s>]
  aimeros pane switch <id|title> [--space <s>]
  aimeros pane close <id|title> [--space <s>]
  aimeros pane navigate <id|title> <url> [--space <s>]   a browser or web page pane goes to the address
  aimeros space show [--json] [--space <s>]
  aimeros conv fork [<terminal>] [--json]      a new tab in the same space, on a copy of the conversation so far
                                               (this terminal's when none is named); prints the new terminal
  aimeros say "<text>" [--to <terminal>]
  aimeros notify "<text>" [--title <t>] [--space <s>]   push to the user's devices; a tap opens this conversation
  aimeros schedule ls [--json]
  aimeros schedule run|pause|resume <name> [--space <s>]
  aimeros schedule runs <name> [--json] [--space <s>]
  aimeros run fail "<reason>"                  inside a scheduled run: mark it failed
  aimeros settings get [path] [--global | --space <s>]
  aimeros settings set <path> <value> [<path> <value> ...] [--global | --space <s>]
  aimeros voice status [--global | --space <s>]
  aimeros voice test "<text>" [--global | --space <s>]
  aimeros plugins [--json]                     the plugins, and the commands of the enabled ones
  aimeros plugins skill <id>                   what an enabled plugin tells agents about itself
  aimeros plugins reload <id>                  read an enabled plugin's files again
  aimeros <command> <verb> [words]             a command of an enabled plugin, e.g. aimeros gh pr 123
                                               (takes --space, --title and --background like pane open)
  aimeros pair [--url <address>] [--qr]        a code that pairs one more device (5 minutes, one device), with its link;
                                               the QR code too in a terminal, or with --qr
  aimeros open                                 opens AimerOS in this computer's browser, paired
  aimeros devices [--json]                     the paired devices
  aimeros devices revoke <id>                  a device loses its key at once
  aimeros devices rename <id> <name>
  aimeros --skill [topic]                      the manual or one topic
  aimeros skill install [--dir <skills dir>]   copies the skill into <dir>/aimeros/, and the notes of each enabled
                                               plugin into <dir>/aimeros-<id>/ (run it again after a plugin is turned on)`;

// aimeros's own commands. Any other word is asked of the enabled plugins.
const OWN = new Set(['pane', 'space', 'conv', 'say', 'run', 'notify', 'settings', 'voice', 'schedule', 'skill', 'plugins', 'pair', 'open', 'devices']);
const NO_SPACE = 'aimeros: no space: run inside herdr or pass --space';
const NO_TERMINAL = 'aimeros: no terminal: run inside hc ($HC_TERMINAL_ID) or pass --to';
const VALUE_FLAGS = new Set(['title', 'space', 'dir', 'to', 'url']);
const BOOL_FLAGS = new Set(['background', 'json', 'global', 'qr']);
const isUrl = (s) => /^https?:\/\//.test(s);
const usage = (why) => ({ usage: why ? `aimeros: ${why}\n${USAGE}` : USAGE });

// Flags may sit anywhere; `--` ends them, so a line that starts with a dash can still be said.
function split(args) {
  const flags = {};
  const words = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { words.push(...args.slice(i + 1)); break; }
    if (!a.startsWith('--') || a.length === 2) { words.push(a); continue; }
    const eq = a.indexOf('=');
    const name = a.slice(2, eq < 0 ? undefined : eq);
    if (BOOL_FLAGS.has(name) && eq < 0) flags[name] = true;
    else if (VALUE_FLAGS.has(name)) {
      const v = eq < 0 ? args[++i] : a.slice(eq + 1);
      if (v == null) return { error: `--${name} needs a value` };
      flags[name] = v;
    } else return { error: `unknown flag ${a}` };
  }
  return { flags, words };
}

function parse(argv, env = {}, cwd = '/') {
  if (!argv.length || argv[0] === '--help' || argv[0] === '-h' || argv[0] === 'help') return { local: 'help', text: USAGE };
  if (argv[0] === '--skill') {
    if (argv.length === 1) return { local: 'skill' };
    if (argv.length === 2 && ['voice-setup', 'voice-install', 'settings', 'panes', 'schedules', 'notify', 'plugins'].includes(argv[1])) return { local: 'skill', topic: argv[1] };
    return usage('choose voice-setup, voice-install, settings, panes, schedules, notify or plugins');
  }
  const terminal = env.HC_TERMINAL_ID || env.HC_TERMINAL || '';

  // say takes its words as they come: only --to is a flag, so a text may hold dashes.
  if (argv[0] === 'say') {
    let to = terminal;
    const said = [];
    for (let i = 1; i < argv.length; i++) {
      if (argv[i] === '--to') to = argv[++i];
      else said.push(argv[i]);
    }
    const text = said.join(' ').trim();
    if (!text) return usage('say needs a text');
    if (!to) return { usage: NO_TERMINAL };
    return { verb: 'say', method: 'POST', path: '/api/say', body: { to, text } };
  }

  // run fail takes its words as they come, like say.
  if (argv[0] === 'run') {
    if (argv[1] !== 'fail') return usage('run needs a verb: fail');
    if (!terminal) return { usage: NO_TERMINAL.replace(' or pass --to', '') };
    return { verb: 'run.fail', method: 'POST', path: '/api/run/fail', body: { terminal, reason: argv.slice(2).join(' ').trim() } };
  }

  // A word that is no command of aimeros's own is a plugin's (lib/plugins.js): the server knows which are
  // enabled. Its words go as they came; only --space, --title and --background are taken out, wherever they sit.
  if (!OWN.has(argv[0]) && /^[a-z][a-z0-9-]*$/.test(argv[0])) {
    const body = { command: argv[0], verb: '', args: [], cwd };
    const words = [];
    for (let i = 1; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--') { words.push(...argv.slice(i + 1)); break; }
      const m = /^--(space|title)(?:=(.*))?$/.exec(a);
      if (m) { const v = m[2] != null ? m[2] : argv[++i]; if (v == null) return usage(`--${m[1]} needs a value`); body[m[1]] = v; }
      else if (a === '--background') body.background = true;
      else words.push(a);
    }
    body.verb = words[0] || '';
    body.args = words.slice(1);
    if (!body.space && env.AIMEROS_SPACE) body.space = env.AIMEROS_SPACE;
    if (terminal) body.terminal = terminal; // who is calling, whichever space it names
    return { verb: 'plugin.cli', method: 'POST', path: '/api/plugin/cli', body };
  }

  const s = split(argv);
  if (s.error) return usage(s.error);
  const { flags, words } = s;
  const [group, verb, ...rest] = words;
  const json = !!flags.json;

  if (group === 'skill' && verb === 'install' && !rest.length) {
    const dir = flags.dir || path.join(env.HOME || os.homedir(), '.claude', 'skills');
    return { local: 'install', dir: path.resolve(cwd, dir) };
  }

  // Pairing (lib/auth.js): this machine's key lets the CLI make a code for a device, and open a browser here.
  if (group === 'pair') {
    if (verb) return usage('pair takes no words: aimeros pair [--url <address>] [--qr]');
    return { verb: 'pair', json, qr: !!flags.qr, method: 'POST', path: '/api/auth/pair', body: flags.url ? { base: /^https?:\/\//.test(flags.url) ? flags.url : `https://${flags.url}` } : {} };
  }
  if (group === 'open') {
    if (verb) return usage('open takes no words');
    return { verb: 'open', json, method: 'POST', path: '/api/auth/pair', body: { local: true } };
  }
  if (group === 'devices') {
    if (!verb) return { verb: 'devices', json, method: 'GET', path: '/api/auth/devices' };
    if (verb === 'revoke' && rest.length === 1) return { verb: 'devices.revoke', json, method: 'POST', path: '/api/auth/revoke', body: { id: rest[0] } };
    if (verb === 'rename' && rest.length >= 2) return { verb: 'devices.rename', json, method: 'POST', path: '/api/auth/rename', body: { id: rest[0], name: rest.slice(1).join(' ') } };
    return usage(`devices ${verb}: wrong arguments`);
  }

  // conv fork names its conversation by terminal, this one when none is named. `by` is who asked.
  if (group === 'conv') {
    if (verb !== 'fork' || rest.length > 1) return usage(verb === 'fork' ? 'conv fork takes one terminal' : 'conv needs a verb: fork');
    const target = rest[0] || terminal;
    if (!target) return { usage: NO_TERMINAL.replace('pass --to', 'name one') };
    return { verb: 'conv.fork', json, method: 'POST', path: '/api/conv/fork', body: { terminal: target, ...(terminal ? { by: terminal } : {}) } };
  }

  // notify goes to every subscribed device; its tap opens the caller's conversation, or the space named.
  if (group === 'notify') {
    const text = [verb, ...rest].filter((w) => w != null).join(' ').trim();
    if (!text) return usage('notify needs a text');
    const body = { body: text };
    if (flags.title) body.title = flags.title;
    if (flags.space || env.AIMEROS_SPACE) body.space = flags.space || env.AIMEROS_SPACE;
    if (terminal) body.terminal = terminal;
    return { verb: 'notify', method: 'POST', path: '/api/notify', body };
  }

  // Everything below acts on one space: the one named, else the one this terminal sits in.
  const named = flags.space || env.AIMEROS_SPACE || '';
  const who = named ? { space: named } : terminal ? { terminal } : null;
  const get = (name, p) => (who ? { verb: name, json, method: 'GET', path: `${p}?${new URLSearchParams(who)}` } : { usage: NO_SPACE });
  const post = (name, p, body) => (who ? { verb: name, json, method: 'POST', path: p, body: { ...who, ...body } } : { usage: NO_SPACE });

  if (group === 'settings' || group === 'voice') {
    if (flags.global && flags.space) return usage('choose --global or --space');
    const scope = flags.global ? null : who;
    const query = scope ? '?' + new URLSearchParams(scope) : '';
    if (group === 'voice') {
      if (verb === 'status' && !rest.length) return { verb: 'voice.status', method: 'GET', path: '/api/voice/status' + query };
      if (verb === 'test' && rest.join(' ').trim()) return { verb: 'voice.test', text: rest.join(' '), query };
      return usage('voice status or voice test "<text>"');
    }
    if (verb === 'get' && rest.length <= 1) {
      return { verb: 'settings.get', method: 'GET', path: '/api/settings' + query, key: rest[0], json };
    }
    if (verb !== 'set' || !rest.length || rest.length % 2) return usage('settings set needs path/value pairs');
    // One group per call in a space: voice.*, sounds.* or push.*. Globally they all go in one PATCH (extension.* too, global only).
    const groups = new Set(rest.filter((_, i) => i % 2 === 0).map((k) => k.split('.')[0]));
    if (scope && groups.size > 1) return usage('set voice, sounds and push in separate calls for a space');
    const top = groups.has('sounds') ? 'sounds' : groups.has('push') ? 'push' : 'voice';
    const body = { ...scope };
    if (scope && rest.length === 2 && rest[0] === top && rest[1] === 'null') body[top] = null;
    else for (let i = 0; i < rest.length; i += 2) {
      const key = rest[i], value = rest[i + 1];
      const voice = /^voice\.(stt\.(url|language)|tts\.(engine|url|voices\.(pt|en)|speed\.(pt|en)|params\.(cfg_value|inference_timesteps)))$/.test(key);
      const sounds = /^sounds\.(on|volume|toast|reply|blocked|error|say|run|fail)$/.test(key);
      const pushOn = /^push\.(on|blocked|long|schedule|usage)$/.test(key);
      const pushMin = key === 'push.longMin';
      // The browser extension's shared settings: a site's button and capture on or off, and the unlocked domains
      // as one comma-separated list ('' empties it).
      const extSite = /^extension\.sites\.(slack|whatsapp|github)$/.test(key);
      const extUnlocked = key === 'extension.unlocked';
      if (!voice && !sounds && !pushOn && !pushMin && !extSite && !extUnlocked) return usage('unknown setting ' + key);
      if (scope && (extSite || extUnlocked)) return usage(key + ' is global only (pass --global)');
      if (scope && (pushMin || (pushOn && key !== 'push.on'))) return usage(key + ' is global only: a space overrides push.on (pass --global)');
      if (scope && voice && !SPACE_KEYS.includes(key.slice(6))) return usage(`${key} is global only: ${SPACE_HINT} (pass --global)`);
      const parts = key.split('.');
      const last = parts.pop();
      let obj = body;
      for (const part of parts) obj = obj[part] ??= {};
      obj[last] = key.includes('.params.') || key.includes('.speed.') || key === 'sounds.volume' || pushMin ? Number(value)
        : extUnlocked ? value.split(/[\s,]+/).filter(Boolean)
        : extSite ? ['true', 'on', '1', 'yes'].includes(value)
        : (key === 'sounds.on' || key === 'sounds.toast' || pushOn) && value !== 'null' ? ['true', 'on', '1', 'yes'].includes(value)
        : value === 'null' ? null : value;
    }
    return { verb: 'settings.set', method: 'PATCH', path: scope ? '/api/space/' + top : '/api/settings', body };
  }

  if (group === 'pane') {
    if (verb === 'open' && rest.length === 1) {
      // A built-in pane goes by its name; a file of that name is ./files.
      const body = { target: isUrl(rest[0]) || BUILTIN_PANES.includes(rest[0]) ? rest[0] : path.resolve(cwd, rest[0]) };
      if (flags.title) body.title = flags.title;
      if (flags.background) body.background = true;
      if (terminal) body.terminal = terminal; // who opened it, also when --space says where
      return post('pane.open', '/api/pane/open', body);
    }
    if (verb === 'list' && !rest.length) return get('pane.list', '/api/pane/list');
    if ((verb === 'switch' || verb === 'close') && rest.length) return post(`pane.${verb}`, `/api/pane/${verb}`, { pane: rest.join(' ') });
    if (verb === 'navigate' && rest.length >= 2) return post('pane.navigate', '/api/pane/navigate', { pane: rest.slice(0, -1).join(' '), url: rest[rest.length - 1] });
    return usage(verb ? `pane ${verb}: wrong arguments` : 'pane needs a verb: open, list, switch, close, navigate');
  }

  // A schedule is named by its file's name; the space (named, else the caller's) only breaks a tie.
  if (group === 'schedule') {
    if (verb === 'ls' && !rest.length) return { verb: 'schedule.ls', json, method: 'GET', path: '/api/schedules' };
    const name = rest.join(' ');
    if (['run', 'pause', 'resume'].includes(verb) && name) return { verb: `schedule.${verb}`, json, method: 'POST', path: `/api/schedule/${verb}`, body: { ...who, schedule: name } };
    if (verb === 'runs' && name) return { verb: 'schedule.runs', json, method: 'GET', path: `/api/schedule/runs?${new URLSearchParams({ ...who, schedule: name })}` };
    return usage(verb ? `schedule ${verb}: wrong arguments` : 'schedule needs a verb: ls, run, pause, resume, runs');
  }

  if (group === 'plugins') {
    if (!verb) return { verb: 'plugins.list', json, method: 'GET', path: '/api/plugins' };
    if (verb === 'skill' && rest.length === 1) return { verb: 'plugins.skill', json, method: 'GET', path: `/api/plugin/skill?${new URLSearchParams({ id: rest[0] })}` };
    if (verb === 'reload' && rest.length === 1) return { verb: 'plugins.reload', json, method: 'POST', path: '/api/plugin/reload', body: { id: rest[0] } };
    return usage(`plugins ${verb}: wrong arguments`);
  }

  if (group === 'space') {
    if (verb === 'show' && !rest.length) return get('space.show', '/api/space/show');
    return usage(verb ? `space ${verb}: wrong arguments` : 'space needs a verb: show');
  }

  return usage(`unknown command ${group}`);
}

// An enabled plugin's notes as a skill of the agent's own: <skills dir>/aimeros-<id>/SKILL.md. The description
// is what the agent matches a request against ("let's play chess"), so the plugin is found without being named.
const PLUGIN_MARK = '.aimeros-plugin'; // in a folder this command made, so it removes only its own
function pluginSkill(s) {
  const line = (x) => String(x || '').replace(/\s+/g, ' ').trim();
  const text = String(s.text || '').replace(/\s+$/, '');
  return {
    folder: `aimeros-${s.id}`,
    text: `---\nname: aimeros-${s.id}\ndescription: ${JSON.stringify(line(s.description) || `The ${line(s.name) || s.id} plugin of AimerOS.`)}\n---\n\n${text}\n\nThis is the ${line(s.name) || s.id} plugin of AimerOS. It works inside AimerOS, in a terminal of a space. \`aimeros plugins\` lists every plugin and its commands.\n`,
  };
}

const ago = (ms) => (ms == null ? '-' : new Date(ms).toISOString().replace('T', ' ').slice(0, 16));
const dur = (ms) => (ms == null ? '' : ms < 60e3 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60e3)}m`);
const paneLine = (p, active) => `${p.id === active ? '*' : ' '} ${p.id}  ${p.kind}  ${p.title}  ${p.path || p.url || '(built in)'}`;

// format(verb, reply) → { out: [lines for stdout], note: a line for stderr when stdout has nothing to say }
function format(verb, reply, req = {}) {
  switch (verb) {
    case 'pane.open': return { out: [reply.id] };
    case 'pane.switch': return { out: [`switched to ${reply.id}`] };
    case 'pane.close': return { out: [`closed ${reply.id}`] };
    case 'pane.navigate': return { out: [`${reply.id} at ${reply.url}`] };
    case 'pane.list':
      return reply.panes.length ? { out: reply.panes.map((p) => paneLine(p, reply.active)) } : { out: [], note: 'no panes open' };
    case 'space.show': {
      const out = [`space: ${reply.name}`, `id: ${reply.id}`, `folder: ${reply.folder || '(none)'}`, 'tabs:'];
      const convs = reply.convs || [];
      for (const c of convs) out.push(`${'  '.repeat(c.depth + 1)}${c.address}  ${c.agent || 'shell'}  ${c.status || '-'}  ${c.title}`);
      // A tab whose terminal finished has no conversation behind it; it is still a tab.
      for (const t of reply.tabs || []) if (!convs.some((c) => c.tab === t.id)) out.push(`  ${t.terminal || '-'}  -  finished  ${t.name || t.id}`);
      out.push('panes:');
      for (const p of reply.panes || []) out.push(`  ${paneLine(p, reply.active)}`);
      return { out };
    }
    case 'conv.fork': return { out: [reply.terminal] };
    case 'say': return { out: [`said to ${req.body.to}`] };
    case 'notify':
      if (reply.muted) return { out: [], note: 'not sent: push notifications are muted for this space (Settings → Notifications)' };
      if (!reply.devices && !reply.sent) return { out: [], note: 'no device gets notifications yet: the user enables them in AimerOS Settings → Notifications' };
      return { out: [`sent to ${reply.sent} device${reply.sent === 1 ? '' : 's'}${reply.failed ? `, ${reply.failed} failed` : ''}${reply.removed ? `, ${reply.removed} expired and removed` : ''}`] };
    case 'schedule.ls': {
      const list = reply.list || [];
      if (!list.length) return { out: [], note: 'no schedules' };
      return { out: list.map((s) => [s.name, s.orphan ? 'no space' : s.spaceName, s.when || '-', s.error ? `error: ${s.error}` : s.paused ? 'paused' : s.running ? 'running' : `next ${ago(s.next)}`, s.last ? s.last.result : '-', s.description ? `— ${s.description}` : ''].filter(Boolean).join('  ')) };
    }
    case 'schedule.run': return { out: [`started ${reply.run} in ${reply.terminal}`] };
    case 'schedule.pause': case 'schedule.resume': return { out: [`${reply.paused ? 'paused' : 'resumed'} ${reply.schedule}`] };
    case 'schedule.runs': {
      const runs = reply.runs || [];
      if (!runs.length) return { out: [], note: 'no runs yet' };
      return { out: runs.map((r) => [r.id, ago(r.started), r.ended ? r.result : 'running', dur(r.duration), r.exit != null ? `exit ${r.exit}` : '', r.summary || ''].filter(Boolean).join('  ')) };
    }
    case 'plugins.list': {
      const list = reply.plugins || [];
      if (!list.length) return { out: [], note: 'no plugins found' };
      const out = [];
      for (const p of list) {
        out.push(`${p.id}  ${p.status}  ${p.name}${p.version ? ` ${p.version}` : ''}${p.description ? `  — ${p.description}` : ''}`);
        if (p.status === 'error') out.push(`  error: ${p.error}`);
        if (p.status !== 'enabled') continue;
        for (const v of Object.values((p.cli && p.cli.verbs) || {})) out.push(`  ${v.usage}${v.description ? `   ${v.description}` : ''}`);
        for (const [name, v] of Object.entries(p.views || {})) out.push(`  view  plugin:${p.id}/${name}${v.file ? '?file=<path>' : ''}   ${v.title}`);
        if (p.skill) out.push(`  more: aimeros plugins skill ${p.id}`);
      }
      return { out, note: list.some((p) => p.status === 'disabled') ? 'a plugin that is off is turned on by the user, in Settings → Plugins' : undefined };
    }
    case 'plugins.skill': return { out: [String(reply.text || '').replace(/\n+$/, '')] };
    case 'plugins.reload': return { out: [`reloaded ${reply.id}${reply.error ? `: ${reply.error}` : ''}`] };
    // What the plugin said, then the id of the pane it opened (as `pane open` prints it).
    case 'plugin.cli': return { out: [...(reply.out || []), ...(reply.pane ? [reply.pane] : [])] };
    case 'run.fail': return { out: [`marked ${reply.run} failed`] };
    case 'pair': {
      const code = String(reply.code || '');
      const out = [`Pairing code: ${code.slice(0, 3)} ${code.slice(3)}   (good for ${Math.round((reply.seconds || 300) / 60)} minutes, for one device)`, `Link: ${reply.url}`];
      // The picture only where it can be read: a terminal, or when asked for.
      if ((req.qr || req.tty) && Array.isArray(reply.qr)) out.push('', qr.terminal(reply.qr.map((row) => [...row].map((c) => c === '1')), { ansi: !!req.tty }), '');
      const here = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(String(reply.url || ''));
      out.push(here
        ? 'On the device: open AimerOS at the address you use for it and type the code. This link opens only on this computer; `aimeros pair --url <that address>` makes one, and its QR code, for the device.'
        : 'On the device: open the link or scan the QR code, or open AimerOS there and type the code.');
      return { out };
    }
    case 'open': return { out: [reply.url] };
    case 'devices': {
      const list = reply.devices || [];
      const out = list.map((d) => `${d.id === reply.current ? '*' : ' '} ${d.id}  ${d.kind === 'local' ? 'this machine' : 'device'}  ${d.name}  paired ${ago(d.created)}  seen ${ago(d.seen)}`);
      return { out, note: reply.auth === 'off' ? 'pairing is off (AIMEROS_AUTH=off): anyone who reaches this AimerOS gets in' : undefined };
    }
    case 'devices.revoke': return { out: [`revoked ${reply.name} (${reply.id})`] };
    case 'devices.rename': return { out: [`${reply.id} is now ${reply.name}`] };
    default: return { out: [JSON.stringify(reply)] };
  }
}

module.exports = { parse, format, pluginSkill, PLUGIN_MARK, USAGE };
