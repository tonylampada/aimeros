// The schedule runner: finds schedules in the folders of known spaces, starts the due ones as tabs, watches
// each run to its end and keeps the history in the store (docs/internals.md, "Schedules").
// Everything it touches comes in through `deps`, so tests drive it with a fake clock and fake terminals.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const schedule = require('./schedule');

const SQUARES = 30;
const FAILED = ['fail', 'timeout'];
const SENTINEL = /^── exit (-?\d+) ──\s*$/;
// A shell run: the script, a line that says how it ended, its code in a file the runner watches, then a shell
// so a failed run's tab stays open on its output.
const WRAP = 'bash "$1"; c=$?; printf \'\\n\\033[2m── exit %s ──\\033[0m\\n\' "$c"; echo "$c" > "$2"; exec bash';
const fail = (status, message) => Object.assign(new Error(message), { status });
const home = (p) => (p === '~' || (p || '').startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p || '');
const runId = () => `r${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;

// The line a shell run ends on: the last one with text before the exit line.
function shellSummary(text) {
  const lines = String(text || '').split('\n').map((l) => l.replace(/\s+$/, ''));
  let end = lines.length;
  for (let i = lines.length - 1; i >= 0; i--) if (SENTINEL.test(lines[i])) { end = i; break; }
  for (let i = end - 1; i >= 0; i--) if (lines[i].trim()) return lines[i].trim().slice(0, 200);
  return '';
}
// What the terminal showed, cut after the exit line (the shell's prompt that follows is not the run's).
function shellOutput(text) {
  const lines = String(text || '').split('\n');
  for (let i = lines.length - 1; i >= 0; i--) if (SENTINEL.test(lines[i])) return lines.slice(0, i + 1).join('\n').replace(/\s+$/, '') + '\n';
  return String(text || '');
}

/**
 * deps:
 *   store                        lib/store.js
 *   spaces()                     [{id, name, folder}], herdr's order
 *   term(address)                the raw live terminal, or null
 *   open(space, argv, opts)      → {tab, terminal}: a new tab in the space (ctx.tabs.open)
 *   close(space, tab)            closes the tab unless it is the space's last (ctx.tabs.close with keepSpace)
 *   kill(terminal), read(terminal) → text, transcript(terminal) → {transcript: path, summary}
 *   runDir                       where shell output and exit codes are kept
 *   now(), later(fn, ms)         the clock; tests pass their own
 *   grace                        ms a successful run's tab stays before it closes
 */
function create(deps) {
  const { store, runDir, now = Date.now, later = (fn, ms) => setTimeout(fn, ms).unref(), grace = 10000 } = deps;
  const runner = new EventEmitter();
  const cache = new Map();   // file → parse, by mtime
  const seen = new Map();    // schedule id → when it was first seen: the anchor before its first run
  const live = new Map();    // run id → {run, sched, seenWorking}
  let list = [];             // the last scan
  let last = '';
  fs.mkdirSync(runDir, { recursive: true });

  const runsOf = (id) => (store.state.runs || {})[id] || [];
  const exitFile = (id) => path.join(runDir, `${id}.exit`);
  const outFile = (id) => path.join(runDir, `${id}.txt`);

  // ---- discovery ----
  // A schedule belongs to the first space whose folder holds it. Folders seen once are kept, so a schedule whose
  // space is gone still shows, as an orphan, and comes back to life when a space opens on that folder again.
  function scan() {
    const spaces = deps.spaces().filter((s) => s.folder).map((s) => ({ ...s, folder: path.resolve(home(s.folder)) }));
    const owner = new Map();
    for (const s of spaces) if (!owner.has(s.folder)) owner.set(s.folder, s);
    const folders = new Set([...owner.keys(), ...(store.state.folders || [])]);
    const out = [];
    for (const folder of folders) {
      const found = schedule.scan(folder, cache);
      if (found.length && !(store.state.folders || []).includes(folder)) store.apply({ op: 'sched.folder', folder });
      const sp = owner.get(folder) || null;
      for (const s of found) {
        if (!seen.has(s.id)) seen.set(s.id, now());
        out.push({ ...s, space: sp ? sp.id : null, spaceName: sp ? sp.name : null, orphan: !sp });
      }
    }
    list = out;
    changed();
    return list;
  }
  const anchor = (s) => { const r = runsOf(s.id); return r.length ? r[r.length - 1].started : seen.get(s.id); };
  const active = (s) => !s.orphan && !s.paused && !s.error && s.spec;
  const running = (id) => [...live.values()].find((l) => l.run.schedule === id) || null;

  // ---- the summary every view reads: the state's `schedules` and GET /api/schedules ----
  function summary(s) {
    const r = runsOf(s.id);
    const done = r.filter((x) => x.ended);
    const lastRun = done[done.length - 1] || null;
    const cur = running(s.id);
    return {
      id: s.id, name: s.name, kind: s.kind, folder: s.folder, rel: s.rel, file: s.file,
      space: s.space, spaceName: s.spaceName, orphan: s.orphan,
      every: s.every, when: s.when, paused: s.paused, error: s.error, timeout: s.timeout, notify: s.notify,
      description: s.description || '', preview: (s.body || '').slice(0, 20000),
      next: active(s) ? schedule.nextAfter(s.spec, Math.max(anchor(s), 0)) : null,
      running: cur ? cur.run.id : null,
      last: lastRun ? { id: lastRun.id, result: lastRun.result, ended: lastRun.ended, summary: lastRun.summary || '' } : null,
      runs: r.slice(-SQUARES).map(square),
      unacked: s.notify === 'never' ? 0 : r.filter((x) => FAILED.includes(x.result) && !x.acked).length,
    };
  }
  const square = (x) => ({ id: x.id, result: x.ended ? x.result : 'running', started: x.started, ended: x.ended, terminal: x.terminal || null, tab: x.tab || null, summary: x.summary || '' });
  runner.summaries = () => list.map(summary);
  runner.state = () => {
    const all = runner.summaries();
    return { list: all, failures: all.reduce((n, s) => n + s.unacked, 0) };
  };
  function changed() {
    const s = JSON.stringify(runner.state());
    if (s !== last) { last = s; runner.emit('change'); }
  }

  // ---- starting ----
  async function start(s, trigger) {
    if (s.orphan) throw fail(409, `${s.name} has no space: open a space on ${s.folder} first`);
    if (s.error) throw fail(409, `${s.name}: ${s.error}`);
    if (running(s.id)) throw fail(409, `${s.name} is still running`);
    const id = runId();
    const argv = s.kind === 'shell' ? ['bash', '-c', WRAP, 'aimeros-run', s.file, exitFile(id)] : ['claude', s.body];
    const entry = { run: { id, schedule: s.id, folder: s.folder, rel: s.rel, name: s.name, kind: s.kind, space: s.space, trigger, started: now() }, sched: s, seenWorking: false };
    live.set(id, entry); // held before the tab opens, so a tick meanwhile sees it running
    try {
      const made = await deps.open(s.space, argv, { name: s.name, labels: { 'aimeros.run': id } });
      Object.assign(entry.run, { terminal: made.terminal, tab: made.tab });
    } catch (e) {
      live.delete(id);
      store.apply({ op: 'run.start', run: entry.run });
      end(entry, 'fail', { summary: `could not start: ${e.message}` });
      throw e;
    }
    store.apply({ op: 'run.start', run: entry.run });
    changed();
    return entry.run;
  }
  runner.run = (s, trigger = 'manual') => start(s, trigger);

  // One tick: rescan, then start what is due. A due schedule that is still running gets a `skipped` run, which
  // moves its anchor so the slot is not tried again.
  runner.tick = async () => {
    scan();
    for (const s of list) {
      if (!active(s) || !schedule.due(s.spec, anchor(s), now())) continue;
      if (running(s.id)) {
        const t = now();
        store.apply({ op: 'run.start', run: { id: runId(), schedule: s.id, folder: s.folder, rel: s.rel, name: s.name, kind: s.kind, space: s.space, trigger: 'due', started: t } });
        const r = runsOf(s.id);
        store.apply({ op: 'run.end', schedule: s.id, id: r[r.length - 1].id, ended: t, result: 'skipped', summary: 'the previous run was still going' });
        continue;
      }
      await start(s, 'due').catch((e) => console.error('schedule', s.name, e.message));
    }
    changed();
  };

  // ---- watching ----
  function end(entry, result, extra = {}) {
    live.delete(entry.run.id);
    const t = now();
    store.apply({ op: 'run.end', schedule: entry.run.schedule, id: entry.run.id, ended: t, duration: t - entry.run.started, result, ...extra });
    try { fs.rmSync(exitFile(entry.run.id), { force: true }); } catch {}
    const notify = entry.sched.notify || 'on-fail';
    if (notify === 'always' || (notify === 'on-fail' && FAILED.includes(result))) runner.emit('notify', { ...entry.run, result, ...extra });
    if (result === 'ok' && entry.run.tab) later(() => Promise.resolve(deps.close(entry.run.space, entry.run.tab)).catch(() => {}), grace);
    changed();
  }

  async function finishShell(entry, code) {
    let text = '';
    try { text = await deps.read(entry.run.terminal); } catch {}
    if (!SENTINEL.test(shellOutput(text).trim().split('\n').pop() || '') && code != null) {
      await new Promise((r) => setTimeout(r, 300)); // the exit line may not be drawn yet
      try { text = await deps.read(entry.run.terminal); } catch {}
    }
    try { fs.writeFileSync(outFile(entry.run.id), shellOutput(text)); } catch {}
    return { summary: shellSummary(text), output: outFile(entry.run.id) };
  }
  async function finishClaude(entry) {
    try { return await deps.transcript(entry.run.terminal); } catch { return {}; }
  }

  let watching = false;
  runner.watch = async () => {
    if (watching) return;
    watching = true;
    try {
      for (const entry of [...live.values()]) {
        const { run, sched } = entry;
        if (!run.terminal) continue; // still opening
        const t = deps.term(run.terminal);
        const over = now() - run.started > (sched.timeout || 30 * 60e3);
        if (run.kind === 'shell') {
          let code = null;
          try { code = parseInt(fs.readFileSync(exitFile(run.id), 'utf8'), 10); } catch {}
          if (Number.isInteger(code)) {
            const got = await finishShell(entry, code);
            end(entry, code === 0 ? 'ok' : 'fail', { exit: code, ...got });
          } else if (!t) end(entry, 'fail', { summary: 'the terminal ended before the script did' });
          else if (over) {
            const got = await finishShell(entry, null);
            await deps.kill(run.terminal);
            end(entry, 'timeout', { ...got, summary: `timed out after ${fmt(sched.timeout)}` });
          }
          continue;
        }
        // Claude: done is a pass, error a failure; blocked is left to the timeout.
        const st = t && t.status && t.status.state;
        if (st === 'working') entry.seenWorking = true;
        if (st === 'done' || (st === 'idle' && entry.seenWorking)) end(entry, 'ok', await finishClaude(entry));
        else if (st === 'error') end(entry, 'fail', { ...(await finishClaude(entry)), summary: (t.status.msg || 'the agent reported an error').slice(0, 200) });
        else if (!t) end(entry, 'fail', { summary: 'the agent ended before it finished' });
        else if (over) {
          const got = await finishClaude(entry);
          await deps.kill(run.terminal);
          end(entry, 'timeout', { ...got, summary: `timed out${st === 'blocked' ? ' while blocked' : ''} after ${fmt(sched.timeout)}` });
        }
      }
    } finally { watching = false; }
  };
  const fmt = (ms) => (ms % 3600e3 === 0 ? `${ms / 3600e3}h` : ms % 60e3 === 0 ? `${ms / 60e3}m` : `${Math.round(ms / 1000)}s`);

  // `aimeros run fail "reason"` from inside a run's terminal.
  runner.failRun = async (terminal, reason) => {
    const entry = [...live.values()].find((l) => l.run.terminal === terminal);
    if (!entry) throw fail(404, 'this terminal is not a running schedule');
    const got = entry.run.kind === 'claude' ? await finishClaude(entry) : {};
    end(entry, 'fail', { ...got, summary: String(reason || 'the agent marked the run failed').slice(0, 200), reason: String(reason || '') });
    return entry.run.id;
  };

  // Runs the store says are open from before a restart: watched again when their terminal lives, else ended.
  runner.adopt = () => {
    scan();
    for (const [sid, r] of Object.entries(store.state.runs || {})) {
      for (const run of r) {
        if (run.ended || live.has(run.id)) continue;
        const sched = list.find((s) => s.id === sid) || { notify: 'on-fail', timeout: 30 * 60e3 };
        const entry = { run, sched, seenWorking: true };
        if (run.terminal && deps.term(run.terminal)) live.set(run.id, entry);
        else end(entry, 'fail', { summary: 'AimerOS restarted and the run was gone' });
      }
    }
  };

  // ---- lookups ----
  runner.list = () => list;
  runner.scan = scan;
  runner.runOf = (terminal) => { for (const l of live.values()) if (l.run.terminal === terminal) return l.run; return null; };
  runner.findRun = (id) => {
    for (const r of Object.values(store.state.runs || {})) { const x = r.find((y) => y.id === id); if (x) return x; }
    return null;
  };
  runner.runs = (id) => runsOf(id);
  runner.ack = (ids) => { store.apply({ op: 'run.ack', ...(ids ? { ids } : {}) }); changed(); };

  // The run's output once it is over: a shell run's captured screen, a Claude run's transcript path.
  runner.output = (run) => {
    if (run.kind === 'shell') {
      let text = '';
      try { text = fs.readFileSync(run.output || outFile(run.id), 'utf8'); } catch {}
      return { kind: 'text', text };
    }
    return { kind: 'chat', path: run.transcript || null };
  };

  // Pause or resume: `paused:` is written into the file, which stays the one source of truth.
  runner.pause = (s, paused) => {
    const text = fs.readFileSync(s.file, 'utf8');
    fs.writeFileSync(s.file, schedule.setPaused(text, s.ext, paused));
    scan();
    return (list.find((x) => x.id === s.id) || {}).paused;
  };

  return runner;
}

module.exports = { create, shellSummary, shellOutput, WRAP };
