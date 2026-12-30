// The Slack plugin's backend (docs/plugins.md): threads, channels, an inbox and search for its views, read through
// Slack's Web API as the user whose token is in the plugin's settings (lib/api.js). Mounted at
// /api/plugins/slack/ while the plugin is on.
//  - The token never leaves the server: a view gets names, words and the ids of files, and a file's bytes come
//    through GET /file, fetched here with the token.
//  - Nothing is posted to Slack but by POST /send and POST /channel/send, which a pane sends after the user
//    confirmed, and POST /react (a reaction of the user's, put or taken back by their tap). An agent can leave
//    a draft (`aimeros slack draft`); it cannot send one, and it cannot react.
//  - A draft is Markdown. What is posted is Slack's own formatted text (lib/markdown.js), and the pane shows
//    it that way before it goes (POST /preview).
//  - A draft can have files (a screenshot pasted in the pane, a picture an agent took): they wait in
//    ctx.dataDir/files, readable only by the user, and go to Slack with the words as one message when the user
//    sends it. A browser gets one back only as the picture of its own draft (GET /attached).
//  - What Slack says is kept in memory for a moment and, for drafts and followed threads, in ctx.dataDir. None
//    of it is logged.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { isChannel, tsOf, pOf, parseLink, parseChannel, permalink } = require('./lib/ref');
const shape = require('./lib/shape');
const { toSlack } = require('./lib/markdown');
const makeApi = require('./lib/api');
const L = require('./views/lib.js');

const TTL = 15000;                  // how long a thread is kept
const PAGE = 20;                    // rows a page of a list
const HIST = 40;                    // messages a page of a channel
const CH = 'channel';               // where the draft of a message to the conversation itself waits: <id>/channel
const TEXT_MAX = 12000;             // a reply, a draft
const FILE_MAX = 30 * 1024 * 1024;  // a file shown or handed over through here
const ATTACH_MAX = 20 * 1024 * 1024;   // a file that goes with a draft
const ATTACH_N = 10;                // how many a draft takes
const PART = 700 * 1024;            // a piece of one, as a pane sends it: a POST here is 1 MB of JSON at most
const ATTACH_DAYS = 30;             // how long the files of a draft nobody touched are kept
const DM_MAX = 40;                  // direct conversations asked for what is unread in them
const FOLLOW_MAX = 50;
// The user scopes the plugin asks for (SETUP.md has the same list in its manifest).
const NEEDED = ['channels:history', 'groups:history', 'im:history', 'mpim:history', 'channels:read', 'groups:read', 'im:read', 'mpim:read', 'users:read', 'search:read', 'files:read', 'emoji:read', 'reactions:write', 'chat:write', 'files:write', 'usergroups:read'];
const NO_FILES = 'a file needs the scope files:write, which the token lacks: in the app\'s page (api.slack.com/apps) add it under OAuth & Permissions → User Token Scopes, reinstall the app to the workspace, and paste the token again in Settings → Plugins → Slack if it changed. Everything else works without it';
const mb = (n) => `${Math.round(n / 1024 / 1024)} MB`;
const USAGE = {
  thread: 'aimeros slack thread <permalink>',
  channel: 'aimeros slack channel <name | id | link>',
  draft: 'aimeros slack draft <permalink | channel> "<text>" [--file <path>]…',
};
// What a file's first bytes say it is: the pictures a browser shows, a PDF, or anything else. Its name says nothing.
const OCTET = 'application/octet-stream';
function kindOf(b) {
  const at = (i, n) => b.subarray(i, i + n).toString('latin1');
  if (at(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (b.length > 2 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (/^GIF8[79]a$/.test(at(0, 6))) return 'image/gif';
  if (at(0, 4) === 'RIFF' && at(8, 4) === 'WEBP') return 'image/webp';
  if (at(0, 5) === '%PDF-') return 'application/pdf';
  return OCTET;
}
// A file's name as it is kept and as Slack gets it: its last part, with nothing a terminal or a header would act on.
const nameOf = (v) => String(v == null ? '' : v).normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').split(/[\\/]/).pop().trim().slice(0, 120) || 'file';

// One per server: the plugin's own state, made when it is loaded and gone when it is turned off.
function make(ctx) {
  const S = makeApi(ctx), fail = ctx.fail;

  // ---- a small cache: answers by key, the newest `max` of them, each for `ttl` ms ----
  function cache(max, ttl) {
    const m = new Map();
    return {
      get(key, fresh, load) {
        const hit = m.get(key);
        if (hit && !fresh && Date.now() - hit.at < ttl) { m.delete(key); m.set(key, hit); return hit.value; }
        // The promise is kept, so two asks at once are one call to Slack. A failure is not kept.
        const value = Promise.resolve().then(load);
        const rec = { at: Date.now(), value };
        m.set(key, rec);
        value.catch(() => { if (m.get(key) === rec) m.delete(key); });
        while (m.size > max) m.delete(m.keys().next().value);
        return value;
      },
      peek(key) { const hit = m.get(key); return hit ? hit.value : null; },
      drop(prefix = '') { for (const k of [...m.keys()]) if (k.startsWith(prefix)) m.delete(k); },
    };
  }
  // How often a channel's pane asks for what is new (the view is told), and how long a page of it is kept: a
  // phone and a desk on the same channel are one call to Slack.
  const chanEvery = () => Math.max(200, Number(process.env.AIMEROS_SLACK_CHANNEL_MS) || 12000);
  const threads = cache(40, TTL), people = cache(3000, 3600000), convs = cache(600, 600000), lists = cache(60, 30000), dms = cache(1, 120000);
  const chans = cache(80, Math.min(8000, Math.round(chanEvery() * 0.6))), byName = cache(2, 300000), roster = cache(1, 600000), teams = cache(1, 600000);
  const files = new Map(); // a file's id → where Slack has it. Never sent to a view.
  const keepFile = (id, src) => { files.delete(id); files.set(id, src); while (files.size > 3000) files.delete(files.keys().next().value); };
  // A few at a time: a thread of two hundred people is not two hundred calls at once.
  async function each(list, n, fn) {
    const out = new Array(list.length);
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length) { const at = i++; out[at] = await fn(list[at]); } }));
    return out;
  }
  // A lookup that failed for its own reasons (a user that is gone, a scope the token lacks) costs a name, not
  // the page. A token Slack refuses, or a "slow down", stops everything.
  const hard = (e) => e.status === 401 || e.status === 429 || e.slack === 'network';

  // ---- who the token is ----
  let who = null;
  async function auth(fresh) {
    const key = S.key();
    if (who && who.key !== key) { who = null; S.forget(); for (const c of [threads, people, convs, lists, dms, chans, byName, roster, teams]) c.drop(); files.clear(); emo = null; pics.clear(); }
    if (who && !fresh && Date.now() - who.at < 300000) return who.value;
    const d = await S.call('auth.test');
    who = { key, at: Date.now(), value: { id: String(d.user_id), user: String(d.user || ''), team: String(d.team || ''), teamId: String(d.team_id || ''), url: String(d.url || '').replace(/\/+$/, '') } };
    return who.value;
  }
  const nobody = (id) => ({ id, name: id, avatar: null, bot: false });
  // A picture's address goes to the browser as it is: only an https one (or the tests' stand-in's own).
  const https = (u) => (typeof u === 'string' && (/^https:\/\//i.test(u) || (process.env.AIMEROS_SLACK_API && u.startsWith(new URL(process.env.AIMEROS_SLACK_API).origin + '/'))) ? u : null);
  async function person(id) {
    if (!id) return null;
    try {
      return await people.get(id, false, async () => {
        const u = (await S.call('users.info', { user: id })).user || {}, p = u.profile || {};
        return { id, name: String(p.display_name || u.real_name || p.real_name || u.name || id), avatar: https(p.image_72) || https(p.image_48), bot: !!u.is_bot };
      });
    } catch (e) { if (hard(e)) throw e; return nobody(id); }
  }
  const peopleOf = async (ids) => Object.fromEntries((await each([...new Set(ids.filter(Boolean))], 6, person)).map((p) => [p.id, p]));
  // A conversation by its id → { id, kind, name, label }: "#deploys", "@Ines Calder". And all that a channel's
  // pane says of it (convFull): its topic, whether the user is in it, whether it is archived.
  const convFull = (id) => convs.get(id, false, async () => {
    const raw = (await S.call('conversations.info', { channel: id })).channel || {}, c = await dressConv(shape.conversation(raw));
    // A group message has no topic: who is in it, as its name says ("mpdm-robin--ines--priya-1").
    const group = c.kind === 'group' && /^mpdm-/.test(c.name) ? c.name.replace(/^mpdm-/, '').replace(/-\d+$/, '').split('--').filter(Boolean).map((x) => `@${x}`).join(', ') : '';
    return { ...c, topic: String((raw.topic && raw.topic.value) || group || (raw.purpose && raw.purpose.value) || '').slice(0, 600), member: raw.is_member !== false, archived: !!raw.is_archived };
  });
  async function conv(id) {
    try { const c = await convFull(id); return { id: c.id, kind: c.kind, name: c.name, label: c.label }; }
    catch (e) { if (hard(e) || e.status === 404) throw e; return { id, kind: 'channel', name: id, label: id }; }
  }
  // A channel by its name → its id. First among the channels the user is in (a short list), then among all the
  // public ones: both kept for a few minutes, so a name costs Slack nothing the second time.
  const index = (items) => new Map(items.map((c) => [String(c.name_normalized || c.name || '').toLowerCase(), String(c.id)]));
  async function channelId(name) {
    const want = String(name).toLowerCase();
    const mine = await byName.get('mine', false, async () => index((await S.all('users.conversations', { types: 'public_channel,private_channel', exclude_archived: false, limit: 200 }, 'channels', 4000)).items));
    if (mine.has(want)) return mine.get(want);
    const rest = await byName.get('all', false, async () => index((await S.all('conversations.list', { types: 'public_channel,private_channel', exclude_archived: true, limit: 1000 }, 'channels', 20000)).items));
    if (rest.has(want)) return rest.get(want);
    throw fail(404, `no channel named #${name} among those the token's user can see: the public channels, and the private ones they are in. A direct message is named by its id (D…) or its link.`);
  }

  // ---- the workspace's own emoji: a name → where its picture is, or "alias:<another name>" ----
  // Asked once an hour. A token that may not read them (no emoji:read) costs nothing but the pictures: the
  // names stay as text, and the status in Settings says which scope is missing.
  let emo = null;
  const pics = new Map();   // a name → { type, body }: the pictures already fetched
  function emojiList() {
    if (emo && Date.now() - emo.at < emo.ttl) return emo.value;
    const rec = { at: Date.now(), ttl: 3600000, value: null };
    rec.value = S.call('emoji.list').then((d) => (d.emoji && typeof d.emoji === 'object' ? d.emoji : {}), (e) => {
      if (e.status === 401) { if (emo === rec) emo = null; throw e; }
      rec.ttl = e.slack === 'missing_scope' ? 300000 : 30000;
      return {};
    });
    emo = rec;
    return rec.value;
  }
  // What a name is → { url } (a picture of the workspace's), { alias } (another name for an emoji that is not
  // the workspace's: a common one), or null.
  function emojiOf(list, name) {
    if (!Object.hasOwn(list, name)) return null;
    let v = list[name];
    for (let i = 0; i < 5 && typeof v === 'string' && v.startsWith('alias:'); i++) { const to = v.slice(6); if (!Object.hasOwn(list, to)) return { alias: to }; v = list[to]; }
    return typeof v === 'string' && /^https?:\/\//i.test(v) ? { url: v } : null;
  }
  const EMOJI_RE = /:([a-z0-9_+'-]{1,100}):/g;
  // The names in these words (and `more`, the reactions) that are the workspace's own → { name: 1 } for a
  // picture, { name: 'thumbsup' } for another name of a common emoji. Slack is asked only for a name the view
  // does not already know.
  async function emojiFor(text, more = []) {
    const want = new Set(more);
    String(text || '').replace(EMOJI_RE, (m, n) => { want.add(n); return m; });
    const unknown = [...want].filter((n) => !L.emoji(n));
    if (!unknown.length) return {};
    const list = await emojiList(), out = {};
    for (const n of unknown) { const e = emojiOf(list, n); if (e) out[n] = e.url ? 1 : e.alias; }
    return out;
  }
  async function dressConv(c) {
    const other = c.kind === 'dm' && c.user ? await person(c.user) : null;
    return { id: c.id, kind: c.kind, name: c.name, label: shape.label(c, other && other.name) };
  }

  // ---- what a request names: a conversation and a message in it ----
  function target(q) {
    const channel = String(q.channel || ''), ts = tsOf(q.ts);
    if (!isChannel(channel)) throw fail(400, 'need channel: the id of a conversation (C…, D…, G…)');
    if (!ts) throw fail(400, 'need ts: a message\'s timestamp (p1700000000123456 or 1700000000.123456)');
    return { channel, ts, key: `${channel}/${ts}` };
  }
  // `bare`: there may be none (a message that is its files).
  const words = (v, what = 'text', bare = false) => {
    const s = typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim() : '';
    if (!s && !bare) throw fail(400, `need ${what}: what to say`);
    if (s.length > TEXT_MAX) throw fail(400, `${what} is over ${TEXT_MAX} characters`);
    return s;
  };

  // ---- messages: Slack's own, made what a view draws ----
  // Who wrote each (a name, a picture), its address, and the names its words need: people, channels, the
  // workspace's emoji. `rootOf(m)` is the first message of the thread a message is in; `also` is other text
  // to find names for (a channel's topic).
  async function dressMsgs(channel, raws, me, rootOf, also = '') {
    const shaped = raws.map((m) => shape.message(m, me.id));
    for (const s of shaped) for (const [id, src] of Object.entries(s.files)) keepFile(id, src);
    const msgs = shaped.map((s) => s.view);
    const ids = new Set([me.id]), texts = [also], rx = new Set();
    for (const m of msgs) {
      if (m.user) ids.add(m.user);
      texts.push(m.text, ...m.attachments.map((a) => a.text));
      for (const r of m.reactions) rx.add(r.name.replace(/::skin-tone-\d$/, ''));
    }
    const all = texts.join('\n'), n = shape.named(all);
    // A message shown from its blocks names a channel by its id alone.
    for (const m of msgs) if (m.rich) { const r = shape.namedIn(m.rich); n.users.push(...r.users.filter((x) => /^[UWB][A-Z0-9]+$/.test(x))); n.channels = [...new Set([...n.channels, ...r.channels.filter(isChannel)])]; }
    n.users.forEach((x) => ids.add(x));
    const [ppl, chs, emoji] = await Promise.all([peopleOf([...ids].slice(0, 300)), each(n.channels.slice(0, 40), 4, (id) => conv(id).catch((e) => { if (hard(e)) throw e; return { id, name: id }; })), emojiFor(all, [...rx])]);
    msgs.forEach((m, i) => {
      const p = m.user ? ppl[m.user] : null;
      m.name = m.bot || (p && p.name) || m.user || 'someone';
      m.avatar = m.bot ? https(m.icon) : (p && p.avatar) || null;
      m.app = !!m.bot || !!(p && p.bot);
      m.mine = !!m.user && m.user === me.id;
      m.permalink = permalink(me.url, channel, m.ts, rootOf(raws[i]));
      delete m.icon; delete m.bot;
    });
    const names = { users: Object.fromEntries(Object.values(ppl).map((p) => [p.id, p.name])), channels: Object.fromEntries(chs.filter((x) => x && x.name).map((x) => [x.id, x.name])), ...(Object.keys(emoji).length ? { emoji } : {}) };
    return { msgs, names, me: { id: me.id, name: (ppl[me.id] && ppl[me.id].name !== me.id && ppl[me.id].name) || me.user } };
  }

  // ---- a thread ----
  // `ts` is the thread's first message, or a reply in it (a reply's permalink): the whole thread comes either way.
  async function loadThread(channel, ts) {
    const me = await auth();
    const get = (t) => S.all('conversations.replies', { channel, ts: t, limit: 200 }, 'messages', 1000);
    let got = await get(ts), first = got.items[0];
    if (!first) throw fail(404, 'no such message in that conversation');
    const root = first.thread_ts && first.thread_ts !== first.ts ? String(first.thread_ts) : String(first.ts);
    if (root !== String(first.ts)) { got = await get(root); first = got.items[0]; if (!first) throw fail(404, 'no such message in that conversation'); }
    const [c, d] = await Promise.all([conv(channel), dressMsgs(channel, got.items, me, () => root)]);
    return { channel: c, team: { name: me.team, url: me.url }, me: d.me, root, permalink: permalink(me.url, channel, root), messages: d.msgs, names: d.names, more: got.more, at: Date.now() };
  }
  const getThread = (channel, ts, fresh) => threads.get(`${channel}/${ts}`, fresh, () => loadThread(channel, ts));
  const lastOf = (t) => t.messages[t.messages.length - 1].ts;

  // ---- a channel: its messages a page at a time, the newest page first ----
  // conversations.history, so what was said a moment ago is there (search knows of it only later). `before` is
  // the oldest message a view already has: the page before it. Replies stay in their threads: a message says
  // how many it has.
  async function loadChannel(channel, before) {
    const me = await auth();
    const [d, c] = await Promise.all([
      S.call('conversations.history', { channel, limit: HIST, ...(before ? { latest: before, inclusive: false } : {}) }),
      convFull(channel).catch((e) => { if (hard(e) || e.status === 404) throw e; return { id: channel, kind: 'channel', name: channel, label: channel, topic: '', member: true, archived: false }; }),
    ]);
    const raws = (d.messages || []).filter((m) => m && m.ts).sort((a, b) => Number(a.ts) - Number(b.ts));
    const rootOf = (m) => (m.thread_ts && m.thread_ts !== m.ts ? String(m.thread_ts) : null);
    const g = await dressMsgs(channel, raws, me, rootOf, c.topic);
    g.msgs.forEach((m, i) => { m.thread = rootOf(raws[i]); m.lastReply = m.replies && tsOf(raws[i].latest_reply) ? String(raws[i].latest_reply) : null; });
    return { channel: c, team: { name: me.team, url: me.url }, me: g.me, permalink: `${me.url}/archives/${channel}`, messages: g.msgs, names: g.names, more: !!d.has_more, every: chanEvery(), at: Date.now() };
  }
  const getChannel = (channel, before, fresh) => chans.get(`${channel}/${before || ''}`, fresh, () => loadChannel(channel, before));
  const chanOf = (q) => { const channel = String(q.channel || ''); if (!isChannel(channel)) throw fail(400, 'need channel: the id of a conversation (C…, D…, G…)'); return channel; };
  // A write to Slack is the user's own: it comes from a pane, so a browser is behind it. The `aimeros` command
  // and a script send no Origin, so neither can post or react. (It is a bar, not a wall: whatever runs as the
  // user on this machine could read the token.)
  const fromPane = (req, what) => { if (!req || !req.headers || !req.headers.origin) throw fail(403, `not sent: ${what} from the pane, by the user`); };
  const slackText = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // What chat.postMessage is given for the words of a reply or a message, which are Markdown (lib/markdown.js).
  // With formatting in them they go as a rich_text block, and `text` says the same in Slack's mrkdwn, for a
  // notification. With none they go as they were typed, as they always did: Slack reads &, < and > as markup
  // unless they are escaped.
  const said = async (text) => { const m = toSlack(text, await whoIs(text), await teamsIn(text)); return m.rich ? { text: m.text, blocks: m.blocks } : { text: slackText(text) }; };
  // The workspace's people, for the words that name one (@name, <@U…>): asked only when there is an @ in them,
  // and kept for ten minutes. When Slack does not give the list, nobody is named and the words go as text.
  const NAMES = /(^|[^\w@/.:<-])@\S|<@[UW]|<!subteam\^/;
  async function whoIs(text) {
    if (!NAMES.test(text)) return undefined;
    try { return await everyone(); } catch (e) { if (hard(e)) throw e; return []; }
  }
  const everyone = () => roster.get('all', false, async () => (await S.all('users.list', { limit: 200 }, 'members', 20000)).items.filter((u) => u && u.id && !u.deleted && u.id !== 'USLACKBOT').map((u) => {
    const p = u.profile || {};
    return { id: String(u.id), names: [p.display_name, u.real_name || p.real_name, u.name], name: String(p.display_name || u.real_name || p.real_name || u.name || u.id), avatar: https(p.image_72) || https(p.image_48), bot: !!u.is_bot };
  }));
  // The workspace's groups of people (@handle), which a draft names as it names a person: everyone in the group
  // is notified. A token that may not read them (no usergroups:read) names none, and the status says so.
  const everyTeam = () => teams.get('all', false, async () => {
    try {
      return ((await S.call('usergroups.list', { include_count: true })).usergroups || []).filter((g) => g && g.id && g.handle && !g.date_delete).map((g) => ({ id: String(g.id), names: [g.handle, g.name], name: String(g.handle), title: String(g.name || ''), count: Number(g.user_count) || 0, group: true }));
    } catch (e) { if (e.status === 401) throw e; return []; }
  });
  const teamsIn = async (text) => (NAMES.test(text) ? everyTeam() : undefined);
  // The people a draft may name, for the box that completes an @ as it is typed: the ones a name of whom (or a
  // word of it) starts with `q`, at most eight, people before bots. `insert` is what the box writes for the
  // one picked: "@" and the first of their names that only they answer to, or <@id> when none is theirs alone.
  const flat = (x) => String(x || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  async function suggest(q) {
    const ppl = await everyone(), grp = await everyTeam(), all = [...ppl, ...grp], k = flat(q);
    const rank = (p) => { const ns = p.names.map(flat).filter(Boolean); return !k || ns.some((n) => n.startsWith(k)) ? 0 : ns.some((n) => n.split(/\s+/).some((w) => w.startsWith(k))) ? 1 : -1; };
    const hit = all.map((p) => ({ p, r: rank(p) })).filter((x) => x.r >= 0).sort((x, y) => ((x.p.bot || false) - (y.p.bot || false)) || (x.r - y.r) || x.p.name.localeCompare(y.p.name)).slice(0, 8);
    const only = (text, id) => { const m = toSlack(text, ppl, grp), u = [...m.users, ...m.groups]; return u.length === 1 && u[0] === id; };
    return hit.map(({ p }) => {
      const names = [...new Set(p.names.map((n) => String(n || '').normalize('NFC').trim()).filter(Boolean))], n = names.find((x) => only(`@${x}`, p.id) && only(`@${x} and`, p.id));
      if (p.group) return { id: p.id, name: p.name, also: [p.title, p.count ? `${p.count} ${p.count === 1 ? 'person' : 'people'}` : 'group'].filter(Boolean).join(' · '), avatar: null, group: true, insert: n ? `@${n}` : `<!subteam^${p.id}>` };
      return { id: p.id, name: p.name, also: names.find((x) => x !== p.name && /\s/.test(x)) || names.find((x) => x !== p.name) || '', avatar: p.avatar, insert: n ? `@${n}` : `<@${p.id}>` };
    });
  }
  // Who the words of a draft notify, and each @ in them that stays text and why: for the pane and the verb.
  async function naming(text) {
    const ppl = await whoIs(text), grp = await teamsIn(text), m = toSlack(text, ppl, grp), by = Object.fromEntries([...(ppl || []), ...(grp || [])].map((p) => [p.id, p.name]));
    const size = Object.fromEntries((grp || []).map((g) => [g.id, g.count]));
    // `pings`: who is notified, as the pane and the verb say it; a group with how many it is.
    const pings = [...m.users.map((id) => by[id]), ...m.groups.map((id) => `${by[id]} (a group${size[id] ? ` of ${size[id]}` : ''})`)];
    return { m, pings, users: Object.fromEntries(m.users.map((id) => [id, by[id]])), groups: Object.fromEntries(m.groups.map((id) => [id, by[id]])), notes: m.notes.map((n) => ({ text: n.text, why: n.why, ...(n.ids ? { who: n.ids.slice(0, 5).map((id) => by[id]) } : {}) })) };
  }

  // ---- what this machine keeps: the drafts of replies, the threads that are followed ----
  const localFile = () => path.join(ctx.dataDir, 'local.json');
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const readLocal = () => { let v = {}; try { v = obj(JSON.parse(fs.readFileSync(localFile(), 'utf8'))); } catch {} return { drafts: obj(v.drafts), follows: obj(v.follows) }; };
  // When a draft was last written: its words, or a file of it.
  const age = (d) => Math.max(d.at || 0, ...(d.files || []).map((f) => f.at || 0));
  function writeLocal(v) {
    const old = (o, n) => Object.keys(o).sort((a, b) => age(o[a]) - age(o[b])).slice(0, Math.max(0, Object.keys(o).length - n));
    for (const k of old(v.drafts, 200)) { unkeep(v.drafts[k].files); delete v.drafts[k]; }
    const tmp = `${localFile()}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(v), { mode: 0o600 });
    fs.renameSync(tmp, localFile());
  }
  const patch = (fn) => { const v = readLocal(); const r = fn(v); writeLocal(v); return r; };
  // A draft waits under its thread's first message: its words, and the files that go with them. `by` says who
  // wrote the words last: the agent, or the user. `files` (the agent's verb gives them) are the agent's files of
  // this draft from now on: the ones it left before are let go, and the user's own stay. With no words and no
  // file there is no draft.
  function putDraft(channel, root, text, by, files) {
    const gone = [];
    const d = patch((v) => {
      const k = `${channel}/${root}`, had = (v.drafts[k] && v.drafts[k].files) || [];
      const keep = files ? [...had.filter((f) => f.by !== 'agent'), ...files] : had;
      if (files && keep.length > ATTACH_N) throw fail(409, `a message takes ${ATTACH_N} files at most, and ${keep.length - files.length} of the user's own wait in this draft`);
      if (files) gone.push(...had.filter((f) => f.by === 'agent'));
      if (!text && !keep.length) { delete v.drafts[k]; return null; }
      return (v.drafts[k] = { text: String(text).slice(0, TEXT_MAX), by: by === 'agent' ? 'agent' : 'user', at: text ? Date.now() : 0, ...(keep.length ? { files: keep } : {}) });
    });
    unkeep(gone);
    return shown(d);
  }
  // The draft is over (it was sent): its words and its files are let go.
  function dropDraft(channel, root) { unkeep(patch((v) => { const k = `${channel}/${root}`, d = v.drafts[k]; delete v.drafts[k]; return d ? d.files : []; })); }
  // A draft as a view gets it: of a file its name, its size, whether it is a picture and who attached it.
  const shown = (d) => (d ? { text: d.text, by: d.by, at: d.at, ...(d.files && d.files.length ? { files: d.files.map((f) => ({ id: f.id, name: f.name, size: f.size, image: shape.INLINE.test(f.type), by: f.by })) } : {}) } : null);
  const stateOf = (channel, root) => { const v = readLocal(), k = `${channel}/${root}`; return { draft: shown(v.drafts[k]), following: !!v.follows[k] }; };

  // ---- the files of a draft ----
  // Each is one file in ctx.dataDir/files, under a name made here (never the user's), readable only by the user.
  // The draft's record names them: { id, name, size, type, by, at }. `type` is what the bytes are (kindOf).
  const FID = /^[a-f0-9]{32}$/;
  const filesDir = () => { const d = path.join(ctx.dataDir, 'files'); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };
  const fileAt = (id) => path.join(filesDir(), id);
  function unkeep(list) { for (const f of list || []) { try { fs.unlinkSync(fileAt(f.id)); } catch {} } }
  const FULL = `a message takes ${ATTACH_N} files at most`;
  const tooBig = (name, size) => `${name} is ${mb(size) === mb(ATTACH_MAX) ? 'over ' : ''}${mb(size)}: a file here is ${mb(ATTACH_MAX)} at most`;
  // Where a draft waits, as a request names it: a conversation and, for a reply, its thread's first message.
  function spot(q) {
    const channel = chanOf(q);
    if (q.ts == null || q.ts === '') return { channel, root: CH, k: `${channel}/${CH}` };
    const ts = tsOf(q.ts);
    if (!ts) throw fail(400, 'ts: the timestamp of the thread\'s first message');
    return { channel, root: ts, k: `${channel}/${ts}` };
  }
  // Whether the token may hand a file to Slack: files:write, which a token made before this was not asked for.
  // Slack is asked again before it is refused: the scope may have been added a moment ago.
  async function canAttach() {
    await auth();
    if (S.scopes() && !S.scopes().includes('files:write')) await auth(true);
    if (S.scopes() && !S.scopes().includes('files:write')) throw fail(403, NO_FILES, { slack: 'missing_scope', needed: 'files:write' });
  }
  // A file on its way from a pane, a piece at a time: id → { k, name, size, got, at }. It is `<id>.part` until
  // its last piece came; one that stopped coming is let go after ten minutes.
  const ups = new Map();
  const partAt = (id) => `${fileAt(id)}.part`;
  const dropUp = (id) => { ups.delete(id); try { fs.unlinkSync(partAt(id)); } catch {} };
  // One piece: { name, size, at, data (base64), up? }. The first has no `up` and is answered with one; the last
  // makes the file one of the draft's → { up, got, draft? }.
  function attachPart(k, body) {
    const now = Date.now();
    for (const [id, u] of ups) if (now - u.at > 600000) dropUp(id);
    const data = typeof body.data === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(body.data) ? Buffer.from(body.data, 'base64') : null;
    if (!data || !data.length || data.length > PART + 20480) throw fail(400, 'need data: a piece of the file, in base64');
    let id = body.up, u;
    if (id == null) {
      const size = Number(body.size), name = nameOf(body.name);
      if (!Number.isSafeInteger(size) || size < 1) throw fail(400, `${name} is empty`);
      if (size > ATTACH_MAX) throw fail(413, tooBig(name, size));
      // The draft's files and the ones still coming (one whose pieces stopped half a minute ago is not).
      const has = ((readLocal().drafts[k] || {}).files || []).length + [...ups.values()].filter((x) => x.k === k && now - x.at < 30000).length;
      if (has >= ATTACH_N) throw fail(409, FULL);
      if (ups.size >= 3 * ATTACH_N) throw fail(429, 'too many files are on their way: wait for one to arrive');
      id = crypto.randomBytes(16).toString('hex');
      ups.set(id, u = { k, name, size, got: 0, at: now });
      fs.writeFileSync(partAt(id), '', { mode: 0o600 });
    } else {
      u = FID.test(String(id)) ? ups.get(id) : null;
      if (!u || u.k !== k) throw fail(409, 'this file is no longer on its way: attach it again');
    }
    if (Number(body.at) !== u.got || u.got + data.length > u.size) { dropUp(id); throw fail(409, 'the pieces of the file did not come in order: attach it again'); }
    fs.appendFileSync(partAt(id), data);
    u.got += data.length; u.at = now;
    if (u.got < u.size) return { up: id, got: u.got };
    ups.delete(id);
    try {
      const head = Buffer.alloc(16), fd = fs.openSync(partAt(id), 'r');
      try { fs.readSync(fd, head, 0, 16, 0); } finally { fs.closeSync(fd); }
      fs.renameSync(partAt(id), fileAt(id));
      const rec = { id, name: u.name, size: u.size, type: kindOf(head), by: 'user', at: Date.now() };
      const d = patch((v) => {
        const cur = v.drafts[k] || (v.drafts[k] = { text: '', by: 'user', at: 0 });
        if ((cur.files || []).length >= ATTACH_N) throw fail(409, FULL);
        cur.files = [...(cur.files || []), rec];
        return cur;
      });
      return { up: id, got: u.size, draft: shown(d) };
    } catch (e) { for (const f of [partAt(id), fileAt(id)]) { try { fs.unlinkSync(f); } catch {} } throw e; }
  }
  // A file the agent's verb names, read here: the server runs as the user, on the machine the agent's terminal is
  // on. Only a picture or a PDF, by its first bytes whatever its name says, and no larger than a pane's.
  function readFor(cwd, p) {
    if (!path.isAbsolute(p) && !cwd) throw fail(400, `--file ${p}: not an absolute path`);
    const file = path.resolve(cwd || '/', p), no = (why) => fail(400, `--file ${p}: ${why}`);
    let st, bytes;
    try { st = fs.statSync(file); } catch (e) { throw no(e.code === 'ENOENT' || e.code === 'ENOTDIR' ? 'no such file' : 'it cannot be read'); }
    if (!st.isFile()) throw no('not a file');
    if (!st.size) throw no('the file is empty');
    if (st.size > ATTACH_MAX) throw no(`${mb(st.size)}: a file that goes with a draft is ${mb(ATTACH_MAX)} at most`);
    try { bytes = fs.readFileSync(file); } catch { throw no('it cannot be read'); }
    const type = kindOf(bytes);
    if (type === OCTET) throw no('only a picture (png, jpeg, gif, webp) or a PDF goes with a draft');
    return { name: nameOf(path.basename(file)), bytes, type };
  }
  // The agent's draft with its files: they are kept first, and let go again when the draft does not take them.
  function draftWith(channel, root, text, read) {
    const recs = read.map((f) => { const id = crypto.randomBytes(16).toString('hex'); fs.writeFileSync(fileAt(id), f.bytes, { mode: 0o600 }); return { id, name: f.name, size: f.bytes.length, type: f.type, by: 'agent', at: Date.now() }; });
    try { return putDraft(channel, root, text, 'agent', recs); } catch (e) { unkeep(recs); throw e; }
  }
  // The files of the draft that waits there, which must be the ones the pane showed when the user confirmed
  // (`ids`, in order): a file added or taken away meanwhile, on another device, is not sent unseen.
  function attached(k, ids) {
    const list = (readLocal().drafts[k] || {}).files || [];
    if (list.length !== ids.length || list.some((f, i) => f.id !== ids[i])) throw fail(409, 'not sent: the files of this draft changed since it was read. Look at it again, then send it');
    return list;
  }
  const idsOf = (body) => (Array.isArray(body.files) ? body.files.map(String) : []);
  // The words and the files of a draft as ONE message, in the conversation or (`root`) in a thread. Each file's
  // bytes go to the address Slack gives for them (files.getUploadURLExternal), and files.completeUploadExternal
  // makes the message of them, with the words as they would go alone (said): as `blocks` when there is
  // formatting or a person named in them, else as `initial_comment`. Never both: Slack ignores the blocks when
  // there is a comment. → the message's ts, when Slack says it (it is in the file's own record, or nowhere).
  async function sendWith(channel, root, text, list) {
    await canAttach();
    const up = [];
    for (const f of list) {
      let bytes;
      try { bytes = fs.readFileSync(fileAt(f.id)); } catch { throw fail(409, `not sent: ${f.name} is no longer kept here. Remove it and attach it again`); }
      const t = await S.call('files.getUploadURLExternal', { filename: f.name, length: bytes.length });
      await S.upload(t.upload_url, bytes);
      up.push({ id: String(t.file_id), title: f.name });
    }
    const m = text ? await said(text) : {};
    const d = await S.call('files.completeUploadExternal', { files: up, channel_id: channel, ...(root ? { thread_ts: root } : {}), ...(m.blocks ? { blocks: m.blocks } : m.text ? { initial_comment: m.text } : {}) });
    const sh = ((d.files || [])[0] || {}).shares || {}, at = (sh.public && sh.public[channel]) || (sh.private && sh.private[channel]) || [];
    return { ts: at[0] && at[0].ts ? String(at[0].ts) : null };
  }
  // What is kept of files is let go when nothing needs it: a file no draft names (a piece that never became
  // whole, a server that stopped between two writes) and the files of a draft nobody touched in a month (its
  // words stay). Looked at when the plugin starts and a few times a day.
  function sweep() {
    const now = Date.now(), gone = [];
    for (const [id, u] of ups) if (now - u.at > 600000) dropUp(id);
    const v = readLocal();
    for (const [k, d] of Object.entries(v.drafts)) {
      if (!d.files || !d.files.length || now - age(d) < ATTACH_DAYS * 86400000) continue;
      gone.push(...d.files); delete d.files;
      if (!d.text) delete v.drafts[k];
    }
    if (gone.length) { writeLocal(v); unkeep(gone); }
    const named = new Set(Object.values(v.drafts).flatMap((d) => (d.files || []).map((f) => f.id)));
    let names = [];
    try { names = fs.readdirSync(path.join(ctx.dataDir, 'files')); } catch { return; }
    for (const n of names) {
      if (named.has(n) || ups.has(n.replace(/\.part$/, ''))) continue;
      // One written a moment ago is about to be named (the agent's verb keeps the file, then the draft).
      try { const f = path.join(ctx.dataDir, 'files', n); if (now - fs.statSync(f).mtimeMs > 60000) fs.unlinkSync(f); } catch {}
    }
  }
  try { sweep(); } catch (e) { ctx.log.warn(`files of drafts: not tidied (${e.code || 'failed'})`); }
  const sweeper = setInterval(() => { try { sweep(); } catch {} }, 6 * 3600000);
  if (sweeper.unref) sweeper.unref();

  // ---- lists: search hits, dressed with who wrote them and where ----
  async function dress(rows) {
    // Who wrote each, who a direct message is with, and who the words name.
    const ppl = await peopleOf([...rows.flatMap((r) => [r.user, r.channel.user]), ...rows.flatMap((r) => shape.named(r.text).users.slice(0, 5))].slice(0, 300));
    // And the channels they name: a few, each asked once and kept.
    const ids = [...new Set(rows.flatMap((r) => shape.named(r.text).channels.slice(0, 3)))].slice(0, 20);
    const chs = Object.fromEntries((await each(ids, 4, (id) => conv(id).then((c) => [id, c.name], (e) => { if (hard(e)) throw e; return [id, null]; }))).filter((x) => x[1]));
    const emoji = await emojiFor(rows.map((r) => r.text).join('\n'));
    return rows.map((r) => {
      const p = r.user ? ppl[r.user] : null, other = r.channel.user ? ppl[r.channel.user] : null, n = shape.named(r.text);
      const own = Object.fromEntries(Object.entries(emoji).filter(([k]) => r.text.includes(`:${k}:`)));
      const names = { users: Object.fromEntries(n.users.filter((id) => ppl[id]).map((id) => [id, ppl[id].name])), channels: Object.fromEntries(n.channels.filter((id) => chs[id]).map((id) => [id, chs[id]])), ...(Object.keys(own).length ? { emoji: own } : {}) };
      return { channel: { id: r.channel.id, kind: r.channel.kind, label: shape.label(r.channel, other && other.name) }, ts: r.ts, root: r.root, at: pOf(r.root), name: (p && p.name) || r.handle || 'app', avatar: (p && p.avatar) || null, text: r.text, names, permalink: r.permalink, ...(r.unread ? { unread: r.unread } : {}) };
    });
  }
  const typed = (q) => String(q || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  const pageOf = (v) => { const n = Number(v); return Number.isSafeInteger(n) && n >= 1 && n <= 100 ? n : 1; };
  // One page of a search, kept on its own: asking for the next one never reads the first again.
  const search = (query, page, sort, fresh, keep = () => true) => lists.get(`${sort} ${page} ${query}`, fresh, async () => {
    const d = await S.call('search.messages', { query, count: PAGE, page, sort: sort === 'best' ? 'score' : 'timestamp', sort_dir: 'desc' });
    const ms = d.messages || {}, paging = ms.paging || {};
    const rows = await dress((ms.matches || []).map(shape.match).filter((r) => r && keep(r)));
    const pages = Number(paging.pages) || 1;
    return { rows, total: Number(ms.total != null ? ms.total : paging.total) || 0, page, pages, done: page >= pages || !(ms.matches || []).length };
  });
  // The direct conversations with something unread: each is asked (Slack says what is unread only one
  // conversation at a time), the ones with recent messages first, DM_MAX of them at most.
  const unread = (fresh) => dms.get('dms', fresh, async () => {
    const me = await auth();
    const [mine, recent] = await Promise.all([
      S.all('users.conversations', { types: 'im,mpim', exclude_archived: true, limit: 200 }, 'channels', 600),
      S.call('search.messages', { query: 'is:dm', count: 60, page: 1, sort: 'timestamp', sort_dir: 'desc' }).then((d) => ((d.messages || {}).matches || []).map((m) => m.channel && m.channel.id).filter((id) => /^[DG]/.test(id || '')), (e) => { if (hard(e)) throw e; return []; }),
    ]);
    const known = new Set(mine.items.map((c) => c.id));
    const order = [...new Set([...recent.filter((id) => known.has(id)), ...mine.items.map((c) => c.id)])].slice(0, DM_MAX);
    const infos = await each(order, 4, (id) => S.call('conversations.info', { channel: id }).then((d) => d.channel, (e) => { if (hard(e)) throw e; return null; }));
    const open = infos.filter((c) => c && Number(c.unread_count_display) > 0 && c.latest && c.latest.ts);
    // What is unread in each: the messages after the last one read, a few of them; else the latest one alone.
    const news = await each(open, 4, (c) => (c.last_read
      ? S.call('conversations.history', { channel: c.id, oldest: c.last_read, limit: 10 }).then((d) => (d.messages || []).filter((m) => m.ts && m.user !== me.id && !/_join$|_leave$/.test(m.subtype || '')), (e) => { if (hard(e)) throw e; return []; })
      : Promise.resolve([])));
    const rows = [];
    open.forEach((c, i) => {
      const list = news[i].length ? news[i] : [c.latest], n = Number(c.unread_count_display), k = shape.conversation(c);
      list.forEach((m, j) => rows.push({ channel: k, ts: String(m.ts), root: String(m.thread_ts || m.ts), user: m.user || null, handle: m.username || null, text: String(m.text || ''), permalink: permalink(me.url, c.id, String(m.ts), m.thread_ts), ...(j === 0 ? { unread: n } : {}) }));
    });
    return { rows: await dress(rows), done: true, checked: order.length, of: known.size };
  });

  // ---- followed threads: asked now and then, and a new reply is a notification ----
  const every = () => Number(process.env.AIMEROS_SLACK_POLL_MS) || Math.min(60, Math.max(1, Number(ctx.settings().poll) || 2)) * 60000;
  let timer = null, polling = false, stopped = false;
  function arm() { clearTimeout(timer); if (stopped) return; timer = setTimeout(tick, every()); if (timer.unref) timer.unref(); }
  async function tick() {
    if (polling || stopped) return;
    polling = true;
    try {
      const follows = Object.entries(readLocal().follows);
      if (!follows.length || S.tokenProblem() || S.waiting()) return;
      const me = await auth();
      for (const [k, f] of follows) {
        if (stopped) return;
        let d;
        try { d = await S.call('conversations.replies', { channel: f.channel, ts: f.ts, oldest: f.last, limit: 100 }); }
        catch (e) {
          if (e.status === 404) { patch((v) => { delete v.follows[k]; }); continue; }   // the thread is gone
          ctx.log.warn(`followed thread: ${e.slack || e.status || 'failed'}`);
          if (hard(e)) return;
          continue;
        }
        const fresh = (d.messages || []).filter((m) => Number(m.ts) > Number(f.last)).sort((a, b) => Number(a.ts) - Number(b.ts));
        if (!fresh.length) continue;
        const last = String(fresh[fresh.length - 1].ts);
        patch((v) => { if (v.follows[k]) v.follows[k].last = last; });
        threads.drop(`${f.channel}/`);
        // What the user wrote themselves is no news to them.
        const theirs = fresh.filter((m) => m.user !== me.id);
        if (!theirs.length) continue;
        const m = theirs[theirs.length - 1], p = m.user ? await person(m.user).catch(() => null) : null;
        const names = { users: Object.fromEntries(Object.entries(await peopleOf(shape.named(m.text).users.slice(0, 10)).catch(() => ({}))).map(([id, x]) => [id, x.name])) };
        const name = (p && p.name) || m.username || 'Someone';
        const msg = { title: `Slack · ${f.label || 'a thread'}`, body: `${name}: ${L.plain(m.text, names, 160) || 'sent a file'}${theirs.length > 1 ? ` (+${theirs.length - 1} more)` : ''}` };
        try { await ctx.notify({ ...msg, space: f.space || undefined }); }
        catch (e) { try { await ctx.notify(msg); } catch (e2) { ctx.log.warn(`followed thread: could not notify (${e2.status || 'failed'})`); } }   // its space is gone: it still tells
      }
    } catch (e) { ctx.log.warn(`followed threads: ${e.slack || e.status || 'failed'}`); }
    finally { polling = false; arm(); }
  }
  arm();

  // ---- is the token there, and whose is it ----
  async function health(fresh) {
    const bad = S.tokenProblem();
    if (bad) return { ok: false, reason: bad.reason, error: bad.message };
    try {
      const me = await auth(fresh);
      const p = await person(me.id).catch(() => null), have = S.scopes();
      // `attach`: what a draft takes of files, for the pane to say before it sends one.
      return { ok: true, user: (p && p.name !== me.id && p.name) || me.user, team: me.team, url: me.url, missing: have ? NEEDED.filter((x) => !have.includes(x)) : [], attach: { max: ATTACH_N, size: ATTACH_MAX, part: PART } };
    } catch (e) { return { ok: false, reason: e.slack || 'error', error: e.message }; }
  }

  return {
    health, getThread, putDraft, channelId, convFull, naming, canAttach, readFor, draftWith,
    stop() { stopped = true; clearTimeout(timer); clearInterval(sweeper); },
    routes(router) {
      // The views ask first, and say what to do when there is no token or Slack refuses it.
      router.get('/status', ({ query }) => health(!!query.fresh));

      router.get('/thread', async ({ query }) => {
        const t = target(query), th = await getThread(t.channel, t.ts, !!query.fresh);
        return { ...th, focus: th.root !== t.ts ? t.ts : null, ...stateOf(t.channel, th.root) };
      });
      // What changes without Slack being asked: the draft (an agent may have left one), whether the thread is
      // followed, and the last reply this server has seen. A view asks it often; it costs nothing.
      router.get('/thread/state', async ({ query }) => {
        const t = target(query), hit = threads.peek(t.key);
        let latest = null;
        try { if (hit) latest = lastOf(await hit); } catch {}
        // A followed thread's poller may have seen a newer one than the copy kept here.
        const f = readLocal().follows[t.key];
        if (f && f.last && (!latest || Number(f.last) > Number(latest))) latest = f.last;
        return { ...stateOf(t.channel, t.ts), latest };
      });

      // The reply being written: kept here, so the phone and the desk see the same. An empty text forgets it.
      router.post('/draft', ({ body }) => {
        const t = target(body), text = typeof body.text === 'string' ? body.text.replace(/\r\n?/g, '\n') : '';
        if (text.length > TEXT_MAX) throw fail(400, `text is over ${TEXT_MAX} characters`);
        return { draft: putDraft(t.channel, t.ts, text.trim() ? text : '', 'user') };
      });
      // A reply in the thread, as the user. It needs the view's word that the user confirmed it, and a browser
      // behind the request (fromPane). `files`: the ids of the draft's files, as the pane showed them: they go
      // with the words as one message (sendWith), and the words may then be none.
      router.post('/send', async ({ body, req }) => {
        const t = target(body), ids = idsOf(body), text = words(body.text, 'text', ids.length > 0);
        if (body.confirm !== true) throw fail(428, 'not sent: a reply is posted only after the user confirmed it');
        fromPane(req, 'a reply is posted');
        const th = await getThread(t.channel, t.ts), list = attached(`${t.channel}/${th.root}`, ids);
        const d = list.length ? await sendWith(t.channel, th.root, text, list) : await S.call('chat.postMessage', { channel: t.channel, thread_ts: th.root, ...(await said(text)) });
        dropDraft(t.channel, th.root);
        threads.drop(`${t.channel}/`); chans.drop(`${t.channel}/`);
        return { ok: true, ts: d.ts || null, ...(list.length ? { files: list.length } : {}) };
      });

      // A file for the draft of a reply ({ channel, ts }) or of a message to the channel ({ channel }), from the
      // pane: pasted, dropped or picked there, and sent a piece at a time (attachPart). Only a browser attaches
      // this way; an agent names a file with its verb (`--file`), and only a picture or a PDF. A token that
      // may not hand files to Slack is told so here, before anything is kept.
      router.post('/attach', async ({ body, req }) => {
        const s = spot(body);
        fromPane(req, 'a file is attached');
        if (body.up == null) await canAttach();
        return attachPart(s.k, body);
      });
      // { channel, ts?, id }: the file is taken off the draft and let go.
      router.post('/detach', ({ body }) => {
        const s = spot(body), id = String(body.id || '');
        const out = patch((v) => {
          const d = v.drafts[s.k], f = d && (d.files || []).find((x) => x.id === id);
          if (!f) return { gone: [], d };
          d.files = d.files.filter((x) => x !== f);
          if (!d.files.length) delete d.files;
          if (!d.text && !d.files) delete v.drafts[s.k];
          return { gone: [f], d: v.drafts[s.k] };
        });
        unkeep(out.gone);
        return { draft: shown(out.d) };
      });
      // A picture of the draft, for the pane that shows the draft: ?channel=…&ts=…&id=…. Only a picture, and
      // only as one: a file of another kind is a name in the pane and its bytes go nowhere but to Slack.
      router.get('/attached', ({ query, res }) => {
        const s = spot(query), id = String(query.id || ''), f = FID.test(id) && ((readLocal().drafts[s.k] || {}).files || []).find((x) => x.id === id);
        if (!f) throw fail(404, 'this draft has no such file');
        if (!shape.INLINE.test(f.type)) throw fail(415, 'not a picture');
        let size;
        try { size = fs.statSync(fileAt(id)).size; } catch { throw fail(404, 'the file is no longer kept here'); }
        res.writeHead(200, { 'content-type': f.type, 'content-length': size, 'content-disposition': 'inline', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'cache-control': 'private, max-age=3600' });
        fs.createReadStream(fileAt(id)).on('error', () => res.destroy()).pipe(res);
      });

      // Who an @ being typed in a draft may be: ?q=<the letters after it>. Names and pictures, nothing else.
      router.get('/people', async ({ query }) => ({ people: await suggest(String(query.q || '').slice(0, 60)) }));
      // How the words of a draft will look in Slack: the blocks /send and /channel/send would post for them, and
      // which of the emoji they name are the workspace's own. `rich: false` when nothing in them is formatting.
      // Nothing is kept and nothing is sent: the box asks it as the words change.
      router.post('/preview', async ({ body }) => {
        const text = typeof body.text === 'string' ? body.text.replace(/\r\n?/g, '\n').trim() : '';
        if (text.length > TEXT_MAX) throw fail(400, `text is over ${TEXT_MAX} characters`);
        const { m, users, groups, pings, notes } = await naming(text);
        if (!m.rich) return { rich: false, pings, notes };
        const emoji = await emojiFor(text).catch(() => ({}));   // without them the names stay as text
        return { rich: true, blocks: m.blocks, names: { users, ...(Object.keys(groups).length ? { groups } : {}), ...(Object.keys(emoji).length ? { emoji } : {}) }, pings, notes };
      });

      // A channel (or a direct message, a group message): ?channel=C…, the newest page; &before=<ts> the page
      // before that message. Nothing is marked as read.
      router.get('/channel', async ({ query }) => {
        const channel = chanOf(query), before = query.before ? tsOf(query.before) : null;
        if (query.before && !before) throw fail(400, 'before: a message\'s timestamp');
        const d = await getChannel(channel, before, !!query.fresh);
        return before ? { messages: d.messages, names: d.names, more: d.more } : { ...d, draft: stateOf(channel, CH).draft };
      });
      // A channel's id by its name: for a pane that was opened with a name (an old address: …/archives/deploys).
      router.get('/channel/id', async ({ query }) => {
        const c = parseChannel(String(query.name || ''));
        if (!c) throw fail(400, 'need name: a channel\'s name');
        return { id: c.id || await channelId(c.name) };
      });
      // The draft of a message to the channel (an agent may have left one). Asked often; Slack is not.
      router.get('/channel/state', ({ query }) => ({ draft: stateOf(chanOf(query), CH).draft }));
      router.post('/channel/draft', ({ body }) => {
        const channel = chanOf(body), text = typeof body.text === 'string' ? body.text.replace(/\r\n?/g, '\n') : '';
        if (text.length > TEXT_MAX) throw fail(400, `text is over ${TEXT_MAX} characters`);
        return { draft: putDraft(channel, CH, text.trim() ? text : '', 'user') };
      });
      // A message to the channel itself, as the user: the same two guards as a reply.
      router.post('/channel/send', async ({ body, req }) => {
        const channel = chanOf(body), ids = idsOf(body), text = words(body.text, 'text', ids.length > 0);
        if (body.confirm !== true) throw fail(428, 'not sent: a message is posted only after the user confirmed it');
        fromPane(req, 'a message is posted');
        const list = attached(`${channel}/${CH}`, ids);
        const d = list.length ? await sendWith(channel, null, text, list) : await S.call('chat.postMessage', { channel, ...(await said(text)) });
        dropDraft(channel, CH);
        chans.drop(`${channel}/`);
        return { ok: true, ts: d.ts || null, ...(list.length ? { files: list.length } : {}) };
      });

      // A reaction of the user's on a message: { channel, ts, name, on }. Put or taken back by a tap in the
      // pane, and by nothing else: no verb does it, and a request with no browser behind it is refused. It asks
      // no confirmation: the same tap takes it back.
      router.post('/react', async ({ body, req }) => {
        const t = target(body), name = String(body.name || '').replace(/^:|:$/g, '');
        if (!/^[a-z0-9_+'-]{1,100}(::skin-tone-[2-6])?$/.test(name)) throw fail(400, 'need name: an emoji\'s name');
        if (typeof body.on !== 'boolean') throw fail(400, 'need on: true or false');
        fromPane(req, 'a reaction is put');
        try { await S.call(body.on ? 'reactions.add' : 'reactions.remove', { channel: t.channel, timestamp: t.ts, name }); }
        catch (e) { if (e.slack !== (body.on ? 'already_reacted' : 'no_reaction')) throw e; }   // it is already as asked
        threads.drop(`${t.channel}/`); chans.drop(`${t.channel}/`);
        return { ok: true, on: body.on };
      });
      // The emoji a reaction can be: the workspace's own, by name (the common ones the view has). An alias of
      // a common emoji is left out: the view lists that one already.
      router.get('/emojis', async () => {
        await auth();
        const list = await emojiList();
        return { custom: Object.keys(list).filter((n) => /^[a-z0-9_+'-]{1,100}$/.test(n) && (emojiOf(list, n) || {}).url).sort().slice(0, 5000) };
      });
      // An emoji of the workspace's, by its name: the picture, fetched once from where Slack keeps it (no
      // token goes there) and kept. ?name=lenny
      router.get('/emoji', async ({ query, res }) => {
        const name = String(query.name || '');
        if (!/^[a-z0-9_+'-]{1,100}$/.test(name)) throw fail(400, 'need name: an emoji\'s name');
        await auth();
        let pic = pics.get(name);
        if (!pic) {
          const e = emojiOf(await emojiList(), name);
          if (!e || !e.url) throw fail(404, 'the workspace has no such emoji');
          pic = await S.picture(e.url);
          pics.set(name, pic);
          while (pics.size > 600) pics.delete(pics.keys().next().value);
        }
        res.writeHead(200, { 'content-type': pic.type, 'content-length': pic.body.length, 'content-disposition': 'inline', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'cache-control': 'private, max-age=86400' });
        res.end(pic.body);
      });

      // { channel, ts, on, space }: follow the thread, or stop. `space` is where the pane is: a tap on the
      // notification leads there.
      router.post('/follow', async ({ body }) => {
        const t = target(body);
        if (typeof body.on !== 'boolean') throw fail(400, 'need on: true or false');
        if (!body.on) { patch((v) => { delete v.follows[t.key]; }); return { following: false }; }
        const th = await getThread(t.channel, t.ts);
        if (th.root !== t.ts) throw fail(400, 'ts: the thread\'s first message');
        patch((v) => {
          if (!v.follows[t.key] && Object.keys(v.follows).length >= FOLLOW_MAX) throw fail(409, `${FOLLOW_MAX} threads are followed already: stop following one first`);
          v.follows[t.key] = { channel: t.channel, ts: t.ts, space: typeof body.space === 'string' ? body.space.slice(0, 100) : '', last: lastOf(th), label: th.channel.label, at: Date.now() };
        });
        return { following: true };
      });

      // The inbox: where I am mentioned, the direct messages I have not read, and what I marked with the
      // bookmark reaction. Three lists, asked at once, each a page at a time; the view makes them one.
      // ?mentions=<page>&saved=<page>&dms=1 says which to ask (a "Load more" asks only what has more).
      router.get('/inbox', async ({ query }) => {
        const me = await auth(), fresh = !!query.fresh;
        const mark = String(ctx.settings().saved || 'bookmark').trim().replace(/^:|:$/g, '');
        const asks = {};
        if (query.mentions !== '0') asks.mentions = search(`<@${me.id}>`, pageOf(query.mentions), 'new', fresh, (r) => r.text.includes(`<@${me.id}`));
        if (query.saved !== '0' && /^[a-z0-9_+'-]+$/.test(mark)) asks.saved = search(`hasmy::${mark}:`, pageOf(query.saved), 'new', fresh);
        if (query.dms !== '0') asks.dms = unread(fresh);
        const names = Object.keys(asks), got = await Promise.all(names.map((n) => asks[n].then((v) => ({ n, v }), (error) => ({ n, error }))));
        const failed = got.filter((g) => g.error);
        // The token refused, or nothing came at all: that is the answer. One list missing: the others still show.
        if (failed.length && (failed.length === got.length || hard(failed[0].error))) throw failed[0].error;
        return { me: { id: me.id }, team: { name: me.team, url: me.url }, mark, sources: Object.fromEntries(got.filter((g) => !g.error).map((g) => [g.n, g.v])), failed: Object.fromEntries(failed.map((g) => [g.n, g.error.message])) };
      });

      // Slack's own search, with its operators (in:, from:, after:, has:), a page at a time.
      router.get('/search', async ({ query }) => {
        const q = typed(query.q);
        if (!q) throw fail(400, 'need q: what to search for');
        const me = await auth();
        return { q, sort: query.sort === 'best' ? 'best' : 'new', team: { name: me.team, url: me.url }, ...(await search(q, pageOf(query.page), query.sort === 'best' ? 'best' : 'new', !!query.fresh)) };
      });

      // A file's bytes, fetched from Slack with the token and handed on without it. ?id=F…&v=thumb|full. Only a
      // picture is shown in place; anything else is a download, so nothing of Slack's ever runs as this site.
      router.get('/file', async ({ query, res }) => {
        const id = String(query.id || '');
        if (!/^F[A-Z0-9]{2,24}$/.test(id)) throw fail(400, 'need id: a file');
        let src = files.get(id);
        if (!src) {
          const f = shape.file((await S.call('files.info', { file: id })).file);
          if (!f) throw fail(404, 'Slack has no such file');
          keepFile(id, src = f.src);
        }
        const thumb = query.v !== 'full', url = thumb ? src.thumb : src.url;
        if (!url) throw fail(404, 'this file is kept outside Slack: open it there');
        const r = await S.download(url);
        const type = String(r.headers.get('content-type') || src.type || '').split(';')[0].trim().toLowerCase();
        const len = Number(r.headers.get('content-length')) || 0, inline = shape.INLINE.test(type);
        const drop = (status, message) => { if (r.body) r.body.cancel().catch(() => {}); return fail(status, message); };
        if (len > FILE_MAX) throw drop(413, 'too big to show here: open it in Slack');
        if (thumb && !inline) throw drop(415, 'not a picture');
        // A page where the file should be: Slack's login, shown to a token that may not read files.
        if (type === 'text/html' && !/html/i.test(src.type)) throw drop(403, 'Slack did not give the file: the token needs the scope files:read');
        res.writeHead(200, {
          'content-type': inline ? type : 'application/octet-stream',
          'content-disposition': inline ? 'inline' : `attachment; filename="${src.name.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'file'}"`,
          'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'cache-control': 'private, max-age=3600',
          ...(len ? { 'content-length': len } : {}),
        });
        if (!r.body) return void res.end();
        let sent = 0;
        const body = Readable.fromWeb(r.body);
        body.on('data', (d) => { sent += d.length; if (sent > FILE_MAX) { body.destroy(); res.destroy(); } });
        body.on('error', () => res.destroy());
        res.on('close', () => body.destroy());
        body.pipe(res);
      });

      // "Investigate": the message goes to the agent the user has beside the pane, as a reference with its words
      // and its address. `terminal` is the conversation on screen (A.conv), `pane` the pane itself, which stands
      // for the agent that opened it. Only a tap in the view asks this.
      router.post('/investigate', async ({ body }) => {
        const t = target(body), root = tsOf(body.root) || t.ts;
        const th = await getThread(t.channel, root), m = th.messages.find((x) => x.ts === t.ts);
        if (!m) throw fail(404, 'no such message in that thread');
        const whom = typeof body.terminal === 'string' && body.terminal ? { terminal: body.terminal } : { pane: String(body.pane || '') };
        const agent = await ctx.agent(whom);
        if (!agent) throw fail(409, 'no agent to tell: open a conversation with an agent in this space first');
        if (agent.status === 'blocked') throw fail(409, `${agent.title} is showing a dialog or a menu: answer it first`);
        const ref = L.refOf({ ...m, names: th.names }, th.channel.label);
        const src = body.view === 'channel' ? `plugin:${ctx.id}/channel?channel=${t.channel}` : `plugin:${ctx.id}/thread?channel=${t.channel}&ts=${pOf(th.root)}`;
        const prompt = String(ctx.settings().prompt || '').replace(/\s+/g, ' ').trim() || 'Investigate this Slack message:';
        // Typed in the background: it waits while a person has a draft in that terminal.
        ctx.tell(whom, `${prompt} ${L.paneRef(ref, String(body.title || 'Slack').slice(0, 80), src)}`).catch((e) => ctx.log.warn(`investigate: not told (${e.status || 'failed'})`));
        return { ok: true, agent: { name: agent.name, title: agent.title } };
      });
    },
  };
}

let live = null;
exports.routes = (router, ctx) => { live = make(ctx); live.routes(router); };
exports.dispose = () => { if (live) live.stop(); live = null; };

// aimeros slack thread <permalink> | channel <name | id | link> | draft <permalink | channel> "<text>" [--file
// <path>]… | inbox | search <words>. A draft is left in the pane of the thread, or of the channel, for the user to
// read, change and send: this command never posts, and it has no verb that reacts. Its text is Markdown, kept
// as it was given. Each --file is a picture or a PDF that goes with it: read here, kept with the draft.
const CHANNEL_HELP = '  the channel: its name (deploys, or "#deploys" in quotes), its id (C…, D… for a direct message), or its link in Slack';
exports.cli = async (verb, { args, cwd }, ctx) => {
  // --file <path> (or --file=<path>), as often as there are files: taken out of a draft's words.
  const paths = [];
  if (verb === 'draft') {
    const rest = [];
    for (let i = 0; i < args.length; i++) {
      const m = /^--file(?:=(.*))?$/.exec(args[i]);
      if (!m) { rest.push(args[i]); continue; }
      const p = m[1] != null ? m[1] : args[++i];
      if (!p) throw ctx.fail(400, `${USAGE.draft}\n  --file needs a path: a picture or a PDF that goes with the draft`);
      paths.push(p);
    }
    args = rest;
  }
  if (verb === 'inbox') {
    if (args.length) throw ctx.fail(400, 'aimeros slack inbox');
    return { open: { view: 'inbox', params: {} } };
  }
  if (verb === 'search') {
    const q = args.join(' ').trim();
    return { open: { view: 'search', params: q ? { q: q.slice(0, 500) } : {} } };
  }
  if (verb === 'channel') {
    const c = args.length === 1 ? parseChannel(args[0]) : null;
    if (!c) throw ctx.fail(400, `${USAGE.channel}\n${CHANNEL_HELP}`);
    return { open: { view: 'channel', params: { channel: c.id || await live.channelId(c.name) } } };
  }
  if (verb !== 'thread' && verb !== 'draft') return undefined;
  const link = parseLink(args[0]), chan = !link && verb === 'draft' ? parseChannel(args[0]) : null;
  const PERMALINK = '  <permalink>: a message\'s address in Slack (https://<workspace>.slack.com/archives/C…/p…), as "Copy link" gives it';
  if (!link && !chan) throw ctx.fail(400, verb === 'draft' ? `${USAGE.draft}\n${PERMALINK}: the draft is a reply in its thread\n${CHANNEL_HELP}: the draft is a message to it` : `${USAGE.thread}\n${PERMALINK}`);
  if (verb === 'thread' && args.length !== 1) throw ctx.fail(400, `${USAGE.thread}\n${PERMALINK}`);
  if (verb === 'thread') return { open: { view: 'thread', params: { channel: link.channel, ts: pOf(link.ts) } } };
  const text = args.slice(1).join(' ').replace(/\r\n?/g, '\n').trim();
  if (!text && !paths.length) throw ctx.fail(400, `${USAGE.draft}\n  the text is the ${link ? 'reply' : 'message'} to propose, in Markdown`);
  if (paths.length > ATTACH_N) throw ctx.fail(400, `a message takes ${ATTACH_N} files at most`);
  // The files are read before anything is kept: one that is not there, or not a picture, leaves no draft.
  const read = paths.map((p) => live.readFor(cwd, p));
  if (read.length) await live.canAttach();
  // The agent's files of the draft are these from now on, none included.
  const put = (channel, root) => live.draftWith(channel, root, text, read);
  const withFiles = read.length ? ` with ${read.length === 1 ? 'a file' : `${read.length} files`} (${read.map((f) => f.name).join(', ')})` : '';
  if (text.length > TEXT_MAX) throw ctx.fail(400, `the draft is over ${TEXT_MAX} characters`);
  // What the draft will do when the user sends it: who it notifies, and each @ that stays text.
  const n = await live.naming(text), pings = n.pings;
  const WHY = { ambiguous: (x) => `more than one person answers to it (${x.who.join(', ')}): write the full name`, unknown: () => 'nobody in the workspace has this name', whole: () => 'a draft does not notify a whole channel' };
  const told = [...(pings.length ? [`It names ${pings.map((p) => `@${p}`).join(', ')}: they are notified when the user sends it.`] : []), ...n.notes.map((x) => `${x.text} stays text and notifies no one: ${WHY[x.why](x)}.`)];
  if (chan) {
    const id = chan.id || await live.channelId(chan.name), c = await live.convFull(id);   // a conversation that is not there has no draft
    put(id, CH);
    return { open: { view: 'channel', params: { channel: id } }, out: [`Draft left in the pane of ${c.label}${withFiles}. Nothing was posted: the user reads it, changes it and sends it.`, ...told] };
  }
  const th = await live.getThread(link.channel, link.thread || link.ts);
  put(link.channel, th.root);
  return { open: { view: 'thread', params: { channel: link.channel, ts: pOf(th.root) } }, out: [`Draft left in the pane of the thread in ${th.channel.label}${withFiles}. Nothing was posted: the user reads it, changes it and sends it.`, ...told] };
};

// Settings → Plugins: whose token it is, or what is wrong with it.
exports.status = async () => {
  const s = await live.health(true), apps = 'https://api.slack.com/apps';
  if (s.ok && !s.missing.length) return { ok: true, text: `Connected as ${s.user} in ${s.team}`, detail: `${s.url.replace(/^https?:\/\//, '')} · the token is kept on this machine and never sent to a browser` };
  if (s.ok) {
    const n = s.missing.length;
    return { ok: false, text: `Connected as ${s.user} in ${s.team}, but the token lacks ${n === 1 ? 'a scope' : `${n} scopes`}`, title: `The token lacks ${n === 1 ? 'the scope' : 'the scopes'} ${s.missing.join(', ')}`,
      detail: `Connected as ${s.user} in ${s.team}. In the app's page, add ${n === 1 ? 'it' : 'them'} under OAuth & Permissions → User Token Scopes, reinstall the app to the workspace, and paste the new User OAuth Token here.`, hint: apps };
  }
  if (s.reason === 'no-token') return { ok: false, text: 'No token yet', title: 'Slack needs a token', detail: 'Open "How to set this up" below: it creates a Slack app of your own and gives the User OAuth Token (xoxp-…) to paste in the Token field.', hint: apps };
  return { ok: false, text: s.reason === 'ratelimited' ? 'Slack asked to slow down' : 'Slack refused the token', title: s.error.replace(/^./, (c) => c.toUpperCase()), detail: s.reason === 'network' || s.reason === 'ratelimited' ? 'Check again in a moment.' : 'Paste the User OAuth Token (xoxp-…) of your Slack app in the Token field. "How to set this up" below says where to find it.', hint: s.reason === 'network' || s.reason === 'ratelimited' ? null : apps };
};
