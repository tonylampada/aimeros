// GitHub's GraphQL answers → the plain objects the views draw. Pure, so it is tested on made-up answers.
const LOCKS = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'cargo.lock', 'go.sum', 'gemfile.lock',
  'poetry.lock', 'uv.lock', 'pipfile.lock', 'composer.lock', 'flake.lock', 'podfile.lock', 'packages.lock.json', 'mix.lock', 'pubspec.lock', 'deno.lock']);
// A file nobody wrote by hand: a lock file, a build's output, a snapshot. The diff shows it last and folded.
function isGenerated(file) {
  const p = String(file || '').toLowerCase(), base = p.split('/').pop();
  return LOCKS.has(base) || /\.(min\.(js|css)|map|snap|pb\.go|g\.dart|lock)$/.test(base) || /_pb2(_grpc)?\.pyi?$/.test(base) || /\.generated\./.test(base)
    || /(^|\/)(dist|build|vendor|node_modules|__snapshots__|\.yarn)\//.test(p);
}

const person = (a) => (a ? { login: a.login || a.name || 'ghost', avatar: a.avatarUrl || null } : { login: 'ghost', avatar: null });
const nodes = (x) => ((x && x.nodes) || []).filter(Boolean);
const lower = (s) => String(s || '').toLowerCase();

// A commit's status roll-up → { state, total, passed, failed, pending, skipped, items }, failures first.
function checks(rollup) {
  const items = nodes(rollup && rollup.contexts).map((c) => {
    if (c.__typename === 'CheckRun') {
      const done = c.status === 'COMPLETED';
      const state = !done ? 'pending' : ({ SUCCESS: 'pass', FAILURE: 'fail', TIMED_OUT: 'fail', CANCELLED: 'fail', ACTION_REQUIRED: 'fail', STARTUP_FAILURE: 'fail', SKIPPED: 'skipped' }[c.conclusion] || 'neutral');
      const took = c.startedAt && c.completedAt ? Math.max(0, Math.round((Date.parse(c.completedAt) - Date.parse(c.startedAt)) / 1000)) : null;
      const wf = c.checkSuite && c.checkSuite.workflowRun && c.checkSuite.workflowRun.workflow;
      return { name: c.name, workflow: (wf && wf.name) || null, state, detail: lower(done ? c.conclusion : c.status), url: c.detailsUrl || null, seconds: took };
    }
    const state = { SUCCESS: 'pass', FAILURE: 'fail', ERROR: 'fail', PENDING: 'pending', EXPECTED: 'pending' }[c.state] || 'neutral';
    return { name: c.context, workflow: null, state, detail: c.description || lower(c.state), url: c.targetUrl || null, seconds: null };
  });
  const n = (s) => items.filter((i) => i.state === s).length;
  const order = { fail: 0, pending: 1, pass: 2, neutral: 3, skipped: 4 };
  items.sort((a, b) => order[a.state] - order[b.state] || String(a.workflow || '').localeCompare(String(b.workflow || '')) || a.name.localeCompare(b.name));
  return { state: !items.length ? 'none' : n('fail') ? 'fail' : n('pending') ? 'pending' : 'pass', total: items.length, passed: n('pass'), failed: n('fail'), pending: n('pending'), skipped: n('skipped') + n('neutral'), items };
}

const CHANGE = { ADDED: 'added', MODIFIED: 'modified', DELETED: 'deleted', RENAMED: 'renamed', COPIED: 'copied', CHANGED: 'changed' };
const who = (r) => (!r ? null : r.__typename === 'Team' ? r.name : r.login || r.name || null);

function timeline(items) {
  const out = [];
  for (const t of items) {
    switch (t.__typename) {
      case 'IssueComment': out.push({ type: 'comment', id: t.id, dbId: t.databaseId, author: person(t.author), html: t.bodyHTML || '', at: t.createdAt, url: t.url }); break;
      case 'PullRequestReview':
        // A review that only carries line comments and was never submitted with words still shows: its state says why.
        out.push({ type: 'review', id: t.id, dbId: t.databaseId, author: person(t.author), state: lower(t.state), html: t.bodyHTML || '', at: t.submittedAt || t.createdAt || null, url: t.url, comments: (t.comments && t.comments.totalCount) || 0 });
        break;
      case 'PullRequestCommit': {
        const c = t.commit || {};
        out.push({ type: 'commit', sha: c.oid, short: c.abbreviatedOid || String(c.oid || '').slice(0, 7), message: c.messageHeadline || '', at: c.committedDate, author: person((c.author && c.author.user) || (c.author && { name: c.author.name })), checks: c.statusCheckRollup ? lower(c.statusCheckRollup.state) : null });
        break;
      }
      case 'MergedEvent': out.push({ type: 'merged', actor: person(t.actor), at: t.createdAt, into: t.mergeRefName || null }); break;
      case 'ClosedEvent': out.push({ type: 'closed', actor: person(t.actor), at: t.createdAt }); break;
      case 'ReopenedEvent': out.push({ type: 'reopened', actor: person(t.actor), at: t.createdAt }); break;
      case 'ReadyForReviewEvent': out.push({ type: 'ready', actor: person(t.actor), at: t.createdAt }); break;
      case 'HeadRefForcePushedEvent': out.push({ type: 'force_push', actor: person(t.actor), at: t.createdAt }); break;
      case 'ReviewRequestedEvent': out.push({ type: 'review_requested', actor: person(t.actor), at: t.createdAt, reviewer: who(t.requestedReviewer) }); break;
      default:
    }
  }
  return out;
}

// data: the answer to the PR query. → the pull request, or null when the repository has none with that number.
function pr(data) {
  const repo = data && data.repository, p = repo && repo.pullRequest;
  if (!p) return null;
  const last = nodes(p.commits)[0];
  const threads = nodes(p.reviewThreads).map((t) => {
    const comments = nodes(t.comments).map((c) => ({ id: c.id, dbId: c.databaseId, author: person(c.author), html: c.bodyHTML || '', at: c.createdAt, url: c.url }));
    const first = nodes(t.comments)[0] || {};
    return {
      id: t.id, path: t.path, side: t.diffSide === 'LEFT' ? 'LEFT' : 'RIGHT',
      // `line` is null once the code under the thread changed: it is then shown as outdated, with its own hunk.
      line: t.line == null ? null : t.line, startLine: t.startLine == null ? null : t.startLine, originalLine: t.originalLine == null ? null : t.originalLine,
      resolved: !!t.isResolved, outdated: !!t.isOutdated, resolvedBy: t.resolvedBy ? t.resolvedBy.login : null,
      hunk: first.diffHunk || null, comments,
    };
  });
  const files = nodes(p.files).map((f) => ({ path: f.path, additions: f.additions || 0, deletions: f.deletions || 0, change: CHANGE[f.changeType] || 'modified', generated: isGenerated(f.path) }));
  return {
    repo: repo.nameWithOwner, n: p.number, url: p.url, title: p.title,
    state: p.merged ? 'merged' : p.closed || p.state === 'CLOSED' ? 'closed' : p.isDraft ? 'draft' : 'open',
    author: person(p.author), createdAt: p.createdAt, updatedAt: p.updatedAt, mergedAt: p.mergedAt || null,
    base: p.baseRefName, head: p.isCrossRepository && p.headRepositoryOwner ? `${p.headRepositoryOwner.login}:${p.headRefName}` : p.headRefName,
    headSha: p.headRefOid, baseSha: p.baseRefOid,
    additions: p.additions || 0, deletions: p.deletions || 0, changedFiles: p.changedFiles || 0,
    mergeable: lower(p.mergeable) || null,
    html: p.bodyHTML || '',
    labels: nodes(p.labels).map((l) => ({ name: l.name, color: l.color })),
    checks: checks(last && last.commit && last.commit.statusCheckRollup),
    review: {
      decision: p.reviewDecision ? lower(p.reviewDecision) : null,
      reviewers: nodes(p.latestReviews).map((r) => ({ ...person(r.author), state: lower(r.state), at: r.submittedAt || null })),
      requested: nodes(p.reviewRequests).map((r) => who(r.requestedReviewer)).filter(Boolean),
    },
    threads, files, filesTotal: (p.files && p.files.totalCount) || files.length,
    timeline: timeline(nodes(p.timelineItems)),
    viewer: { login: (data.viewer && data.viewer.login) || null, isAuthor: !!p.viewerDidAuthor, canWrite: ['ADMIN', 'MAINTAIN', 'WRITE'].includes(repo.viewerPermission) },
  };
}

// data: the answer to the issue query. → the issue, { pull: true, … } when the number is a pull request, or null.
function issue(data) {
  const repo = data && data.repository, i = repo && repo.issueOrPullRequest;
  if (!i) return null;
  if (i.__typename === 'PullRequest') return { pull: true, repo: repo.nameWithOwner, n: i.number };
  return {
    repo: repo.nameWithOwner, n: i.number, url: i.url, title: i.title,
    state: i.state === 'CLOSED' ? 'closed' : 'open', reason: i.stateReason ? lower(i.stateReason) : null,
    author: person(i.author), createdAt: i.createdAt, updatedAt: i.updatedAt, closedAt: i.closedAt || null,
    html: i.bodyHTML || '',
    labels: nodes(i.labels).map((l) => ({ name: l.name, color: l.color, description: l.description || '' })),
    assignees: nodes(i.assignees).map(person), milestone: i.milestone ? i.milestone.title : null,
    comments: nodes(i.comments).map((c) => ({ id: c.id, dbId: c.databaseId, author: person(c.author), html: c.bodyHTML || '', at: c.createdAt, url: c.url })),
    commentsTotal: (i.comments && i.comments.totalCount) || 0,
    viewer: { login: (data.viewer && data.viewer.login) || null },
  };
}

// One row of a list of pull requests.
function row(p) {
  const last = nodes(p.commits)[0];
  const roll = last && last.commit && last.commit.statusCheckRollup;
  return {
    repo: p.repository && p.repository.nameWithOwner, n: p.number, url: p.url, title: p.title,
    state: p.isDraft ? 'draft' : 'open', author: person(p.author), updatedAt: p.updatedAt,
    additions: p.additions || 0, deletions: p.deletions || 0, comments: (p.comments && p.comments.totalCount) || 0,
    review: p.reviewDecision ? lower(p.reviewDecision) : null,
    checks: !roll ? 'none' : { SUCCESS: 'pass', FAILURE: 'fail', ERROR: 'fail', PENDING: 'pending', EXPECTED: 'pending' }[roll.state] || 'none',
  };
}
const rows = (search) => nodes(search).filter((p) => p.number).map(row);

module.exports = { pr, issue, rows, checks, isGenerated };
