// A stand-in for Slack's Web API (plugins/slack, AIMEROS_SLACK_API): an HTTP server in the test's own process
// that answers the methods the plugin calls from a made-up story and never touches the network. The workspace
// is "acme"; the people, the channels and every word are invented.
//
//   const slack = await start();            // { url, token, calls, posted, mode, say(), stop() }
//   process.env.AIMEROS_SLACK_API = slack.url;
//
//  - calls: every request, { method, params, auth } (auth: whether the right token came with it).
//  - posted: what chat.postMessage was asked to post. It also shows in the thread from then on.
//  - mode: { invalid, missing: { <method>: '<scope>' }, limited: { <method>: seconds }, scopes: [...] } to
//    answer as a token Slack refuses, one that lacks a scope, or a "slow down".
//  - say(channel, root, { user, text }): someone replies in a thread (what a followed thread is told of).
const http = require('http');

const TOKEN = 'xoxp-0000-made-up-for-tests';
const TEAM = { id: 'T0ACME', name: 'acme', url: 'https://acme.slack.com/' };
const ME = 'U0ROBIN';
const SCOPES = ['identify', 'channels:history', 'groups:history', 'im:history', 'mpim:history', 'channels:read', 'groups:read', 'im:read', 'mpim:read', 'users:read', 'search:read', 'files:read', 'chat:write'];
const USERS = {
  U0ROBIN: { name: 'robin', real: 'Robin Vale', display: 'Robin Vale' },
  U0INES: { name: 'ines', real: 'Ines Calder', display: 'Ines Calder' },
  U0JONAS: { name: 'jonas', real: 'Jonas Brandt', display: '' },
  U0PRIYA: { name: 'priya', real: 'Priya Raman', display: 'Priya' },
};
const CHANNELS = {
  C0DEPLOYS: { id: 'C0DEPLOYS', name: 'deploys', is_channel: true },
  C0GEN: { id: 'C0GEN', name: 'general', is_channel: true },
  G0INFRA: { id: 'G0INFRA', name: 'infra-oncall', is_group: true, is_private: true },
  D0INES: { id: 'D0INES', is_im: true, user: 'U0INES' },
  D0JONAS: { id: 'D0JONAS', is_im: true, user: 'U0JONAS' },
  G0MPDM: { id: 'G0MPDM', name: 'mpdm-robin--ines--priya-1', is_mpim: true, is_group: true, is_private: true },
};
// One transparent pixel: what stands for a screenshot.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const T0 = 1900000000; // the story's morning
const ts = (sec, n) => `${T0 + sec}.${String(n).padStart(6, '0')}`;
const ROOT = ts(0, 100), LONG = ts(1000, 1);

function story(base) {
  const file = (id, name, type, extra = {}) => ({ id, name, title: name, mimetype: type, filetype: name.split('.').pop(), size: 2048, mode: 'hosted', url_private: `${base}/files/${id}/full`, permalink: `${TEAM.url}files/${ME}/${id}/${name}`, ...extra });
  const shot = file('F0SHOT', 'deploy-log.png', 'image/png', { thumb_360: `${base}/files/F0SHOT/thumb`, thumb_360_w: 360, thumb_360_h: 200, thumb_480: `${base}/files/F0SHOT/thumb`, thumb_480_w: 480, thumb_480_h: 267 });
  const notes = file('F0NOTES', 'notes.txt', 'text/plain');
  const drive = { id: 'F0DRIVE', name: 'Postmortem draft', title: 'Postmortem draft', mimetype: 'application/vnd.google-apps.document', filetype: 'gdoc', mode: 'external', is_external: true, url_private: 'https://docs.example/d/made-up', permalink: `${TEAM.url}files/${ME}/F0DRIVE/postmortem` };
  const threads = {
    [`C0DEPLOYS/${ROOT}`]: [
      { ts: ROOT, user: 'U0INES', text: 'Deploy of *courier* `v2.4.1` is failing on <https://github.com/kestrel-labs/courier/pull/482|PR 482> — <@U0ROBIN> can you look? :eyes:', thread_ts: ROOT, reply_count: 4, files: [shot],
        reactions: [{ name: 'eyes', count: 2, users: ['U0JONAS', ME] }, { name: '+1', count: 1, users: ['U0PRIYA'] }] },
      { ts: ts(0, 200), user: 'U0JONAS', thread_ts: ROOT, text: 'It was _fine_ yesterday.\n&gt; retries exhausted after 5 attempts\n```\nERR queue: timeout after 30000ms\n  at Worker.poll (worker.ts:88)\n```', reactions: [{ name: 'bookmark', count: 1, users: [ME] }] },
      { ts: ts(0, 300), bot_id: 'B0DEPLOY', subtype: 'bot_message', username: 'deploy-bot', thread_ts: ROOT, text: '', attachments: [{ title: 'Rollback started', title_link: 'https://deploy.example/acme/courier/881', text: 'courier → v2.4.0', service_name: 'Deploys' }] },
      { ts: ts(0, 400), user: 'U0PRIYA', thread_ts: ROOT, text: 'See <#C0GEN> and the runbook: <https://runbooks.example/courier/timeouts> &amp; ping <!here>. Issue: <https://github.com/kestrel-labs/courier/issues/467>', files: [notes, drive] },
      { ts: ts(0, 500), user: ME, thread_ts: ROOT, text: 'On it.', edited: { user: ME, ts: ts(0, 600) } },
    ],
    // Long enough to come in two pages.
    [`C0DEPLOYS/${LONG}`]: [{ ts: LONG, user: 'U0JONAS', text: 'Load test notes, run by run', thread_ts: LONG, reply_count: 230 },
      ...Array.from({ length: 230 }, (_, i) => ({ ts: ts(1001 + i, 1), user: i % 2 ? 'U0INES' : 'U0JONAS', thread_ts: LONG, text: `run ${i + 1}: p95 ${200 + i} ms` }))],
    // A message nobody answered.
    [`G0INFRA/${ts(500, 1)}`]: [{ ts: ts(500, 1), user: 'U0PRIYA', text: 'Rotating the *staging* certificates tonight.', reactions: [{ name: 'bookmark', count: 1, users: [ME] }] }],
    [`D0INES/${ts(2000, 200)}`]: [{ ts: ts(2000, 200), user: 'U0INES', text: 'Are you around for the rollback?' }],
    [`D0INES/${ts(2000, 300)}`]: [{ ts: ts(2000, 300), user: 'U0INES', text: 'Never mind, Jonas has it :+1:' }],
    [`D0JONAS/${ts(100, 1)}`]: [{ ts: ts(100, 1), user: 'U0JONAS', text: 'lunch?' }],
  };
  // What search knows of #general: forty-five mentions (three pages), and one hit that only looks like one.
  for (let i = 0; i < 45; i++) threads[`C0GEN/${ts(3000 + i, 1)}`] = [{ ts: ts(3000 + i, 1), user: i % 3 ? 'U0INES' : 'U0PRIYA', text: `<@U0ROBIN> standup item ${i + 1}: review the courier retry budget` }];
  threads[`C0GEN/${ts(2900, 1)}`] = [{ ts: ts(2900, 1), user: 'U0JONAS', text: 'who is U0ROBIN in the audit log?' }];
  return { threads, dm: { D0INES: { last_read: ts(2000, 100), unread: 2 }, D0JONAS: { last_read: ts(100, 1), unread: 0 } } };
}

async function start() {
  const calls = [], posted = [], mode = {};
  let base = '', S = null, seq = 0;
  const all = () => Object.entries(S.threads).flatMap(([k, list]) => list.map((m) => ({ ...m, channel: k.split('/')[0] }))).sort((a, b) => Number(b.ts) - Number(a.ts));
  const link = (m) => `${TEAM.url}archives/${m.channel}/p${m.ts.replace('.', '')}${m.thread_ts && m.thread_ts !== m.ts ? `?thread_ts=${m.thread_ts}&cid=${m.channel}` : ''}`;
  const userOf = (id) => { const u = USERS[id]; return u ? { id, name: u.name, real_name: u.real, is_bot: false, profile: { display_name: u.display, real_name: u.real, image_48: `${base}/avatars/${u.name}_48.png`, image_72: `${base}/avatars/${u.name}_72.png` } } : null; };
  const info = (id) => {
    const c = CHANNELS[id];
    if (!c) return null;
    if (!c.is_im) return { ...c, name_normalized: c.name };
    const d = S.dm[id], latest = all().find((m) => m.channel === id);
    return { ...c, last_read: d.last_read, unread_count: d.unread, unread_count_display: d.unread, latest: latest ? { type: 'message', user: latest.user, text: latest.text, ts: latest.ts } : null };
  };

  // search.messages: the words a message must hold, and the few operators the tests use.
  function search(p) {
    const q = String(p.query || '');
    let list = all();
    const words = [];
    for (const w of q.match(/"[^"]+"|\S+/g) || []) {
      let m;
      if (/^<@\w+>$/.test(w)) { const id = w.slice(2, -1); list = list.filter((x) => x.text.includes(`<@${id}>`) || (id === ME && /U0ROBIN in the audit/.test(x.text))); }
      else if ((m = /^hasmy::([\w+-]+):$/.exec(w))) list = list.filter((x) => (x.reactions || []).some((r) => r.name === m[1] && r.users.includes(ME)));
      else if (w === 'is:dm') list = list.filter((x) => CHANNELS[x.channel].is_im || CHANNELS[x.channel].is_mpim);
      else if ((m = /^in:#?([\w-]+)$/.exec(w))) list = list.filter((x) => CHANNELS[x.channel].name === m[1]);
      else if ((m = /^from:@?([\w-]+)$/.exec(w))) list = list.filter((x) => x.user && USERS[x.user] && USERS[x.user].name === m[1]);
      else words.push(w.replace(/^"|"$/g, '').toLowerCase());
    }
    list = list.filter((x) => words.every((w) => x.text.toLowerCase().includes(w)));
    if (p.sort === 'score') list = [...list].reverse(); // "relevance" here is only another order
    const count = Math.min(100, Number(p.count) || 20), page = Number(p.page) || 1, pages = Math.max(1, Math.ceil(list.length / count));
    const matches = list.slice((page - 1) * count, page * count).map((m) => {
      const c = CHANNELS[m.channel];
      return { iid: `i${m.ts}`, team: TEAM.id, type: c.is_im ? 'im' : 'message', user: m.user || '', username: m.user ? USERS[m.user].name : m.username, ts: m.ts, text: m.text, permalink: link(m),
        channel: { id: c.id, name: c.is_im ? c.user : c.name, is_private: !!c.is_private, is_mpim: !!c.is_mpim, is_im: !!c.is_im } };
    });
    return { query: q, messages: { total: list.length, matches, paging: { count, total: list.length, page, pages } } };
  }

  const METHODS = {
    'auth.test': () => ({ url: TEAM.url, team: TEAM.name, user: USERS[ME].name, team_id: TEAM.id, user_id: ME }),
    'users.info': (p) => { const u = userOf(p.user); return u ? { user: u } : { error: 'user_not_found' }; },
    'conversations.info': (p) => { const c = info(p.channel); return c ? { channel: c } : { error: 'channel_not_found' }; },
    'users.conversations': () => ({ channels: Object.values(CHANNELS).filter((c) => c.is_im || c.is_mpim).map((c) => ({ ...c })), response_metadata: { next_cursor: '' } }),
    'conversations.history': (p) => {
      if (!CHANNELS[p.channel]) return { error: 'channel_not_found' };
      const list = all().filter((m) => m.channel === p.channel && (!p.oldest || Number(m.ts) > Number(p.oldest)));
      return { messages: list.slice(0, Number(p.limit) || 100).map(({ channel, ...m }) => m), has_more: false };
    },
    // The thread of a message. Asked with a reply's ts it gives that reply alone, which says whose thread it is.
    'conversations.replies': (p) => {
      if (!CHANNELS[p.channel]) return { error: 'channel_not_found' };
      let list = S.threads[`${p.channel}/${p.ts}`];
      if (!list) {
        const one = Object.entries(S.threads).filter(([k]) => k.startsWith(`${p.channel}/`)).flatMap(([, l]) => l).find((m) => m.ts === p.ts);
        if (!one) return { error: 'thread_not_found' };
        return { messages: [one], has_more: false };
      }
      // The first message always comes; `oldest` narrows the replies.
      if (p.oldest) list = [list[0], ...list.slice(1).filter((m) => Number(m.ts) > Number(p.oldest))];
      const limit = Math.min(1000, Number(p.limit) || 1000), from = Number(p.cursor) || 0, part = list.slice(from, from + limit), more = from + limit < list.length;
      return { messages: part, has_more: more, response_metadata: { next_cursor: more ? String(from + limit) : '' } };
    },
    'search.messages': search,
    'files.info': (p) => { const f = Object.values(S.threads).flat().flatMap((m) => m.files || []).find((x) => x.id === p.file); return f ? { file: f } : { error: 'file_not_found' }; },
    'chat.postMessage': (p) => {
      const list = S.threads[`${p.channel}/${p.thread_ts}`];
      if (!list) return { error: 'thread_not_found' };
      const m = { ts: ts(5000 + ++seq, 1), user: ME, thread_ts: p.thread_ts, text: String(p.text || '') };
      list.push(m); posted.push({ channel: p.channel, thread_ts: p.thread_ts, text: m.text });
      return { channel: p.channel, ts: m.ts, message: m };
    },
  };

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, base), auth = req.headers.authorization === `Bearer ${TOKEN}`;
    const chunks = [];
    req.on('data', (d) => chunks.push(d));
    req.on('end', () => {
      // A file: with the token its bytes, without it Slack's login page.
      const f = /^\/files\/(\w+)\/(thumb|full)$/.exec(u.pathname);
      if (f) {
        calls.push({ method: 'file', params: { id: f[1], v: f[2] }, auth });
        if (!auth) { res.writeHead(302, { location: `${base}/login` }); return res.end(); }
        if (f[1] === 'F0SHOT') { res.writeHead(200, { 'content-type': 'image/png', 'content-length': PNG.length }); return res.end(PNG); }
        if (f[1] === 'F0NOTES') { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('<script>alert(1)</script> rollback at 14:05\n'); }
        res.writeHead(404); return res.end();
      }
      if (u.pathname.startsWith('/avatars/')) { res.writeHead(200, { 'content-type': 'image/png', 'content-length': PNG.length }); return res.end(PNG); }
      const m = /^\/api\/([\w.]+)$/.exec(u.pathname);
      const params = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
      const method = m ? m[1] : '';
      calls.push({ method, params, auth });
      const send = (code, body, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'x-oauth-scopes': (mode.scopes || SCOPES).join(','), ...headers }); res.end(JSON.stringify(body)); };
      if (!METHODS[method]) return send(200, { ok: false, error: 'unknown_method' });
      if (!req.headers.authorization) return send(200, { ok: false, error: 'not_authed' });
      if (!auth || mode.invalid) return send(200, { ok: false, error: 'invalid_auth' });
      if (mode.limited && mode.limited[method]) return send(429, { ok: false, error: 'ratelimited' }, { 'retry-after': String(mode.limited[method]) });
      if (mode.missing && mode.missing[method]) return send(200, { ok: false, error: 'missing_scope', needed: mode.missing[method], provided: (mode.scopes || SCOPES).join(',') });
      const out = METHODS[method](params);
      send(200, out.error ? { ok: false, ...out } : { ok: true, ...out });
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  S = story(base);
  return {
    url: `${base}/api`, base, token: TOKEN, calls, posted, mode, ROOT, LONG, ts, ME,
    reset() { S = story(base); calls.length = 0; posted.length = 0; for (const k of Object.keys(mode)) delete mode[k]; },
    say(channel, root, { user = 'U0INES', text }) { const m = { ts: ts(6000 + ++seq, 1), user, thread_ts: root, text }; S.threads[`${channel}/${root}`].push(m); return m; },
    stop: () => new Promise((ok) => { server.closeAllConnections(); server.close(ok); }),
  };
}

module.exports = { start, TOKEN, TEAM, ME, ROOT, LONG, ts };
