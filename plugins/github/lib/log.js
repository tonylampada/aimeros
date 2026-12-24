// The part of a GitHub Actions job log worth reading when the job failed: the command of the step that broke
// and the lines before its error. Pure: text in, { command, lines, error, exit, more } out.
const STAMP = /^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/;
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;

function excerpt(text, max = 40) {
  const all = String(text || '').split(/\r?\n/).map((l) => l.replace(STAMP, '').replace(ANSI, ''));
  // The last error the runner printed ends the step that failed; its `Run …` group starts it.
  let end = -1;
  for (let i = all.length - 1; i >= 0; i--) if (all[i].startsWith('##[error]')) { end = i; break; }
  if (end < 0) {
    const tail = all.filter((l) => l.trim() && !l.startsWith('##[')).slice(-max);
    return { command: null, lines: tail, error: null, exit: null, more: Math.max(0, all.length - tail.length) };
  }
  // Errors come in a run (one per annotation, then "Process completed with exit code 1."): take them all.
  let first = end;
  while (first > 0 && all[first - 1].startsWith('##[error]')) first--;
  let start = 0, command = null;
  for (let i = first - 1; i >= 0; i--) if (all[i].startsWith('##[group]Run ')) { start = i; command = all[i].slice('##[group]Run '.length).trim(); break; }
  // After the group's header come the step's own settings (shell:, env:) up to ##[endgroup]: not output.
  let from = start;
  if (command != null) { const e = all.indexOf('##[endgroup]', start); from = e >= 0 && e < first ? e + 1 : start + 1; }
  const body = all.slice(from, first).filter((l) => !/^##\[(group|endgroup|command|debug)\]/.test(l));
  while (body.length && !body[body.length - 1].trim()) body.pop();
  while (body.length && !body[0].trim()) body.shift();
  const errors = all.slice(first, end + 1).map((l) => l.slice('##[error]'.length).trim());
  const done = errors.map((e) => /exit code (\d+)/.exec(e)).find(Boolean);
  const said = errors.filter((e) => !/^Process completed with exit code \d+\.?$/.test(e));
  return { command, lines: body.slice(-max), error: said.join('\n') || null, exit: done ? Number(done[1]) : null, more: Math.max(0, body.length - max) };
}

module.exports = { excerpt };
