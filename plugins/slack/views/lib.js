// What the Slack views work out from data, with no DOM and no network: Slack's mrkdwn into HTML and into plain
// words, its formatted text (a rich_text block: a draft's preview, a message with a list) into HTML, emoji
// (the common ones, and the workspace's own as pictures), times, what a message is when the user
// points at it, a channel's messages kept up to date, and the inbox's three lists made one. The page
// reads it as window.SL; the backend and the tests require() it.
(function (root) {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // Slack sends &, < and > of the text itself as entities, and nothing else.
  const raw = (s) => String(s == null ? '' : s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

  // The names Slack gives the emoji people use most. Any other stays as its :name:.
  const EMOJI = {
    '+1': '👍', thumbsup: '👍', '-1': '👎', thumbsdown: '👎', eyes: '👀', tada: '🎉', heart: '❤️', fire: '🔥', rocket: '🚀', pray: '🙏',
    white_check_mark: '✅', heavy_check_mark: '✔️', x: '❌', warning: '⚠️', bookmark: '🔖', joy: '😂', smile: '😄', slightly_smiling_face: '🙂',
    grin: '😁', sweat_smile: '😅', thinking_face: '🤔', wave: '👋', raised_hands: '🙌', clap: '👏', ok_hand: '👌', muscle: '💪', bug: '🐛',
    100: '💯', sob: '😭', cry: '😢', laughing: '😆', wink: '😉', sunglasses: '😎', scream: '😱', rotating_light: '🚨', bulb: '💡', memo: '📝',
    point_up: '☝️', point_right: '👉', point_down: '👇', star: '⭐', sparkles: '✨', zap: '⚡', boom: '💥', question: '❓', exclamation: '❗',
    red_circle: '🔴', large_green_circle: '🟢', large_yellow_circle: '🟡', hourglass: '⌛', hourglass_flowing_sand: '⏳', lock: '🔒', key: '🔑',
    link: '🔗', pushpin: '📌', calendar: '📅', package: '📦', hammer_and_wrench: '🛠️', wrench: '🔧', gear: '⚙️', robot_face: '🤖', coffee: '☕',
    beers: '🍻', partying_face: '🥳', facepalm: '🤦', shrug: '🤷', see_no_evil: '🙈', skull: '💀', ship: '🚢', construction: '🚧', no_entry: '⛔',
    heavy_plus_sign: '➕', heavy_minus_sign: '➖', arrow_right: '➡️', arrow_up: '⬆️', arrow_down: '⬇️', speech_balloon: '💬', mag: '🔍', bell: '🔔',
  };
  const bare = (name) => String(name).replace(/::skin-tone-\d$/, '');
  const emoji = (name) => EMOJI[bare(name)] || null;
  // The common ones for a list to choose from: [name, character], each character once.
  const common = () => { const seen = new Set(); return Object.entries(EMOJI).filter(([, c]) => !seen.has(c) && seen.add(c)); };
  // A :name: → what stands for it: a common emoji's character; one of the workspace's own as a picture, which the
  // plugin's backend serves by name (`names.emoji` says which names are: { lenny: 1 }, or { yep: 'thumbsup' }
  // for another name of a common one); or null, and the name stays as it was written. `plainly`: no HTML.
  // In the view the address goes through the bridge (A.url): the frame sends no cookie, so what it asks for by
  // itself carries the signature of its own address. The backend and the tests have no bridge, and no need of one.
  const emojiAt = () => (root.aimeros && root.aimeros.url ? root.aimeros.url('/emoji?name=') : '/api/plugins/slack/emoji?name=');
  function emojiTag(name, names, plainly) {
    const n = bare(name), std = EMOJI[n];
    if (std) return std;
    const own = names && names.emoji && Object.prototype.hasOwnProperty.call(names.emoji, n) ? names.emoji[n] : null;
    if (typeof own === 'string') return EMOJI[own] || null;
    return own && !plainly ? `<img class="emo" src="${emojiAt()}${encodeURIComponent(n)}" alt=":${esc(n)}:" title=":${esc(n)}:" loading="lazy">` : null;
  }
  const emojiHtml = (name, names) => emojiTag(name, names, false) || `:${esc(name)}:`;

  // An address of a pull request or an issue on GitHub → "owner/repo#n": drawn as a chip, and a click on it opens
  // the GitHub plugin's view when that plugin is on (the bridge sees to it: the chip is a plain link).
  function gitHub(url) {
    const m = /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/(pull|issues)\/(\d+)(?:[/?#].*)?$/i.exec(String(url));
    return m ? { repo: `${m[1]}/${m[2]}`, n: Number(m[4]), kind: m[3] === 'pull' ? 'pr' : 'issue', label: `${m[1]}/${m[2]}#${m[4]}` } : null;
  }
  const GH_MARK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.25a1.75 1.75 0 1 1-1 1.58v6.34a1.75 1.75 0 1 1-1.5 0V4.83A1.75 1.75 0 0 1 5 3.25Zm6.5 4.4V7a2.5 2.5 0 0 0-2.5-2.5H8.5V6L6 4l2.5-2v1.5H9A3.5 3.5 0 0 1 12.5 7v.65a1.75 1.75 0 1 1-1 0Z"/></svg>';
  // An address and what it is called (both as they are, nothing escaped) → the link.
  function linkTo(href, said) {
    const gh = gitHub(href);
    if (gh) return `<a class="chip gh" data-gh="${gh.kind}" href="${esc(href)}" target="_blank" rel="noopener" title="${esc(href)}">${GH_MARK}<span>${esc(said || gh.label)}</span></a>`;
    return `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(said || href.replace(/^(https?:\/\/(www\.)?|mailto:)/i, '').replace(/\/$/, ''))}</a>`;
  }
  const anchor = (url, label) => linkTo(raw(url), label && !/^https?:\/\//i.test(raw(label)) ? raw(label) : '');

  // One of Slack's <…>: a person, a channel, a group, a date, an address. → its HTML, its plain words, or null
  // when it is none of them (then the text had a "<" of its own).
  function token(body, names, plainly) {
    const bar = body.indexOf('|'), id = bar < 0 ? body : body.slice(0, bar), label = bar < 0 ? '' : body.slice(bar + 1);
    const users = names.users || {}, channels = names.channels || {};
    const out = (text, cls, extra = '') => (plainly ? text : `<span class="${cls}"${extra}>${esc(text)}</span>`);
    if (/^@[UWB][A-Z0-9]+$/.test(id)) return out(`@${users[id.slice(1)] || raw(label) || id.slice(1)}`, 'at', ` data-user="${esc(id.slice(1))}"`);
    // A channel is named with its id: a click on it opens the channel (app.js).
    if (/^#[CGD][A-Z0-9]+$/.test(id)) return out(`#${raw(label) || channels[id.slice(1)] || id.slice(1)}`, 'at ch', ` data-chan="${esc(id.slice(1))}" role="link" tabindex="0"`);
    if (id[0] === '!') {
      const w = id.slice(1);
      if (w === 'here' || w === 'channel' || w === 'everyone') return out(`@${w}`, 'at');
      if (w.startsWith('subteam^')) return out(raw(label) || '@group', 'at');
      if (w.startsWith('date^')) { const t = Number(w.split('^')[1]); const text = raw(label) || (Number.isFinite(t) ? stamp(t) : ''); return plainly ? text : esc(text); }
      return plainly ? raw(label) || `@${w}` : esc(raw(label) || `@${w}`);
    }
    if (/^mailto:/i.test(id)) return plainly ? raw(label) || raw(id).slice(7) : `<a href="${esc(raw(id))}">${esc(raw(label) || raw(id).slice(7))}</a>`;
    if (/^https?:\/\//i.test(id)) return plainly ? (label && !/^https?:\/\//i.test(raw(label)) ? `${raw(label)} (${raw(id)})` : raw(id)) : anchor(id, label);
    return null;
  }
  // Inside code Slack still wraps an address: the wrapper goes, the address stays as it was typed.
  const codeText = (s) => raw(String(s).replace(/<(https?:\/\/[^|<>\s]+)(?:\|([^<>]*))?>/g, (m, url, label) => label || url));

  // Slack's mrkdwn → HTML. `names` is { users: { U…: name }, channels: { C…: name } } for the mentions that came
  // without a label. Everything of the message's own is escaped; what is kept apart (code, links, mentions) is
  // put back at the end, so nothing in it is read as formatting.
  function mrkdwn(text, names = {}) {
    const kept = [], hold = (html) => `\u0000${kept.push(html) - 1}\u0000`;
    let s = String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/\u0000/g, '');
    s = s.replace(/```([\s\S]*?)```/g, (m, code) => hold(`<pre><code>${esc(codeText(code.replace(/^\n/, '').replace(/\n$/, '')))}</code></pre>`));
    s = s.replace(/`([^`\n]+)`/g, (m, code) => hold(`<code>${esc(codeText(code))}</code>`));
    s = s.replace(/<([^<>\n]{1,3000})>/g, (m, body) => { const h = token(body, names, false); return h == null ? m : hold(h); });
    // An address Slack did not wrap (a message written through the API).
    s = s.replace(/(^|[\s(])(https?:\/\/[^\s<>\u0000]*[^\s<>\u0000.,;:!?)\]'"])/g, (m, pre, url) => pre + hold(anchor(url, '')));
    s = esc(raw(s));
    s = s.replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, '$1<b>$2</b>')
      .replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?![\w_])/g, '$1<i>$2</i>')
      .replace(/(^|[^\w~])~(?=\S)([^~\n]*?\S)~(?![\w~])/g, '$1<s>$2</s>')
      .replace(/:([a-z0-9_+'-]+(?:::skin-tone-\d)?):/g, (m, name) => emojiTag(name, names, false) || m);
    // A line that opens with ">" is quoted; ">>>" quotes all that follows.
    const out = [];
    let quote = null, rest = false;
    const close = () => { if (quote) { out.push(`<blockquote>${quote.join('<br>')}</blockquote>`); quote = null; } };
    for (const line of s.split('\n')) {
      const all = /^&gt;&gt;&gt; ?(.*)$/.exec(line), one = !all && /^&gt; ?(.*)$/.exec(line);
      if (all) { rest = true; (quote = quote || []).push(all[1]); }
      else if (rest) quote.push(line);
      else if (one) (quote = quote || []).push(one[1]);
      else { close(); out.push(line); }
    }
    close();
    s = out.join('\n').replace(/\n?(<blockquote>.*?<\/blockquote>)\n?/g, '$1').replace(/\n/g, '<br>');
    // A block of code stands on its own: no empty line before or after it.
    for (let i = 0; i < 4 && /\u0000\d+\u0000/.test(s); i++) s = s.replace(/(?:<br>)?\u0000(\d+)\u0000(?:<br>)?/g, (m, n) => { const h = kept[n] || ''; return h.startsWith('<pre>') ? h : m.replace(/\u0000\d+\u0000/, h); });
    return s;
  }

  // The same message as plain words on one line: for a list's row, a reference, a notification.
  function plain(text, names = {}, max = 0) {
    let s = String(text == null ? '' : text).replace(/```/g, ' ').replace(/`([^`\n]+)`/g, '$1');
    s = s.replace(/<([^<>\n]{1,3000})>/g, (m, body) => { const t = token(body, names, true); return t == null ? m : t; });
    s = raw(s).replace(/^(?:>>>|>) ?/gm, '')
      .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, '$1$2').replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?![\w_])/g, '$1$2').replace(/(^|[^\w~])~(?=\S)([^~\n]*?\S)~(?![\w~])/g, '$1$2')
      .replace(/:([a-z0-9_+'-]+(?:::skin-tone-\d)?):/g, (m, name) => emojiTag(name, names, true) || m).replace(/\s+/g, ' ').trim();
    return max && s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
  }
  // The same plain words as HTML for a row of a list: escaped, with the workspace's own emoji as pictures.
  const snippet = (text, names = {}, max = 0) => esc(plain(text, names, max)).replace(/:([a-z0-9_+'-]+):/g, (m, name) => emojiTag(name, names, false) || m);

  // ---------- formatted text: Slack's rich_text ----------
  // The blocks of a message → HTML, laid out as Slack does: a list is a list, a sub-list a list of its own set
  // further in (`indent`), a numbered one goes on from `offset`. It is how the preview of a draft is drawn
  // (from the very blocks that would be posted), and a message with a list, which its text cannot say.
  // → null when something in the blocks is not known here: the caller then shows the message's text.
  const STYLES = [['code', 'code'], ['bold', 'b'], ['italic', 'i'], ['strike', 's']];
  const lines = (t) => esc(t).replace(/\n/g, '<br>');
  function richEl(e, names) {
    const st = e.style && typeof e.style === 'object' ? e.style : {}, wrap = (h) => STYLES.reduce((x, [k, tag]) => (st[k] ? `<${tag}>${x}</${tag}>` : x), h);
    if (e.type === 'text') return typeof e.text === 'string' ? wrap(lines(e.text)) : null;
    if (e.type === 'link') return typeof e.url === 'string' && /^(https?:\/\/|mailto:)/i.test(e.url) ? wrap(linkTo(e.url, typeof e.text === 'string' ? e.text : '')) : null;
    if (e.type === 'emoji') {
      if (typeof e.name !== 'string') return null;
      // One the view has no character for comes with its own (`unicode`: its code points), when Slack sent it.
      let own = null;
      try { if (/^[0-9a-f]{2,6}(-[0-9a-f]{2,6}){0,7}$/i.test(e.unicode || '')) own = String.fromCodePoint(...e.unicode.split('-').map((h) => parseInt(h, 16))); } catch {}
      return emojiTag(e.name, names, false) || own || `:${esc(e.name)}:`;
    }
    if (e.type === 'user') return token(`@${e.user_id}`, names, false);
    if (e.type === 'channel') return token(`#${e.channel_id}`, names, false);
    if (e.type === 'broadcast') return ['here', 'channel', 'everyone'].includes(e.range) ? token(`!${e.range}`, names, false) : null;
    if (e.type === 'usergroup') { const g = (names.groups || {})[e.usergroup_id]; return token(`!subteam^${g ? `|@${g}` : ''}`, names, false); }
    if (e.type === 'date') return esc(typeof e.fallback === 'string' && e.fallback ? e.fallback : stamp(e.timestamp));
    if (e.type === 'color') return typeof e.value === 'string' ? esc(e.value) : null;
    return null;
  }
  function rich(blocks, names = {}) {
    if (!Array.isArray(blocks) || !blocks.length) return null;
    const run = (els) => { if (!Array.isArray(els)) return null; const h = els.map((e) => (e && typeof e === 'object' ? richEl(e, names) : null)); return h.includes(null) ? null : h.join(''); };
    const out = [];
    for (const b of blocks) {
      if (!b || b.type !== 'rich_text' || !Array.isArray(b.elements)) return null;
      for (const el of b.elements) {
        const t = el && el.type;
        let h = null;
        if (t === 'rich_text_section' || t === 'rich_text_quote') { const x = run(el.elements); h = x == null ? null : t === 'rich_text_quote' ? `<blockquote>${x}</blockquote>` : `<div class="rs">${x}</div>`; }
        // Code is what was typed: no bold in it, and a link in it is its address.
        else if (t === 'rich_text_preformatted' && Array.isArray(el.elements) && el.elements.every((e) => e && (typeof e.text === 'string' || typeof e.url === 'string'))) h = `<pre><code>${esc(el.elements.map((e) => (typeof e.text === 'string' ? e.text : e.url)).join(''))}</code></pre>`;
        else if (t === 'rich_text_list' && Array.isArray(el.elements)) {
          const items = el.elements.map((it) => (it && it.type === 'rich_text_section' ? run(it.elements) : null));
          const tag = el.style === 'ordered' ? 'ol' : 'ul', deep = Math.min(8, Math.max(0, Math.floor(Number(el.indent)) || 0)), from = Math.max(0, Math.floor(Number(el.offset)) || 0);
          if (!items.includes(null)) h = `<${tag} class="rl in${deep}"${tag === 'ol' && from ? ` start="${from + 1}"` : ''}>${items.map((x) => `<li>${x}</li>`).join('')}</${tag}>`;
        }
        if (h == null) return null;
        out.push(h);
      }
    }
    return out.join('');
  }
  // The words of a message as HTML: from its blocks when it came with them (`rich`), else from its text.
  const body = (m, names = {}) => (m.rich && rich(m.rich, names)) || mrkdwn(m.text, names);

  // ---------- times ----------
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const two = (n) => String(n).padStart(2, '0');
  const clock = (d) => `${two(d.getHours())}:${two(d.getMinutes())}`;
  // "Mar 2, 2031, 14:32": a time that reads on its own, away from the screen.
  function stamp(ts) {
    const d = new Date(Number(ts) * 1000);
    return Number.isFinite(d.getTime()) ? `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}, ${clock(d)}` : '';
  }
  // "14:32" today, "Yesterday 14:32", "Mar 2, 14:32" this year, else with its year.
  function when(ts, now = Date.now()) {
    const d = new Date(Number(ts) * 1000), n = new Date(now);
    if (!Number.isFinite(d.getTime())) return '';
    const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), days = Math.round((day(n) - day(d)) / 86400000);
    if (days === 0) return clock(d);
    if (days === 1) return `Yesterday ${clock(d)}`;
    return d.getFullYear() === n.getFullYear() ? `${MONTHS[d.getMonth()]} ${d.getDate()}, ${clock(d)}` : stamp(ts);
  }

  // "Today", "Yesterday", "Mar 2", "Mar 2, 2031": the line between two days of a channel.
  function day(ts, now = Date.now()) {
    const d = new Date(Number(ts) * 1000), n = new Date(now);
    if (!Number.isFinite(d.getTime())) return '';
    const at = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), days = Math.round((at(n) - at(d)) / 86400000);
    return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : `${MONTHS[d.getMonth()]} ${d.getDate()}${d.getFullYear() === n.getFullYear() ? '' : `, ${d.getFullYear()}`}`;
  }
  const sameDay = (a, b) => { const x = new Date(Number(a) * 1000), y = new Date(Number(b) * 1000); return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate(); };

  // ---------- a channel kept up to date ----------
  // `have`: the messages a pane shows, oldest first. `page`: the newest page as Slack gives it now ({ messages,
  // more }). → { messages, more, fresh, gap }: what the page says replaces what it covers (a new reaction, an
  // edit, a message deleted), what is older stays, and `fresh` is what nobody saw yet. When more arrived than a
  // page holds, what is older would leave a hole: the page alone is shown (`gap`), and `more` says the rest can
  // be loaded.
  function mergeLatest(have, page, more) {
    const now = page.messages || [];
    if (!now.length) return { messages: page.more ? have : [], more: page.more ? more : false, fresh: [], gap: false };
    const lo = Number(now[0].ts), last = have.length ? Number(have[have.length - 1].ts) : 0;
    const gap = !!page.more && have.length > 0 && lo > last;
    const kept = gap ? [] : have.filter((m) => Number(m.ts) < lo);
    return { messages: [...kept, ...now], more: kept.length ? more : !!page.more, fresh: have.length ? now.filter((m) => Number(m.ts) > last) : [], gap };
  }
  // A reaction of the user's put on a message's list, or taken off it → the new list. The count follows, and a
  // reaction nobody has left is gone.
  function react(reactions, name, on) {
    const list = (reactions || []).map((r) => ({ ...r })), at = list.findIndex((r) => r.name === name);
    if (on) {
      if (at < 0) list.push({ name, count: 1, mine: true });
      else if (!list[at].mine) { list[at].mine = true; list[at].count += 1; }
    } else if (at >= 0 && list[at].mine) {
      list[at].mine = false; list[at].count -= 1;
      if (list[at].count <= 0) list.splice(at, 1);
    }
    return list;
  }
  // The emoji a search of the picker finds: `q` in the name, those that open with it first. `custom` are names.
  function findEmoji(q, custom = [], max = 120) {
    const w = String(q || '').toLowerCase().replace(/^:|:$/g, '').trim();
    const all = [...common().map(([name, char]) => ({ name, char })), ...custom.map((name) => ({ name, own: true }))];
    if (!w) return all.slice(0, max);
    const hit = all.filter((e) => e.name.includes(w) || (!e.own && Object.keys(EMOJI).some((k) => EMOJI[k] === e.char && k.includes(w))));
    return [...hit.filter((e) => e.name.startsWith(w)), ...hit.filter((e) => !e.name.startsWith(w))].slice(0, max);
  }

  // ---------- what the user points at ----------
  // A message, named in full: "Slack · #deploys · Ines Calder · Mar 2, 2031, 14:32", its words, its address.
  function refOf(m, channel) {
    return { kind: 'slack message', label: `Slack · ${channel} · ${m.name || 'someone'} · ${stamp(m.ts)}`.slice(0, 200), text: plain(m.text, m.names || {}, 600) || (m.files && m.files.length ? `[${m.files.map((f) => f.name).join(', ')}]` : ''), url: m.permalink || '' };
  }
  // The line an agent reads, as the chat writes one for a thing pointed at (<pane-ref …>words</pane-ref>).
  function paneRef(ref, pane, src) {
    const attr = (v) => String(v).replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' }[c]));
    const r = { pane, src, kind: ref.kind, label: ref.label, url: /^https?:\/\//i.test(ref.url || '') ? ref.url : '' };
    return `<pane-ref${['pane', 'src', 'kind', 'label', 'url'].filter((k) => r[k]).map((k) => ` ${k}="${attr(r[k])}"`).join('')}>${String(ref.text || '').replace(/\s+/g, ' ').trim().slice(0, 600).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</pane-ref>`;
  }

  // ---------- the inbox: mentions, direct messages and bookmarks as one list, newest first ----------
  // sources: { mentions: { rows, done }, dms: …, saved: … }. Each list comes a page at a time, newest first, so
  // a list that is not at its end may still hold something newer than the oldest row of another: nothing older
  // than the newest such edge is shown yet (`held` says how many wait for "Load more").
  function merge(sources) {
    const all = new Map();
    let edge = 0;
    for (const [why, s] of Object.entries(sources || {})) {
      if (!s || !Array.isArray(s.rows)) continue;
      for (const r of s.rows) {
        const key = `${r.channel && r.channel.id}/${r.ts}`, have = all.get(key);
        if (have) { if (!have.why.includes(why)) have.why.push(why); } else all.set(key, { ...r, why: [why] });
      }
      if (!s.done && s.rows.length) edge = Math.max(edge, Math.min(...s.rows.map((r) => Number(r.ts))));
    }
    const rows = [...all.values()].sort((a, b) => Number(b.ts) - Number(a.ts));
    const shown = rows.filter((r) => Number(r.ts) >= edge);
    return { rows: shown, held: rows.length - shown.length };
  }

  const fileSize = (n) => { const b = Number(n) || 0; return b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`; };

  const api = { esc, raw, emoji, emojiHtml, common, findEmoji, gitHub, mrkdwn, rich, body, plain, snippet, stamp, when, day, sameDay, refOf, paneRef, merge, mergeLatest, react, fileSize };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SL = api;
})(typeof window !== 'undefined' ? window : globalThis);
