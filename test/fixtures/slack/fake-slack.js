// A stand-in for Slack's Web API (plugins/slack, AIMEROS_SLACK_API): an HTTP server in the test's own process
// that answers the methods the plugin calls from a made-up story and never touches the network. The workspace
// is "acme"; the people, the channels and every word are invented.
//
//   const slack = await start();            // { url, token, calls, posted, reacted, pictures, uploads, mode, say(), post(), stop() }
//   process.env.AIMEROS_SLACK_API = slack.url;
//
//  - calls: every request, { method, params, auth } (auth: whether the right token came with it).
//  - posted: what chat.postMessage was asked to post, { channel, thread_ts?, text, blocks? }. It also shows in
//    the thread from then on. `blocks` are held to Slack's reference for a rich_text block (badBlocks): a
//    shape that is not in it is refused with invalid_blocks, so a test that posts formatting checks its shape.
//  - uploads: each file handed over the way Slack takes one now (files.getUploadURLExternal, the bytes to the
//    address it gave, files.completeUploadExternal): { id, name, length, bytes, auth, done }. `auth`: whether a
//    token came with the bytes (none should: the address is the ticket). A file that is completed is in a
//    message, which `posted` has too, with `files: [{ id, name, title, size }]`; its bytes come back through
//    /files/<id>/full like any other file's. The three steps are held to Slack's reference: an argument it
//    does not list, bytes that are not the length that was said, a file completed twice, are refused.
//  - mode: { invalid, missing: { <method>: '<scope>' }, limited: { <method>: seconds }, scopes: [...] } to
//    answer as a token Slack refuses, one that lacks a scope, or a "slow down".
//  - say(channel, root, { user, text }): someone replies in a thread (what a followed thread is told of).
//  - post(channel, { user, text }): someone writes in a channel (what its pane shows by itself).
//  - reacted: what reactions.add and reactions.remove were asked, { channel, ts, name, on }.
//  - pictures: each fetch of an emoji's picture, { name, auth } (auth: whether a token came with it; none should).
const http = require('http');

const TOKEN = 'xoxp-0000-made-up-for-tests';
const TEAM = { id: 'T0ACME', name: 'acme', url: 'https://acme.slack.com/' };
const ME = 'U0ROBIN';
const SCOPES = ['identify', 'channels:history', 'groups:history', 'im:history', 'mpim:history', 'channels:read', 'groups:read', 'im:read', 'mpim:read', 'users:read', 'search:read', 'files:read', 'emoji:read', 'reactions:write', 'chat:write', 'files:write', 'usergroups:read'];
// The workspace's groups of people.
const GROUPS = [{ id: 'S0COURIER', handle: 'courier-team', name: 'Courier team', user_count: 3 }, { id: 'S0OLD', handle: 'launch-crew', name: 'Launch crew', user_count: 2, date_delete: 1900000000 }];
// The scope a method asks of the token, for the ones a token made before them may lack.
const NEEDS = { 'files.getUploadURLExternal': 'files:write', 'files.completeUploadExternal': 'files:write', 'usergroups.list': 'usergroups:read' };
// The arguments Slack's reference lists for each step of an upload (docs.slack.dev/reference/methods).
const ARGS = {
  'files.getUploadURLExternal': ['filename', 'length', 'alt_txt', 'snippet_type'],
  'files.completeUploadExternal': ['files', 'channel_id', 'channels', 'thread_ts', 'initial_comment', 'blocks'],
};
const USERS = {
  U0ROBIN: { name: 'robin', real: 'Robin Vale', display: 'Robin Vale' },
  U0INES: { name: 'ines', real: 'Ines Calder', display: 'Ines Calder' },
  U0JONAS: { name: 'jonas', real: 'Jonas Brandt', display: '' },
  U0PRIYA: { name: 'priya', real: 'Priya Raman', display: 'Priya' },
  // Two who answer to one name: "@Noor" alone names neither.
  U0NOOR: { name: 'noor', real: 'Noor Haddad', display: 'Noor' },
  U0NOORF: { name: 'noor.field', real: 'Noor - Field', display: 'Noor - Field' },
};
const CHANNELS = {
  C0DEPLOYS: { id: 'C0DEPLOYS', name: 'deploys', is_channel: true, is_member: true, topic: { value: 'Deploys and rollbacks :acme-ship: Runbook: <https://runbooks.example/courier>' }, purpose: { value: 'Where courier ships' } },
  C0GEN: { id: 'C0GEN', name: 'general', is_channel: true, is_member: true, topic: { value: '' }, purpose: { value: 'Company-wide announcements' } },
  // A public channel the user never joined: found by name among all of them, and readable.
  C0WATER: { id: 'C0WATER', name: 'watercooler', is_channel: true, is_member: false },
  C0OLD: { id: 'C0OLD', name: 'launch-2029', is_channel: true, is_member: true, is_archived: true },
  G0INFRA: { id: 'G0INFRA', name: 'infra-oncall', is_group: true, is_private: true, is_member: true },
  // A private channel the user is not in: to them it does not exist.
  G0BOARD: { id: 'G0BOARD', name: 'board-notes', is_group: true, is_private: true, is_member: false },
  D0INES: { id: 'D0INES', is_im: true, user: 'U0INES' },
  D0JONAS: { id: 'D0JONAS', is_im: true, user: 'U0JONAS' },
  G0MPDM: { id: 'G0MPDM', name: 'mpdm-robin--ines--priya-1', is_mpim: true, is_group: true, is_private: true },
};
// One transparent pixel: what stands for a screenshot.
// The workspace's own emoji: a picture, another name for it, and another name for a common one.
const EMOJI = { 'acme-ship': 'acme-ship', shipped: 'alias:acme-ship', yep: 'alias:+1', 'lost-alias': 'alias:nothing-there' };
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
    // Written by a person through an app (their own token): Slack says who, and which app carried it.
    [`C0DEPLOYS/${ts(1500, 1)}`]: [{ ts: ts(1500, 1), user: ME, bot_id: 'B0PANE', app_id: 'A0PANE', bot_profile: { id: 'B0PANE', app_id: 'A0PANE', name: 'acme-pane', icons: { image_72: `${base}/avatars/pane_72.png` } }, text: 'v2.4.2 is out :acme-ship: :shipped: :yep: :not-ours:',
      reactions: [{ name: 'acme-ship', count: 2, users: ['U0INES', 'U0PRIYA'] }, { name: 'tada', count: 1, users: [ME] }] }],
    // And one that is an app's own: no person behind it.
    [`C0DEPLOYS/${ts(1600, 1)}`]: [{ ts: ts(1600, 1), bot_id: 'B0DEPLOY', subtype: 'bot_message', username: 'deploy-bot', text: 'Nightly build green.' }],
    [`C0DEPLOYS/${ts(1700, 1)}`]: [{ ts: ts(1700, 1), user: 'U0PRIYA', subtype: 'channel_join', text: '<@U0PRIYA> has joined the channel' }],
  };
  // What search knows of #general: forty-five mentions (three pages), and one hit that only looks like one.
  for (let i = 0; i < 45; i++) threads[`C0GEN/${ts(3000 + i, 1)}`] = [{ ts: ts(3000 + i, 1), user: i % 3 ? 'U0INES' : 'U0PRIYA', text: `<@U0ROBIN> standup item ${i + 1}: review the courier retry budget` }];
  threads[`C0GEN/${ts(2900, 1)}`] = [{ ts: ts(2900, 1), user: 'U0JONAS', text: 'who is U0ROBIN in the audit log?' }];
  return { threads, dm: { D0INES: { last_read: ts(2000, 100), unread: 2 }, D0JONAS: { last_read: ts(100, 1), unread: 0 } } };
}

// chat.postMessage's `blocks`, held to Slack's reference for a rich_text block and what goes in it
// (docs.slack.dev/reference/block-kit/blocks/rich-text-block, and the pages of its elements): the types, the
// fields each takes and their values, and nothing else. → what is wrong with them, or null.
const INT = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
const STYLE = { text: ['bold', 'italic', 'strike', 'code', 'underline', 'highlight', 'client_highlight', 'unlink'], link: ['bold', 'italic', 'strike', 'underline', 'highlight', 'client_highlight', 'unlink'] };
const FIELDS = {
  text: { text: (v) => typeof v === 'string' && v.length > 0 },
  link: { url: (v) => typeof v === 'string' && /^(https?:\/\/|mailto:)\S+$/.test(v), 'text?': (v) => typeof v === 'string' && v.length > 0, 'unsafe?': (v) => typeof v === 'boolean' },
  emoji: { name: (v) => typeof v === 'string' && /^[a-z0-9_+'-]+(::skin-tone-[2-6])?$/.test(v), 'unicode?': (v) => typeof v === 'string' && /^[0-9a-f]+(-[0-9a-f]+)*$/.test(v) },
  user: { user_id: (v) => /^[UW][A-Z0-9]+$/.test(v) },
  channel: { channel_id: (v) => /^[CGD][A-Z0-9]+$/.test(v) },
  usergroup: { usergroup_id: (v) => /^S[A-Z0-9]+$/.test(v) },
  broadcast: { range: (v) => ['here', 'channel', 'everyone'].includes(v) },
  date: { timestamp: (v) => Number.isInteger(v), format: (v) => typeof v === 'string', 'url?': (v) => typeof v === 'string', 'fallback?': (v) => typeof v === 'string' },
  color: { value: (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) },
};
const BLOCKS = {
  rich_text_section: {},
  rich_text_quote: { 'border?': (v) => INT(v, 1) },
  rich_text_preformatted: { 'border?': (v) => INT(v, 1), 'language?': (v) => typeof v === 'string' },
  rich_text_list: { style: (v) => v === 'bullet' || v === 'ordered', 'indent?': (v) => INT(v, 8), 'offset?': (v) => INT(v, 100000), 'border?': (v) => INT(v, 1) },
};
// An object's fields against what its type takes ('name?': it may be left out) → what is wrong, or null.
function badFields(o, takes, rest) {
  for (const [k, ok] of Object.entries(takes)) { const name = k.replace(/\?$/, ''); if (!(name in o)) { if (!k.endsWith('?')) return `${o.type}: no ${name}`; } else if (!ok(o[name])) return `${o.type}: bad ${name}`; }
  const known = new Set(['type', ...rest, ...Object.keys(takes).map((k) => k.replace(/\?$/, ''))]);
  const more = Object.keys(o).find((k) => !known.has(k));
  return more ? `${o.type}: unknown field ${more}` : null;
}
function badInline(e, only) {
  if (!e || typeof e !== 'object' || !FIELDS[e.type] || (only && !only.includes(e.type))) return `not an element here: ${e && e.type}`;
  if ('style' in e && (!e.style || typeof e.style !== 'object' || Object.entries(e.style).some(([k, v]) => !(STYLE[e.type === 'text' ? 'text' : 'link']).includes(k) || typeof v !== 'boolean'))) return `${e.type}: bad style`;
  return badFields(e, FIELDS[e.type], ['style']);
}
function badBlocks(json) {
  let blocks;
  try { blocks = JSON.parse(json); } catch { return 'not JSON'; }
  if (!Array.isArray(blocks) || !blocks.length || blocks.length > 50) return 'not a list of 1 to 50 blocks';
  for (const b of blocks) {
    if (!b || b.type !== 'rich_text' || !Array.isArray(b.elements) || !b.elements.length || Object.keys(b).some((k) => !['type', 'elements', 'block_id'].includes(k))) return 'not a rich_text block';
    for (const el of b.elements) {
      if (!el || !BLOCKS[el.type] || !Array.isArray(el.elements) || !el.elements.length) return `not an element of rich_text: ${el && el.type}`;
      const bad = badFields(el, BLOCKS[el.type], ['elements'])
        || (el.type === 'rich_text_list' ? el.elements.map((it) => (it && it.type === 'rich_text_section' && Array.isArray(it.elements) && it.elements.length && Object.keys(it).length === 2 ? it.elements.map((e) => badInline(e)).find(Boolean) : 'a list item is a rich_text_section')).find(Boolean)
          : el.elements.map((e) => badInline(e, el.type === 'rich_text_preformatted' ? ['text', 'link'] : null)).find(Boolean));
      if (bad) return bad;
    }
  }
  return null;
}

async function start() {
  const calls = [], posted = [], reacted = [], pictures = [], uploads = [], mode = {};
  let base = '', S = null, seq = 0;
  const all = () => Object.entries(S.threads).flatMap(([k, list]) => list.map((m) => ({ ...m, channel: k.split('/')[0] }))).sort((a, b) => Number(b.ts) - Number(a.ts));
  const link = (m) => `${TEAM.url}archives/${m.channel}/p${m.ts.replace('.', '')}${m.thread_ts && m.thread_ts !== m.ts ? `?thread_ts=${m.thread_ts}&cid=${m.channel}` : ''}`;
  const userOf = (id) => { const u = USERS[id]; return u ? { id, name: u.name, real_name: u.real, is_bot: false, profile: { display_name: u.display, real_name: u.real, image_48: `${base}/avatars/${u.name}_48.png`, image_72: `${base}/avatars/${u.name}_72.png` } } : null; };
  const info = (id) => {
    const c = CHANNELS[id];
    if (!c || (c.is_private && c.is_member === false)) return null;
    if (!c.is_im) return { ...c, name_normalized: c.name };   // (a group message too: Slack gives it a name)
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
    'users.list': () => ({ members: Object.keys(USERS).map(userOf), response_metadata: { next_cursor: '' } }),
    'usergroups.list': () => ({ usergroups: GROUPS.map((g) => ({ ...g })) }),
    'users.info': (p) => { const u = userOf(p.user); return u ? { user: u } : { error: 'user_not_found' }; },
    'conversations.info': (p) => { const c = info(p.channel); return c ? { channel: c } : { error: 'channel_not_found' }; },
    // The conversations the user is in, of the kinds asked for (as Slack: public channels when none is said).
    'users.conversations': (p) => ({ channels: Object.values(CHANNELS).filter((c) => kinds(p.types).includes(kind(c)) && c.is_member !== false && !(c.is_archived && p.exclude_archived === 'true')).map((c) => ({ ...c })), response_metadata: { next_cursor: '' } }),
    // Every public channel, and the private ones the user is in: a page at a time.
    'conversations.list': (p) => {
      const list = Object.values(CHANNELS).filter((c) => kinds(p.types).includes(kind(c)) && (kind(c) === 'public_channel' || c.is_member !== false) && !(c.is_archived && p.exclude_archived === 'true'));
      const limit = Math.min(1000, Number(p.limit) || 100), from = Number(p.cursor) || 0;
      return { channels: list.slice(from, from + limit).map((c) => ({ ...c, name_normalized: c.name })), response_metadata: { next_cursor: from + limit < list.length ? String(from + limit) : '' } };
    },
    // A conversation's own messages, newest first: the first of each thread (with how many replies it has), not
    // the replies. `oldest` and `latest` bound them; `has_more` says there are older ones in the range.
    'conversations.history': (p) => {
      const c = CHANNELS[p.channel];
      if (!c || (c.is_private && c.is_member === false)) return { error: 'channel_not_found' };
      const list = Object.entries(S.threads).filter(([k]) => k.startsWith(`${p.channel}/`)).map(([, l]) => (l.length > 1 ? { ...l[0], thread_ts: l[0].ts, reply_count: l.length - 1, latest_reply: l[l.length - 1].ts } : l[0]))
        .filter((m) => (!p.oldest || Number(m.ts) > Number(p.oldest)) && (!p.latest || (p.inclusive === 'true' ? Number(m.ts) <= Number(p.latest) : Number(m.ts) < Number(p.latest))))
        .sort((a, b) => Number(b.ts) - Number(a.ts));
      const limit = Math.min(1000, Number(p.limit) || 100);
      return { messages: list.slice(0, limit), has_more: list.length > limit };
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
    // As the user, through their app: the message says both. With no thread_ts it is a message of the channel.
    'chat.postMessage': (p) => {
      const c = CHANNELS[p.channel];
      if (!c) return { error: 'channel_not_found' };
      if (c.is_archived) return { error: 'is_archived' };
      if (c.is_member === false) return { error: 'not_in_channel' };
      // Formatted text comes as blocks, a JSON string: one Slack's reference does not describe is refused whole.
      const bad = p.blocks == null ? null : badBlocks(p.blocks);
      if (bad) return { error: 'invalid_blocks', errors: [bad] };
      const blocks = p.blocks == null ? {} : { blocks: JSON.parse(p.blocks) };
      const m = { ts: ts(5000 + ++seq, 1), user: ME, bot_id: 'B0PANE', app_id: 'A0PANE', bot_profile: { id: 'B0PANE', app_id: 'A0PANE', name: 'acme-pane' }, text: String(p.text || ''), ...blocks };
      if (!p.thread_ts) { S.threads[`${p.channel}/${m.ts}`] = [m]; posted.push({ channel: p.channel, text: m.text, ...blocks }); return { channel: p.channel, ts: m.ts, message: m }; }
      const list = S.threads[`${p.channel}/${p.thread_ts}`];
      if (!list) return { error: 'thread_not_found' };
      m.thread_ts = p.thread_ts;
      list.push(m); posted.push({ channel: p.channel, thread_ts: p.thread_ts, text: m.text, ...blocks });
      return { channel: p.channel, ts: m.ts, message: m };
    },
    // A file, step one: Slack says where its bytes go and what the file will be called.
    'files.getUploadURLExternal': (p) => {
      const n = Number(p.length);
      if (!p.filename) return { error: 'missing_argument', arg: 'filename' };
      if (!/^\d+$/.test(String(p.length || '')) || n < 1) return { error: 'missing_argument', arg: 'length' };
      if (p.alt_txt && p.alt_txt.length > 1000) return { error: 'alt_txt_too_large' };
      if (mode.noUploads) return { error: 'file_uploads_disabled' };
      const up = { id: `F0UP${String(uploads.length + 1).padStart(3, '0')}`, ticket: `t${uploads.length + 1}x${Math.random().toString(36).slice(2, 10)}`, name: String(p.filename), length: n, bytes: null, auth: false, done: false };
      uploads.push(up);
      return { upload_url: `${base}/upload/v1/${up.ticket}`, file_id: up.id };
    },
    // Step three: the files that were uploaded become one message, in a channel or in a thread, with the words
    // that introduce them (`initial_comment`, or `blocks`, which are ignored when there is a comment).
    'files.completeUploadExternal': (p) => {
      let list;
      try { list = JSON.parse(p.files); } catch { return { error: 'invalid_arguments' }; }
      if (!Array.isArray(list) || !list.length || list.some((f) => !f || typeof f.id !== 'string' || ('title' in f && typeof f.title !== 'string') || Object.keys(f).some((k) => !['id', 'title'].includes(k)))) return { error: 'invalid_arguments' };
      const ups = list.map((f) => uploads.find((u) => u.id === f.id));
      // One that was never asked for, whose bytes never came, or that is in a message already ("can only be called once").
      if (ups.some((u) => !u || !u.bytes || u.done)) return { error: 'file_not_found' };
      if (p.channels) return { error: 'invalid_arguments' };   // the plugin shares to one conversation: channel_id
      const c = p.channel_id ? CHANNELS[p.channel_id] : null;
      if (p.channel_id && !c) return { error: 'channel_not_found' };
      if (p.thread_ts && !c) return { error: 'invalid_arguments' };
      if (c && c.is_archived) return { error: 'is_archived' };
      if (c && c.is_member === false) return { error: 'not_in_channel' };
      // "Never use a reply's ts value; use its parent instead."
      const thread = p.thread_ts ? S.threads[`${p.channel_id}/${p.thread_ts}`] : null;
      if (p.thread_ts && !thread) return { error: 'thread_not_found' };
      const bad = p.initial_comment || p.blocks == null ? null : badBlocks(p.blocks);
      if (bad) return { error: 'invalid_blocks', errors: [bad] };
      const blocks = p.initial_comment || p.blocks == null ? {} : { blocks: JSON.parse(p.blocks) };
      const files = ups.map((u, i) => {
        u.done = true; u.title = list[i].title || u.name;
        const type = kindOf(u.bytes), image = /^image\//.test(type);
        return { id: u.id, name: u.name, title: u.title, mimetype: type, filetype: u.name.split('.').pop(), size: u.bytes.length, mode: 'hosted', url_private: `${base}/files/${u.id}/full`, permalink: `${TEAM.url}files/${ME}/${u.id}/${encodeURIComponent(u.name)}`,
          ...(image ? { thumb_360: `${base}/files/${u.id}/thumb`, thumb_360_w: 360, thumb_360_h: 200 } : {}) };
      });
      const out = { files: list.map((f, i) => ({ id: f.id, title: ups[i].title })) };
      if (!c) return out;   // no conversation: the files stay private, and there is no message
      const m = { ts: ts(5000 + ++seq, 1), user: ME, text: String(p.initial_comment || ''), ...blocks, files, upload: true };
      const told = { channel: p.channel_id, ...(p.thread_ts ? { thread_ts: p.thread_ts } : {}), text: m.text, ...blocks, files: files.map((f) => ({ id: f.id, name: f.name, title: f.title, size: f.size })) };
      if (thread) { m.thread_ts = p.thread_ts; thread.push(m); } else S.threads[`${p.channel_id}/${m.ts}`] = [m];
      posted.push(told);
      return out;
    },
    'emoji.list': () => ({ emoji: Object.fromEntries(Object.entries(EMOJI).map(([k, v]) => [k, v.startsWith('alias:') ? v : `${base}/emoji/${v}.png`])) }),
    'reactions.add': (p) => react(p, true),
    'reactions.remove': (p) => react(p, false),
  };
  // The user's reaction on a message, put or taken back, as Slack keeps them: a name, who, how many.
  function react(p, on) {
    const m = Object.entries(S.threads).filter(([k]) => k.startsWith(`${p.channel}/`)).flatMap(([, l]) => l).find((x) => x.ts === p.timestamp);
    if (!CHANNELS[p.channel]) return { error: 'channel_not_found' };
    if (!m) return { error: 'message_not_found' };
    const name = String(p.name || '');
    if (!/^[a-z0-9_+'-]+$/.test(name) || /^no-such/.test(name)) return { error: 'invalid_name' };
    m.reactions = m.reactions || [];
    const r = m.reactions.find((x) => x.name === name);
    if (on) {
      if (r && r.users.includes(ME)) return { error: 'already_reacted' };
      if (r) { r.users.push(ME); r.count = r.users.length; } else m.reactions.push({ name, count: 1, users: [ME] });
    } else {
      if (!r || !r.users.includes(ME)) return { error: 'no_reaction' };
      r.users = r.users.filter((u) => u !== ME); r.count = r.users.length;
      if (!r.count) m.reactions = m.reactions.filter((x) => x !== r);
    }
    reacted.push({ channel: p.channel, ts: p.timestamp, name, on });
    return {};
  }
  // What a file's first bytes say it is: enough for the kinds the tests hand over.
  const kindOf = (b) => (b.subarray(1, 4).toString() === 'PNG' ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b.subarray(0, 3).toString() === 'GIF' ? 'image/gif' : b.subarray(0, 5).toString() === '%PDF-' ? 'application/pdf' : 'text/plain');
  const kind = (c) => (c.is_im ? 'im' : c.is_mpim ? 'mpim' : c.is_private ? 'private_channel' : 'public_channel');
  const kinds = (types) => String(types || 'public_channel').split(',').map((x) => x.trim());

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
        const up = uploads.find((x) => x.id === f[1] && x.done);
        if (up) { res.writeHead(200, { 'content-type': kindOf(up.bytes), 'content-length': up.bytes.length }); return res.end(up.bytes); }
        if (f[1] === 'F0NOTES') { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('<script>alert(1)</script> rollback at 14:05\n'); }
        res.writeHead(404); return res.end();
      }
      // The bytes of a file, to the address files.getUploadURLExternal gave: a POST of the bytes themselves, as
      // many as were said. Slack answers 200 and "OK - <how many>"; anything else is a failure.
      const up = /^\/upload\/v1\/(\w+)$/.exec(u.pathname);
      if (up) {
        const rec = uploads.find((x) => x.ticket === up[1]), bytes = Buffer.concat(chunks);
        calls.push({ method: 'upload', params: { id: rec ? rec.id : null, length: bytes.length, type: req.headers['content-type'] || '' }, auth: !!req.headers.authorization });
        const no = (code, why) => { res.writeHead(code, { 'content-type': 'text/plain' }); res.end(why); };
        if (req.method !== 'POST') return no(405, 'method not allowed');
        if (!rec || rec.bytes) return no(404, 'no such upload');
        if (mode.uploadFails) return no(500, 'upload failed');
        if (String(req.headers['content-type'] || '').split(';')[0] !== 'application/octet-stream') return no(400, 'the stand-in takes the bytes themselves (application/octet-stream)');
        if (bytes.length !== rec.length) return no(400, `expected ${rec.length} bytes, got ${bytes.length}`);
        rec.bytes = bytes; rec.auth = !!req.headers.authorization;
        res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(`OK - ${bytes.length}`);
      }
      // An emoji's picture: Slack gives it to anyone, so no token should come with it.
      const e = /^\/emoji\/([\w+'-]+)\.png$/.exec(u.pathname);
      if (e) {
        pictures.push({ name: e[1], auth: !!req.headers.authorization });
        if (!Object.values(EMOJI).includes(e[1])) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-type': 'image/png', 'content-length': PNG.length }); return res.end(PNG);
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
      if (NEEDS[method] && !(mode.scopes || SCOPES).includes(NEEDS[method])) return send(200, { ok: false, error: 'missing_scope', needed: NEEDS[method], provided: (mode.scopes || SCOPES).join(',') });
      // An argument Slack's reference does not list for an upload's step.
      if (ARGS[method] && Object.keys(params).some((k) => !ARGS[method].includes(k))) return send(200, { ok: false, error: 'invalid_arg_name' });
      const out = METHODS[method](params);
      send(200, out.error ? { ok: false, ...out } : { ok: true, ...out });
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  S = story(base);
  return {
    url: `${base}/api`, base, token: TOKEN, calls, posted, reacted, pictures, uploads, mode, ROOT, LONG, ts, ME, PNG, SCOPES,
    reset() { S = story(base); calls.length = 0; posted.length = 0; reacted.length = 0; pictures.length = 0; uploads.length = 0; for (const k of Object.keys(mode)) delete mode[k]; },
    say(channel, root, { user = 'U0INES', text }) { const m = { ts: ts(6000 + ++seq, 1), user, thread_ts: root, text }; S.threads[`${channel}/${root}`].push(m); return m; },
    post(channel, { user = 'U0INES', text }) { const m = { ts: ts(7000 + ++seq, 1), user, text }; S.threads[`${channel}/${m.ts}`] = [m]; return m; },
    stop: () => new Promise((ok) => { server.closeAllConnections(); server.close(ok); }),
  };
}

module.exports = { start, badBlocks, TOKEN, TEAM, ME, ROOT, LONG, ts, PNG, SCOPES };
