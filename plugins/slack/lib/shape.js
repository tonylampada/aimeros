// Slack's answers made plain for the views (plugins/slack): a message, a file, a conversation, a search hit.
// Pure: no network. What a view gets carries no address of a file (the backend keeps those, with the token).
const { tsOf } = require('./ref');

const INLINE = /^image\/(png|jpe?g|gif|webp)$/i;      // what a browser shows as a picture, and cannot run

// A file of a message → what the view draws, and (`src`) what only the backend keeps: where Slack has it.
function file(f) {
  if (!f || !f.id || f.mode === 'tombstone' || f.mode === 'hidden_by_limit') return null;
  // A file kept somewhere else (Drive, a link): its address is not Slack's, so it is never fetched with the token.
  const remote = f.mode === 'external' || f.is_external === true || f.filetype === 'remote';
  const type = String(f.mimetype || ''), image = !remote && INLINE.test(type) && !!(f.thumb_480 || f.thumb_360 || f.url_private);
  const [w, h] = f.thumb_480 ? [f.thumb_480_w, f.thumb_480_h] : f.thumb_360 ? [f.thumb_360_w, f.thumb_360_h] : [f.original_w, f.original_h];
  return {
    view: { id: String(f.id), name: String(f.name || f.title || 'file').slice(0, 200), type, size: Number(f.size) || 0, image, remote, w: Number(w) || null, h: Number(h) || null, link: f.permalink || null },
    src: remote ? { url: null, thumb: null, type, name: String(f.name || f.title || 'file').slice(0, 200) } : { url: f.url_private || null, thumb: f.thumb_720 || f.thumb_480 || f.thumb_360 || (image ? f.url_private : null) || null, type, name: String(f.name || f.title || 'file').slice(0, 200) },
  };
}

// The people and the channels a text names without saying what they are called: <@U…> and <#C…>.
function named(text) {
  const users = new Set(), channels = new Set();
  String(text || '').replace(/<@([UWB][A-Z0-9]+)(?:\|[^<>]*)?>/g, (m, id) => { users.add(id); return m; })
    .replace(/<#([CGD][A-Z0-9]+)>/g, (m, id) => { channels.add(id); return m; });
  return { users: [...users], channels: [...channels] };
}

// A message's own formatting, kept when its text cannot say it: one with a list (Slack's mrkdwn has none, so
// a sub-list reads there as one more line). → its rich_text blocks as Slack sent them, or null: the text does.
function rich(blocks) {
  if (!Array.isArray(blocks) || !blocks.length || blocks.length > 20 || !blocks.every((b) => b && b.type === 'rich_text' && Array.isArray(b.elements))) return null;
  return blocks.some((b) => b.elements.some((e) => e && e.type === 'rich_text_list')) ? blocks.map((b) => ({ type: 'rich_text', elements: b.elements })) : null;
}
// The people and the channels such blocks name, by their ids.
function namedIn(blocks) {
  const users = new Set(), channels = new Set();
  const walk = (e) => {
    if (!e || typeof e !== 'object') return;
    if (e.type === 'user' && typeof e.user_id === 'string') users.add(e.user_id);
    if (e.type === 'channel' && typeof e.channel_id === 'string') channels.add(e.channel_id);
    if (Array.isArray(e.elements)) e.elements.forEach(walk);
  };
  (blocks || []).forEach(walk);
  return { users: [...users], channels: [...channels] };
}

// What a link someone pasted unfolded into, or what an app attached: its title, its words, where it leads.
const attachment = (a) => {
  const text = String(a.text || a.fallback || '').slice(0, 4000), title = String(a.title || a.pretext || '').slice(0, 300);
  if (!text && !title) return null;
  const link = [a.title_link, a.from_url, a.original_url].find((u) => typeof u === 'string' && /^https?:\/\//i.test(u)) || null;
  return { title, text: text === title ? '' : text, link, by: String(a.author_name || a.service_name || '').slice(0, 100) };
};

// A message of a conversation → { ts, user, bot, text, … } and the files' sources apart. `me` is the token's user.
function message(m, me) {
  const files = (Array.isArray(m.files) ? m.files : []).map(file).filter(Boolean);
  const atts = (Array.isArray(m.attachments) ? m.attachments : []).slice(0, 6).map(attachment).filter(Boolean);
  // Whoever `user` names wrote it, even through an app (a message posted with a user's token carries the app's
  // bot_id and bot_profile too, and Slack still shows the person). Only a message with no user is the app's own.
  const bot = !m.user && (m.bot_id || m.subtype === 'bot_message') ? String(m.username || (m.bot_profile && m.bot_profile.name) || 'app') : null;
  const icon = m.bot_profile && m.bot_profile.icons ? (m.bot_profile.icons.image_72 || m.bot_profile.icons.image_48 || null) : (m.icons && (m.icons.image_72 || m.icons.image_48)) || null;
  const blocks = rich(m.blocks);
  return {
    view: {
      ts: String(m.ts), user: m.user || null, bot, icon: bot ? icon : null,
      text: String(m.text || ''), ...(blocks ? { rich: blocks } : {}), subtype: m.subtype || null, edited: !!m.edited,
      replies: Number(m.reply_count) || 0,
      files: files.map((f) => f.view), attachments: atts,
      reactions: (Array.isArray(m.reactions) ? m.reactions : []).map((r) => ({ name: String(r.name), count: Number(r.count) || (r.users || []).length, mine: !!me && (r.users || []).includes(me) })),
    },
    files: Object.fromEntries(files.map((f) => [f.view.id, f.src])),
  };
}

// A conversation → { id, kind, name }: kind is channel, private, dm or group. A direct message's name is the
// other person's id until someone fills in who that is.
function conversation(c) {
  const kind = c.is_im ? 'dm' : c.is_mpim ? 'group' : c.is_private || c.is_group ? 'private' : 'channel';
  return { id: String(c.id), kind, name: kind === 'dm' ? null : String(c.name_normalized || c.name || c.id), user: kind === 'dm' ? (c.user || (/^[UW][A-Z0-9]+$/.test(c.name || '') ? c.name : null)) : null };
}
// How a conversation is written: "#deploys", "@Ines Calder", "a group message".
const label = (c, person) => (c.kind === 'dm' ? `@${person || 'direct message'}` : c.kind === 'group' ? 'a group message' : `#${c.name}`);

// One hit of search.messages → a row of a list. `root`: the thread's first message, when the hit is a reply
// (its permalink says so).
function match(m) {
  if (!m || !m.ts || !m.channel || !m.channel.id) return null;
  let thread = null;
  try { thread = tsOf(new URL(m.permalink).searchParams.get('thread_ts')); } catch {}
  return { channel: conversation(m.channel), ts: String(m.ts), root: thread && thread !== m.ts ? thread : String(m.ts), user: m.user || null, handle: m.username || null, text: String(m.text || ''), permalink: m.permalink || null };
}

module.exports = { file, named, namedIn, rich, message, conversation, label, match, INLINE };
