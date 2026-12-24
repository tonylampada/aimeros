// What the user or an agent names a pull request or an issue by, and a git remote, both as owner/repo.
// Pure: no git, no network (the backend does those).
const OWNER = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})';
const NAME = '[A-Za-z0-9._-]{1,100}';
const REPO = new RegExp(`^${OWNER}/${NAME}$`);
const isRepo = (s) => typeof s === 'string' && REPO.test(s) && !/\/\.{1,2}$/.test(s);
const num = (s) => { const n = Number(s); return Number.isSafeInteger(n) && n > 0 && n < 2 ** 31 ? n : null; };

// parseRef(text) → { host, repo, n, kind } or null. `kind` is "pr" or "issue" when the text says which (a URL
// does), else null. `repo` is null for a bare number: the caller takes it from a git remote. `host` is null
// unless the text was a URL.
//   https://github.com/o/r/pull/123/files#diff-…   o/r/pull/123   o/r#123   #123   123
function parseRef(text) {
  const s = String(text == null ? '' : text).trim();
  if (!s) return null;
  let m = /^#?(\d+)$/.exec(s);
  if (m) { const n = num(m[1]); return n && { host: null, repo: null, n, kind: null }; }
  m = new RegExp(`^(${OWNER}/${NAME})#(\\d+)$`).exec(s);
  if (m) { const n = num(m[2]); return n && isRepo(m[1]) ? { host: null, repo: m[1], n, kind: null } : null; }
  let host = null, rest = s;
  m = /^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?::\d+)?\/(.+)$/i.exec(s);
  if (m) { host = m[1].toLowerCase().replace(/^www\./, ''); rest = m[2]; }
  else if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return null;
  m = new RegExp(`^(${OWNER}/${NAME})/(pull|pulls|issues)/(\\d+)(?:[/?#].*)?$`).exec(rest);
  if (!m || !isRepo(m[1])) return null;
  const n = num(m[3]);
  return n && { host, repo: m[1], n, kind: m[2] === 'issues' ? 'issue' : 'pr' };
}

// parseRemote(url) → { host, repo } or null: what `git remote get-url` prints, in any of its spellings.
//   git@github.com:o/r.git   ssh://git@github.com/o/r.git   https://user:token@github.com/o/r   git://github.com/o/r.git
function parseRemote(url) {
  const s = String(url == null ? '' : url).trim();
  let m = /^(?:[a-z][a-z0-9+.-]*:\/\/)(?:[^@/]*@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(s);
  if (!m) m = /^(?:[^@/\s]+@)?([^/:\s]+):(?!\/)(.+)$/.exec(s); // scp style: host:path
  if (!m) return null;
  const repo = m[2].replace(/\/+$/, '').replace(/\.git$/i, '');
  return isRepo(repo) ? { host: m[1].toLowerCase(), repo } : null;
}

module.exports = { parseRef, parseRemote, isRepo };
