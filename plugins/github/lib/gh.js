// GitHub through the gh CLI that is logged in on this machine. There is no login of AimerOS's own and no token
// in its hands: gh keeps its credentials and adds them to each call itself, so nothing here can leak one to a
// browser or a log. `AIMEROS_GH` names another program to run as gh (the tests' stand-in).
const QUIET = { GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1', CLICOLOR: '0' };
const LOGIN = 'gh auth login';

module.exports = (ctx) => {
  const bin = () => process.env.AIMEROS_GH || 'gh';
  const host = () => String(ctx.settings().host || 'github.com').trim().toLowerCase() || 'github.com';
  const hostArgs = () => (host() === 'github.com' ? [] : ['--hostname', host()]);

  // What gh said when it failed → an error with the HTTP status the view should see.
  function failure(r) {
    const err = String(r.stderr || '').trim();
    let body = null;
    try { body = JSON.parse(r.stdout); } catch {}
    const said = (body && (body.message || (Array.isArray(body.errors) && body.errors[0] && body.errors[0].message))) || err.replace(/^gh: /, '').split('\n')[0] || `gh exited ${r.code}`;
    const http = /\(HTTP (\d{3})\)/.exec(err);
    if (r.code === 4 || /gh auth login|not logged in|authentication token|bad credentials/i.test(err + said) || (http && http[1] === '401')) {
      return ctx.fail(401, `gh is not logged in to ${host()}: run "${LOGIN}${host() === 'github.com' ? '' : ` --hostname ${host()}`}" on the machine that runs AimerOS`, { reason: 'login' });
    }
    const missing = Array.isArray(body && body.errors) && body.errors.some((e) => e.type === 'NOT_FOUND');
    const status = missing ? 404 : http ? Number(http[1]) : 502;
    // A GraphQL answer that only misses something still carries the rest (`data`): the caller says what is missing.
    return ctx.fail(status, String(said).replace(/\s*\(HTTP \d{3}\)$/, ''), { reason: 'github', data: missing && body.data ? body.data : undefined });
  }
  async function gh(args, input) {
    let r;
    try { r = await ctx.exec(bin(), args, { timeout: 40000, env: QUIET, input }); }
    catch (e) {
      if (e.code === 'ENOENT') throw ctx.fail(503, 'gh (the GitHub CLI) is not installed on the machine that runs AimerOS: https://cli.github.com', { reason: 'no-gh' });
      throw ctx.fail(504, `gh: ${e.message}`);
    }
    if (r.code !== 0) throw failure(r);
    return r.stdout;
  }

  // rest('repos/o/r/pulls/1', { accept, method, body, paginate, jq }) → the answer's text.
  function rest(path, { accept, method, body, paginate, jq } = {}) {
    const args = ['api', ...hostArgs()];
    if (method) args.push('-X', method);
    if (accept) args.push('-H', `Accept: ${accept}`);
    if (paginate) args.push('--paginate');
    if (jq) args.push('--jq', jq);
    if (body !== undefined) args.push('--input', '-');
    args.push(path);
    return gh(args, body === undefined ? undefined : JSON.stringify(body));
  }
  const json = async (path, opts) => JSON.parse(await rest(path, opts));
  // Strings go raw (-f); numbers and booleans typed (-F). -F would read "@file" and "true" out of a string.
  // A variable that is null or undefined is left out: GitHub then takes it as not given.
  async function graphql(query, vars = {}) {
    const args = ['api', 'graphql', ...hostArgs(), '-f', `query=${query}`];
    for (const [k, v] of Object.entries(vars)) if (v != null) args.push(typeof v === 'string' ? '-f' : '-F', `${k}=${v}`);
    let out;
    try { out = JSON.parse(await gh(args)); }
    catch (e) { if (e.status === 404 && e.data) return e.data; throw e; }
    if (!out.data) throw ctx.fail(502, (out.errors && out.errors[0] && out.errors[0].message) || 'GitHub answered nothing');
    return out.data;
  }

  // { installed, loggedIn, user, host }. Asked of gh itself, at most every 20 s.
  let seen = null;
  async function status(fresh) {
    if (!fresh && seen && Date.now() - seen.at < 20000 && seen.host === host()) return seen.value;
    let value;
    try { value = { installed: true, loggedIn: true, user: (await rest('user', { jq: '.login' })).trim(), host: host() }; }
    catch (e) {
      if (e.reason === 'no-gh') value = { installed: false, loggedIn: false, user: null, host: host(), error: e.message };
      else if (e.reason === 'login') value = { installed: true, loggedIn: false, user: null, host: host(), error: e.message };
      else value = { installed: true, loggedIn: null, user: null, host: host(), error: e.message };
    }
    seen = { at: Date.now(), host: host(), value };
    return value;
  }

  return { rest, json, graphql, status, host, hint: () => `${LOGIN}${host() === 'github.com' ? '' : ` --hostname ${host()}`}` };
};
