// The GitHub plugin's backend (docs/plugins.md): pull requests and issues for its views, read and written
// through the gh CLI that is logged in on this machine (lib/gh.js). Mounted at /api/plugins/github/ while the
// plugin is enabled. Reads are cached briefly; a diff is asked once per head commit; every write is a POST.
// A merge, a draft made ready and auto-merge are the user's alone: asked from the pane, after a confirm.
const fs = require('fs');
const path = require('path');
const { parseRef, parseRemote, isRepo } = require('./lib/ref');
const shape = require('./lib/shape');
const Q = require('./lib/queries');
const makeGh = require('./lib/gh');
const { excerpt } = require('./lib/log');

const TTL = 20000;            // how long a pull request, an issue or a list is kept
const PAGE = 50;              // pull requests a page of a list
const BODY_MAX = 65536;       // GitHub's own limit on a comment
const FILE_MAX = 2 * 1024 * 1024;
const EVENTS = new Set(['COMMENT', 'APPROVE', 'REQUEST_CHANGES']);
const METHODS = new Set(['merge', 'squash', 'rebase']);
const TITLE_MAX = 256;        // a commit's first line
const DONE_FOR = 10 * 60000;  // how long a merge made here is said over GitHub's search, which learns of it late
const USAGE = 'a URL, owner/repo#123 or a number';

// One per server: the plugin's own state, made when it is loaded and gone when it is turned off.
function make(ctx) {
  const gh = makeGh(ctx);
  const fail = ctx.fail;

  // ---- a small cache: answers by key, the newest `max` of them, each for `ttl` ms (0: for as long as it stays) ----
  function cache(max, ttl) {
    const m = new Map();
    return {
      get(key, fresh, load) {
        const hit = m.get(key);
        if (hit && !fresh && (!ttl || Date.now() - hit.at < ttl)) { m.delete(key); m.set(key, hit); return hit.value; }
        // The promise is kept, so two asks at once are one call to GitHub. A failure is not kept.
        const value = Promise.resolve().then(load);
        const rec = { at: Date.now(), value };
        m.set(key, rec);
        value.catch(() => { if (m.get(key) === rec) m.delete(key); });
        while (m.size > max) m.delete(m.keys().next().value);
        return value;
      },
      drop(prefix) { for (const k of [...m.keys()]) if (k.startsWith(prefix)) m.delete(k); },
    };
  }
  const meta = cache(60, TTL), diffs = cache(12, 0), blobs = cache(80, 0), runs = cache(60, 0);

  // ---- what a request names ----
  function target(q) {
    const repo = String(q.repo || ''), n = Number(q.n);
    if (!isRepo(repo)) throw fail(400, 'need repo: owner/repo');
    if (!Number.isSafeInteger(n) || n <= 0) throw fail(400, 'need n: the number of the pull request or issue');
    const [owner, name] = repo.split('/');
    return { repo, n, owner, name, key: `${gh.host()}/${repo.toLowerCase()}#${n}` };
  }
  const words = (v, what = 'body') => {
    const s = typeof v === 'string' ? v.trim() : '';
    if (!s) throw fail(400, `need ${what}: what to say`);
    if (s.length > BODY_MAX) throw fail(400, `${what} is over ${BODY_MAX} characters`);
    return s;
  };
  const sha = (v) => (typeof v === 'string' && /^[0-9a-f]{7,64}$/i.test(v) ? v : null);
  // Where a line comment sits: { path, line, side, start_line?, start_side? } as GitHub's REST API names them.
  function place(c) {
    const file = typeof c.path === 'string' ? c.path : '';
    const line = Number(c.line), start = c.startLine == null ? null : Number(c.startLine);
    if (!file || file.startsWith('/') || file.split('/').includes('..')) throw fail(400, 'need path: the file the comment is on');
    if (!Number.isSafeInteger(line) || line <= 0) throw fail(400, 'need line: the line the comment is on');
    const side = c.side === 'LEFT' ? 'LEFT' : 'RIGHT';
    const at = { path: file, line, side };
    if (start != null) {
      if (!Number.isSafeInteger(start) || start <= 0 || start > line) throw fail(400, 'startLine: a line at or above line');
      if (start < line) { at.start_line = start; at.start_side = side; }
    }
    return at;
  }

  // ---- a bare number's repository: the origin of the folder the caller is in, else of the space's ----
  async function remoteOf(dir) {
    if (!dir || !path.isAbsolute(dir)) return null;
    const git = async (...a) => { try { const r = await ctx.exec('git', ['-C', dir, ...a], { timeout: 5000 }); return r.code === 0 ? r.stdout.trim() : ''; } catch { return ''; } };
    const names = (await git('remote')).split('\n').filter(Boolean);
    // origin first; a fork's upstream is where its pull requests usually are, but origin is what was cloned.
    for (const name of ['origin', ...names.filter((x) => x !== 'origin')]) {
      if (!names.includes(name)) continue;
      const r = parseRemote(await git('remote', 'get-url', name));
      if (r && r.host === gh.host()) return r.repo;
    }
    return null;
  }
  async function resolve(text, { cwd, who } = {}) {
    const ref = parseRef(text);
    if (!ref) throw fail(400, `not a pull request or issue: "${String(text).slice(0, 80)}". Give ${USAGE}`);
    if (ref.host && ref.host !== gh.host()) throw fail(400, `${ref.host} is not the host this plugin talks to (${gh.host()}): change it in Settings → Plugins`);
    let repo = ref.repo;
    if (!repo) {
      let folder = null;
      try { folder = who && (who.space || who.terminal) ? ctx.spaceFor(who).folder : null; } catch {}
      repo = (await remoteOf(cwd)) || (await remoteOf(folder));
      if (!repo) throw fail(400, `#${ref.n} of which repository? No ${gh.host()} remote in ${cwd || folder || 'this space'}: give owner/repo#${ref.n} or a URL`);
    }
    return { kind: ref.kind, repo, n: ref.n, url: `https://${gh.host()}/${repo}/${ref.kind === 'issue' ? 'issues' : 'pull'}/${ref.n}` };
  }

  // ---- reads ----
  // gh answers the same for a repository that is not there and for one it may not see.
  const ask = async (query, t) => {
    const data = await gh.graphql(query, { owner: t.owner, name: t.name, n: t.n });
    if (!data.repository) throw fail(404, `no repository ${t.repo} on ${gh.host()}, or gh has no access to it`);
    return data;
  };
  const getPr = (t, fresh) => meta.get(`pr ${t.key}`, fresh, async () => {
    const pr = shape.pr(await ask(Q.PR, t));
    if (!pr) throw fail(404, `${t.repo} has no pull request #${t.n}`);
    return pr;
  });
  const getIssue = (t, fresh) => meta.get(`issue ${t.key}`, fresh, async () => {
    const issue = shape.issue(await ask(Q.ISSUE, t));
    if (!issue) throw fail(404, `${t.repo} has no issue #${t.n}`);
    return issue;
  });
  // The whole diff in one call. Past GitHub's limit for that (20 000 lines, 300 files) it refuses, and the diff
  // is put together from the files' own patches instead; a file too big for a patch then has none.
  async function loadDiff(t) {
    try { return { source: 'diff', diff: await gh.rest(`repos/${t.repo}/pulls/${t.n}`, { accept: 'application/vnd.github.diff' }) }; }
    catch (e) { if (![406, 422, 500, 503].includes(e.status)) throw e; }
    const lines = (await gh.rest(`repos/${t.repo}/pulls/${t.n}/files?per_page=100`, { paginate: true, jq: '.[] | {filename, previous_filename, status, patch}' })).split('\n').filter(Boolean);
    let diff = '';
    for (const l of lines) {
      const f = JSON.parse(l), from = f.previous_filename || f.filename;
      diff += `diff --git a/${from} b/${f.filename}\n`;
      if (f.status === 'added') diff += 'new file mode 100644\n';
      if (f.status === 'removed') diff += 'deleted file mode 100644\n';
      if (f.status === 'renamed') diff += `rename from ${from}\nrename to ${f.filename}\n`;
      if (!f.patch) continue;
      diff += `--- ${f.status === 'added' ? '/dev/null' : `a/${from}`}\n+++ ${f.status === 'removed' ? '/dev/null' : `b/${f.filename}`}\n${f.patch}\n`;
    }
    return { source: 'files', diff };
  }

  // ---- what this machine remembers of a pull request: the files marked viewed, the comments not yet sent ----
  const localFile = () => path.join(ctx.dataDir, 'local.json');
  const readLocal = () => { try { const v = JSON.parse(fs.readFileSync(localFile(), 'utf8')); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
  function writeLocal(all) {
    const keys = Object.keys(all);
    // The 300 pull requests touched last.
    for (const k of keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0)).slice(0, Math.max(0, keys.length - 300))) delete all[k];
    const tmp = `${localFile()}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all));
    fs.renameSync(tmp, localFile());
  }
  // A comment that waits for the review: on a line, or (`to`) an answer in a thread that is already there.
  const draft = (d) => {
    const rest = { body: String(d.body || '').slice(0, BODY_MAX), at: Number(d.at) || Date.now() };
    if (d.to == null) return { ...place(d), startLine: d.startLine == null ? undefined : Number(d.startLine), ...rest };
    const to = Number(d.to);
    if (!Number.isSafeInteger(to) || to <= 0) throw fail(400, 'to: the id of the comment a draft answers');
    return { to, thread: String(d.thread || '').slice(0, 200), ...rest };
  };
  const localOf = (t) => { const v = readLocal()[t.key] || {}; return { viewed: v.viewed && typeof v.viewed === 'object' ? v.viewed : {}, drafts: Array.isArray(v.drafts) ? v.drafts : [] }; };

  const post = (t, route, body) => gh.json(`repos/${t.repo}/${route}`, { method: 'POST', body }).then((r) => { meta.drop(`pr ${t.key}`); meta.drop(`issue ${t.key}`); return r; });
  const said = (r) => ({ ok: true, id: r.id || null, url: r.html_url || null });

  // ---- merging, making ready, auto-merge: the user's alone ----
  // The view says the user confirmed it, and a browser is behind the request: the `aimeros` command and a script
  // send no Origin, so no verb and no agent merges. (A bar, not a wall: whatever runs as the user on this
  // machine could run gh itself.) Checked after the request is well-formed and before anything is asked of GitHub.
  const byUser = (body, req, what) => {
    if (body.confirm !== true) throw fail(428, `not done: ${what} only after the user confirmed it`);
    if (!req || !req.headers || !req.headers.origin) throw fail(403, `not done: ${what} from the pane, by the user`);
  };
  // The commit a merge writes: its method, and for a squash or a merge commit the words the user saw.
  function commit(body) {
    const method = String(body.method || '').toLowerCase(), head = sha(body.sha);
    if (!METHODS.has(method)) throw fail(400, 'need method: merge, squash or rebase');
    if (!head) throw fail(400, 'need sha: the head commit the user saw');
    const text = (v, what, max) => {
      if (v == null) return null;
      if (typeof v !== 'string') throw fail(400, `${what}: text`);
      if (v.trim().length > max) throw fail(400, `${what} is over ${max} characters`);
      return v.trim();
    };
    const title = text(body.title, 'title', TITLE_MAX), message = text(body.body, 'body', BODY_MAX);
    if (title != null && /[\r\n]/.test(title)) throw fail(400, 'title: one line');
    // A rebase keeps the commits as they are: there are no words to give. An empty title is GitHub's own.
    return { method: method.toUpperCase(), sha: head, ...(method === 'rebase' ? {} : { title: title || null, body: message }) };
  }
  // What was merged or made ready here, said over the lists for a while: GitHub's search still answers "open"
  // (or "draft") for some seconds after. `stamp` moves at each: an open list asks whether it should read again.
  const done = new Map();
  let stamp = 0;
  function did(t, state) {
    stamp = Date.now();
    if (state) done.set(t.key, { state, at: stamp });
    for (const [k, v] of done) if (stamp - v.at > DONE_FOR) done.delete(k);
    meta.drop(`pr ${t.key}`); meta.drop(`issue ${t.key}`); meta.drop('prs ');
  }
  const seen = (page) => (!done.size ? page : { ...page, rows: page.rows.map((r) => {
    const d = done.get(`${gh.host()}/${String(r.repo).toLowerCase()}#${r.n}`);
    return d && Date.now() - d.at < DONE_FOR && (r.state === 'draft' || (r.state === 'open' && d.state === 'merged')) ? { ...r, state: d.state } : r;
  }) });
  // The pull request as GitHub has it now, for its id and its branch: a write is never made from what was kept.
  const mine = async (t) => { const pr = await getPr(t, true); if (!pr.id) throw fail(502, 'GitHub did not say which pull request that is'); return pr; };

  return {
    resolve, status: gh.status, hint: gh.hint,
    routes(router) {
      // Is gh there and logged in? The views ask first, and say what to run when it is not.
      router.get('/status', async ({ query }) => { const s = await gh.status(!!query.fresh); return { ...s, hint: s.loggedIn ? null : s.installed ? gh.hint() : 'https://cli.github.com' }; });
      router.get('/resolve', async ({ query }) => resolve(query.ref, { cwd: query.cwd, who: { space: query.space, terminal: query.terminal } }));

      router.get('/pr', async ({ query }) => getPr(target(query), !!query.fresh));
      router.get('/pr/diff', async ({ query }) => {
        const t = target(query);
        // A diff belongs to a pair of commits: asked again only when the head or the base moved.
        const at = sha(query.sha) && sha(query.base) ? `${query.sha}..${query.base}` : null;
        const pr = at ? null : await getPr(t);
        const key = `${t.key}@${at || `${pr.headSha}..${pr.baseSha}`}`;
        return diffs.get(key, false, () => loadDiff(t));
      });
      // A file as it is at a commit: the lines between two hunks, when the user unfolds them.
      router.get('/pr/file', async ({ query }) => {
        const t = target({ ...query, n: query.n || 1 });
        const ref = sha(query.ref), file = String(query.path || '');
        if (!ref) throw fail(400, 'need ref: a commit');
        if (!file || file.startsWith('/') || file.split('/').includes('..')) throw fail(400, 'need path: a file of the repository');
        return blobs.get(`${gh.host()}/${t.repo}@${ref}:${file}`, false, async () => {
          const text = await gh.rest(`repos/${t.repo}/contents/${file.split('/').map(encodeURIComponent).join('/')}?ref=${ref}`, { accept: 'application/vnd.github.raw+json' });
          if (text.length > FILE_MAX) throw fail(413, 'the file is too big to unfold here');
          return { path: file, ref, text };
        });
      });
      // One check, opened: where it ran, and for a failed job of GitHub Actions the step that broke with the
      // end of its log. A finished check does not change, so it is asked once.
      router.get('/pr/check', async ({ query }) => {
        const t = target({ ...query, n: query.n || 1 }), id = Number(query.id);
        if (!Number.isSafeInteger(id) || id <= 0) throw fail(400, 'need id: a check run');
        const load = async () => {
          const c = await gh.json(`repos/${t.repo}/check-runs/${id}`);
          const out = { id, name: c.name, status: c.status, conclusion: c.conclusion, url: c.html_url || c.details_url || null, sha: c.head_sha || null, startedAt: c.started_at || null, completedAt: c.completed_at || null,
            app: (c.app && c.app.name) || null, title: (c.output && c.output.title) || null, summary: (c.output && c.output.summary) || null, steps: [], failed: null, runner: null, log: null, annotations: [] };
          const bad = ['failure', 'timed_out', 'startup_failure', 'action_required'].includes(c.conclusion);
          if (c.output && c.output.annotations_count) {
            try { out.annotations = (await gh.json(`repos/${t.repo}/check-runs/${id}/annotations?per_page=30`)).filter((a) => a.annotation_level !== 'notice').slice(0, 12).map((a) => ({ path: a.path, line: a.start_line, level: a.annotation_level, message: String(a.message || '').slice(0, 2000), title: a.title || null })); } catch {}
          }
          if (c.app && c.app.slug === 'github-actions') {
            // A check run of Actions is a job, under the same number.
            try {
              const j = await gh.json(`repos/${t.repo}/actions/jobs/${id}`);
              out.runner = j.runner_name || (Array.isArray(j.labels) && j.labels[0]) || null;
              out.workflow = j.workflow_name || null;
              out.steps = (j.steps || []).map((s) => ({ n: s.number, name: s.name, status: s.status, conclusion: s.conclusion }));
              const f = out.steps.find((s) => s.conclusion === 'failure' || s.conclusion === 'timed_out');
              if (f) out.failed = { n: f.n, of: out.steps.length, name: f.name };
            } catch {}
            if (bad) { try { out.log = excerpt(await gh.rest(`repos/${t.repo}/actions/jobs/${id}/logs`)); } catch (e) { out.logError = e.message; } }
          }
          return { done: c.status === 'completed', out };
        };
        const key = `${gh.host()}/${t.repo} check ${id}`;
        const r = await runs.get(key, !!query.fresh, load);
        if (!r.done) runs.drop(key); // still running: ask again next time
        return r.out;
      });
      router.get('/pr/local', ({ query }) => localOf(target(query)));
      // { viewed?: {path: mark | null}, drafts?: [...] }: marks are merged (null forgets one), drafts replaced.
      router.post('/pr/local', ({ body }) => {
        const t = target(body), all = readLocal(), mine = localOf(t);
        if (body.viewed && typeof body.viewed === 'object') {
          for (const [k, v] of Object.entries(body.viewed)) { if (v == null || v === false) delete mine.viewed[k]; else mine.viewed[k] = String(v).slice(0, 80); }
        }
        if (Array.isArray(body.drafts)) mine.drafts = body.drafts.slice(0, 200).map(draft);
        if (!Object.keys(mine.viewed).length && !mine.drafts.length) delete all[t.key];
        else all[t.key] = { ...mine, at: Date.now() };
        writeLocal(all);
        return mine;
      });

      router.get('/issue', async ({ query }) => getIssue(target(query), !!query.fresh));

      // Open pull requests: mine, the ones asked of me, and the repository's (one named, or the space folder's).
      // `q` is what the user typed in the list's search: free text and GitHub's own qualifiers (author:, label:,
      // draft:false), added to each list's search. `scope=repo` keeps mine and asked to the repository too. Each
      // list comes a page of PAGE at a time, with how many there are in all and the cursor of the next page.
      // With words and no repository to keep to there is a fourth list, `found`: the words alone, as GitHub's own
      // search takes them, so one list across repositories (org:acme author:app/acme-bot). It assumes only what a
      // list of pull requests does when the words do not say: pull requests, open ones, the last touched first.
      const OPEN = 'is:pr is:open archived:false sort:updated-desc';
      const LISTS = { mine: () => 'author:@me', asked: () => 'review-requested:@me', here: (repo) => `repo:${repo}`, found: () => '' };
      const typed = (q) => String(q || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      const says = (text, re) => new RegExp(`(^|\\s)-?(${re})`, 'i').test(text);
      const anywhere = (text) => [says(text, '(is|type):(pr|pull-request)\\b') ? '' : 'is:pr', says(text, 'is:(open|closed|merged|unmerged)\\b|state:') ? '' : 'is:open', text, says(text, 'sort:') ? '' : 'sort:updated-desc'].filter(Boolean).join(' ');
      const listQuery = (name, repo, scoped, text) => (name === 'found' ? anywhere(text) : [OPEN, LISTS[name](repo), scoped && repo && name !== 'here' ? `repo:${repo}` : '', text].filter(Boolean).join(' '));
      // One page, kept on its own: asking for the next one never reads the first again.
      const listPage = (q, after, fresh) => meta.get(`prs ${gh.host()} ${q}${after ? ` after ${after}` : ''}`, fresh, async () => shape.page((await gh.graphql(Q.SEARCH, { q, first: PAGE, ...(after ? { after } : {}) })).search));
      const repoOf = async (query) => {
        if (isRepo(query.repo)) return query.repo;
        if (query.space || query.terminal) { try { return await remoteOf(ctx.spaceFor({ space: query.space, terminal: query.terminal }).folder); } catch {} }
        return null;
      };
      router.get('/prs', async ({ query }) => {
        const repo = await repoOf(query), text = typed(query.q), scoped = query.scope === 'repo';
        // Three lists, three calls at once, each kept on its own: one that fails or is slow costs only itself.
        const list = (name) => listPage(listQuery(name, repo, scoped, text), null, !!query.fresh).then((page) => ({ name, page }), (error) => ({ name, error }));
        const got = await Promise.all([list('mine'), list('asked'), ...(repo ? [list('here')] : []), ...(text && !(scoped && repo) ? [list('found')] : [])]);
        const failed = got.filter((g) => g.error);
        // Not logged in, or nothing came at all: that is the answer. One list missing: the others still show.
        if (failed.length && (failed.length === got.length || failed[0].error.reason !== 'github')) throw failed[0].error;
        const out = { repo, viewer: (await gh.status()).user, q: text, scope: scoped && repo ? 'repo' : 'all', mine: [], asked: [], here: [], found: [], pages: {}, failed: Object.fromEntries(failed.map((g) => [g.name, g.error.message])), stamp };
        for (const g of got) if (!g.error) { out[g.name] = seen(g.page).rows; out.pages[g.name] = { total: g.page.total, cursor: g.page.cursor }; }
        return out;
      });
      // Did the user merge or make ready a pull request since a list was read? (`stamp` of GET /prs.)
      router.get('/changed', () => ({ stamp }));
      // The next page of one list: the same search, after the cursor the page before ended on.
      router.get('/prs/page', async ({ query }) => {
        if (!LISTS[query.list]) throw fail(400, 'need list: mine, asked, here or found');
        const after = String(query.after || '');
        if (!after || after.length > 200) throw fail(400, 'need after: the cursor of the page before');
        const repo = await repoOf(query);
        if (query.list === 'here' && !repo) throw fail(400, 'need repo: owner/repo');
        if (query.list === 'found' && !typed(query.q)) throw fail(400, 'need q: what to search for');
        return seen(await listPage(listQuery(query.list, repo, query.scope === 'repo', typed(query.q)), after, !!query.fresh));
      });

      // ---- writes: each one posts to GitHub as the user gh is logged in as ----
      // One comment on a line, sent at once.
      router.post('/pr/comment', async ({ body }) => {
        const t = target(body), commit = sha(body.commit);
        if (!commit) throw fail(400, 'need commit: the head commit the diff was read at');
        return said(await post(t, `pulls/${t.n}/comments`, { body: words(body.body), commit_id: commit, ...place(body) }));
      });
      router.post('/pr/reply', async ({ body }) => {
        const t = target(body), to = Number(body.to);
        if (!Number.isSafeInteger(to) || to <= 0) throw fail(400, 'need to: the id of the comment to answer');
        return said(await post(t, `pulls/${t.n}/comments/${to}/replies`, { body: words(body.body) }));
      });
      // A thread settled, or opened again.
      router.post('/pr/thread', async ({ body }) => {
        const t = target(body), id = typeof body.thread === 'string' && /^[\w=+/-]{4,200}$/.test(body.thread) ? body.thread : null;
        if (!id) throw fail(400, 'need thread: the id of a review thread');
        if (typeof body.resolved !== 'boolean') throw fail(400, 'need resolved: true or false');
        const d = await gh.graphql(body.resolved ? Q.RESOLVE : Q.UNRESOLVE, { id });
        meta.drop(`pr ${t.key}`);
        const th = (d.resolveReviewThread || d.unresolveReviewThread || {}).thread;
        return { ok: true, resolved: th ? !!th.isResolved : body.resolved };
      });
      // A review with its line comments. It is the one write that cannot be taken back, so the view has to say
      // the user confirmed it: without `confirm: true` nothing is sent.
      router.post('/pr/review', async ({ body }) => {
        const t = target(body), event = String(body.event || '').toUpperCase();
        if (!EVENTS.has(event)) throw fail(400, 'need event: COMMENT, APPROVE or REQUEST_CHANGES');
        const comments = (Array.isArray(body.comments) ? body.comments : []).map((c) => ({ ...place(c), body: words(c.body, 'a comment') }));
        const text = typeof body.body === 'string' ? body.body.trim() : '';
        if (text.length > BODY_MAX) throw fail(400, `body is over ${BODY_MAX} characters`);
        if (event !== 'APPROVE' && !text && !comments.length) throw fail(400, event === 'COMMENT' ? 'a comment review needs words or line comments' : 'say what should change');
        if (event === 'REQUEST_CHANGES' && !text) throw fail(400, 'say what should change');
        if (body.confirm !== true) throw fail(428, 'not sent: a review is submitted only after the user confirmed it');
        const send = { event, comments };
        if (text) send.body = text;
        if (sha(body.commit)) send.commit_id = body.commit;
        // Answers in threads that are already there cannot ride in the review itself: they follow it, one by one.
        const replies = (Array.isArray(body.replies) ? body.replies : []).slice(0, 100).map((c) => {
          const to = Number(c.to);
          if (!Number.isSafeInteger(to) || to <= 0) throw fail(400, 'a reply needs to: the id of the comment it answers');
          return { to, body: words(c.body, 'a reply') };
        });
        const r = await post(t, `pulls/${t.n}/reviews`, send);
        const unsent = [];
        for (const c of replies) { try { await post(t, `pulls/${t.n}/comments/${c.to}/replies`, { body: c.body }); } catch (e) { unsent.push({ to: c.to, error: e.message }); } }
        // What was sent is no longer waiting here; an answer that did not go stays.
        const all = readLocal();
        if (all[t.key] && all[t.key].drafts) { all[t.key].drafts = all[t.key].drafts.filter((d) => d.to != null && unsent.some((u) => u.to === d.to)); writeLocal(all); }
        return { ...said(r), unsent };
      });
      // ---- only the user, from the pane (byUser): no verb of the CLI does any of these ----
      // The merge, by the method the user picked, with the words they saw, of the head commit they saw.
      // `deleteBranch`: the head branch goes after it, when it is the repository's own (a fork's is not ours).
      router.post('/pr/merge', async ({ body, req }) => {
        const t = target(body), c = commit(body);
        byUser(body, req, 'a pull request is merged');
        const pr = await mine(t);
        const d = await gh.graphql(Q.MERGE, { id: pr.id, ...c });
        did(t, 'merged');
        const got = (d.mergePullRequest && d.mergePullRequest.pullRequest) || {};
        const out = { ok: true, merged: got.merged !== false, sha: (got.mergeCommit && got.mergeCommit.oid) || null, deleted: false, kept: null };
        if (body.deleteBranch === true) {
          const branch = pr.merge.branch;
          if (!branch) out.kept = 'the branch is in a fork';
          else {
            // Merged is merged: a branch that stayed is said, never thrown. One GitHub already took is gone.
            try { await gh.rest(`repos/${t.repo}/git/refs/heads/${branch.split('/').map(encodeURIComponent).join('/')}`, { method: 'DELETE' }); out.deleted = true; }
            catch (e) { if (e.status === 422 || e.status === 404) out.deleted = true; else out.kept = e.message; }
          }
        }
        return out;
      });
      // A draft, ready for review: its reviewers are told.
      router.post('/pr/ready', async ({ body, req }) => {
        const t = target(body);
        byUser(body, req, 'a draft is made ready for review');
        const pr = await mine(t);
        await gh.graphql(Q.READY, { id: pr.id });
        did(t, 'open');
        return { ok: true };
      });
      // Auto-merge: GitHub merges by itself once the reviews and the required checks are in. On, with the method
      // and the words as for a merge; or off.
      router.post('/pr/automerge', async ({ body, req }) => {
        const t = target(body);
        if (typeof body.enabled !== 'boolean') throw fail(400, 'need enabled: true or false');
        const c = body.enabled ? commit(body) : null;
        byUser(body, req, `auto-merge is turned ${body.enabled ? 'on' : 'off'}`);
        const pr = await mine(t);
        await gh.graphql(c ? Q.AUTO_ON : Q.AUTO_OFF, { id: pr.id, ...c });
        did(t, null);
        return { ok: true, enabled: body.enabled };
      });
      // A comment on the conversation of an issue or of a pull request.
      router.post('/issue/comment', async ({ body }) => { const t = target(body); return said(await post(t, `issues/${t.n}/comments`, { body: words(body.body) })); });
    },
  };
}

let live = null;
exports.routes = (router, ctx) => { live = make(ctx); live.routes(router); };
exports.dispose = () => { live = null; };

// aimeros gh pr <ref> | issue <ref> | prs [owner/repo] [--search "<query>"]. A number alone is a pull request
// or issue of the repository the caller's folder (else the space's) was cloned from. A URL says itself which of
// the two it is. --search opens the list on a search of GitHub's: its words are the list's search field (`q`).
// These open panes and nothing more: there is no verb that merges, approves or posts.
exports.cli = async (verb, { args, cwd, who }, ctx) => {
  if (verb === 'prs') {
    const usage = 'aimeros gh prs [owner/repo] [--search "<query>"]', words = [];
    let q = null;
    for (let i = 0; i < args.length; i++) {
      const m = /^--search(?:=([^]*))?$/.exec(args[i]);
      if (!m) { words.push(args[i]); continue; }
      q = (m[1] != null ? m[1] : args[++i] || '').replace(/\s+/g, ' ').trim();
      if (!q) throw ctx.fail(400, `--search needs a query: ${usage}`);
      if (q.length > 200) throw ctx.fail(400, '--search: 200 characters at most');
    }
    if (words.length > 1 || (words[0] && !isRepo(words[0]))) throw ctx.fail(400, usage);
    return { open: { view: 'prs', params: { ...(words[0] ? { repo: words[0] } : {}), ...(q ? { q } : {}) } } };
  }
  if (verb !== 'pr' && verb !== 'issue') return undefined;
  if (args.length !== 1) throw ctx.fail(400, `aimeros gh ${verb} <${USAGE}>`);
  const r = await live.resolve(args[0], { cwd, who });
  return { open: { view: r.kind || verb, params: { repo: r.repo, n: r.n }, title: `${r.repo}#${r.n}` } };
};

// Settings → Plugins: is gh there, and who is it logged in as.
exports.status = async () => {
  const s = await live.status(true);
  const stored = "The plugin uses the GitHub CLI's login. Nothing is stored in AimerOS.";
  if (s.loggedIn) return { ok: true, text: `Connected as ${s.user}`, detail: `From the gh CLI on this machine · ${s.host}` };
  if (!s.installed) return { ok: false, text: 'gh is not installed', title: 'gh, the GitHub CLI, is not installed on this machine', detail: `${stored} Install it on the server, log in with "gh auth login", then check again.`, hint: 'https://cli.github.com' };
  if (s.loggedIn === false) return { ok: false, text: 'gh is not logged in', title: `gh is not logged in${s.host === 'github.com' ? '' : ` to ${s.host}`} on this machine`, detail: `${stored} Run this in a terminal on the server, then check again.`, hint: live.hint() };
  return { ok: false, text: s.error || 'gh did not answer' };
};
