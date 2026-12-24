#!/usr/bin/env node
// A stand-in for the gh CLI (plugins/github, AIMEROS_GH): it answers `gh api …` from the made-up files beside
// it and never touches the network. FAKE_GH_LOG: a file each call is appended to, one JSON line, with what was
// on stdin. FAKE_GH_OUT: a file that says "logged-out" to answer as a gh nobody logged in to.
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const here = (f) => path.join(__dirname, f);
const read = (f) => fs.readFileSync(here(f), 'utf8');
const stdin = () => { try { return fs.readFileSync(0, 'utf8'); } catch { return ''; } };
const flag = (name) => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
const fields = () => { const o = {}; args.forEach((a, i) => { if (a === '-f' || a === '-F') { const v = args[i + 1], eq = v.indexOf('='); o[v.slice(0, eq)] = v.slice(eq + 1); } }); return o; };
const input = args.includes('--input') ? stdin() : '';
if (process.env.FAKE_GH_LOG) fs.appendFileSync(process.env.FAKE_GH_LOG, JSON.stringify({ args, input: input ? JSON.parse(input) : null }) + '\n');
const die = (code, err, out = '') => { process.stdout.write(out); process.stderr.write(err + '\n'); process.exit(code); };

let mode = '';
try { mode = fs.readFileSync(process.env.FAKE_GH_OUT || '', 'utf8').trim(); } catch {}
if (mode === 'logged-out') die(4, 'To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.');
if (args[0] !== 'api') die(1, `fake gh: only "api" is answered, not ${args[0]}`);

const accept = (args.find((a) => a.startsWith('Accept: ')) || '').slice(8);
const method = flag('-X') || 'GET';
const route = args.filter((a, i) => i > 0 && !a.startsWith('-') && !['-X', '-H', '-f', '-F', '--jq', '--input', '--hostname'].includes(args[i - 1])).pop();

if (route === 'graphql') {
  const f = fields(), q = f.query || '';
  if (q.includes('pullRequest(number')) {
    if (f.name === 'nowhere') die(1, "gh: Could not resolve to a Repository with the name 'acme/nowhere'.", JSON.stringify({ data: { repository: null }, errors: [{ type: 'NOT_FOUND', message: "Could not resolve to a Repository with the name 'acme/nowhere'." }] }));
    else if (f.owner === 'acme' && f.name === 'rocket' && ['12', '99'].includes(f.n)) process.stdout.write(read('pr-12.json').replace(/"number": 12/, `"number": ${f.n}`));
    else die(1, `gh: Could not resolve to a PullRequest with the number of ${f.n}.`, JSON.stringify({ data: { repository: { pullRequest: null } }, errors: [{ type: 'NOT_FOUND', message: `Could not resolve to a PullRequest with the number of ${f.n}.` }] }));
  } else if (q.includes('issueOrPullRequest')) {
    if (f.n === '7') process.stdout.write(read('issue-7.json'));
    else if (f.n === '12') process.stdout.write(JSON.stringify({ data: { viewer: { login: 'octo-tester' }, repository: { nameWithOwner: 'acme/rocket', issueOrPullRequest: { __typename: 'PullRequest', number: 12 } } } }));
    else die(1, 'gh: Could not resolve to an issue or pull request with the number of ' + f.n + '.', JSON.stringify({ data: { repository: { issueOrPullRequest: null } }, errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to an issue or pull request.' }] }));
  } else if (q.includes('search(')) {
    const which = /author:@me/.test(f.q) ? 'mine' : /review-requested:@me/.test(f.q) ? 'asked' : 'here';
    if (/repo:acme\/broken/.test(f.q)) die(1, 'gh: HTTP 502', '<html><body>502 Bad Gateway</body></html>');
    process.stdout.write(JSON.stringify({ data: { search: JSON.parse(read('list.json')).data[which] } }));
  } else die(1, 'fake gh: a query it has no answer for');
} else if (route === 'user') process.stdout.write('octo-tester\n');
else if (/^repos\/acme\/rocket\/pulls\/12$/.test(route) && /diff/.test(accept)) process.stdout.write(read('pr-12.diff'));
else if (/^repos\/acme\/rocket\/pulls\/99$/.test(route) && /diff/.test(accept)) die(1, 'gh: Sorry, the diff exceeded the maximum number of lines (20000) (HTTP 406)', JSON.stringify({ message: 'Sorry, the diff exceeded the maximum number of lines (20000)' }));
else if (/^repos\/acme\/rocket\/pulls\/99\/files/.test(route)) {
  process.stdout.write([
    { filename: 'src/engine.js', previous_filename: null, status: 'modified', patch: '@@ -1,2 +1,2 @@\n-const thrust = 1;\n+const thrust = 2;\n module.exports = { thrust };' },
    { filename: 'docs/new.md', previous_filename: null, status: 'added', patch: '@@ -0,0 +1 @@\n+# New' },
    { filename: 'assets/big.bin', previous_filename: null, status: 'modified', patch: null },
    { filename: 'src/nozzle.js', previous_filename: 'src/cone.js', status: 'renamed', patch: null },
  ].map((f) => JSON.stringify(f)).join('\n') + '\n');
} else if (/^repos\/acme\/rocket\/contents\/src\/engine\.js\?ref=/.test(route)) process.stdout.write(read('engine.js.txt'));
else if (method === 'POST' && /^repos\/acme\/rocket\/(pulls\/12\/(comments|reviews|comments\/\d+\/replies)|issues\/(7|12)\/comments)$/.test(route)) {
  process.stdout.write(JSON.stringify({ id: 5001, html_url: `https://github.com/acme/rocket/pull/12#made-up-5001` }));
} else die(1, 'gh: Not Found (HTTP 404)', JSON.stringify({ message: 'Not Found' }));
