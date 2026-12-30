// Markdown → what Slack takes for a formatted message (plugins/slack). A draft and a typed message are written
// in Markdown; chat.postMessage gets them as one `rich_text` block (Slack's own shape for bold, links, lists
// with sub-lists, quotes and code) and, beside it, the same words in Slack's mrkdwn for `text`: what a
// notification shows, and what a reader of the message's text gets. Pure: no network.
//
//   toSlack('* a\n  * [b](https://b.example)') → { rich: true, blocks: [{ type: 'rich_text', elements: […] }], text: '• a\n    ◦ <https://b.example|b>' }
//
// What is read as Markdown: **bold**, *italic* and _italic_, ~~strike~~, `code`, [label](address), a block of
// code between ``` lines, a quote (lines that open with >), a list (-, * or + and 1. or 1), a sub-list by
// indentation), \ before a mark to keep it as it is; an address on its own and a :shortcode: stay what they
// are in Slack, a link and an emoji. Anything else is text, and text is never markup to Slack: <, & and >
// stay themselves.
// A person is named with @ and their name, or <@U…> with their id, when toSlack is given the workspace's people:
// the name as they show it, their full name, their handle, or the first word of a name, whatever the case and
// the accents. A name that two people answer to, and one that nobody has, stay text and are told in `notes`.
// @channel, @here and @everyone always stay text: a draft does not notify a whole channel.
// `rich` is false when none of that is in the words: the caller then sends them as they were typed.
// The shapes are Slack's (docs.slack.dev/reference/block-kit/blocks/rich-text-block): rich_text_section,
// rich_text_list { style, indent, offset }, rich_text_quote, rich_text_preformatted; text { style }, link, emoji.

const MAX_INDENT = 8;                 // a sub-list goes no deeper: one written deeper stays at this level
const NL = { type: 'text', text: '\n' };
const ITEM = /^([ \t]*)([-*+]|\d{1,3}[.)])[ \t]+(\S.*)$/;       // "- words", "  * words", "2. words"
const QUOTE = /^ {0,3}(?:>[ \t]?)+(.*)$/;
const FENCE = /^([ \t]*)```[ \t]*[\w+#.-]*[ \t]*$/;
// Leading white space as columns: a tab goes to the next multiple of four.
const width = (ws) => [...ws].reduce((n, c) => n + (c === '\t' ? 4 - (n % 4) : 1), 0);

// ---- within a line ----
// One pass, leftmost first. A mark counts only at the edge of a word, as in Slack: snake_case, 2*3*4 and
// 10:30:45 are text.
const INLINE = new RegExp([
  String.raw`\\(?<esc>[!-/:-@\[-\`{-~])`,                                                 // a mark kept as it is
  '```(?<code3>[^`\\n]+)```', '`(?<code>[^`\\n]+)`',
  String.raw`\[(?<label>(?:[^\]\[\\\n]|\\.)+)\]\(\s*(?<href>https?:\/\/(?:[^\s()<>]|\([^\s()<>]*\))+|mailto:[^\s()<>]+)\s*\)`,
  String.raw`(?<![\w/])(?<url>https?:\/\/[^\s<>]*[^\s<>.,;:!?)\]'"*_~])`,                  // an address on its own
  String.raw`(?<![\w*])\*\*\*(?=\S)(?<bi>[^\n]*?\S)\*\*\*(?![\w*])`,
  String.raw`(?<![\w*])\*\*(?=\S)(?<b1>[^\n]*?\S)\*\*(?![\w*])`,
  String.raw`(?<![\w_])__(?=\S)(?<b2>[^\n]*?\S)__(?![\w_])`,
  String.raw`(?<![\w*])\*(?=[^\s*])(?<i1>[^*\n]*?[^\s*])\*(?![\w*])`,
  String.raw`(?<![\w_])_(?=[^\s_])(?<i2>(?:[^_\n]|(?<=\w)_(?=\w))*?[^\s_])_(?![\w_])`,     // an _ inside a word is the word's
  String.raw`(?<![\w~])~~(?=\S)(?<s1>[^\n]*?\S)~~(?![\w~])`,
  String.raw`(?<![\w~])~(?=[^\s~])(?<s2>[^~\n]*?[^\s~])~(?![\w~])`,
  '<@(?<uid>[UW][A-Z0-9]{2,20})>',                                                         // a person, by id
  String.raw`<!subteam\^(?<gid>S[A-Z0-9]{2,20})(?:\|[^>\n]*)?>`,                            // a group of people, by id
  String.raw`(?<![\w@/.:<-])(?<at>@)(?=\S)`,                                              // a person, by name
  String.raw`(?<![\w:])(?<emo>(?::[a-z0-9_+'-]{1,100}:)+)(?![\w:])`,                       // :emoji:, :more::of-them:
].join('|'), 'g');
// A name Slack may have an emoji for: it has a letter, or is one of the few that have none.
const emojiName = (n) => /[a-z]/.test(n) || ['+1', '-1', '100', '1234'].includes(n);
const styled = (st, keys = ['bold', 'italic', 'strike', 'code']) => { const on = keys.filter((k) => st[k]); return on.length ? { style: Object.fromEntries(on.map((k) => [k, true])) } : {}; };
const LINKED = ['bold', 'italic', 'strike'];   // a link has no code style (Slack's reference names these three for it)

// ---- naming a person ----
const fold = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const WORD = /^[\p{L}\p{N}_]/u;
const WHOLE = /^(channel|here|everyone)(?![\p{L}\p{N}_])/i;
// [{ id, names: [shown, full, handle] }] → who answers to each name, and to the first word of each.
function directory(people) {
  const full = new Map(), first = new Map(), lens = new Set(), ids = new Set();
  const add = (map, n, id) => { const k = fold(n); if (!map.has(k)) map.set(k, new Set()); map.get(k).add(id); lens.add(n.length); };
  for (const p of people) {
    ids.add(p.id);
    const names = [...new Set((p.names || []).map((n) => String(n || '').normalize('NFC').trim()).filter(Boolean))];
    for (const n of names) add(full, n, p.id);
    for (const n of new Set(names.map((x) => x.split(/\s+/)[0]))) add(first, n, p.id);
  }
  return { full, first, ids, lens: [...lens].sort((a, b) => b - a) };
}
// The name that starts at `p`, the longest one: { len, id } for one person, { len, ids } for several, or null.
// A handle or a short name that is also someone else's first name is several: the full name tells them apart.
function named(s, p, dir) {
  for (const len of dir.lens) {
    if (p + len > s.length || WORD.test(s.slice(p + len))) continue;
    const k = fold(s.substr(p, len)), hit = [...new Set([...(dir.full.get(k) || []), ...(dir.first.get(k) || [])])];
    if (hit.length) return hit.length === 1 ? { len, id: hit[0] } : { len, ids: hit };
  }
  return null;
}
let naming = null;   // { dir, notes, users } while toSlack reads a text with the workspace's people
const note = (text, why, ids) => { if (!naming.notes.some((n) => n.text === text && n.why === why)) naming.notes.push({ text, why, ...(ids ? { ids } : {}) }); };

// The words of a line → Slack's elements. `style` is what surrounds them; `url`, the link they are the label of.
function inline(s, style = {}, url = '') {
  const out = [];
  const say = (text, st = style) => { if (text) out.push(url ? { type: 'link', url, text, ...styled(st, LINKED) } : { type: 'text', text, ...styled(st) }); };
  // A person, or a group of them (the workspace's user groups answer to their names as people do).
  const person = (id, st) => {
    if (naming.teams.has(id)) { naming.groups.add(id); out.push({ type: 'usergroup', usergroup_id: id, ...styled(st, LINKED) }); }
    else { naming.users.add(id); out.push({ type: 'user', user_id: id, ...styled(st, LINKED) }); }
  };
  const re = new RegExp(INLINE.source, 'g');
  let at = 0;
  for (let m; (m = re.exec(s));) {
    const g = m.groups, has = (...ks) => { const k = ks.find((x) => g[x] != null); return k ? g[k] : null; };
    say(s.slice(at, m.index));
    at = m.index + m[0].length;
    const bold = has('b1', 'b2'), italic = has('i1', 'i2'), strike = has('s1', 's2'), code = has('code3', 'code');
    if (g.esc != null) say(g.esc);
    else if (code != null) say(code, { ...style, code: true });
    else if (g.label != null) { if (url) say(m[0]); else out.push(...inline(g.label, style, g.href)); }
    else if (g.url != null) { if (url) say(g.url); else out.push({ type: 'link', url: g.url, ...styled(style, LINKED) }); }
    else if (g.bi != null) out.push(...inline(g.bi, { ...style, bold: true, italic: true }, url));
    else if (bold != null) out.push(...inline(bold, { ...style, bold: true }, url));
    else if (italic != null) out.push(...inline(italic, { ...style, italic: true }, url));
    else if (strike != null) out.push(...inline(strike, { ...style, strike: true }, url));
    else if (g.uid != null) {
      if (naming && !url && naming.dir.ids.has(g.uid)) person(g.uid, style);
      else { say(m[0]); if (naming && !url) note(m[0], 'unknown'); }
    } else if (g.gid != null) {
      if (naming && !url && naming.teams.has(g.gid)) person(g.gid, style);
      else { say(m[0]); if (naming && !url) note(m[0], 'unknown'); }
    } else if (g.at != null) {
      const rest = s.slice(at), hit = naming && !url && !WHOLE.test(rest) ? named(s, at, naming.dir) : null;
      if (hit && hit.id) person(hit.id, style);
      else {
        say(`@${hit ? s.substr(at, hit.len) : ''}`);
        const whole = WHOLE.exec(rest), word = /^\p{L}[\p{L}\p{N}_.'-]*/u.exec(rest);
        if (!naming || url) { /* text, and nothing to tell */ }
        else if (whole) note(`@${whole[1]}`, 'whole');
        else if (hit) note(`@${s.substr(at, hit.len)}`, 'ambiguous', hit.ids);
        else if (word) note(`@${word[0].replace(/[.'-]+$/, '')}`, 'unknown');
      }
      if (hit) { at += hit.len; re.lastIndex = at; }
    } else {
      // :wave::skin-tone-2: is one emoji, named with its tone.
      const names = g.emo.slice(1, -1).split('::').reduce((l, n) => (/^skin-tone-[2-6]$/.test(n) && l.length ? [...l.slice(0, -1), `${l[l.length - 1]}::${n}`] : [...l, n]), []);
      if (names.every((n) => emojiName(n.split('::')[0]))) out.push(...names.map((name) => ({ type: 'emoji', name })));
      else say(g.emo);
    }
  }
  say(s.slice(at));
  return out;
}
// Runs that say the same thing the same way are one element.
function joined(els) {
  const out = [];
  for (const e of els) {
    const p = out[out.length - 1];
    if (p && p.type === e.type && (e.type === 'text' || (e.type === 'link' && p.url === e.url && p.text && e.text)) && JSON.stringify(p.style || {}) === JSON.stringify(e.style || {})) out[out.length - 1] = { ...p, text: p.text + e.text };
    else out.push({ ...e });
  }
  return out;
}
// The same without the empty lines at its end.
function trimmed(els) {
  const out = joined(els);
  for (let e = out[out.length - 1]; e && e.type === 'text' && !e.style && /\n$/.test(e.text); e = out[out.length - 1]) {
    const text = e.text.replace(/\n+$/, '');
    if (text) { out[out.length - 1] = { ...e, text }; break; }
    out.pop();
  }
  return out;
}

// ---- the whole text → the elements of one rich_text block ----
function elements(source) {
  const lines = source.split('\n'), els = [];
  let sec = null;       // the text being gathered: lines that are no list, no quote, no code
  let stack = null;     // the list being written: one { w, next } per level, w the column of its marks
  let cur = null;       // its rich_text_list that still takes items
  const flush = () => { if (sec) { const e = joined(sec); if (e.length) els.push({ type: 'rich_text_section', elements: e }); sec = null; } };
  const block = (el) => { flush(); stack = null; cur = null; els.push(el); };
  const isItem = (l) => l != null && ITEM.test(l);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], fence = FENCE.exec(line);
    if (fence) {
      // A block of code runs to the line that closes it. One that is never closed is text.
      const end = lines.findIndex((l, j) => j > i && FENCE.test(l));
      const code = end < 0 ? '' : lines.slice(i + 1, end).map((l) => (l.startsWith(fence[1]) ? l.slice(fence[1].length) : l)).join('\n');
      if (code.trim()) { block({ type: 'rich_text_preformatted', elements: [{ type: 'text', text: code }] }); i = end; continue; }
    }
    const quote = QUOTE.exec(line);
    if (quote && quote[1].trim()) {
      const body = inline(quote[1]);
      while (lines[i + 1] != null && QUOTE.test(lines[i + 1])) body.push(NL, ...inline(QUOTE.exec(lines[++i])[1]));
      block({ type: 'rich_text_quote', elements: trimmed(body) });
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      flush();
      const w = width(item[1]), style = /\d/.test(item[2]) ? 'ordered' : 'bullet';
      if (!stack) stack = [{ w }];
      else {
        while (stack.length > 1 && w < stack[stack.length - 1].w) stack.pop();
        const top = stack[stack.length - 1];
        // Two columns in, or more, is a sub-list; less is the same list, written unevenly.
        if (w >= top.w + 2 && stack.length <= MAX_INDENT) stack.push({ w }); else top.w = Math.min(top.w, w);
      }
      const indent = stack.length - 1, level = stack[indent];
      // A numbered list goes on from where it was after a sub-list, and starts where its first number says.
      if (style === 'bullet') level.next = 0; else if (!level.next) level.next = Math.max(1, parseInt(item[2], 10));
      if (!cur || cur.indent !== indent || cur.style !== style) {
        cur = { type: 'rich_text_list', style, indent, ...(style === 'ordered' && level.next > 1 ? { offset: level.next - 1 } : {}), elements: [] };
        els.push(cur);
      }
      if (style === 'ordered') level.next++;
      // The lines under an item that are set in belong to it.
      const body = inline(item[3]);
      while (lines[i + 1] != null && /^[ \t]+\S/.test(lines[i + 1]) && !isItem(lines[i + 1]) && !FENCE.test(lines[i + 1]) && !QUOTE.test(lines[i + 1])) body.push(NL, ...inline(lines[++i].trim()));
      cur.elements.push({ type: 'rich_text_section', elements: joined(body) });
      continue;
    }
    if (!line.trim() && stack) {
      // An empty line between two items leaves them in one list.
      let j = i; while (lines[j + 1] != null && !lines[j + 1].trim()) j++;
      if (isItem(lines[j + 1])) { i = j; continue; }
    }
    stack = null; cur = null;
    (sec = sec || []).push(...(line.trim() ? inline(line) : []), NL);
  }
  flush();
  // The last line ends the message: no empty line after it.
  const last = els[els.length - 1];
  if (last && last.type === 'rich_text_section') { last.elements = trimmed(last.elements); if (!last.elements.length) els.pop(); }
  return els;
}

// ---- the same in Slack's mrkdwn: the `text` beside the blocks ----
const escaped = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const BULLETS = ['•', '◦', '▪︎'];
function marked(t, st = {}) {
  if (st.code) t = `\`${t}\``;
  if (st.bold) t = `*${t}*`;
  if (st.italic) t = `_${t}_`;
  if (st.strike) t = `~${t}~`;
  return t;
}
const flat = (els) => els.map((e) => (e.type === 'emoji' ? `:${e.name}:` : e.type === 'user' ? marked(`<@${e.user_id}>`, e.style) : e.type === 'usergroup' ? marked(`<!subteam^${e.usergroup_id}>`, e.style) : e.type === 'link' ? marked(`<${escaped(e.url)}${e.text ? `|${escaped(e.text)}` : ''}>`, e.style) : marked(escaped(e.text), e.style))).join('');
function mrkdwn(els) {
  return els.map((el, i) => {
    if (el.type === 'rich_text_section') return flat(el.elements);
    const end = i < els.length - 1 ? '\n' : '';
    if (el.type === 'rich_text_preformatted') return `\`\`\`\n${flat(el.elements)}\n\`\`\`${end}`;
    if (el.type === 'rich_text_quote') return flat(el.elements).split('\n').map((l) => `&gt; ${l}`).join('\n') + end;
    const pad = '    '.repeat(el.indent);
    return el.elements.map((it, n) => `${pad}${el.style === 'ordered' ? `${(el.offset || 0) + n + 1}.` : BULLETS[el.indent % 3]} ${flat(it.elements).replace(/\n/g, `\n${pad}  `)}`).join('\n') + end;
  }).join('');
}

// The words of a draft → { rich, blocks, text, users, notes }. `rich`: something in them is formatting, or names
// a person. When it is not, the words mean to Slack what they always did, and the caller posts them as they
// are, with no blocks. `people` is the workspace's ([{ id, names }]): without it nobody is named. `users` is
// who the words notify; `notes`, each @ that stays text: { text, why: 'ambiguous' | 'unknown' | 'whole', ids }.
// `groups` is the workspace's groups of people, given as people are: one named goes as a mention of the group
// and is in `groups`.
function toSlack(source, people, groups) {
  const src = String(source == null ? '' : source).replace(/\r\n?/g, '\n').replace(/\u0000/g, '').replace(/^(?:[ \t]*\n)+/, '').trimEnd();
  naming = people ? { dir: directory([...people, ...(groups || [])]), teams: new Set((groups || []).map((g) => g.id)), notes: [], users: new Set(), groups: new Set() } : null;
  let els, told;
  try { els = elements(src); } finally { told = naming; naming = null; }
  // Nothing but text, addresses and emoji, said as they were typed.
  const typed = els.length === 1 && els[0].type === 'rich_text_section' && els[0].elements.every((e) => !e.style && e.type !== 'user' && e.type !== 'usergroup' && !(e.type === 'link' && e.text))
    && els[0].elements.map((e) => (e.type === 'emoji' ? `:${e.name}:` : e.type === 'link' ? e.url : e.text)).join('') === src;
  return { rich: els.length > 0 && !typed, blocks: els.length ? [{ type: 'rich_text', elements: els }] : [], text: mrkdwn(els), users: told ? [...told.users] : [], groups: told ? [...told.groups] : [], notes: told ? told.notes : [] };
}

module.exports = { toSlack };
