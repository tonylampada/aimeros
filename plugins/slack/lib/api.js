// Slack's Web API for the Slack plugin (plugins/slack): one call at a time, as the user whose token is in the
// plugin's settings. The token is read from the settings on each call, goes out only in the Authorization
// header to Slack's own hosts, and is never logged, returned or put in an error. AIMEROS_SLACK_API names
// another base for the tests' stand-in (test/fixtures/slack/fake-slack.js).
const crypto = require('crypto');

const DEFAULT = 'https://slack.com/api';
// What a refusal of Slack's means to the user.
const WHY = {
  not_authed: [401, 'no token was sent'],
  invalid_auth: [401, 'Slack does not know this token: it was mistyped, or the app was removed from the workspace'],
  token_revoked: [401, 'the token was revoked: install the app again and paste the new token'],
  token_expired: [401, 'the token expired: install the app again and paste the new token'],
  account_inactive: [401, 'the account behind the token was deactivated'],
  not_allowed_token_type: [401, 'this is not a user token: paste the User OAuth Token (xoxp-…)'],
  channel_not_found: [404, 'no such conversation, or the token\'s user is not in it'],
  thread_not_found: [404, 'no such message in that conversation'],
  message_not_found: [404, 'no such message in that conversation'],
  not_in_channel: [403, 'the token\'s user is not in that channel'],
  cannot_dm_bot: [403, 'this app takes no direct messages'],
  is_archived: [409, 'the channel is archived'],
  msg_too_long: [400, 'the message is too long for Slack'],
  no_text: [400, 'nothing to say'],
  invalid_blocks: [400, 'Slack did not take the formatting of this message, and nothing was posted'],
  invalid_blocks_format: [400, 'Slack did not take the formatting of this message, and nothing was posted'],
  restricted_action: [403, 'the workspace does not let this user post there'],
  invalid_name: [400, 'Slack has no emoji of that name'],
  too_many_reactions: [409, 'the message has as many reactions as Slack allows'],
  too_many_emoji: [409, 'the message has as many different emoji as Slack allows'],
  user_not_found: [404, 'no such user'],
  file_not_found: [404, 'no such file'],
  // A file that goes with a message (files.getUploadURLExternal, files.completeUploadExternal).
  file_uploads_disabled: [403, 'the workspace does not take files'],
  file_uploads_except_images_disabled: [403, 'the workspace takes only pictures'],
  file_type_not_allowed: [403, 'the workspace does not take files of this kind'],
  blocked_file_type: [403, 'the workspace does not take files of this kind'],
  file_upload_size_restricted: [413, 'the file is larger than the workspace takes'],
  file_upload_quota_exceeded: [403, 'the user has uploaded as much as Slack lets them this month'],
  storage_limit_reached: [403, 'the workspace has no room left for files'],
  user_is_external_guest: [403, 'a guest from another organization cannot share files'],
  posting_to_channel_denied: [403, 'the workspace does not let this user post there'],
  invalid_channel: [404, 'no such conversation, or the token\'s user is not in it'],
};

module.exports = (ctx) => {
  const fail = ctx.fail;
  const base = () => String(process.env.AIMEROS_SLACK_API || DEFAULT).replace(/\/+$/, '');
  const token = () => String(ctx.settings().token || '').trim();
  let wait = 0;           // Slack said "not before": no call goes out until then
  let scopes = null;      // what the token may do, as Slack's last answer said (x-oauth-scopes)

  // What is wrong with the token before Slack is asked, or null.
  function tokenProblem() {
    const t = token();
    if (!t) return { status: 401, reason: 'no-token', message: 'no Slack token yet: paste one in Settings → Plugins → Slack ("How to set this up" says how to get it)' };
    if (/^xox[be]-/.test(t)) return { status: 401, reason: 'bot-token', message: 'this is a bot token (xoxb-…): the plugin needs the User OAuth Token (xoxp-…)' };
    if (!/^xox[a-z]-[\w-]{8,}$/i.test(t)) return { status: 401, reason: 'bad-token', message: 'this does not look like a Slack token: paste the User OAuth Token (xoxp-…)' };
    return null;
  }

  // One method of the Web API → Slack's answer (its `ok` taken off). A refusal is an error with .status, .slack
  // (Slack's own word), and for a missing scope .needed.
  async function call(method, params = {}) {
    const bad = tokenProblem();
    if (bad) throw fail(bad.status, bad.message, { reason: bad.reason });
    if (Date.now() < wait) throw fail(429, `Slack asked to slow down: try again in ${Math.ceil((wait - Date.now()) / 1000)} s`, { slack: 'ratelimited', retry: wait });
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v != null && v !== '') body.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    let res;
    try {
      res = await fetch(`${base()}/${method}`, { method: 'POST', headers: { authorization: `Bearer ${token()}`, 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' }, body, signal: AbortSignal.timeout(20000), redirect: 'error' });
    } catch (e) {
      throw fail(502, e.name === 'TimeoutError' ? 'Slack did not answer in 20 s' : 'could not reach Slack', { slack: 'network' });
    }
    if (res.status === 429) {
      const s = Math.min(600, Math.max(1, Number(res.headers.get('retry-after')) || 30));
      wait = Date.now() + s * 1000;
      throw fail(429, `Slack asked to slow down: try again in ${s} s`, { slack: 'ratelimited', retry: wait });
    }
    const granted = res.headers.get('x-oauth-scopes');
    if (granted) scopes = granted.split(',').map((x) => x.trim()).filter(Boolean);
    let data = null;
    try { data = await res.json(); } catch { throw fail(502, `Slack answered ${res.status} with something that is not JSON`, { slack: 'bad_answer' }); }
    if (data && data.ok) return data;
    const code = String((data && data.error) || `http_${res.status}`).slice(0, 80);
    if (code === 'missing_scope') {
      const needed = String(data.needed || '').slice(0, 200);
      throw fail(403, `the token lacks the scope ${needed || 'this needs'}: add it under OAuth & Permissions → User Token Scopes, reinstall the app, and paste the new token`, { slack: code, needed });
    }
    const [status, words] = WHY[code] || [502, `Slack refused: ${code}`];
    throw fail(status, words, { slack: code });
  }

  // Every page of a method that pages by cursor, up to `max` items of `key`.
  async function all(method, params, key, max = 1000) {
    const out = [];
    let cursor = '';
    for (let i = 0; i < 20 && out.length < max; i++) {
      const d = await call(method, { ...params, ...(cursor ? { cursor } : {}) });
      out.push(...(d[key] || []));
      cursor = (d.response_metadata && d.response_metadata.next_cursor) || '';
      if (!cursor) return { items: out.slice(0, max), more: false };
    }
    return { items: out.slice(0, max), more: true };
  }

  // A file of Slack's, with the token: only from Slack's own file host (or the stand-in's), and never anywhere
  // a redirect leads. → the Response, not yet read.
  async function download(url) {
    const bad = tokenProblem();
    if (bad) throw fail(bad.status, bad.message, { reason: bad.reason });
    let u = null;
    try { u = new URL(String(url)); } catch { throw fail(400, 'not an address'); }
    const mine = process.env.AIMEROS_SLACK_API ? new URL(base()).host : null;
    const ours = (u.protocol === 'https:' && /^files(-[a-z]+)?\.slack\.com$/i.test(u.hostname)) || (mine && u.host === mine);
    if (!ours) throw fail(400, 'not a file of Slack\'s');
    let res;
    try { res = await fetch(u, { headers: { authorization: `Bearer ${token()}` }, signal: AbortSignal.timeout(30000), redirect: 'manual' }); }
    catch { throw fail(502, 'could not reach Slack for the file'); }
    // Slack sends a browser without a session to its login page: here that means the token may not read files.
    if (res.status >= 300 && res.status < 400) throw fail(403, 'Slack did not give the file: the token needs the scope files:read', { slack: 'missing_scope', needed: 'files:read' });
    if (!res.ok) throw fail(res.status === 404 ? 404 : 502, `Slack did not give the file (${res.status})`);
    return res;
  }

  // The bytes of a file that will go with a message, to the address files.getUploadURLExternal gave for them.
  // The address is the ticket: no token goes with it, only to Slack's own file host (or the stand-in's), and
  // never where a redirect leads. Slack answers 200 when it has them.
  async function upload(url, bytes) {
    let u = null;
    try { u = new URL(String(url)); } catch { throw fail(502, 'Slack gave no address for the file', { slack: 'bad_answer' }); }
    const mine = process.env.AIMEROS_SLACK_API ? new URL(base()).host : null;
    const ours = (u.protocol === 'https:' && /^files(-[a-z]+)?\.slack\.com$/i.test(u.hostname)) || (mine && u.host === mine);
    if (!ours) throw fail(502, 'Slack gave an address for the file that is not its own', { slack: 'bad_answer' });
    let res;
    try { res = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: bytes, signal: AbortSignal.timeout(120000), redirect: 'error' }); }
    catch (e) { throw fail(502, e.name === 'TimeoutError' ? 'Slack did not take the file in 2 minutes' : 'could not reach Slack with the file', { slack: 'network' }); }
    if (res.body) res.body.cancel().catch(() => {});
    if (res.status !== 200) throw fail(502, `Slack did not take the file (${res.status})`, { slack: 'upload_failed' });
  }

  // A picture Slack gives to anyone who has its address (an emoji of the workspace's own): fetched without the
  // token, only from Slack's hosts for such things (or the stand-in's), never where a redirect leads, and only
  // when it is a picture and a small one. → { type, body }.
  async function picture(url, max = 2 * 1024 * 1024) {
    let u = null;
    try { u = new URL(String(url)); } catch { throw fail(400, 'not an address'); }
    const mine = process.env.AIMEROS_SLACK_API ? new URL(base()).host : null;
    const ours = (u.protocol === 'https:' && /(^|\.)(slack-edge|slack)\.com$/i.test(u.hostname)) || (mine && u.host === mine);
    if (!ours) throw fail(400, 'not a picture of Slack\'s');
    let res;
    try { res = await fetch(u, { signal: AbortSignal.timeout(15000), redirect: 'error' }); }
    catch { throw fail(502, 'could not reach Slack for the picture'); }
    const drop = (status, message) => { if (res.body) res.body.cancel().catch(() => {}); return fail(status, message); };
    if (!res.ok) throw drop(res.status === 404 ? 404 : 502, `Slack did not give the picture (${res.status})`);
    const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!/^image\/(png|jpe?g|gif|webp)$/.test(type)) throw drop(415, 'not a picture');
    if (Number(res.headers.get('content-length')) > max) throw drop(413, 'the picture is too big');
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > max) throw fail(413, 'the picture is too big');
    return { type, body };
  }

  // Which token and which Slack the answers kept in memory belong to: when it changes they are let go. A hash,
  // so the token itself sits in no key.
  const key = () => crypto.createHash('sha256').update(`${base()}\n${token()}`).digest('hex').slice(0, 16);
  return { call, all, download, upload, picture, tokenProblem, key, scopes: () => scopes, forget: () => { scopes = null; wait = 0; }, waiting: () => Math.max(0, wait - Date.now()) };
};
