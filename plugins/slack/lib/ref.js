// What names a Slack message (plugins/slack): its channel and its timestamp, as a permalink carries them; and
// what names a conversation.
// Pure: no network. A permalink is https://<team>.slack.com/archives/<channel>/p<ts without its dot>, and for a
// reply it also says its thread: ?thread_ts=<the first message's ts>&cid=<channel>.
const CHANNEL = /^[CDG][A-Z0-9]{2,24}$/;
const TS = /^\d{9,11}\.\d{6}$/;
const isChannel = (v) => typeof v === 'string' && CHANNEL.test(v);
const isTs = (v) => typeof v === 'string' && TS.test(v);

// "p1700000000123456" (a permalink's), or "1700000000.123456" (the API's) → "1700000000.123456", else null.
function tsOf(v) {
  const s = String(v == null ? '' : v).trim();
  if (isTs(s)) return s;
  const m = /^p(\d{9,11})(\d{6})$/.exec(s);
  return m ? `${m[1]}.${m[2]}` : null;
}
// "1700000000.123456" → "p1700000000123456": what a pane's target and a permalink carry.
const pOf = (ts) => (isTs(ts) ? `p${ts.replace('.', '')}` : null);

// A permalink, "<channel>/<p…>" or "<channel> <ts>" → { host, channel, ts, thread }, or null. `thread` is the
// thread's first message when the address says it (a reply's permalink); `host` only when it was an address.
function parseLink(text) {
  const s = String(text == null ? '' : text).trim();
  if (!s || s.length > 2000) return null;
  const pair = /^([CDG][A-Z0-9]{2,24})[\/ :]+(p?\d[\d.]+)$/.exec(s);
  if (pair) { const ts = tsOf(pair[2]); return ts ? { host: null, channel: pair[1], ts, thread: null } : null; }
  let u = null;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || !/(^|\.)slack\.com$/i.test(u.hostname)) return null;
  const m = /^\/archives\/([^/]+)\/(p\d+)\/?$/.exec(u.pathname);
  if (!m || !isChannel(m[1])) return null;
  const ts = tsOf(m[2]);
  if (!ts) return null;
  const thread = tsOf(u.searchParams.get('thread_ts'));
  return { host: u.hostname.toLowerCase(), channel: m[1], ts, thread: thread && thread !== ts ? thread : null };
}

// What names a conversation: "#deploys" or "deploys" (a channel's name), "C0123ABCD" (an id), or its address in
// Slack (…/archives/C0123ABCD, with or without a message; app.slack.com/client/T…/C0123ABCD) → { id } or
// { name }, else null. A name is found by asking Slack (the backend does); an id needs nothing.
function parseChannel(text) {
  const s = String(text == null ? '' : text).trim();
  if (!s || s.length > 2000) return null;
  if (isChannel(s)) return { id: s };
  const n = /^#?([\p{Ll}\p{Lo}\p{N}][\p{Ll}\p{Lo}\p{N}._-]{0,79})$/u.exec(s);
  if (n) return { name: n[1] };
  if (!/^(https?:\/\/)?[a-z0-9.-]+\//i.test(s)) return null;
  let u = null;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || !/(^|\.)slack\.com$/i.test(u.hostname)) return null;
  const m = /^\/archives\/([^/]+)(?:\/p\d+)?\/?$/.exec(u.pathname) || /^\/client\/[A-Z0-9]+\/([^/]+)(?:\/.*)?$/.exec(u.pathname);
  return m && isChannel(m[1]) ? { id: m[1] } : null;
}

// The message's address in Slack. `base` is the workspace's (auth.test's `url`); `root` the thread's first message.
function permalink(base, channel, ts, root) {
  const b = String(base || '').replace(/\/+$/, '');
  if (!b || !isChannel(channel) || !isTs(ts)) return null;
  return `${b}/archives/${channel}/${pOf(ts)}${root && root !== ts ? `?thread_ts=${root}&cid=${channel}` : ''}`;
}

module.exports = { isChannel, isTs, tsOf, pOf, parseLink, parseChannel, permalink };
