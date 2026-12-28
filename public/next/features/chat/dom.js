// The markup of the left half, lifted from the first UI (git show 2d53fd2:public/index.html) with its element
// ids kept, so the chat code ported beside it finds what it looks for. chat.js puts HEAD in #lhead, BODY in
// #lbody, and SPRITE and OVER in #overlays. The sprite is display:none (symbols still resolve), and #menu and
// #sheet are `hidden` until used: layout.js reads "nothing in #overlays is laid out" before Esc restores a half.
export const SPRITE = `<svg id="chat-sprite" style="display:none" aria-hidden="true">
  <defs>
    <symbol id="i-menu" viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></symbol>
    <symbol id="i-dots" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.6" class="f"/><circle cx="12" cy="12" r="1.6" class="f"/><circle cx="19" cy="12" r="1.6" class="f"/></symbol>
    <symbol id="i-term" viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="M8 10l2.5 2L8 14M12.5 15h3.5"/></symbol>
    <symbol id="i-chat" viewBox="0 0 24 24"><path d="M20 11.5a7.5 7.5 0 0 1-11.2 6.5L4.5 19.5l1.4-3.9A7.5 7.5 0 1 1 20 11.5z"/></symbol>
    <symbol id="i-plus" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></symbol>
    <symbol id="i-mic" viewBox="0 0 24 24"><rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5"/></symbol>
    <symbol id="i-speaker" viewBox="0 0 24 24"><path d="M11 5 6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></symbol>
    <symbol id="i-speaker-off" viewBox="0 0 24 24"><path d="M11 5 6 9H3v6h3l5 4zM22 9l-6 6M16 9l6 6"/></symbol>
    <symbol id="i-up" viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></symbol>
    <symbol id="i-down" viewBox="0 0 24 24"><path d="M12 5v14M6 13l6 6 6-6"/></symbol>
    <symbol id="i-stop" viewBox="0 0 24 24"><rect x="6.5" y="6.5" width="11" height="11" rx="2.5" class="f"/></symbol>
    <symbol id="i-x" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></symbol>
    <symbol id="i-copy" viewBox="0 0 24 24"><rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 5.5v-.5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h.5"/></symbol>
    <symbol id="i-check" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></symbol>
    <symbol id="i-chev" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></symbol>
    <symbol id="i-chevup" viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></symbol>
    <symbol id="i-chevdown" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></symbol>
    <symbol id="i-left" viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></symbol>
    <symbol id="i-pin" viewBox="0 0 24 24"><path d="M14.5 4.5l5 5-3 1.5-3.5 3.5-.5 4-2.5-2.5L5.5 20 4 18.5 8.5 14 6 11.5l4-.5 3.5-3.5z"/></symbol>
    <symbol id="i-kbd" viewBox="0 0 24 24"><rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6 9.5h.01M9.3 9.5h.01M12.6 9.5h.01M15.9 9.5h.01M18 9.5h.01M6 12.2h.01M9.3 12.2h.01M12.6 12.2h.01M15.9 12.2h.01M18 12.2h.01M8 15h8"/></symbol>
    <symbol id="i-paste" viewBox="0 0 24 24"><rect x="5" y="4.5" width="14" height="16" rx="2.5"/><path d="M9 4.5V3.8c0-.7.6-1.3 1.3-1.3h3.4c.7 0 1.3.6 1.3 1.3v.7M9 13h6M12 10l3 3-3 3"/></symbol>
    <symbol id="i-line" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 14h18M12 11V7M10 9l2-2 2 2"/></symbol>
    <symbol id="i-enter" viewBox="0 0 24 24"><path d="M19 6v5a3 3 0 0 1-3 3H6M10 10l-4 4 4 4"/></symbol>
    <symbol id="i-insert" viewBox="0 0 24 24"><path d="M12 5v14M9 5h6M9 19h6M15 12h5M18 9.5l2.5 2.5-2.5 2.5"/></symbol>
    <symbol id="i-select" viewBox="0 0 24 24"><path d="M4 7V5.5A1.5 1.5 0 0 1 5.5 4H7M17 4h1.5A1.5 1.5 0 0 1 20 5.5V7M20 17v1.5a1.5 1.5 0 0 1-1.5 1.5H17M7 20H5.5A1.5 1.5 0 0 1 4 18.5V17M8 9.5h8M8 14.5h5"/></symbol>
    <symbol id="i-info" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/></symbol>
    <symbol id="i-branch" viewBox="0 0 24 24"><circle cx="6.5" cy="5.5" r="2"/><circle cx="6.5" cy="18.5" r="2"/><circle cx="17.5" cy="8" r="2"/><path d="M6.5 7.5v9M17.5 10c0 4-5 3.5-9.5 6.8"/></symbol>
    <symbol id="i-brain" viewBox="0 0 24 24"><path d="M9 4.5a3 3 0 0 0-3 3 3 3 0 0 0-1.5 5.5A3 3 0 0 0 9 18.5h.5V4.5zM15 4.5a3 3 0 0 1 3 3 3 3 0 0 1 1.5 5.5 3 3 0 0 1-4.5 5.5h-.5V4.5z"/></symbol>
    <symbol id="i-globe" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17"/></symbol>
    <symbol id="i-tool" viewBox="0 0 24 24"><path d="M14.5 6.5a4 4 0 0 0 5 5L12 19a2.1 2.1 0 0 1-3-3l7.5-7.5"/></symbol>
    <symbol id="i-target" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/></symbol>
    <symbol id="i-file" viewBox="0 0 24 24"><path d="M13.5 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9zM13.5 3.5V9H19"/></symbol>
    <symbol id="i-edit" viewBox="0 0 24 24"><path d="M15 5l4 4L9 19H5v-4z"/></symbol>
    <symbol id="i-search" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M15.5 15.5L20 20"/></symbol>
    <symbol id="i-prompt" viewBox="0 0 24 24"><path d="M5 8l4 4-4 4M11 17h8"/></symbol>
    <symbol id="i-image" viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="M4 17l5-4.5 4 3.5 3-2.5 4.5 3.5"/></symbol>
    <symbol id="i-camera" viewBox="0 0 24 24"><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.8l1.4-2h4.6l1.4 2h1.8A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z"/><circle cx="12" cy="12.5" r="3.5"/></symbol>
    <symbol id="i-codex" viewBox="0 0 24 24"><rect x="9.2" y="3" width="5.6" height="11.2" rx="2.8" transform="rotate(0 12 12)"/><rect x="9.2" y="3" width="5.6" height="11.2" rx="2.8" transform="rotate(60 12 12)"/><rect x="9.2" y="3" width="5.6" height="11.2" rx="2.8" transform="rotate(120 12 12)"/><rect x="9.2" y="3" width="5.6" height="11.2" rx="2.8" transform="rotate(180 12 12)"/><rect x="9.2" y="3" width="5.6" height="11.2" rx="2.8" transform="rotate(240 12 12)"/><rect x="9.2" y="3" width="5.6" height="11.2" rx="2.8" transform="rotate(300 12 12)"/></symbol>
    <symbol id="i-agy" viewBox="0 0 24 24"><path d="M5 19.5C6.2 10 8.6 4.5 12 4.5s5.8 5.5 7 15"/><path d="M9.2 15.5c.8-2.6 1.7-4 2.8-4s2 1.4 2.8 4"/></symbol>
    <symbol id="i-agent" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.1 2.1M15.9 15.9L18 18M6 18l2.1-2.1M15.9 8.1L18 6"/></symbol>
  </defs>
</svg>`;

export const HEAD = `<span id="hicon" class="aicon"></span>
<div id="htitle"><div id="ttl"></div><div id="sub"></div></div>
<button id="toggle" class="ib boxed" aria-label="Terminal"><svg><use href="#i-term"/></svg></button>
<button id="more" class="ib" aria-label="More"><svg><use href="#i-dots"/></svg></button>`;

export const BODY = `    <div id="pinbar" hidden></div>

    <section id="chat" class="mode">
      <div id="scroller">
        <div class="col">
          <div id="msgs" class="msgs"></div>
          <div id="working" hidden><span class="pulse"><i></i><i></i><i></i></span><span class="wtxt">Working</span><span id="welapsed"></span></div>
        </div>
      </div>
      <button id="newpill" hidden><svg><use href="#i-down"/></svg>New messages</button>
      <div id="dock">
        <button class="sheet-grab" aria-label="Resize composer"><i></i><span class="sheet-pct"></span></button>
        <div id="note" hidden></div>
        <div class="sheet-notes"><div id="chat-mic-err" role="status" hidden></div></div>
        <div id="composer" class="sheet-shell">
          <div id="atts" hidden></div>
          <input id="fphoto" type="file" accept="image/*" multiple hidden>
          <input id="fcam" type="file" accept="image/*" capture="environment" hidden>
          <input id="ffile" type="file" multiple hidden>
          <div class="sheet-field"><textarea id="input" rows="1" placeholder="Message…" enterkeyhint="send" autocomplete="off"></textarea></div>
          <button id="attach" class="sheet-btn sheet-attach ghost" aria-label="Attach"><svg class="sheet-ic"><use href="#i-plus"/></svg></button>
          <div class="sheet-meta">
            <span id="chip" hidden></span>
            <button id="ring" class="ib sm" aria-label="Context used" hidden><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" class="track"/><circle cx="12" cy="12" r="8" class="val" id="ringval" transform="rotate(-90 12 12)"/></svg></button>
            <button id="autoread" type="button" class="sheet-btn ghost" aria-pressed="false" aria-label="Auto-read new replies" title="Auto-read new replies" hidden><svg class="sheet-ic i-speaker-off" aria-hidden="true"><use href="#i-speaker-off"/></svg><svg class="sheet-ic i-speaker" aria-hidden="true"><use href="#i-speaker"/></svg></button>
          </div>
          <button id="send" class="sheet-btn sheet-send solid" aria-label="Send"><svg class="sheet-ic"><use href="#i-up"/></svg></button>
          <div id="tip" hidden></div>
        </div>
      </div>
    </section>

    <section id="term" class="mode">
      <div id="xterm"></div>
      <div id="tline" hidden>
        <input id="tinput" placeholder="Type for the terminal…" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="send">
        <button id="tmic" class="ib sm" aria-label="Dictate"><svg><use href="#i-mic"/></svg></button>
        <button id="tins" class="ib sm" aria-label="Insert without Enter"><svg><use href="#i-insert"/></svg></button>
        <button id="tenter" class="sendb" aria-label="Insert and press Enter"><svg><use href="#i-enter"/></svg></button>
      </div>
      <div id="keys"></div>
    </section>

    <section id="empty" class="mode"><div><span class="logo big"></span><p>Pick a terminal.</p></div></section>`;

export const OVER = `<div id="menu" hidden></div>
<div id="sheet" hidden><div class="sheetcard"><div class="sheethead"><b id="sheetttl"></b><button class="ib" data-close aria-label="Close"><svg><use href="#i-x"/></svg></button></div><div id="sheetbody"></div></div></div>`;
