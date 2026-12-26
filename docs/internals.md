# AimerOS internals

The shapes the server, the client and the CLI share: the state, the store, the routes, the live socket, the page's slots and the CLI. Read the section you are about to change; a shape another part reads is a contract.

## Conventions

- **No new runtime dependencies.** `marked`, `dompurify`, `@xterm/xterm`, `ws` and `node-pty` are there. `playwright-core` is the one dev dependency.
- **Every colour is a theme token** (`var(--bg)`, `var(--acc)`, …). A hard-coded colour breaks per-space themes.
- **Every size of text is `calc(Npx * var(--ts))`**, in the app's stylesheets and in the built-in plugins' (`var(--ts, 1)` where the bridge's stylesheet is not loaded). A bare `font-size: 13px` does not follow the user's text size. A field on a phone is `max(16px, calc(16px * var(--ts)))`: under 16 px iOS zooms into it. Icons, hit targets and the frame keep their size. See "Details: settings and themes".
- **Words.** The UI says pane for the right side and tab for herdr's tabs on the left.
- **Tests run on a scratch hc core** through `test/helpers/core.js`, never on the live one.
- **`aimeros` stays callable.** Agents call `bin/aimeros` (often through a symlink on their PATH), so a push to it reaches them at once.

## The state

One snapshot, built by `lib/model.js`, served at `GET /api/state` and pushed on `/live`. The client renders from it and keeps no copy of its own.

```js
{
  rev: 42,                                   // goes up on every change
  theme: "aimeros",                          // the global theme key
  spaces: [{
    id: "sp923738e6…", name: "📦 Export", folder: "~/repos/exporter",   // herdr
    aim: "Export 50k images in under 30 s",  // aimeros; "" when unset
    theme: "dracula",                        // aimeros; null means the global one
    tabs: [                                  // herdr's order
      { id: "tb994489…", name: "", terminal: "t1j" }     // terminal: first terminal block, or null
    ],
    convs: [                                 // depth-first: each tab's terminal, then its descendants
      { address: "t1j", tab: "tb994489…", parent: null, depth: 0,
        title: "Faster export",              // see "titles" below
        agent: "claude-code",                // "claude-code" | "codex" | "antigravity" | null (a shell)
        state: "live",                       // "live" | "finished"
        status: "working",                   // "working" | "blocked" | "done" | "idle" | "error" | null
        status_ms: 1797085061199, says: 0, cwd: "~/repos/exporter", fg: "claude",
        worker: false,                       // true while its parent is a live terminal; see "Unseen", Workers
        unseen: null },                      // "done" | "blocked" | "error" | null; see "Unseen"; null on a worker
      { address: "t4f", tab: null, parent: "t1j", depth: 1, … }
    ],
    panes: [
      { id: "p3k9x2", kind: "md",            // "md" | "html" | "image" | "text" | "url" | … | "plugin"
        title: "plan.md",
        path: "~/repos/exporter/docs/plan.md",   // files; null for url
        url: null,                           // url panes; null for files
        frameable: null,                     // url panes: true | false | null (not checked yet, or the check failed)
        reason: null,                        // why not frameable, e.g. "x-frame-options: deny"
        by: "t1j" }                          // the terminal that opened it, or "user"
    ],
    active: "p3k9x2"                         // or null
  }],
  loose: [ /* convs of live terminals that belong to no space, depth 0 */ ],
  plugins: [                                 // the enabled plugins only; see "Plugins"
    { id: "github", name: "GitHub", version: "1.0.0", error: null,
      links: [{ re, view, params }],         // the addresses it takes, compiled; see "Plugins
      views: { pr: { title, entry, icon, description, file, launcher } },
      settings: { host: "github.com" } }     // never a secret one
  ]
}
```

- **A terminal's space** is its `herdr.space` label, else its nearest ancestor's (walk `parent`). `model.spaceOf(address)` returns the space id or null.
- **Titles.** For a conversation: the label `aimeros.title`, else `tabs[].name` when it is a tab's terminal and the name is not empty, else the terminal's `name`, else its `title` unless that looks like `user@host:…`, else "Claude Code", "Codex" or "Antigravity", else `fg`, else the address. An Antigravity terminal's `title` is cleaned first (`windowTitle` in `lib/transcript.js`; see "Antigravity CLI").
- **A space's status** is derived in the client: blocked if any conversation is blocked, else working if any is working.

## Store (`lib/store.js`)

AimerOS's own state. One append-only file, `<AIMEROS_STATE>/state.jsonl`, one op per line, folded in memory at start. `say.jsonl` stays as it is.

```js
const { open, reduce, empty } = require('./lib/store');
const store = open(dir);        // reads and folds the file; creates it on first write
store.state                     // { theme, spaces: { [spaceId]: { aim, theme, panes: [], active } } }
store.apply(op)                 // validates, appends {ts, ...op}, folds, emits "change"; returns the new state
store.on('change', fn)
reduce(state, op)               // pure; returns the next state; an unknown op returns state unchanged
```

| op | fields | effect |
|---|---|---|
| `theme` | `theme` | the global theme |
| `space.aim` | `space, aim` | `aim` is trimmed, one line, at most 200 chars; `""` clears |
| `space.theme` | `space, theme` | `null` clears |
| `space.voice` | `space, voice` | `tts.voices.pt`/`tts.voices.en`/`tts.speed.pt`/`tts.speed.en`/`stt.language` override, `null` clears |
| `space.sounds` | `space, sounds` | partial sounds override, `null` clears |
| `space.push` | `space, push` | `{on}` mutes or keeps on that space's pushes, `null` inherits `settings.push` |
| `pane.open` | `space, pane: {id, kind, title, path, url, by}`, `background?` | appends; becomes active unless `background` |
| `pane.switch` | `space, id` | |
| `pane.close` | `space, id` | the neighbour to the right becomes active, else the one to the left |
| `pane.rename` | `space, id, title` | |
| `pane.order` | `space, ids` | ids it does not name keep their relative order at the end |
| `pane.patch` | `space, id, patch: {frameable, reason}` | |
| `snapshot` | `state` | replaces everything; written by compaction |
| `run.start` | `run: {id, schedule, folder, rel, name, kind, space, terminal, tab, trigger, started}` | appends to `runs[schedule]`, keeping the last 200 |
| `run.end` | `schedule, id, ended, result, duration?, exit?, summary?, output?, transcript?, reason?` | `result` is `ok`, `fail`, `timeout` or `skipped`; a run ends once |
| `run.ack` | `ids?` | marks failed runs (all, or those named) as seen |
| `sched.folder` | `folder` | a folder that held schedules, kept so they show as orphans once its space is gone |
| `plugin.set` | `id, on?, settings?` | `plugins[id] = {on, settings}`; `settings` replaces the plugin's whole settings object |

`open` compacts when the file passes 2000 lines: it writes one `snapshot` line to a temp file and renames it over.

## herdr (`lib/herdr.js`)

The only code that reads or writes the `herdr-app` document.

```js
const herdr = require('./lib/herdr').create({ hc });   // hc: a lib/hc.js client
herdr.doc                      // the latest value; { spaces: [] } when the doc is null
herdr.version
await herdr.ready
await herdr.mutate((doc) => {  // doc.get → your edit on a deep clone → doc.set(version)
  doc.spaces[0].name = '📦 Export';
  return anything;             // mutate resolves to this
});                            // on kind "conflict" it re-reads and retries, 5 times, then throws
herdr.on('change', fn)         // after every re-read that changed the version
herdr.newTab(terminal)         // → { id: "am-<uuid>", name: "", root: { id, type: "row", children: [{ id: "p<32 hex>", type: "block", content: { terminal } }] } }
```

- It follows changes on its own `hc connect` line with `events.subscribe {docs: ["herdr-app"]}`. The event is `{type: "doc", data: {name, version}}` and carries no value, so it re-reads with `doc.get`. It also re-reads every 15 s.
- `mutate` keeps every field it did not touch, and throws `{status: 409}` when `doc.spaces` is not an array.
- A new terminal for a tab is started with `terminal.run {argv, cwd: space.folder, keep: true, no_parent: true, labels: {"herdr.space": spaceId, "herdr.tab": tabId, where: "<space name> / <n>"}}`, where `n` is the tab's position counted from 1. Empty `argv` starts a shell.

## Routes

Today's routes in `server.js` stay as they are. New ones live in `lib/routes/<feature>.js`, loaded at boot in file-name order:

```js
// lib/routes/panes.js
module.exports = (ctx) => {
  ctx.route('POST', '/api/pane/open', async ({ body, url, req, res }) => {
    const space = ctx.spaceFor(body);          // throws {status: 404, message} when it finds none
    …
    return { id };                             // a returned object is sent as 200 JSON
  });
  ctx.route('GET', '/pane/*', async ({ url, req, res }) => { … res.end(…) });   // or write res yourself and return undefined
};
```

`ctx` holds: `route(method, path, handler)`, `hc`, `store`, `herdr`, `model` (`model.state()`, `model.spaceOf(address)`), `spaceFor({space, terminal})`, `terminals()` (the raw `terminal.list` array), `broadcast(msg)`, `act(kind, space, extra)`, `refresh()` (re-list terminals now), `presence` (lib/presence.js: `looking()`, `list()`), `STATE` (the state dir), `ROOT` (the repo root). Routes add their own: `ctx.notify(body)` (notify.js, the body of `POST /api/notify`), `ctx.runner` (schedules.js), `ctx.autopush` (push-auto.js), `ctx.usage` (usage.js), `ctx.spend` (spend.js: `index`, `ledger`, `note(terminal, map)`).

- `path` is an exact path, or a prefix ending in `/*`.
- `body` is the parsed JSON body of a POST, `{}` when empty.
- A thrown error with `status` becomes that status with `{error: message}`. Anything else is a 500.
- **Guard.** `originAllowed(req)` (lib/routes.js): a non-GET request, or a websocket upgrade (`/live`, `/pty`), whose `Origin` is neither the request's `Host` nor a browser extension (`chrome-extension:`, `safari-web-extension:`, `moz-extension:`) gets a 403. `server.js` applies it to every request before any route, its own (`/api/send`, `/api/model`, `/api/upload`, `/api/say`, `/api/pin`) included; the loader applies it again. The CLI sends no `Origin`.
- **`spaceFor({space, terminal})`.** `space` matches a space id, or a name exactly, or a name with its leading emoji dropped, case-insensitive. Otherwise `terminal` is resolved with `model.spaceOf`. Neither matching is a 404 with the message `not in a space: pass --space`.
- **`act(kind, space, extra)`** broadcasts `{type: "act", act: {kind, space, by, ...extra}}`. Routes call it after a change an agent may have made, with `by` set to `body.terminal` or `"user"`.

| Route | Body or query | Returns |
|---|---|---|
| `GET /api/state` | | the state |
| `POST /api/theme` | `{theme}` | `{ok}` |
| `POST /api/space/aim` | `{space\|terminal, aim}` | `{space, aim}` |
| `POST /api/space/theme` | `{space, theme}` | `{ok}` |
| `GET /api/space/show` | `?space=` or `?terminal=` | that space's object from the state |
| `GET /next/*` | | files under `public/next/` |
| `POST /api/space/rename` | `{space, name}` | `{ok}` |
| `POST /api/space/order` | `{ids}` | `{ok}` |
| `POST /api/space/new` | `{name, folder}` | `{id, tab, terminal}` |
| `POST /api/tab/new` | `{space, run}`; `run` is `"shell"`, `"claude"`, `"codex"` or `"agy"` | `{tab, terminal}` |
| `POST /api/tab/rename` | `{space, tab, name}` | `{ok}` |
| `POST /api/tab/order` | `{space, ids}` | `{ok}` |
| `POST /api/tab/close` | `{space, tab}` | `{ok, space_closed}` |
| `POST /api/conv/rename` | `{terminal, title}` | `{ok}` |
| `POST /api/pane/open` | `{space\|terminal, target, title?, background?}` | `{id, existed, created?}` (`created`: a `.excalidraw` that was not there was made empty) |
| `POST /api/pane/new` | `{space\|terminal, kind?: "drawing", name?}` | `{id, existed, path, created}`: a new, empty diagram in the space's folder |
| `GET /api/pane/list` | `?space=` or `?terminal=` | `{space, active, panes}` |
| `POST /api/pane/switch` | `{space\|terminal, pane}` | `{id}` |
| `POST /api/pane/close` | `{space\|terminal, pane}` | `{id}` |
| `POST /api/pane/rename` | `{space\|terminal, pane, title}` | `{id}` |
| `POST /api/pane/order` | `{space, ids}` | `{ok}` |
| `POST /api/pane/params` | `{space\|terminal, pane, params}` | `{id, url}`: a plugin's pane becomes the same view with these params (`A.setPane({ params })`); 409 when another pane of the space is that target |
| `GET /pane/<id>/raw` | | the pane's file |
| `GET /pane/<id>/f/<relpath>` | | a file under the pane file's folder |
| `GET /api/files/list` | `?space=\|terminal=&dir=&hidden=1` | `{folder, dir, git, entries: [{name, dir, link?}]}`: one folder, folders first |
| `GET /api/files/find` | `?space=\|terminal=&q=&hidden=1` | `{folder, files: ["docs/plan.md", …], more}`: every file whose path holds all the words, at most 500 |
| `POST /api/interrupt` | `{t}` | `{ok}`: sends Esc to a terminal whose status is `working`; 409 otherwise, 404 unknown |
| `GET /api/schedules` | Sched | | `{list, failures}`; rescans the folders first |
| `POST /api/schedule/run` | Sched | `{schedule, space?\|terminal?}` | `{run, terminal, tab, space}`; 409 when orphaned, broken or still running |
| `POST /api/schedule/pause`, `/resume` | Sched | `{schedule, space?\|terminal?}` | `{schedule, paused}`; writes `paused:` into the file |
| `GET /api/schedule/runs` | Sched | `?schedule=&space=&terminal=` | `{schedule, name, runs}`, oldest first |
| `GET /api/schedule/output` | Sched | `?run=` | `{run, kind: "text", text}` or `{run, kind: "chat", items}` |
| `POST /api/schedule/new` | Sched | `{space\|terminal, name, kind: "sh"\|"md", every, body, description?}` | `{schedule, file}`; writes `.aimeros/schedules/<name>.<ext>`, 409 if it exists, 400 on a bad name, kind, `every` or empty body |
| `POST /api/schedule/ack` | Sched | `{ids?}` | `{ok}` |
| `POST /api/run/fail` | Sched | `{terminal, reason}` | `{run}`; 404 when the terminal is not a running schedule |
| `GET /api/plugins` | `?health=1` | `{dir, plugins}`: every plugin found, after a rescan of the folders; `health` adds each enabled backend's `status()` |
| `POST /api/plugin/enable` | `{id, on?}` | the plugin's entry, with `health` when it was turned on |
| `PATCH /api/plugin/settings` | `{id, settings}` | the entry; `null` or `""` puts a setting back to its default |
| `POST /api/plugin/reload` | `{id}` | the entry; the backend is required again |
| `GET /api/plugin/skill` | `?id=` | `{id, text}`; an enabled plugin only; the notes without their front matter |
| `GET /api/plugin/help` | `?id=` | `{id, text}`: the plugin's setup notes (manifest `help`), Markdown; on or off; 404 when it has none |
| `GET /api/plugin/skills` | | `{skills: [{id, name, description, text}]}`: the notes of every enabled plugin that has some, for `aimeros skill install` |
| `POST /api/plugin/cli` | `{command, verb, args, cwd, space?, terminal?, title?, background?}` (the space named wins for where; `terminal` is who called) | `{plugin, out, pane?, existed?}`; 404 `unknown command <c>` when no plugin owns the word |
| `* /api/plugins/<id>/<path>` | | what the plugin's backend route returns; GET, POST, PUT, PATCH, DELETE |
| `GET /plugins/<id>/<path>` | | a file under the plugin's `views/`, with a `sandbox` Content-Security-Policy |

`pane` in a body is a pane id, or a title that matches exactly one pane of the space. No match is a 404. Two matches is a 409 that lists the ids.

## The live socket

`/live` is today's WebSocket. It keeps sending `terminals`, `chat`, `items`, `meta` and `say`, and keeps taking `{type: "watch", t}`. A watch may name the copy of the chat the page holds, `{type: "watch", t, path, rev, boot}`: the transcript's path, the last rev the page has and the `boot` of the `chat` message it came with. The reply is a `chat` message either way, `{type: "chat", t, boot, map, meta, rev, items, says}`: the whole chat (the newest 400 items), or, with `since: <the page's rev>`, only the items added or changed past that rev (`lib/chat-open.js`). It is the whole chat when the watch names no copy, another transcript, another run of the server (`boot` is new in every run, as revs count from zero in each), a rev the transcript was cut and read again after, or when more than 400 items changed. It also takes `{type: "presence", visible, focus, conv}` from each page (docs/notifications.md, "Automatic pushes"); one with `visible` and a `conv` also clears that conversation's unseen mark ("Unseen"). It gains:

| Message | When |
|---|---|
| `{type: "state", state}` | on connect, and after any change to the herdr doc, the terminal list or the store, debounced 80 ms |
| `{type: "act", act: {kind, space, by, …}}` | after a route changed something. `kind` is the op name (`pane.open`, `pane.switch`, `pane.close`, `space.aim`, …). Pane kinds add `pane` (the id) and `title` |
| `{type: "pane.changed", space, id}` | the file behind a pane changed on disk |
| `{type: "files.changed", space, dir}` | a name came or went in a folder the Files pane listed (see "Files pane") |
| `{type: "usage", usage}` | the usage limits changed (see "Usage limits"). Not sent on connect: a page asks `GET /api/usage` |

## Client (`public/next/`)

ES modules, no bundler. `index.html` loads the vendor scripts (`/marked.js`, `/purify.js`, `/xterm.js`, `/addon-fit.js`), every stylesheet in `css/`, and `main.js`. `main.js` opens the socket, waits for the first state, calls `mount(AM)` on every feature module, then sets `document.body.dataset.ready = "1"`. Tests wait for that.

```js
// public/next/features/panes.js
export function mount(AM) {
  AM.on('state', render);
  AM.on('select', render);
  render();
}
```

`AM`, from `core.js`:

| Member | What it is |
|---|---|
| `AM.state` | the latest state |
| `AM.terminals` | the latest `terminals` message, as today's chat code expects it |
| `AM.sel` | `{space, conv, mode}`. `conv` is a terminal address, `mode` is `"chat"` or `"term"`. Mirrored in the hash as `#/s/<space>/<conv>/<mode>` |
| `AM.select({space?, conv?, mode?})` | changes the selection and emits `select`. Picking a space restores the conversation last seen there |
| `AM.space()`, `AM.conv()` | the selected space and conversation objects, or null |
| `AM.on(event, fn)`, `AM.emit(event, data)` | events: `state`, `select`, `act`, `pane.changed`, `live` (every raw socket message), `theme` (`{key, ...AM.ui.themes[key]}` for the effective theme, so a key added to the table reaches every listener), `layout`, `phone` (`"chat"` or `"panes"`), `settings.open` |
| `AM.api(path, body)` | POSTs JSON and resolves to the parsed reply. On a failure it shows a toast with the server's message and rejects |
| `AM.get(path)` | GETs JSON |
| `AM.send(msg)` | sends on the live socket |
| `AM.keys` | the shortcut registry (`keys.js`): `handle(id, fn \| {run, when, there} \| {start, stop, when, there})`, `label(id)`, `active(id)`, `bindings()`, `conflicts()`, `set`/`disable`/`reset`/`resetAll`, `capture({hold}, done)`, `on(fn)`. See "Keyboard shortcuts" |
| `AM.ui.esc`, `icon(name)`, `toast(text)`, `isPhone()`, `glyph(name)`, `label(name)`, `sheet(el)`, `closeOverlays()` | helpers |
| `AM.ui.themes`, `AM.ui.themeVars(key)`, `AM.ui.themeOf(space)` | the theme table and the inline style that applies one |
| `AM.ui.textScale()`, `AM.ui.setTextScale(n)`, `AM.ui.textScales` | this device's text size (1 is the default), its setter, and `{min, max, step}`. Setting it emits `textScale` with the number |
| `AM.ui.rename.register(kind, {get(id), set(id, value), to})` | makes `[data-rename="<kind>:<id>"]` elements renameable. `to` is the toast: `"to herdr"` or `"in AimerOS"` |
| `AM.ui.reorder.register(list, {commit(ids), to})` | makes the children of `[data-reorder="<list>"]` that carry `data-rid` draggable |
| `AM.phone(mode)` | on the phone, shows `"chat"` or `"panes"` |

Slots in `index.html`. A feature fills its own and leaves the rest:

| Slot | Owner |
|---|---|
| `#side` with `#tree`, `#loose`, `#sidefoot` | sidebar; `#sidefoot` is filled by `features/menu.js` ("Usage limits") |
| `#left` | the left half's frame |
| `#tabstrip` | tabs |
| `#lhead` | the conversation's header: icon, title, sub-line, chat/terminal toggle, menu |
| `#lhead-tools` | layout buttons on the left |
| `#lbody` | chat and terminal |
| `#divider` | |
| `#right` | the right half's frame |
| `#panestrip`, `#addr`, `#view` | panes |
| `#rtools` | layout buttons on the right |
| `#overlays` | sheets and pickers. Anyone appends, and removes what it appended |

A feature that needs a control inside another feature's slot appends its own element there from its own module.

## CLI (`bin/aimeros`)

Node, no dependencies. It talks HTTP to `AIMEROS_URL` (default `http://127.0.0.1:7330`).

```
aimeros pane open <path|url> [--title <t>] [--background] [--space <s>]    prints the pane id
aimeros pane list [--json] [--space <s>]
aimeros pane switch <id|title> [--space <s>]
aimeros pane close <id|title> [--space <s>]
aimeros space aim [--space <s>]                 prints the aim line
aimeros space aim set "<line>" [--space <s>]
aimeros space aim clear [--space <s>]
aimeros space show [--json] [--space <s>]
aimeros say "<text>" [--to <terminal>]
aimeros schedule ls [--json]
aimeros schedule run|pause|resume <name> [--space <s>]
aimeros schedule runs <name> [--json] [--space <s>]
aimeros run fail "<reason>"                      inside a scheduled run
aimeros plugins [--json]                         every plugin found; commands and views of the enabled ones
aimeros plugins skill <id>                       an enabled plugin's notes for agents
aimeros plugins reload <id>                      reads its backend again
aimeros <command> <verb> [words…]                a plugin's verb, e.g. aimeros gh pr 123; prints what it said, then the pane id
aimeros --skill                                  prints docs/agents.md
aimeros skill install [--dir <skills dir>]       writes <dir>/aimeros/SKILL.md and, for each enabled plugin with notes, <dir>/aimeros-<id>/SKILL.md; default dir ~/.claude/skills
```

- Every space-scoped call sends `space` when `--space` or `$AIMEROS_SPACE` is set, else `terminal: $HC_TERMINAL_ID`. With neither it exits 2 and says `aimeros: no space: run inside herdr or pass --space`.
- A target that does not start with `http://` or `https://` is a path, resolved against the cwd before it is sent.
- Exit 0 on success, 1 when the server refuses (its message on stderr), 2 on a usage error.

## Tests

```js
// test/helpers/core.js: a scratch herdr-core, seeded, with a real aimeros server on it
const { boot } = require('./helpers/core');
const t = await boot({ spaces: [{ name: '📦 Export', tabs: 2 }, { name: '⌨️ Review', tabs: 1 }] });
t.url                      // "http://127.0.0.1:<port>"
t.spaces                   // [{ id, name, folder, tabs: [{ id, terminal }] }]
t.hc                       // a lib/hc.js client on the scratch core
await t.api('/api/pane/open', { space: t.spaces[0].id, target: file })   // POST JSON → parsed reply; throws with .status on failure
await t.get('/api/state')
t.env                      // the env to give a child process (the CLI) so it reaches this server and this core
t.stateDir, t.folder       // aimeros's state dir; a temp folder that is each seeded space's folder
await t.stop()             // kills the server, stops the scratch core, removes the temp dirs
// A test that is killed (a timeout, Ctrl-C) gets the same done as it exits. A process the test spawns itself goes in guard(child).
```

```js
// test/e2e/harness.js: the same, plus a browser
const { open } = require('./harness');
const t = await open({ spaces: […], viewport: { width: 1440, height: 900 } });   // everything boot() returns, plus:
t.page                     // a playwright Page on `${t.url}/next/`, after body[data-ready] is set
```

- Unit and HTTP tests are `test/<feature>.test.js` and run under `npm test`. Browser tests are `test/e2e/<feature>.e2e.js` and run under `npm run e2e`.
- The phone viewport is `{ width: 390, height: 844 }` with `hasTouch: true`.
- `await pointerIn(page, locator)` (harness.js) before the first press in a plugin's view that has only just loaded. The view is a sandboxed frame in a process of its own, and until it has drawn Chrome gives a press to the page around it: the click succeeds and nothing in the view is pressed. It moves the pointer over the element until the frame's own document sees it.
- Each seeded tab runs `bash --norc --noprofile`, and the scratch core's `SHELL` is that same bash, so a tab the app opens with no program gets it too. No test shell reads the startup files of whoever owns the machine: a `.bashrc` can take a minute (pyenv's `rehash` waits 60 s for a lock that a killed shell left behind), and a prompt that late fails any test that waits for it or types into it. A test that needs a chat seeds it through `aimeros say`, which needs no agent.
- A shell has no agent status. `boot()` starts the server with `AIMEROS_TEST=1`, which adds `POST /api/test/status {terminal, status}`: the server reads that status for the terminal from then on, and answers after its next terminal list. The route does not exist without the variable.
- A shell has no transcript either. With `AIMEROS_TEST=1` the server reads `<t.stateDir>/test-transcripts.json`, `{<address>: {path, kind}}`, and gives that terminal the file as its transcript (`kind` is `"claude-code"`, `"codex"` or `"antigravity"`). A test writes the file and appends transcript lines to `path`. The terminal stays a shell in the state: only its chat has items.
- `await t.restart()` stops the server and starts it again on the same port, state folder and core, as a deploy does. Pages reconnect by themselves within a few seconds.
- A scratch core is `HC_SESSION=<unique>` plus `XDG_STATE_HOME`, `XDG_CONFIG_HOME` and `XDG_RUNTIME_DIR` under a temp dir, with every other `HC_*` variable removed from the env. It starts on first use. Keep the temp dir path short (`/tmp/am-XXXXXX`): the core's socket path has to fit in 108 bytes.

## Details: state, store and routes


**Store**

- An op is keyed `op`: `store.apply({ op: 'pane.open', space, pane, background })`. `space` is always a space id.
- `apply` throws `{status: 400}` on an op it does not know or one missing a field, and writes nothing.
- An op that changes nothing (a switch to the active pane, an unknown pane id, the same aim) appends no line and emits no `change`. `reduce` returns the same object then, so `next === state` tells you.
- `pane.open` with `background` leaves `active` as it was, `null` included. The first pane of a space opened in the background is not active.
- `pane.open` with an id that is already open changes nothing. A new pane starts with `frameable: null, reason: null`, and `by` defaults to `"user"`.
- `pane.patch` sets both `frameable` and `reason`. One left out of `patch` becomes `null`.
- The aim is folded in `reduce`: whitespace runs become one space, then trim, then 200 chars. Read the stored value back instead of echoing the request's.

**Routes**

- `ctx.spaceFor({space, terminal})` returns the space's object from the state (`id`, `name`, `folder`, `tabs`, `convs`, `panes`, `active`, …), not the id. It tries `space` first, then `terminal`, and throws the 404 when neither finds one.
- `ctx.act(kind, space, extra)`: `space` is the space id. `by` defaults to `"user"`, so an agent's change passes it: `ctx.act('pane.open', space.id, { by: body.terminal || 'user', pane: id, title })`.
- `ctx.terminals` is a function. `ctx.refresh()` returns a promise that settles once the list is re-read. The state push follows 80 ms later.
- A handler that returns a value gets it sent as 200 JSON. One that returns `undefined` must have answered on `res` itself.
- The guard and the body parser run only for a path a route file registered. Today's routes in `server.js` are not guarded.
- An exact path wins over a `/*` prefix, and a longer prefix over a shorter one.
- `body` is `{}` for anything but a POST. A body that is not JSON is a 400, one past 1 MiB a 413.
- `model.state()` returns the same object until something changes, and `rev` goes up only then. Treat it as read-only.

**Model**

- A tab's terminal belongs to the space that holds the tab, whatever its `herdr.space` label says. Every other terminal follows the label, then its ancestors. A label naming a space the doc no longer has counts as no space.
- A terminal that is in a space but is no tab's first terminal (a second block in a tab) comes after the tab trees in `convs`, at depth 0 with `tab: null`.
- `loose` is flat: a child of a loose terminal is listed at depth 0 too, with its `parent` set.
- `conv.state` is always `"live"` today. `server.js` lists terminals without `all`, so a finished terminal is not in the state, and a tab whose terminal finished keeps its `terminal` address with no conversation behind it until the reap closes it ("Details: herdr writes").
- `conv.agent` is `"claude-code"`, `"codex"`, `"antigravity"` or `null`. `conv.fg` is the foreground program's base name, or `null`.

**herdr**

- `mutate`'s edit may be async. It runs again on every retry, so it must be safe to run twice.
- `mutate` refuses a doc that was never written (`null`) with the same 409.
- `lib/herdr.js` does not start terminals. A route that needs one calls `ctx.hc.call('terminal.run', …)` as "herdr" above describes.
- `herdr.close()` ends its subscription line. Only tests call it.

**Test helpers**

- `boot()` and `core()` put the scratch env into the test process's own `process.env` and delete every other `HC_*`. Any `new Hc()` in that test file, `lib/herdr.js`'s included, lands on the scratch core. Call one of them before anything that starts `hc`.
- `core()` is the scratch core without a server: `{ hc, env, dir, stop }`. `closeHc(hc)` ends an `Hc` client for good, which a test process needs before it can exit.
- `boot()` resolves once `/api/state` shows every seeded space and terminal. Seeded tabs have `name: ""` and ids like the Herdr app's (`sp…`, `tb…`).
- `t.api` and `t.get` throw an `Error` whose message is the server's `error`, with `.status` and `.body`.
- `t.env` carries `AIMEROS_URL`, `AIMEROS_PORT` and `AIMEROS_STATE` for a child process. `t.log()` is the server's output so far.
- `boot({spaces})` takes `{name, tabs, argv}` with `tabs` a count and `argv` what each tab runs (bash when not given). A test that needs a program on the screen gives it as `argv` and does not type a command into the shell: a command typed while a program still runs is read by that program. One file should boot once, in `test.before`, and stop in `test.after`.

## Details: panes on the server


1. **`/pane/*` reads the raw `req.url`.** The server's URL parser folds `..` before a route sees the path, so the handler matches `/pane/<id>/(raw|f/<relpath>)` on the request line itself. `/pane/<id>/f/../../etc/passwd` is a 403. Three or more `..` fold past `/pane/` and never reach the route: they end as the server's plain 404 and still serve nothing. A symlink that leads out of the folder is a 403 too.
2. **What an act carries.** `pane.open` adds `{pane, title, existed, background}`, and is sent for a pane that was already open as well. `pane.switch`, `pane.close` and `pane.rename` add `{pane, title}`, with the new title on a rename. `pane.order` adds `{ids}`, the full order after the change.
3. **`frame-ancestors` is open only with a bare `*` source.** `https://*.example.com` is not frameable. With several policies, every one has to allow it. Any `x-frame-options` value refuses, and `reason` is the header in lower case: `x-frame-options: deny`, `content-security-policy: frame-ancestors 'none'`.
4. **A failed check is not retried.** The pane keeps `frameable: null` with the error in `reason` (`timeout`, `ENOTFOUND`, …). Opening the same URL again or restarting the server does not check again. Close it and open it to get a new check.

## Details: herdr writes


1. **A write turns `1.0` into `1`.** `herdr.mutate` reads the doc into JS and writes it back as JSON, which has one number type. After the first write the three `size: {weight: 1.0}` blocks in the live doc read `weight: 1`. The values are equal and nothing else moves, so compare `doc.get` results as parsed values, not as text. Every write through `lib/herdr.js` does this, whichever route asks.
2. **Names.** One line: whitespace runs become one space, then trim. At most 80 characters, counted as code points, and a longer one is a 400, not cut. A space's name must not be empty. A tab's name and a conversation's title may be: `""` (or no field) clears it, and the title falls back as "Titles" says.
3. **`tab/rename` and `conv/rename` on a tab's first terminal are the same write:** `tabs[].name`, then the `aimeros.title` label comes off that terminal, since the label outranks the name. Any other terminal gets the label, and a terminal hc does not know is a 404.
4. **`where` is rewritten only where it is wrong.** After `space/rename`, `tab/order` and `tab/close`, every terminal in every tab of that space (all blocks, not just the first) should read `<space name> / <position from 1>`. A terminal whose label already says so in the last terminal list is not touched. `tab/new` labels its own terminal at start and rewrites the rest only when the space's name or tab count changed between its read and its write. `space/order` changes no label.
5. **`space/new`'s folder** is trimmed, a leading `~` or `~/` becomes the home directory, and it must then be an absolute path to an existing directory (a symlink to one counts). Anything else is a 400 and starts nothing. It is stored without a trailing slash. The space goes last in `spaces`.
6. **A new tab's terminal starts before the doc write** and is killed when the write fails. `run` left out means `"shell"`. A program hc cannot start (no `claude` on the core's PATH, a folder that is gone) is a 409. A space with no folder starts it in the core's own.
7. **`tab/close` kills and does not remove.** Every terminal in the tab is killed, not just the first. They stay as finished terminals in `hc ls --all` until someone runs `hc rm`. The unknown-tab 404 is checked before anything dies. As in herdr, closing a space's last tab closes the space: it leaves the doc, a `space.drop` op forgets its panes and theme, and the reply says `space_closed: true`.
8. **A tab that ends on its own closes** (`lib/reap.js`, `deadTabs`, run from `ctx.tabs.reap` after every terminal refresh, so also at start for what ended while the server was down). An `exit` typed in it, an agent that quits or an `hc kill` from elsewhere closes the tab through `tab/close`'s own path: the same kills, `space.drop` when it was the last tab, and an act `tab.close` with `by: "exit"`. A tab is dead when it holds at least one terminal and every one is finished in `terminal.list {all: true}` or gone from it. Gone counts only for an address seen in an earlier list, or one missing for 60 s (a new tab can reach the doc before a list shows its terminal). Never closed: a tab with no terminal (only mods, such as a markdown viewer), a tab a schedule run opened (any `runs[].tab` in the store; the runner keeps a failed run's tab for its output and closes a passing one itself), a finished terminal labelled `aimeros.run`, a terminal on another machine (`machine/t7`). A list that fails or comes back empty closes nothing.
9. **Order.** `ids` that is not a list of strings is a 400. A list that is not exactly the current ids (one missing, one extra, one twice) is a 409 and changes nothing.
10. **What an act carries.** `space.rename` adds `{name}`. `space.new` and `tab.new` add `{tab, terminal}`. `tab.rename` adds `{tab, name}`, `tab.close` `{tab, space_closed}` (`by: "exit"` when its terminals ended on their own), `tab.order` nothing. `space.order` has `space: null`. `conv.rename` adds `{terminal, title}`, plus `{tab}` when it renamed a tab, its `space` is null for a loose terminal, and its `by` is always `"user"` because `terminal` in that body is the target. Everywhere else `by` is `body.terminal` or `"user"`.

## Details: the CLI


1. **`lib/cli.js` exports `parse`, `format` and `USAGE`.** `parse(argv, env, cwd)` returns `{verb, json, method, path, body?}`, or `{usage}`, or `{local: "help" | "skill" | "install", …}`. `verb` is `pane.open`, `pane.list`, `pane.switch`, `pane.close`, `space.aim`, `space.aim.set`, `space.aim.clear`, `space.show` or `say`. `format(verb, reply, req)` returns `{out: [stdout lines], note?}`. `bin/aimeros` only fetches, prints and exits.
2. **A named space is sent alone.** With `--space` or `$AIMEROS_SPACE` the body carries `space` and no `terminal`, so the server sees `by: "user"` on that call. Sending both would let `spaceFor` fall back to the terminal's own space when the name matches nothing, and a typo in `--space` would then write to the wrong space instead of failing.
3. **"Does not know panes yet"** is printed for a 404 whose body is `{"error": "not found"}` or is not JSON, which is the server's answer to a path with no route. A route's own 404 (`no pane "x" in this space`, `not in a space: pass --space`) is printed as it came, exit 1. A route the CLI calls must not answer a 404 with exactly `not found`.
4. **What each verb prints.** `pane open`: the id, also when the pane was already open. `pane switch`: `switched to <id>`. `pane close`: `closed <id>`. `pane list`: `<* or space> <id>  <kind>  <title>  <path or url>`, two spaces between fields. `space aim set`: the line as the server stored it. `space aim clear`: `aim cleared`. `space aim` reads `GET /api/space/show` and prints `aim`. `space show`: `space:`, `aim:`, `id:`, `folder:`, then `tabs:` with one line per conversation (`<terminal>  <agent or shell>  <status or ->  <title>`, indented two spaces per depth, and a tab with no live terminal as `<terminal or ->  -  finished  <name or id>`), then `panes:` with the `pane list` lines indented two spaces.
5. **An empty answer** prints nothing on stdout and a note on stderr (`no panes open`, `no aim set`), exit 0.
6. **`--json`** is taken by every `pane` and `space` verb and prints the response body as the server sent it.
7. **Flags.** They may sit anywhere, `--flag=value` works, `--` ends them, and one the grammar does not have is exit 2. `pane switch`, `pane close` and `space aim set` join their remaining words with a space, so an unquoted title works. `say` is parsed as before: only `--to` is a flag and every other word is text, dashes included. It falls back to `$HC_TERMINAL` as the terminal, and so do the space-scoped verbs.
8. **`aimeros` with no arguments, `--help`, `-h` and `help`** print the usage on stdout, exit 0. A server that is down is exit 1 with `aimeros: cannot reach <url>: ECONNREFUSED`.
9. **`skill install`** resolves `--dir` against the cwd, defaults to `$HOME/.claude/skills`, creates the folders, overwrites an older copy and prints the path it wrote. Then it asks the server for the notes of the enabled plugins (`GET /api/plugin/skills`) and writes each as `<dir>/aimeros-<id>/SKILL.md` (front matter `name`, `description`; a `.aimeros-plugin` file marks the folder as its own), printing each path; a folder it made for a plugin that is off now is removed. With no server to ask it says so on stderr, leaves those folders alone and still exits 0.

## Details: the page


- `/` serves `public/next/index.html`. `/next/` still does too, and asset URLs stay absolute under `/next/`.

**Page**

- Beyond the slots: `#lrow` is the left header row (`#hamb`, `#lhead`, `#mseg`, `#lhead-tools`), `#rstrip` the right strip row (`#panestrip`, `#rtools`), `#sidetools` an empty span in the sidebar head for a `+`. A slot with nothing in it takes no room (`:empty`), so fill yours with elements, not whitespace.
- `/xterm.css` is linked. `marked`, `DOMPurify`, `Terminal` and `FitAddon` are globals by the time `mount` runs.
- Phone: `body[data-m]` is `"chat"` or `"panes"`. `#left` and `#right` are `display: contents` there, and the column runs `#lrow`, the chip row (`#tabstrip` in chat, `#rstrip` in panes), then `#lbody` or `#addr` and `#view`. `shell.css` does the hiding. `#mseg-count` is the pane count on the switch, the element T10 pulses. `#lhead-tools` and `#rtools` are hidden.
- `shell.css` holds the shared pieces: tokens, `.ib`, `.grow`, `.aicon` (`claude`, `codex`, `agy`, `shell`), `.sd`, `.stl`, `.badge`, `.pulse`, `.sec`, `.msheet`, `.toast`, `.editing`, `.lift`, `.drag`. Its keyframes are prefixed `am-`. The tokens `--scrim` and `--shadow` stand in for the mockup's `rgba(0,0,0,…)`.

**AM**

- `window.AM` is set, for tests and the console.
- The hash is `#/s/<space>/<conv>/<mode>`, with `-` for no space: a terminal in "Other terminals" selects as `{space: null, conv}`.
- `AM.select({conv})` finds the space itself. Without `mode` it opens a shell in `"term"` and an agent in `"chat"`, and keeps the mode when the conversation is the one already selected. A conversation the state does not hold falls back to the space's last or first, so select a new terminal after the state that carries it.
- `select` is emitted only when the selection changed, and also when a state took the selected conversation away. `theme` is emitted when the effective key changes, and once more right after every `mount`. `AM.ui.theme()` returns the same payload at any time.
- `AM.send` remembers the last `{type: "watch"}` and says it again after a reconnect. `conn` is an extra event, `true` or `false`.
- `AM.ui.sheet(el, {clear})` appends `el` to `#overlays` over a scrim and shows it. `closeOverlays()` and `Esc` take back only what `sheet` put up: an element with class `dyn` is removed, any other gets `hidden`. `AM.ui.icon` has the mockup's set plus `image`, `hide`, `max`, `restore`. `AM.ui.logo()` is the mark.
- `AM.api` rejects with an `Error` carrying `.status` and `.body`, after the toast.

**Gestures**

- Rename: `data-rename="<kind>:<id>"` on the name (`aim` has no id), and `data-rn` on a row to make a double-click anywhere on it rename its one name. A kind nobody registered does nothing. `set(id, value)` is called only when the trimmed value changed, the empty string included, so a kind that cannot be empty rejects it. The new text stays on screen while the promise is out. Resolved: the toast "Saved <to>". Rejected: the engine emits `state` again and the old value is redrawn.
- Reorder: `data-reorder="<list>"` on the container, `data-rid` on its children, `data-nodrag` on anything inside that must not start a drag. `commit(ids)` gets the new order, with the same resolve and reject handling.
- **A feature that redraws its slot from the state checks `AM.ui.busy(slot)` first** and returns when it is true: a name is being typed or an item dragged in there, and a redraw would take the field away. The engine emits `state` when the gesture ends.
- `AM.ui.rename.start(el)` starts an edit from code ("Add an aim").
- The sidebar marks up: `.spblk[data-rid=<space>]` in `#tree[data-reorder="spaces"]`, `.sprow[data-space]` with `.at[data-rename="space:<id>"]`, `.crow[data-conv][data-depth]` with `.ct[data-rename="conv:<address>"]`. Each `.sprow` carries `.minis`: one read-only `.aicon.mini` per tab (`on` for the selected one, an `.sd` dot only when `working`, `blocked` or `error`, `data-unseen` for its ring; see "Unseen"). Under the current space, `.crow` rows list only families: a tab with children, and its descendants. A lone tab is picked in the tab strip. On the desk `#side-fold` toggles `body.sidefold`, a 60 px rail of space tiles, kept in `localStorage` under `aimeros.sidefold`.
- The target picker: `#addr [data-target]` toggles `body.picking`. A pick emits `AM.on('pane.ref', {pane, src, at, kind, text, line?, page?, id?, label?, url?})`, which the chat puts in `#atts` as `.att.ref` and sends as one `<pane-ref …>text</pane-ref>` line per ref. An html pane's page gets `<script src="/assets/pick-in.js">` from the server and answers `postMessage({aimeros:'pick', on})` with `{aimeros:'picked', ref}`. `liftFiles` lifts the lines back into `item.refs`.
- The target picker under a finger (`pointerType` touch or pen; a mouse is untouched): `aimerosPick.touch({root, hit, lock, bounds})` in `pick-in.js` is the one gesture for both homes. The aim is a dot (`[data-pickaim]`) 56px above the finger; the outline (`[data-pickbox]`) and a tag (`[data-picktag]`, "kind · text") are on what `hit(x, y)` finds there; letting go, or a tap, locks it (`[data-pickbox][data-locked]`) and calls `lock(ref)`; a new touch calls `lock(null)` and aims again. Nothing is sent from there: `panes.js` draws `.pickbar` in `#view` (kind, text, `[data-no]`, `[data-use]`), and Use runs the same `done(ref)` a click does. An html pane's page posts `{aimeros:'pick-lock', ref|null}` and takes `{aimeros:'pick-clear'}`. While it is on, the pane has `touch-action: none` and `touchstart`/`touchmove` are cancelled (no scroll, no bounce, no click after the tap); a finger held within 60px of the bottom edge, or an aim within 30px of the top, scrolls the nearest scroller 8px a frame. At the end of a page the dot comes down to the finger over the last 112px, so the last line can be reached. A finger takes the table row where the mouse takes the cell (`describe(el, root, finger)`); everything else is the mouse's targets. `.pickhint` shows on a touch-first device until the first touch. A frame, a plugin's view and a diagram keep their one-button veil. Tests: `test/e2e/pick-touch.e2e.js` (touches through CDP `Input.dispatchTouchEvent`; `PICK_SHOTS=<dir>` keeps screenshots).
- The target picker in a plugin's view: `/plugins/<id>/*.html` is served with `pick-in.js` added (`lib/pickin.js`, shared with `/pane/`), `AM.plugins.addr` has `[data-target]`, and `startPick` treats `iframe.plframe` as it does an html pane's frame. The page answers `pick` with `pick-on`; a view that says nothing within 700 ms (loaded before the server added the script) gets the one-button veil, whose reference carries the view's `A.setPane({link})` as `url`. What a page says of its own things is the reference (`named` in `pick-in.js`): `window.aimeros.refFor(el)` first, then the nearest `[data-aimeros-ref]` (JSON, or a label), else the block. Such a ref has `label` and `url` beside `kind` and `text`; `clean()` in `panes.js` keeps `url` only when it is `http(s)`; the chat sends them as attributes of `<pane-ref>` and `liftFiles` lifts them back; the chip shows the label. `src` is the pane's file, else its `plugin:` target. In a plugin's frame the links part of `pick-in.js` does not run (the bridge has it). Tests: `test/e2e/pick-plugin.e2e.js`.

**Tests**

- `open()` also returns `browser`, `context`, `errors` (page errors and `console.error` lines) and `newPage({viewport, hasTouch, path})` for a second window on the same server. `PHONE` is exported. A viewport under 900 px gets `hasTouch` and `isMobile` unless told otherwise.

## Details: layout


1. **The state.** `localStorage["aimeros.layout"]` is `{split, panes, max}`: `split` a number from 26 to 72 with at most two decimals, `panes` a boolean, `max` `null`, `"left"` or `"right"`. A stored value that is out of range or missing falls back to `46`, `true`, `null`. `--split` on `:root` is that number with `%`.
2. **`layout` carries a copy of the state** and is emitted on every change, on every pointer move of a divider drag included. It is not emitted at mount, and not when the window crosses 900 px. A feature that sizes itself to its box (the terminal) listens to `layout` or watches its own element, and debounces.
3. **Body classes.** `panes-off`, `max-left`, `max-right` are on `body` only at 900 px and up. `lay-drag` is on while the divider is dragged, and `layout.css` then lays `#view::after` over the pane as the cover, at `z-index: 20`. Keep `#view::after` free and anything inside `#view` under 20.
4. **A hidden half is `display: none`** on `#side`, `#left`, `#divider` or `#right`. Nothing is removed or moved. A half that comes back has a new size, and gets no `layout` event of its own beyond the one for the click.
5. **The buttons** are `#lay-hide` and `#lay-maxr` in `#rtools`, `#lay-panes` and `#lay-maxl` in `#lhead-tools`. `#lay-panes` reads "Panes (n)" for the current space and carries `hidden` while the panes show. A maximize button's `aria-label` is `Maximize` or `Restore`.
6. **Two clicks clear `max` as well.** Hide panes from a maximized right half lands on sidebar and left. "Panes (n)" from a maximized left half lands on the split. Otherwise restore clears `max` and leaves `panes` alone. `{panes: false, max: "right"}` cannot be stored.
7. **`Esc` restores** only when `max` is set, nothing in `#overlays` is laid out, and the focus is not in an `input`, `textarea`, `select`, `[contenteditable]` or `.editing`. So `Esc` in the live terminal goes to the terminal. A key pressed inside a pane's iframe never reaches the page.
8. **The pulse is the class `lay-pulse`.** It goes on for an `act` of kind `pane.open` or `pane.switch` whose `by` is not `"user"` and whose `space` is the selected one: on `#lay-panes` while the panes are hidden, on `#lay-maxl` (then the restore button) while the left half is maximized with the panes on, on `#mseg-count` on the phone in chat. It beats three times and stays lit. It comes off when the right half is back in sight, when the phone switches to panes, and when another space is selected. `.pulse` in `shell.css` is the three working dots and is not this.
9. **Under 900 px** the stored state is read and not applied, and it is not rewritten. The four buttons exist and are hidden with their slots by `shell.css`.

## Details: settings and themes


1. **The theme table has sixteen entries.** Keys: `aimeros`, `dracula`, `nord`, `tokyo-night`, `catppuccin-mocha`, `catppuccin-latte`, `rose-pine`, `gruvbox-dark`, `everforest-dark`, `one-dark`, `monokai`, `ayu-dark`, `github-dark`, `solarized-dark`, `solarized-light`, `github-light`. Every entry has `name`, `bg`, `bg2`, `s1`, `s2`, `s3`, `fg`, `fg2`, `fg3`, `acc`, `ink`, `ok`, `warn`, `bad` and `ansi`. `light: 1` is on the three light ones only. The server stores any string as a theme key, and a key the table lacks draws as `aimeros`.
2. **`ansi`** is 16 hex colours in xterm's order: black, red, green, yellow, blue, magenta, cyan, white, then the bright eight. It rides on the `theme` event and on `AM.ui.theme()` with the rest of the entry.
3. **`termTheme(entry)`**, exported by `/next/themes.js`, turns an entry or the `theme` payload into an xterm.js theme: `background` is `bg`, `foreground` is `fg`, `cursor` is `acc`, `selectionBackground` is `acc` at 35%, plus `black` … `brightWhite` from `ansi`. The terminal sets `term.options.theme = termTheme(payload)` on every `theme` event. T6 had not landed when this card closed, so no themed terminal was checked by eye.
4. **No aim.** Spaces carry no aim line: the route, the CLI verb and the op are gone, and an old `space.aim` line in `state.jsonl` is ignored.
5. **Settings** (`features/settings.js`, `css/settings.css`) is `#settings`, a full screen appended to `#overlays` on `settings.open` (not through `AM.ui.sheet`, so `closeOverlays()` leaves it alone). `AM.emit('settings.open', 'space')` opens it on the space's scope; `{section: "keyboard"}` opens it on that section; anything else on "All spaces". It pushes one history entry (`history.state.amSettings === 1`); on a phone (≤ 639 px) a section pushes a second (`amSettings: 2`). ×, `Esc` and the browser's back close it; × and `Esc` go back over the entries it pushed. A hash push while open drops it without touching history.
6. **Sections**: a left nav (`.snav [data-section]`: `appearance`, `voice`, `notify`, `sounds`, `keyboard`, `extension`) and a page (`.spage`). On a phone `#settings[data-view]` is `list` or `section`, with a back arrow `[data-back]`. Each section has a signature; a state push redraws a section only when its signature changed, so a half-typed field survives. Extension is global only and has two sources. The server's `settings.extension` (lib/extension-settings.js: `sites` on or off, `unlocked` domains; GET /api/settings → `extension`, the live `settings` message) draws the Sites switches (`#ext-sites input[data-site]`, PATCH /api/settings `{extension: {sites}}`) and the Unlocked sites list (`#ext-unlocked`, `[data-lock]`, the `#ext-add` form; POST /api/extension/unlock and /lock), with or without the extension in this browser. What the extension's content script answers to the page's `hello` draws the status: `{aimeros: "ext", type: "state"}` is Connected · version, with its shortcuts read-only (`#ext-keys`); `{type: "present"}` is "Installed · not connected" with **Connect this browser** (`#ext-connect`), which posts `{aimeros: "page", type: "connect"}` and leaves the rest to the extension's own tab (extension/README.md, "Connect this browser"); no answer is Not detected, with the download and the steps. When the server's extension settings change, the page posts `{type: "sync"}` so the extension reads them at once. `/?settings=<section>` opens Settings on that section (the extension's options page links to `?settings=extension`).
7. **Scope**: `.sscope [data-scope="global"|"space"]` ("All spaces" / the space's name), hidden with no space selected and for Keyboard and Extension (global only). In space scope the nav lists only the sections a space can override (Appearance, Voice, Notifications, Sounds), and each shows only its overridable rows: the theme; the read-aloud voice of each language with its speed, and the dictation language; the push switch; sounds on/silent, volume and per-event sounds. Servers, engine parameters and the device list are All-spaces only. In space scope every overridable row says "Inherits All spaces" or "This space · Use global" (`[data-unset=<key>]`), and a nav item carries `.odot` when the space overrides something there. Theme resets with `POST /api/space/theme {theme: null}`; a sound with a null field on `PATCH /api/space/sounds`; a voice leaf by clearing the override and setting the rest again (a null leaf means "auto" there).
8. **Rows**: `features/settings-kit.js` builds groups (`.sgroup`) of rows (`.srow`: `.sl` label and note, `.sc` control). Switches are `input.tog`; buttons are `.btn`, and only a section's main action is `.btn.pri`.
9. **The theme** is a dropdown (`.tbtn`, `.tlist [role=option].topt[data-theme]`, each with a `.sw` swatch in its own theme). Moving the pointer or the arrows paints `:root` with that theme at once; Enter or a click saves, `Esc` or a click elsewhere repaints the effective one. In space scope the first option is `data-theme=""`, "Same as global · <name>". The window keeps the preview until the state push brings the saved theme back.
10. **The text size** is this device's own: `localStorage["aimeros.textScale"]`, a number from 0.8 to 1.6 in steps of 0.05, absent at the default; the server never sees it, and it is the same in every space. It is `--ts` on `:root`: `index.html` sets it in the head, before the stylesheets paint anything, `core.js` owns it from there (`AM.ui.textScale`, `setTextScale`), and a `storage` event carries it to the browser's other tabs. Every size of text in the stylesheets is multiplied by it. The `textScale` event is for what CSS does not reach: the terminal (`fontSize` is 14, or 12.5 under 600 px, times the scale, to the half pixel, then fitted again) and plugin views (the bridge sets `--ts` on the view's `:root` and `A.textScale`). Pages in html and browser panes are someone else's and keep their size. In Settings it is the group "Text" under Appearance, in either scope: `#textsize` (a range, 80 to 160, step 5), `.tsval`, `[data-ts-reset]` ("Default", disabled at 100%) and the sample line `.tsample`; the window follows as the slider moves. The row is kept current in place, not redrawn, so the thumb is never taken from the finger.

## Details: tab strip and sidebar


1. **Markup.** `#tabstrip` holds `.htabs[data-reorder="tabs"]` and the `#tab-add` button. A handle is `.htab[data-rid=<tab id>]`, `.on` when active, `.dead` when greyed, with the title in `.tt[data-rename="tab:<tab id>"]`. The class is `htab` so the pane strip can keep the mockup's `.tab`. `#tabstrip` is `hidden` while no space is selected (a terminal from "Other terminals").
2. **Greyed** means no conversation in `space.convs` has the tab's `terminal`: a tab with no terminal block (`terminal: null`, a mod), and one whose terminal finished until the server closes it on its next terminal refresh ("Details: herdr writes", 8). It still renames and drags, and a click does nothing.
3. **Close** is on the active handle only, and not at all while the space has one tab, since the server refuses that. A greyed tab is never active, so the strip cannot close it. The neighbour is selected before the request goes out, the nearest tab with a live terminal to the right, else to the left. A refusal selects the old one back.
4. **What an edit starts from.** A tab: the title on the handle, so an unnamed tab starts from its fallback. A space: the whole name, its emoji included. A conversation: its title. A root row in the sidebar renames too, and the server writes it as the tab's name.
5. **While a save is out** the strip and the sidebar skip their redraws and keep what the gesture left on screen. Each redraws from the state when its request settles, whichever way.
6. **New tab and new space select after the state that carries them.** The route's reply can come before or after that state, so both are checked. A shell opens in `term`, Claude, Codex and Antigravity in `chat`.
7. **`popover(AM, el, anchor)`** is exported from `features/tabs.js`: `el` under `anchor` on the desk, a bottom sheet on the phone, put up with `AM.ui.sheet`, so `Esc` and the scrim close it. `tabs.css` has what goes inside: `.tpop`, `.tmenu`, `.tconfirm`, `.tform`, `.tfield`, `.tacts`, `.tbtn` (`.primary`, `.danger`).
8. **New space** is `#space-add` in `#sidetools`. A refusal (a folder that is not a directory) is toasted and the sheet stays for another try.
9. **Tests.** Two clicks on one space row, conversation row or handle within 400 ms are a double-click, and now that every kind is registered that starts a rename. `shell.e2e.js` got `pick(i)`, which opens a space only when it is not open already. The engine swallows clicks for 150 ms after a drag, so a test waits that long before its next click.

## Unseen

A conversation that finished, or turned blocked or error, while no visible page had it open is unseen until one opens it. The marks are the server's, so every device shows the same ones.

- **Server** (`lib/unseen.js`, pure; `server.js` feeds it every terminal list). A mark is `done` (`working` or `blocked` → `done`/`idle`), `blocked` or `error`: the last of these that happened unwatched. **Watched** means a page whose last presence message said `visible` with that `conv` (`lib/presence.js`, fresh for 75 s), in chat or terminal mode. Nothing is marked on first sight of a terminal. A new turn clears nothing: the mark stays through `working` and is rewritten when that turn ends unwatched. A presence message with `visible` and a `conv` clears that conversation's mark, so selecting it, or bringing its window back in front, is what "opened" means. A terminal that is gone or finished loses its mark.
- **Kept** in `<AIMEROS_STATE>/unseen.json` as `{status, marks}`, both by address. The statuses are there so a turn that ends while the server restarts is still marked.
- **Workers** (`lib/worker.js`, pure: `workers(terminals)` → a Set of addresses). A conversation is a worker while its `parent` is a live terminal: in `terminal.list` and not `finished`. That is what an agent starts with `hc run`, and hc tells that agent when it ends or blocks, so the user is not told: no unseen mark, no sound, no notice, no automatic push (docs/notifications.md, "Workers"). When the parent finishes or leaves the list the worker is an orphan, a conversation like any other from its next change of status on. The rule lives in that one file: `lib/unseen.js` and `lib/autopush.js` ask it for every terminal list, and `lib/model.js` puts the answer in the state as `convs[].worker` (and `loose[].worker`) for the page. A worker's status is still followed and its dot still drawn everywhere; a `say` to it still counts, chimes and shows its notice, since an agent sent it on purpose.
- **State.** `convs[].unseen` (and `loose[].unseen`) is the mark; it is null on a worker, whatever its depth in the tree. `lib/unseen.js` marks no worker, and drops a mark it finds on one.
- **Client.** `data-unseen="done|blocked|error"` on the `.aicon` draws a ring in `--ok`, `--warn` or `--bad`: on the sidebar's mini icon and conversation row (`sidebar.js`) and on the tab's icon (`tabs.js`). A space with unseen conversations gets `.stile .un[data-unseen]`, a dot at the tile's top corner in the colour of the most urgent (error, then blocked, then done), and, when it is not the selected space, `.stl.new` reading "N new" in place of its status pill.
- **Notices** (`features/notices.js`, styles in `shell.css`). Every sound `AM.sounds.play` plays also calls `AM.notices.show`, unless `sounds.toast` is false, so a notice follows the sounds' rules exactly: the space's switch, `none`, the conversation being watched, one per event type every 4 s. `#notices` holds `.notice[data-event][data-conv]` cards, at most 4, each in its space's theme: the agent icon with a status dot, `space › conversation` (`.n1`), and what happened (`.n2`): `finished`, then `finished · <start of the reply>` once `GET /api/reply?t=<address>` (`{text}`, 160 chars, from the transcript) answers; `blocked`; `error`; the text of a `say`; `schedule failed` with the run's summary (`schedule ran` only for a schedule whose `notify` is `always`; a run tab's own turn ending plays nothing). It leaves after 6 s (not while the mouse is on it), `.nx` dismisses it, a click opens the conversation (a schedule whose run tab is closed opens Schedules), and selecting a conversation removes its notices. Bottom right on the desk; on the phone just above the composer (`bottom` follows its top edge through the keyboard and a growing draft), so the header and tabs stay free.

## Blocked card

While the conversation on screen is `blocked`, a card takes the composer's place, says why, and answers with a tap. hc gives only the status (and for Claude and Antigravity a `kind` and `msg`); the reason and the ways out are aimeros's. It never answers on its own: keys go only from a tap or a key the user pressed (1–9, Enter: "Keyboard shortcuts"), and only after the screen was read again.

- **Two layers** (`lib/blocked.js`, pure, fixture-tested in `test/blocked.test.js`). 1. The screen, any harness (`parseMenu`): the numbered menu nearest the bottom (`❯ 1. …`, `› 1. …`, `> 1. …`), or an unnumbered one (a highlighted `❯`, `›` or `>` row and its siblings at the same column, with an "enter to …" hint); its prompt lines, the highlighted row, descriptions under rows. A numbered list in the scrollback is not a menu: it must be the last thing on screen but six lines of hints, with a highlighted row or a pick hint. The buttons always come from here. 2. The transcript, only for the title and the body (`pendingOf`): Claude's last main-thread `tool_use` with no `tool_result` (Bash → the command and cwd; Edit/Write → the file and the change; AskUserQuestion → the question, descriptions, the recommended one; ExitPlanMode → the plan, collapsed), Codex's last call with no output (an `exec_command` with its justification, an `apply_patch` with its files), Antigravity's calls of the last reply that have no step yet (`run_command` → `args.CommandLine`; `ask_question` → the question; with several calls in one reply agy may ask about any of them first, so the one the screen shows is taken). A pending call is used only when the dialog shows it (the lines from the last full rule above the menu); otherwise, or when a reader throws, the card is the screen's own. Also from the screen alone: the usage limit menu ("Hit the Fable limit", the reset time) and a folder's trust question (Claude's, Codex's, and Antigravity's "Do you trust the contents of this project?"). Nothing readable: "Waiting for you", the screen's last 12 lines and Open terminal.
- **Card**: `{t, kind: "blocked"|"question", title, body, where, cmd, note, details: {label, text}, options: [{id, n, label, sub, free, primary, tag}], screen}`. `id` is `"<n>. <label>"`, the label without a key hint such as `(y)` or `(esc)`. `primary` is the recommended option, else the highlighted row (what Enter picks).
- **Free text.** A row takes words when it reads like "No, and tell Claude what to do…" (or "tell Antigravity CLI what…"), "Type something", "Tell Claude what to change", "Other", "Write-in...", or is a "No" with "tab to amend" (Claude) or "tab Amend" (Antigravity, on "No, cancel") in the hints. How the words go in (`freeMode`): `amend` (a permission: move there, `tab`, see the field open, paste and Enter), `after` (Codex "No, and tell Codex…": pick it, wait until it is no longer blocked, then send the words as the next message), `open` (Antigravity's "Write-in...": move there, Enter, see the hint turn to "enter Submit", paste and Enter), `inline` (the highlighted row is the field: paste and Enter; also a Write-in whose field is already open).
- **Keys.** Measured on Claude Code 2.1, Codex 0.179 and Antigravity CLI 1.6.3: all take arrows and Enter on every menu here, so a pick is: `up`/`down` from the highlighted row to the option, read the screen until the highlight is there (2.5 s), then `enter`. Digits are not used: on Claude's AskUserQuestion a digit only moves.
- **Routes** (`lib/routes/blocked.js`). `GET /api/blocked?t=` → `{t, card}`, `card` null when not blocked. `POST /api/blocked/answer {t, option, text?}` → `{ok}`; 409 `{error, reason}` when the terminal is no longer blocked (`gone`), the option is not on the screen now or the highlight did not land (`stale`), or another answer to it is under way (`busy`); 400 when a free-text option comes without words. `ctx.blocked = {card(t), answer(body)}`. With `AIMEROS_TEST` the statuses of `POST /api/test/status` count here too.
- **Live.** `server.js` pushes `{type: "blocked", t, card}` to the sockets watching that chat: read again at most every 1.2 s while the terminal is blocked, sent when it changed, and `card: null` once when it is not.
- **Client** (`features/blocked.js`, `css/blocked.css`). `#blocked` sits after `#dock` in `#chat`; `#chat.blk` hides the dock. Shown in chat mode while the selected conversation's status is `blocked`; it asks `GET /api/blocked` once per blocked spell, then follows the pushes. Buttons for options (short ones side by side), a field with a send button for each free-text option, a "terminal" button that switches to terminal mode. A 409 toasts and reads the card again. When the status leaves `blocked` after a tap here, "✓ Answered" toasts and the composer is back. Workers get the card too; nothing about it notifies.
- **Not covered.** Codex's own folder trust question comes before Codex reports any status, so hc does not call it blocked and no card shows. Multi-select questions get their rows as buttons, one pick each. Antigravity: its file edit prompt, plan approval and usage-limit screen were not seen, so they get the screen's own card; Esc in its amend field cancels the whole turn, which the card never sends.
- **Tests.** `test/blocked.test.js`: the fixtures in `test/fixtures/blocked/` (screens captured from Claude Code, Codex and Antigravity CLI, content made up) and, on a scratch core, the routes against `fake-tui.js` and `fake-agy.js` (agy's permission, question and trust menus, run under the name `agy`), stand-in menus that print what they got; it is the tab's own program (`argv`), and ctrl+r puts its first question back. `test/e2e/blocked.e2e.js`: on a phone; the stale card is made by holding the `blocked` pushes back with `context.routeWebSocket` (the page's socket calls core.js's own `emit`, so replacing `AM.emit` holds nothing). `test/e2e/blocked-live.e2e.js` runs real Claude Code (Haiku) and Codex, only with `AIMEROS_LIVE_AGENTS=1`.

## Keyboard shortcuts

One registry for every shortcut of the page. The bindings are this device's own; Settings → Keyboard changes them, "?" lists them.

- **The table** (`public/next/keymap.js`, pure: it imports nothing, so `test/keymap.test.js` loads it as it is). `ACTIONS`: `{id, group, label, note?, mac, other, hold?, keys?, shown?, trusted?}`. `mac` is the default on a Mac and an iPad (`platformOf(navigator)`), `other` on Windows and Linux, where Alt is used because Ctrl+K, Ctrl+B and the like are the shell's.

| id | Mac / iPad | Windows / Linux | |
|---|---|---|---|
| `voice.ptt` | hold Right ⌥ | hold Ctrl+Space | the one `hold` action |
| `voice.read`, `voice.auto` | ⌘⌥R, ⌘⌥A | Alt+R, Alt+A | read the last reply aloud; auto-read on/off |
| `nav.switcher` | ⌘K | Alt+K | |
| `nav.prev`, `nav.next` | ⌘⌥[ ⌘⌥] | Alt+[ Alt+] | the tab to the left, to the right |
| `space.prev`, `space.next` | ⌘⌥↑ ⌘⌥↓ | Alt+↑ Alt+↓ | |
| `nav.needs` | ⌘J | Alt+J | blocked first, then unseen |
| `conv.new` | ⌘⌥N | Alt+N | opens the "+" menu of the tab strip, focus on its first row |
| `chat.focus` | / | / | |
| `chat.interrupt` | Esc | Esc | |
| `blocked.pick`, `blocked.primary` | 1–9, Enter | 1–9, Enter | `trusted` |
| `view.toggle`, `view.sidebar` | ⌘⌥T, ⌘\ | Alt+T, Alt+\ | |
| `editor.save` | ⌘S | Ctrl+S | |
| `help.keys` | ? | ? | |

- **A binding is a string.** `"Alt+KeyK"`: modifiers in the order Ctrl, Alt, Shift, Meta, then `e.code`, the physical key, and the modifiers must be exactly those. `"AltRight"`: one modifier key on its own, for a hold. `"key:/"`: the character `e.key`, for `/`, `?`, the digits and Enter, which sit on different keys from one layout to the next (on ABNT2 "/" is its own key or AltGr+Q); Shift and AltGr are then part of typing it, Ctrl, Alt and ⌘ never match. `null` is off.
- **Layouts.** The `[`, `]` and `\` defaults are US positions; where the browser has `navigator.keyboard.getLayoutMap()` (Chrome), `localize()` moves them to the key that types that character here, and `label()` shows the key's own character. AltGr is never a modifier of a shortcut (`getModifierState('AltGraph')`), and a Right Alt that reports `AltGraph` never arms a hold: it types / ? ° on ABNT2.
- **The runtime** (`public/next/keys.js`, `AM.keys`). Listens on `window` in the capture phase, so it sees a key before xterm's textarea or any field does. A match that is taken gets `preventDefault` and `stopImmediatePropagation`: nothing reaches the shell. Everything else goes on untouched, which is how Ctrl+K, Alt+B or an action that is off still reach the terminal. In order: a capture under way (Settings) → nothing while `#settings` is open or an IME composes → hold machines → the actions in table order. A handler is `run(e)`, or `{run, when, there}`, or `{start, stop, when, there}` for a hold. `there()` false: the device has no such feature (push-to-talk without a dictation server), the action is left out of "?" and its keys go on. `when()` false: not now (no card on screen). `run` returning `false`: "not mine this time", and the key goes on to the next action and to the page; this is how Esc still closes a sheet.
- **Keys that type** (`plain(binding)`: no Ctrl, Alt or ⌘, not Esc or an F-key) act only when focus is in no text field (`input`, `textarea`, `select`, contenteditable, a rename, xterm) and nothing is open in `#overlays`; Enter and Space also leave a focused button alone. `trusted` actions want `e.isTrusted`: a key event a script made answers no blocked card.
- **Hold** (`holder(binding, {start, stop, delay})`, pure, its clock injectable). A combination starts on its keydown; repeats are swallowed and start nothing; it ends on the keyup of the key or of one of its modifiers. One modifier alone arms on keydown and starts 250 ms later if no other key came, so Option+E still types an accent and ⌘⌥T still toggles; a tap is nothing. `window` blur and a hidden page end a take and disarm one.
- **Push-to-talk** (`features/chat.js`). The mic of what is on screen: the composer's in chat, the input line's in the terminal (the line opens if it was closed). `mic.begin()` on start, `mic.stop()` on release (`finish('edit')`: the words land at the cursor, nothing is sent; released while the microphone is still opening, the take is dropped). A take the mic button started is left to the button.
- **Esc** (`chat.interrupt`), one thing per press: a take being recorded is discarded; else, in chat with nothing open and focus in no other field, a reply being read aloud stops; else, if the conversation is `working`, `POST /api/interrupt` (`lib/routes/interrupt.js`: `terminal.keys ["esc"]`, refused with 409 unless the status is `working`, so an idle prompt is never cleared and a blocked menu never cancelled). At most one interrupt per terminal every 1.5 s. In the terminal Esc is the program's.
- **Blocked card** (`features/blocked.js`). A digit picks the option with that number, or puts the cursor in its field when it takes words; Enter picks the `primary` one. Only while the card is shown, with focus outside a field, 400 ms after the card last changed, and through the same `POST /api/blocked/answer`, which reads the screen again.
- **Going places** (`features/keys.js`, `css/keys.css`). Tabs: the space's tabs that have a live terminal, in strip order, from the tab the conversation sits under; wraps. Spaces: `state.spaces` order; wraps. A conversation reached by a key opens as it does by a click (its own default mode), and focus leaves a button but stays in a field. `needing(state, current)`: blocked conversations, then unseen ones, workers never, starting after the current one. The switcher is `#switcher` (a `.dyn` sheet): `search(items, q)` wants every word, folds case and accents, and ranks a name that starts with the text first; ↑ ↓ Enter Esc, or a click. `#keyhelp` is the "?" list: the actions that are on and `there`, with their keys.
- **Settings → Keyboard** (`features/keys-settings.js`). A row per action (`[data-action]`): its keys, Change (`AM.keys.capture`: the next key press is the binding; for a hold, a modifier pressed and released alone counts; Esc cancels without closing Settings), Reset, Disable; the card's 1–9 can only be turned off. Warnings (`conflicts()`): `[data-warn="same"]` when two actions share a key press (`"Digit1"` and `"key:1"` are the same press), `[data-warn="browser"]` for what the browser keeps: Ctrl or ⌘ with W, T, N, Q, L, with or without Shift, and Ctrl/⌘+Tab.
- **Stored** in `localStorage["aimeros.keys"]`: `{<id>: "<binding>" | null}`, only what differs from the default. Another window of the same browser follows through the `storage` event.
- **Terminal input while connecting.** Keys typed while the pty socket is still opening (right after a shortcut brought the terminal up) are kept, at most 256, and sent in order when it opens.
- **Not covered.** A key pressed with focus inside a pane's iframe (a page in the browser pane, a diagram) never reaches this window. The browser's own shortcuts cannot be taken back; Settings only warns. Other layouts than US and ABNT2 were not looked at key by key. The Mac column was run in Chrome on Linux with the platform faked, not on a Mac.
- **Tests.** `test/keymap.test.js`: defaults, matching, AltGr, labels and layouts, conflicts, the hold machine with its own clock, `step`, `needing`, `search`. `test/e2e/keys.e2e.js`: every shortcut from inside the terminal and the composer, what still reaches a program (`test/fixtures/keys/echo-keys.js` prints the bytes it gets), the card's keys against `fake-tui.js`, Esc, push-to-talk with a stand-in microphone and transcriber, the Settings section, the Mac defaults with `navigator.platform` faked, a phone.

## Antigravity CLI

Google's Antigravity CLI (`agy`) is a third agent, on the same pattern as Claude Code and Codex: a TUI in an hc terminal. It reports its status itself (OSC 7501, `status.app: "antigravity"`), so the dot, the unseen marks, the sounds and the notices need nothing from here. Measured on agy 1.6.3.

- **Kind.** `agentKind` (`lib/transcript.js`) is `"antigravity"` when `status.app` says so, or when the foreground is `agy` (what hc knows before agy's first report). The state's `conv.agent` carries it; the client draws the `agy` icon in `--agy` and calls it "Antigravity" (`features/chat.js`, `tabs.js`, `sidebar.js`, `notices.js`, and the extension's picker).
- **New tab.** `POST /api/tab/new {run: "agy"}` runs `agy` (`RUN` in `lib/routes/herdr.js`); the tab menu has an Antigravity row.
- **Title.** agy sets the window title to `Antigravity CLI · <conversation>`, with `⚑ 1 needs you · ` before it while it waits. `windowTitle(t)` gives the conversation's name alone: `status.title` when agy reports one (it does on every state), else the window title with that prefix dropped, `""` when nothing is left. The state's title and the terminal list's `title` both go through it. Terminals of any other kind keep their title as it is.
- **Where the chat is.** `~/.gemini/antigravity-cli/brain/<conversation id>/.system_generated/logs/transcript_full.jsonl`, one step per line, appended as each step becomes final. `resolve()` finds the id through `presence/<id>.lock`, which the agy process holds open for the conversation it is in (a new lock after `/clear`): `openFiles(pids)`, as for Codex, and exact. An agy that has had no message yet, or is still asking to trust the folder, holds no lock: it has no transcript, and the folder's last conversation is not taken for it. Only when the processes cannot be read does it guess: the newest line of `history.jsonl` (`{display, timestamp, workspace, conversationId}`) whose `workspace` is the terminal's folder, `exact: false`. A conversation whose log is not on disk yet is no transcript.
- **None of that is documented**, so every reader fails to "no chat": `resolveAgy` catches and returns `path: null`, the reader skips a line it cannot use, and `chatFor` (`server.js`) treats a file that went away as no transcript.
- **The reader** (`Transcript.agy`, `kind: "antigravity"`). `USER_INPUT`: the text inside `<USER_REQUEST>`, without the blocks agy adds after it (`<ADDITIONAL_METADATA>`, `<USER_SETTINGS_CHANGE>`; `stripAgyInjected`), then the `<hc from>` wrapper and attachments as for the others. `PLANNER_RESPONSE`: `thinking`, `content` (the reply) and `tool_calls[] {name, args}`. A call has no id: each `GENERIC` step after the reply is the result of the next call in order (seen with two calls in one reply: the steps come in call order even when the second finished first); the next reply or user message drops calls still waiting. A step's two timing lines and a command's "exited with code" preamble are dropped; `status` `ERROR` or `CANCELED` marks the row failed, with `error` as its text. `run_command`, `read_file`, `write_file`, `edit_file` are drawn as Bash, Read, Write and Edit. `ERROR_MESSAGE` (an API error between retries) is an event of kind `error`. Item ids are `s<step_index>`, `:t` for the thinking and `:c<i>` for a call.
- **Model, effort, tokens.** A reply's `model` carries the effort as a suffix (`gemini-4-hydrogen-low`): `agyModel` splits it into `meta.model` and `meta.effort`, and a change between replies is an `info` event. `meta.tokens` is the last reply's `input_tokens + cache_read_tokens + output_tokens`. `chatMeta` names the model as agy does ("Gemini Hydrogen"); before the first reply it reads `--model` from the launch args, else `model` in `~/.gemini/antigravity-cli/settings.json` (a label, "Gemini Hydrogen (Low)"). The window is not in the transcript: a table of the two measured (`AGY_WINDOWS`), no ring for a model outside it.
- **Model and effort** (`lib/models.js`). The sheet's list is agy's own: `loadAgy()` runs `agy models` (a network call of agy's, 1 to 7 s; asked at most every ten minutes, again after a minute when it failed) and `parseAgyModels` folds its `id<TAB>label` lines into one model per family with its efforts (`gemini-4-hydrogen` with `low, medium, high, xhigh`; `def` is the effort agy lists first, which a bare id gets). Until agy has answered, or when it cannot be run, `list("antigravity")` is the list agy 1.6.3 gave. `GET /api/models` waits for `loadAgy()` and returns `current` from `agyCurrent` (so it is known before the first reply too).
- **Switching** (`switchAgy`). Typed into the TUI, as for Claude: a model goes as `/model <id>-<effort>` (agy's ids carry the effort; "Model set to Gemini Hydrogen (Low)"), an effort alone as `/effort <level>` ("Effort set to low"); each waits for one more confirmation than the screen had, and "Invalid …" on the screen is the error. agy also saves the choice as its default for new sessions (`model` in `~/.gemini/antigravity-cli/settings.json`): `restoreAgyDefault` puts that one key back and leaves the rest of the file (a folder trusted meanwhile) alone. agy writes nothing to the transcript for a switch, so `server.js` sets `meta.switched` on the open transcript and the chip follows at once; the next reply clears it and, when its model differs from the last reply's, adds the "Model changed" notice. A server restart before that reply shows the old chip until it.
- **Env.** `AIMEROS_AGY_HOME` stands for `~/.gemini/antigravity-cli` and `AIMEROS_AGY` for the `agy` that is asked for the list. `boot()` sets both, so no test reads the user's settings or runs the real agy.
- **Blocked card.** See "Blocked card": agy's menus are marked with `>`, its trust question, "tab Amend" and "Write-in..." are read, and `agyPending` gives the title and body for a command and a question.
- **Not done.** Spend and usage limits do not count agy (`chatFor` does not note its transcripts in the ledger). A `/model` or `/effort` typed in the terminal itself is not in the transcript, so the chip and the sheet's "current" show the last reply's until the next reply. Sub-agent conversations and compaction were not seen.
- **Tests.** `test/fixtures/agy/chat.jsonl` (the shape of real transcripts, content made up) through `test/transcript.test.js`; `test/transcript-proc.test.js` for the lock, the history guess and a home with nothing in it; `test/model.test.js` and `test/transcript.test.js` for the kind and the title; `test/herdr-routes.test.js` and `test/e2e/agy.e2e.js` start a tab with a stand-in `agy` put first on the scratch core's PATH, so no real agent runs; the e2e's stand-in is `fake-agy.js`, and it covers the tab, the chat, the blocked card and the model sheet in the page. `test/agy-models.test.js`: the list, the default put back, and the switch routes against the stand-in's idle prompt (ctrl+t), which answers `/model` and `/effort` as agy does.

## Codex: which thread a terminal is in

`resolve()` (`lib/transcript.js`) maps a Codex terminal to its rollout, `~/.codex/sessions/YYYY/MM/DD/rollout-…-<thread id>.jsonl`. Measured on Codex 0.179 and 0.180.

- **A TUI that holds its rollout** (older Codex, `--no-daemon`): the main rollout among the ones its process tree holds open (`pickCodexRollout`: sub-sessions out, such as the auto-review "guardian"). Exact. With none open and no daemon, it has had no message yet: no transcript, never the folder's newest.
- **The daemon.** Newer TUIs hold no rollout. One `codex app-server` process (`codexDaemonPids`) runs every conversation and holds every rollout, so the files say nothing about which TUI is in which thread, and two TUIs in one folder used to get the same chat (the folder's newest). `codexDaemonThread` decides from what each TUI gives away itself.
- **The title.** Codex's default terminal title is `<thread name> | <project>`, with a spinner or `[ ! ] Action Required | ` before it, and it follows `/new`, `/resume` and `/fork` at once. Names are in `~/.codex/state_<n>.sqlite`, table `threads` (`id, rollout_path, cwd, name, created_at_ms, source, archived`), read with `node:sqlite`, read-only. `codexTitleThreads` takes the folder's threads whose name is a whole part of the title; a name cut short (`… ...`) matches the threads that start so; the longest match wins. One thread: that is it, exact.
- **The stream.** Codex logs every delta of a reply the TUI shows, as `push_delta: "<text>"`, under the TUI's own pid: 0.180 in `~/.codex/log/tui/<uuid>.1.log`, which the TUI holds open; 0.179 in `~/.codex/logs_<n>.sqlite`, rows with `process_uuid = "pid:<pid>:<uuid>"` and `target` `codex_tui::markdown_stream`. `codexStream` reads the last runs of deltas; `codexStreamThread` finds the one thread whose rollout has that text in an assistant message written within 20 s of it. A run that is in no rollout yet, or in two, says nothing and the run before it is asked. This is what tells apart two threads with one name. Alone (no title match), it is exact too.
- **A title that names no thread**, when titles are Codex's own (no `terminal_title` in `config.toml` or the launch args): the thread has no name yet. So what was streamed before belongs to another thread, and the TUI gets a thread with no name made after it started, or no transcript (after `/new`, until the first message makes the rollout; the name comes a second or two later).
- **Guesses** (`exact: false`, `how` starts with `guess:`). Several threads with the title's name and a stream that settles nothing: after `/fork` the fork has the same name and the same history, so a same-named thread made after the TUI's last reply is taken until the fork's first reply streams. No name at all (no state database, or titles the user set up): a thread made after this TUI started (`procStartMs`), first one made before the folder's next TUI started. In both, never a thread another TUI of the folder streamed its last reply from (`codexPeers`: processes named `codex` with the same cwd, from `/proc`), and never the first thread made after a later TUI started while that TUI has streamed nothing. Two TUIs get the same thread only when both titles name it (both resumed it).
- **What was tried and dropped.** The daemon's log (`logs_<n>.sqlite`) names the connection of every `thread/start` and `thread/resume` (`app_server.connection_id=30` next to the thread id), but it keeps 1000 rows per thread and 1000 without one, a few minutes, and nothing ties a connection to a TUI's pid. The unix socket pair (`ss -xp`) ties a TUI to a daemon socket, not to a connection id or a thread. Start time ↔ `created_at` alone breaks on `/new`, `/resume` and `/fork`. A `thread-id` item exists for `tui.terminal_title`: with it in the title the mapping would need nothing else, but it is the user's config.
- **Cost.** `chatFor` asks on every 700 ms poll of an open chat. The daemon is found by reading `/proc/*/cmdline` on Linux (`pgrep` took 45 ms here), a rollout's `session_meta` line is read once per file, and a rollout's replies are read again only when the file changed. About 20 to 30 ms a call on this author's machine, less than the `pgrep` alone before.
- **None of this is documented by Codex.** A database, log or rollout that is missing, locked or of another shape gives less to go on, never a throw; `resolve()` catches whatever is left and falls back to "no rollout open yet".
- **Tests.** `test/codex-daemon.test.js`, on a scratch HOME with made-up threads: stand-in processes (one with `codex app-server` in its command line that holds the rollouts, TUIs run as `codex` that hold a log), and state and logs databases written with `node:sqlite`. It covers a TUI that holds its rollout, one with no first message, several sessions in a folder, two threads with one name (log file and database rows), `/new`, `/resume`, `/fork`, a custom title, time alone with two TUIs, and broken files. `test/transcript-proc.test.js` keeps the no-daemon cases.

## Details: panes in the browser


1. **Markup.** A handle is `.ptab[data-pane=<id>]` (the herdr strip's is `.htab`), inside `#panestrip .ptabs[data-reorder="panes"]`, with `.on` on the active one, `.tt[data-rename="pane:<id>"]` for the title and `[data-close]`. The `+` is `#panestrip [data-add]`. A pane's node is `#view .pane[data-pane=<id>]`, with `.on` when shown and one shape class: `md`, `html`, `image`, `text`, `frame` (a URL in an iframe) or `card` (the fallback). `#view .pempty` is the "nothing here" note. The picker is `#adder`, put up with `AM.ui.sheet`.
2. **`AM.emit('panes.add')` opens the picker,** for a feature that wants to offer it from its own slot. It does nothing when no space is selected.
3. **A click is drawn before the server answers.** Switch and close keep a local copy of the space's panes that holds for the current `rev` only: the next state drops it, and so does a refusal. Nothing else is kept: `AM.state` is never edited.
4. **A handle keeps its width and the strip scrolls.** Squeezed handles lost their titles first. The active one is scrolled into view when it changes.
5. **The toast is for the selected space only.** An agent's `pane.open` in another space is not announced. An open of a pane that was already there says "switched to", and says nothing when it was also `background`. The name is the conversation's title from the state, or the address when the state has no such terminal.
6. **A URL pane starts as an iframe while `frameable` is null** and becomes the card when the check says false, so a site that refuses shows the browser's own refusal for a moment first. The card shows the server's `reason` under the line "<host> blocks embedding".
7. **Favicons come from the site itself** (`<origin>/favicon.ico`), not from a favicon service, so no third party learns which pages are open. One that fails becomes the globe in the strip and the host's first letter on the card, and is not asked for again in that window.
8. **"Open in browser"** is the URL for a URL pane, `/pane/<id>/f/<file name>` for an html pane (so the files beside it resolve in the new tab), and `/pane/<id>/raw` for the rest.
9. **Markdown** is rendered by the pane's own `marked.Marked` and `DOMPurify(window)` instances, so whatever the chat sets on the globals does not reach a pane. Relative links and pictures in the file are rewritten to `/pane/<id>/f/<relpath>`, and every link opens in a new tab.
10. **`--page` is white,** set on `#view`: the canvas behind an iframe whose page sets no background. It is the one colour in `panes.css` that is not a theme token, on purpose.
11. **The picker's URL field** adds `https://` when there is no scheme and sends `new URL(…).href`, so `github.com` and `https://github.com/` are the same pane. It calls `AM.phone('panes')` only on the phone and only after the open succeeded.
12. **Tests.** A refused frame and a pane page's refused request are logged by the browser as console errors. `panes.e2e.js` filters those out of `t.errors` and asserts the rest is empty.
13. **Under the divider's cover.** No pane node sets a `z-index`, so `#view::after` covers them all during a divider drag. A hidden right half is `display: none`, which keeps every pane's page as it was.

## Details: chat and terminal


**Files and DOM**

- `features/chat.js` is the first UI's `app.js` moved onto `AM`, in one `mount`. `features/chat/dom.js` holds the markup and the icon sprite, lifted from the first `index.html` with its ids.
- `#lhead` holds `#hicon`, `#htitle` (`#ttl`, then `#sub`), `#toggle` and `#more`, and carries the class `noconv` while no conversation is selected. `#lbody` holds `#pinbar` and three `.mode` sections, `#chat`, `#term` and `#empty`: the one with `on` shows.
- `#overlays` has three residents for good: `#chat-sprite` (`display: none`), `#menu` and `#sheet` (both `hidden` until used). None is laid out at rest, which is what layout's `Esc` reads.
- Ids taken, on top of those: `scroller`, `msgs`, `working`, `welapsed`, `newpill`, `dock`, `note`, `composer`, `recview`, `wave`, `atts`, `fphoto`, `fcam`, `ffile`, `input`, `attach`, `mic`, `chip`, `ring`, `ringval`, `send`, `rcancel`, `rtime`, `rstop`, `rsend`, `tip`, `xterm`, `tline`, `tinput`, `tmic`, `tins`, `tenter`, `keys`, `sheetttl`, `sheetbody`.
- The chat draws its icons from the sprite, `<svg><use href="#i-<name>"/></svg>`, since it needs a dozen `AM.ui.icon` lacks (`pin`, `brain`, `kbd`, `paste`, `line`, `enter`, `insert`, `select`, `info`, `stop`, `down`, `camera`, `prompt`). Any feature may use them.

**Styles**

- Every class rule in `chat.css` sits under `#lhead`, `#lbody`, `#keys`, `#menu` or `#sheet`, so `.a`, `.u`, `.tl`, `.divider` and the rest reach nothing outside. The other way round does not hold: a class `shell.css` styles bare (`.crow`, `.none`, `.sec`, `.badge`) lands on any element that uses the name. The composer's rows are `.cmprow` for that reason.
- `chat.css` sets `#app { height: var(--h, 100dvh) }`, and `chat.js` keeps `--h` at the visual viewport's height, which is what holds the composer above the phone's keyboard. `--dockh` on `:root` is the composer's height.
- `body.show-thinking` is the chat's. `localStorage` keys `thinking`, `lang` and `moreKeys` are too.

**Behaviour**

- The header's title is the conversation's `title` from the state. When that is only "Claude Code", "Codex" or "Antigravity" and the transcript has a title of its own, the transcript's shows. `#sub` reads `child of <parent's title>` and is empty, taking no room, for anything else. `document.title` is `<title> · AimerOS`.
- On the phone the header keeps `#toggle` and `#more`, where the mockup hides them: terminal mode has to be reachable there.
- Everything follows `select`. Nothing else needs calling: `AM.select({conv, mode})` after a state that holds the terminal is enough to open it.
- **`watch` belongs to the chat.** It sends `{type: "watch", t}` in chat mode and `t: null` in terminal mode or with nothing selected. `AM.send` remembers one `watch`, so a second feature sending its own would take the chat's place.
- **Opened chats are kept**, the last 15, in memory only (`kept` in `chat.js`): items, says, meta, the optimistic bubbles still waiting, the transcript path with the rev and `boot` it holds, and where it was scrolled. Each has its own `.msgs` element in `#scroller .col`. The one on screen carries the id `msgs`; the others carry `.away`, which is `content-visibility: hidden` (`display: none` where that is not supported), so their layout is held and coming back lays nothing out. Selecting a kept chat shows it at once, at the bottom or where it was left, then the watch names the copy (`path`, `rev`, `boot`) and the reply with `since` is merged in by id. Nothing in that reply is read aloud. A reply for a copy the page does not hold makes it ask again for the whole chat. The remembered watch is kept at the page's rev, so a reconnect resumes too; after a server restart the `boot` no longer matches and the whole chat comes.
- **One terminal at a time.** Terminal mode opens `/pty?t=&cols=&rows=` for the selected conversation and closes it on leaving the mode or the conversation. It refits through a `ResizeObserver` on `#xterm`, 60 ms after the last change, and skips a box with no size (the phone showing panes, a hidden half), keeping the size it had.
- **Terminal colours** are `termTheme(payload)` with `background` and `cursorAccent` replaced by `bg2`: the terminal sits on the darker of the two, as `#term` does and as the first UI's did. xterm draws rows as DOM, so a test reads the screen from `#xterm .xterm-rows` and the background from `#xterm .xterm-scrollable-element`.
- Markdown goes through a `marked.Marked` and a `DOMPurify(window)` of the chat's own. The globals are untouched, so a pane's markdown does not get the chat's code blocks or its link hook.
- Drafts and unsent attachments are kept per terminal address, in memory. A reload drops them.
- A message sent to a shell reads "Sent to the terminal" once the server took it, since no transcript will settle it. An agent's bubble still settles when the transcript shows the message.
- `Esc` closes `#menu` and `#sheet`, from a listener on `window`.

**Not done here**

- The mic was not exercised: it needs a person and a microphone.
- The model sheet preselects "Medium" for a session whose transcript names no effort, while the chip reads the effort from the settings ("High"). `GET /api/models` returns `current.effort: null` there. The first UI did the same, and the fix is in `server.js`.

## Details: serving

- The page lives at `/` on aimeros.service (127.0.0.1:7330).
- `server.js` registers the JavaScript, CSS and `.woff2` under `public/next/` at `/assets/` on startup, and one page, `features/viewers/draw-frame.html` (the fonts and the frame are the diagram editor's). Restart after adding files. The browser harness opens `/` by default.
- A saved `#/t/<address>` link, optionally ending in `/chat` or `/term`, uses the current conversation tree and replaces that history entry with the usual `#/s/…` hash. The same lookup handles children and loose terminals.
- The agent browser test sends commands through a scratch bash tab with hc. It names the tab before checking the toast because a shell's fallback title changes as bash starts.

## Details: voice server

- GET /api/settings returns `{voice:{stt:{url,language},tts:{url,voices:{pt,en},speed?:{pt?,en?},params}}}`. `tts.speed.<lang>` is one of 1, 1.2, 1.5, 2 (`SPEEDS` in `lib/voice.js`); settings from before it have none and read as 1 (`speedFor`), so nothing is migrated. PATCH /api/settings accepts `{voice:<partial>}` and returns the full global settings. The server sends `{type:"settings",settings}` on /live at connect and after global writes. Empty URLs disable that service. A fresh state imports AIMEROS_WHISPER once, including a full transcription path.
- **Sounds** (`lib/sounds.js`, `features/sounds.js`, `features/sound-settings.js`; its styles are in `css/settings.css`). GET /api/settings also returns `sounds: {on, volume, toast, reply, blocked, error, say, run, fail}`, effective for `?space=`/`?terminal=`; PATCH /api/settings takes `{sounds: <partial>}`; PATCH /api/space/sounds takes `{space, sounds: <partial or null>}`, a null field drops it from the override, and the store op is `space.sounds` (`spaces[].sounds` in the state). Off by default. The page synthesizes six tones with WebAudio on speech.js's shared AudioContext (`audioContext()`), at most one per event type every 4 s. `reply` is a conversation going working → done/idle unless it is the open one in a focused, visible page; `blocked` is any change to blocked; `error` is any change to error, unless it is that open conversation; none of the three plays for a worker (`convs[].worker`; "Unseen", Workers); `say` is a new `say` message, a worker's included; `run`/`fail` follow `state.schedules.list[].last` (a schedule with `notify: never` stays quiet). `AM.sounds.player` is the stub point for tests. Each sound that plays comes with a notice unless `toast` is false ("Unseen", Notices).
- **The extension's settings** (`lib/extension-settings.js`, `lib/routes/extension.js`; extension/README.md, "Settings"). Global only, under `settings.extension`: `{sites: {slack, whatsapp, github}, unlocked: [domain…]}`. GET /api/settings returns `extension: {sites, unlocked, set}` and so does GET /api/extension (`{version, settings}`, what the extension reads); `set` is false until something was stored, and then the answer is the defaults (every site on, nothing unlocked). PATCH /api/settings takes `{extension: {sites: {slack: false}}}` (the sites named) and `{extension: {unlocked: [...]}}` (the whole list; each entry cleaned to a host name, an entry that is not a domain is a 400). POST /api/extension/unlock and /lock take `{domain}` and add or remove one. POST /api/extension/migrate takes a browser's own `{sites, unlocked}` from before 1.2.0: taken whole while nothing is set; after that only its unlocked domains are added. Every write broadcasts `{type:"settings"}`. The CLI: `extension.sites.<site>` and `extension.unlocked` (comma-separated), `--global` only.
- PATCH /api/space/voice takes `{space,voice:<partial or null>}`, merges nested fields, and returns `{space,voice}`. Only `tts.voices.pt`, `tts.voices.en`, `tts.speed.pt`, `tts.speed.en` and `stt.language` (`lib/voice.js` `SPACE_KEYS`); any other key is a 400. Older stored overrides of other keys are ignored (`spaceVoice`) by the effective settings and the state feed, and dropped on the next write. The state feed carries the partial override in `spaces[].voice`. Null clears the override. A null language or voice ID selects automatic detection or the engine default.
- GET /api/settings and all voice endpoints accept `?space=<id or name>` or `?terminal=<address>` for effective settings. Omit both for global. The CLI defaults to the caller's space when available, with `--global` to bypass it.
- GET /api/voice/status probes both services and returns `{stt:{url,ok,error?,latencyMs},tts:{url,ok,error?,latencyMs,voices}}`. GET /api/tts/voices returns `{voices:[...]}` with engine metadata intact.
- **A voice per language.** `lib/lang.js` `detect(text)` is `'pt'`, `'en'` or `null`: function words score a point for their language (a few of both, like `a`, `do`, `no`, half to each), a word with ã õ ç â ê ô à or an accented vowel two more for pt; code spans, fences, URLs and paths (a token with `/`, `_`, digits, `a.b`…) are dropped first. The leader needs ≥1 point, 1 clear of the other and 1.5× it, else `null`. Deterministic, no model. `segments(text, fallback)` splits on blank lines, a `null` paragraph takes the language before it (the first: `fallback`), and joins neighbours of one language.
- POST /api/stt/transcribe takes raw audio up to 20 MiB and returns `{text}`. POST /api/tts/speech takes `{text,voice?,stream?}`. With `voice` it reads all of it in that voice. Without, it runs `segments(text, stt.language)` and gives each run `tts.voices[lang]` (`voiceFor`; an unmigrated `tts.voice`, else null = engine default), merges neighbours that got the same voice, and makes one engine request per run, the next one asked for while the current streams. PCM goes back as one stream in order with the first response's content type and `x-sample-rate` (a run of odd length gets a zero byte so samples stay aligned); `stream:false` (the CLI) joins the WAVs into one. The extension and the CLI call it that way. The app adds `run: <n>` and gets run n alone, with `x-speech-runs` (how many there are) and `x-speech-rate` (`tts.speed` of that run's language; none with a named voice); asked by run, neighbours merge only when voice and speed are both the same. The server never changes the audio's speed: the page does.
- Migration: the single `tts.voice` (global, or in a space's override) moves into the slot of each language its engine entry lists in `langs` (both when it lists none, never over a slot already set), by `migrate()` in `lib/voice.js`, run by `lib/routes/voice.js` at boot and whenever GET /api/tts/voices succeeds. Until the engine answers it stays and still reads for every language it was not replaced in. A null one is just dropped. Disabled services return 503, upstream failures 502, with `{error}`.

## Details: voice client

- Settings → Voice uses the theme scope switch. Global edits PATCH /api/settings. Space edits PATCH /api/space/voice with only changed leaves. Same as global sends voice: null. Status and voice lists use the selected scope. Read aloud has a **Portuguese voice** and an **English voice** select (`voice-pt`, `voice-en`), each listing the voices whose `langs` has its language or none, as `Name · gender`; ▶ beside each (`[data-preview=<lang>]`, `data-speak=preview-<lang>`) plays a sample sentence in that language with the voice selected, saved or not. Between them is that voice's speed (`speed-pt`, `speed-en`: 1.0x, 1.2x, 1.5x, 2.0x), saved as `tts.speed.<lang>`; ▶ plays at the speed selected, saved or not. In a space a row's line names each leaf it overrides (`[data-unset="tts.voices.<lang>"]` "Use global voice", `[data-unset="tts.speed.<lang>"]` "Use global speed"). Test rechecks both services and plays a sample with no voice named, so the server picks it as for a reply, at the selected speed of its language. Auto-read is not here: it is a device preference (localStorage.autoRead) switched from the composer, `#autoread` (`aria-pressed`), the last control of `.sheet-meta`, beside the mic, shown only while the space's effective `voice.tts.url` is set; turning it on primes audio in that tap and toasts.
- Chat and the terminal input line use the selected conversation's space on /api/stt/transcribe. The sheet in #dock measures against #chat. The textarea keeps the draft while .dict-mirror shows provisional words. Stop commits the final WAV transcription at the caret. Switching conversations cancels the take. Use ?micdebug=1 or type micdebug and tap the mic to see transitions.
- Speak and auto-read send sentence chunks to /api/tts/speech?space=<id> so the server resolves the effective voice, speed and parameters.
- **Speed** (`features/speech.js`, `features/stretch.js`). `streamSpeech` asks for run 0, then for each next run while the one before plays, and plays each at its `x-speech-rate` (Settings' previews pass their own `rate`, which wins). At 1 the PCM is scheduled as it arrives, as before. Otherwise each network chunk goes through `stretcher(rate, sampleRate)` first and what comes out is scheduled the same way (same AudioBufferSourceNodes, same sink and `<audio>` element, so iOS and the lock screen see no difference); it holds back about 60 ms. The stretch is WSOLA on the page's main thread, no worklet: 30 ms Hann frames overlapped by half, each taken within ±12 ms of where the rate puts it, at the offset that best continues the frame before (normalised cross-correlation), so the pitch stays. `push(samples)` returns what is playable so far, `flush()` the rest; the result does not depend on the chunking. About 3% of the audio's duration in CPU at 48 kHz on a desktop. A `playbackRate` would raise the pitch, and an `<audio>` element ignores `playbackRate`/`preservesPitch` on a MediaStream. Auto-read listens for new assistant items and say events in the open chat. Snapshots, edits and pin changes are silent. Three messages can wait behind the current one. Pressing the active speaker or leaving the chat stops playback and clears the queue.

## Voice island

`features/island.js` + `css/island.css`: on the phone (under 900 px), while a pane has the screen, a way to talk to the selected conversation without leaving the pane. It lives in `#view`, so `body[data-m="chat"]` hides it with the pane; on the desk the stylesheet shows none of it.

- **Faces** (`#island[data-v]`, `AM.island.face()`): `hidden` (only `#island-tab` on the right edge, `data-s` = `ready | working | blocked | gone`, and `#island-edge`, the 12 px strip a swipe in starts on), `pill` (hide, status, target, mic), `rec` / `busy` / `edit` (the editor: `.isl-chip` references, `#island-input`, the take's `.dict-mirror`), `work` ("working…" and ■), `blocked` (opens the chat), `talk` and `done` (the reply as `.isl-cap`; `#island.full` when a tap opened it). The face is derived on every render from: called or not, the mic's state, the draft and chips, what `speech` is reading, the terminal's status, and whether a turn the island sent is still on. Buttons are `[data-isl=hide|discard|aim|chat|interrupt|quiet|again|stop|mic|send]`.
- **Nothing of its own.** The take is a third `mountMic` (its controls are not shown, except the right wing as the meter). The message goes out through `AM.chat.send(text, refs)`, the composer's `send` with those references in place of the tray's, so the chat shows it as its own. `AM.chat.interrupt()` is the chat's Esc. The target is `AM.emit('panes.pick', take)`: the panes' picker, with `take(ref)` getting the reference in place of `pane.ref` and the phone staying on the pane; `panes.picking` (true/false) says when it is on. While the island aims, `#view.isl-aim` moves `.pickbar` to the top.
- **The reply.** `chat.js` emits `chat.reply {key, text}` for every new assistant message or say of the watched conversation; `voice.js` emits `speech` with `speech.current` (`{key, text}` or null) whenever what is read aloud may have changed. A reply to a message the island sent is read aloud even with auto-read off (the island enqueues it; with auto-read on the chat already has). The engine gives no word timings: the caption's bright part grows at the characters a second this device measured on replies read to their end (`localStorage['aimeros.island'].cps`, 15 until then), so it is an estimate.
- **Rules.** Calling it selects chat mode (replies are only watched there). Eight seconds as `pill` or `done` with nothing going on and it is the tab again; never while recording, editing, aiming, expanded, working or speaking. The chat taking the screen stops a recording (the words stay in the editor). Another conversation clears it. Dragged by an empty part, vertically; `localStorage['aimeros.island'].b` is the distance from the bottom of `#view`.

## Details: file panes

File panes add `pdf`, `video`, `audio`, `table`, `code`, `diff`, `drawing` and `binary`. State and list replies classify old text panes by path. They open from the Files pane, or by path with `aimeros pane open`.

Both `/pane/:id/raw` and `/pane/:id/f/*` resolve inside the file's real parent folder, retain sandbox CSP and nosniff, and stream with Content-Length and Accept-Ranges. Single byte ranges include open ends and suffixes. Satisfiable ranges return 206 with Content-Range, unsatisfiable ones return 416 with `bytes */size`. Multipart ranges fall back to 200.

Mounted panes keep scroll, PDF page, zoom and media position across switches. Hidden players pause. Closing releases the viewer. PDF.js paints one page at a time. A `drawing` opens on an Excalidraw canvas that saves itself (see Diagrams). Text previews stop at 5 MiB, highlighting at 200,000 characters and table previews at 2,000 data rows or 30,000 cells. Oversize and binary files have a download link. See [the comparison](panes-parity.md).

## Editing a file pane

`features/viewers/editor.js`, `css/editor.css`, `lib/routes/edit.js`, with `features/viewers/files.js` choosing.

- **What opens how.** `md`, `html` and `table` open rendered, with a Source pill (`.vflip`, sticky, zero height) that turns the node to the editor; the editor's Preview turns it back. A `drawing` opens on its canvas, with Source in the canvas's own bar (see Diagrams). `text`, `code` and `diff` open in the editor. `image`, `pdf`, `audio`, `video`, `binary` stay viewers. The choice lives on the node (`data-view="source"`), so a reload keeps it. An html pane's page is now drawn by `showFile` too (same sandboxed iframe); a reload in place resets its `src`.
- **The editor** is CodeMirror 6, vendored as one ES module, `viewers/vendor/codemirror.js` (1.1 MB, loaded on first use), built once from `vendor/codemirror-src/entry.mjs` with `build.sh` (esbuild; nothing bundles at runtime). It carries line numbers, search (Find, or Ctrl/Cmd+F; the panel on top), history, bracket matching, and a language per extension (`languageFor`). Colours are the theme's variables. On a phone or a coarse pointer the text is 16 px so iOS does not zoom, and lines wrap by default. It is kept on the node (`node.editor`) while the pane lives, so the preview of a dirty md shows the unsaved text and toggling loses nothing. Line breaks are kept: a file whose every break is CRLF saves as CRLF.
- **Reading.** `GET /api/pane/source?pane=<id>` → `{text, version, editable, why?}`. `version` is the sha1 of the bytes (`missing` for no file). 5 MiB at most, 20 MiB for a `drawing` (413); with `head=1` the reply is `{version}` alone; a NUL is binary (415); text that is not valid UTF-8 is `editable: false` and shows read only. Only text kinds of file panes (400 otherwise).
- **Saving.** Ctrl/Cmd+S (the `editor.save` shortcut, "Keyboard shortcuts": the focused editor, else the one in the pane on show) or Save: `POST /api/pane/save {pane, text, version, force?}` → `{version}`. The write goes to that pane's own `path`, nothing in the body names a file. When the file's version on disk is not the one sent, 409 and nothing is written; the editor then offers Reload (drop mine) or Overwrite (`force`). The route reads its own body (up to 40 MiB; the text itself is held to 5 MiB, 20 MiB for a `drawing`) instead of the loader's 1 MiB one. The write is whole or not at all (`writeWhole`): the bytes go to `.<name>.<hex>.tmp` beside the file and are renamed over it, a link is followed to the file it names, and the mode is kept; where the folder takes no new file it writes in place. Foreign origins are refused as for every POST.
- **Following the disk.** `pane.changed` → `showFile` → `editor.check()`: the same version does nothing (that is our own save coming back); a clean editor takes the new text, changing only the span that differs so cursor and scroll stay; a dirty one shows the banner. Dirty is `doc !== loaded text`, checked 120 ms after an edit and at once before a save or a preview. While any editor is dirty the page asks before unloading, and closing a dirty pane asks first (`node.dataset.dirty`, read in `panes.js closePane`).
- **The target picker.** `view.dom.lineAt(x, y)` (on `.cm-editor`) gives `{line, text, box}` for the line at that height; `panes.js pointAt` uses it for a `line` reference, like `pre.txt code` for the old source view (still the fallback when the bundle cannot load). The bar, banner, search panel and pill are not targets.
- **Tests.** `test/edit.test.js` (versions, conflicts, force, kinds, non-UTF-8, origin), `test/e2e/editor.e2e.js` (highlighting, Ctrl+S, disk reload, conflict, md and html toggles, picker, close guard, phone).

## Diagrams

A `.excalidraw` file opens on an Excalidraw canvas and the canvas saves to the file. `features/viewers/drawing.js` (the pane's side), `viewers/scene.js` (the file's text and the merge, no DOM), `viewers/draw-frame.html` + `draw-frame.js` (the canvas), `lib/routes/edit.js` (read and save, shared with the editor), `lib/routes/panes.js` (making a new one).

- **In a frame.** The canvas is an iframe of our own origin on `/assets/features/viewers/draw-frame.html`. Excalidraw 0.17.6 is a React UMD bundle (4.3 MB with its lazy chunk and fonts, `viewers/vendor/README.md`): it puts `React`, `ReactDOM` and `ExcalidrawLib` on `window`, brings a stylesheet, and listens on the document for keys, paste and pointers. In a frame none of that meets the app's own CSS, gestures or shortcuts, a paste in the chat cannot land in a hidden canvas, and nothing is fetched until a diagram pane is shown: the app's own load is the same as before (`drawing.js` and `scene.js` are imported on the first diagram). The frame only mounts: `window.draw.ready` → `{lib, mount(opts)}`, `mount` → `{api, setTheme, unmount}`; the parent holds every decision and calls the Excalidraw API object directly. `handleKeyboardGlobally` is on (the frame holds nothing else) and `autoFocus` off, so a pane an agent opens does not take the keys from the chat.
- **The file** is Excalidraw's own format, so excalidraw.com, the VS Code extension and the `excalidraw-diagram` skill's files all work: `{type: "excalidraw", version: 2, source, elements, appState: {gridSize, viewBackgroundColor}, files}`, two-space JSON with a final newline (`sceneText`). Deleted shapes, scroll, zoom and selection are left out. `files` keeps only the images a live shape shows. `source` is the file's own, `aimeros` when it had none. An empty file reads as an empty canvas; a file with no `elements` list, or that is not JSON, does not open a canvas at all (a note, the Source pill and a download link), so nothing is written over what could not be read.
- **Opening is a read.** The elements are restored (`lib.restoreElements`: missing fields, ids, versions) before they are handed to the canvas, and `mark` is `sceneKey` of that: ids, versions, deleted flags, background and grid. `onChange` fires for every render, scroll and selection; only a key that differs from `mark` is a change. Until a key or a pointer has gone down in the frame since the canvas last took the disk's scene (`touched`), a differing key is Excalidraw's own doing (text measured again when its font arrives) and is taken as the new mark, not saved. So looking at a diagram never modifies its file.
- **Saving** is by itself: 700 ms after the last change, and at least every 4 s while the hand keeps going; at once when the page is hidden or left, when the pane closes (`panes.js closePane` waits for `flush()` before it asks the server to close, since a save is to a pane) and when it turns to Source. `POST /api/pane/save` with the version the canvas last had; text equal to the disk's is not sent. The bar says `Saving…`, then `Saved`; `.dr[data-state]` is `clean`, `dirty` or `stuck`. A save that fails (server away, over 20 MiB) shows the banner with Try again, marks the pane dirty for the close question and the page for the leave question, and is tried again with the next change.
- **Images** pasted or dropped are in the file as data URLs under `files`. Excalidraw itself holds an image to 2 MB and scales it down to 1440 px; the file as a whole is held to 20 MiB by the routes.
- **Following the disk.** `pane.changed` → `showFile` → `drawing.check()`: it asks the version alone (`head=1`), and the same version is our own save coming back. A new one is read, and merged shape by shape (`mergeScene`) against what the canvas last had from the disk: `base` is each disk shape's JSON by id, `synced` the version each canvas shape had when it was the disk's. A shape no hand here touched since then follows the disk (changed, or gone), whatever version numbers the disk carries (an agent that rewrites the file gives every shape version 1). A shape changed here stays as it is here, also when the disk changed it too. A shape only one side has is that side's new one. With nothing changed here the result is the disk and nothing is written back; otherwise the merge is saved. Scroll, zoom and selection stay. While a stroke, a drag or a word is under way (`busy()`), the merge waits for the hand to come off, and no save goes out meanwhile (it would put the unmerged canvas over the disk with a version the server has no reason to refuse). A refused save (409) is the same thing arriving the other way: read, merge, save again.
- **A file that stops being a drawing** while its canvas is open: the canvas keeps what it has, the banner says so, and nothing is saved until the user picks Overwrite (`force`) or fixes the file in Source.
- **Source** (in the bar) turns the pane to the JSON in the editor; the canvas saves what it has and is unmounted (an iframe that leaves the page loads again when it returns, so it is not kept aside). Preview saves what was typed, then mounts the canvas from the disk.
- **Theme.** Excalidraw's `theme` is `dark` or `light` by the root's computed `color-scheme`, which `applyTheme` sets for the window's theme or the space's; a `MutationObserver` on the root's style follows a change.
- **A new diagram.** `POST /api/pane/open` with a `.excalidraw` path that is not there writes an empty scene (`lib/pane-files.js EMPTY_DRAWING`, flag `wx`, so never over a file) and opens it; the folder must exist. `POST /api/pane/new {space, name?}` makes `<name>.excalidraw` in the space's folder (`diagram` by default; `-2`, `-3` when taken; a name with a slash or a leading dot is a 400) and opens it: the New diagram tile of the + and of the empty view (`[data-new="drawing"]`, only for a space with a folder) and the Files pane's `.fnew` button, both after a `prompt()` for the name.
- **The target picker** on a canvas is a veil (the frame is not ours to hit-test): it refers to the selected shapes, `{kind: "shape", text: their words, id: the one shape's id}`, or with nothing selected to `{kind: "diagram"}`.
- **For tests and tools**: `iframe.drframe.drawing` is `{api, key()}`, `api` being Excalidraw's.
- **Tests.** `test/drawing.test.js` (text, key, merge; create on open, `/api/pane/new`, the whole write, the 20 MiB limit), `test/e2e/drawing.e2e.js` (draw and move with a mouse, a finger on a phone, no write on open, disk changes and the merge under a held mouse, a broken file, Source, theme, New diagram, picker, image, close right after a change, the bundle refused).

## Files pane

The built-in `files` pane (`features/files.js`, `css/files.css`, `lib/routes/files.js`) is the space's folder as a tree.

- **One folder per request.** `GET /api/files/list?dir=<rel>` lists one folder; the client asks for a folder when it is opened, and for the folders it remembers as open. `.git` is never listed; dot-files only with `hidden=1`. In a git work tree, what `git check-ignore` names is left out (a folder is asked with its slash, so `build/` patterns hit). Whether the folder is in a work tree is cached for 2 s.
- **The fence.** `dir` is relative to the space's folder. An absolute `dir` is a 400; one that leads out of the real folder, by `..` or by a symlink, is a 403. A symlink to a folder inside is followed and listed under its own name; entries that are links carry `link: true`.
- **The filter** is `GET /api/files/find`: `git ls-files -co --exclude-standard` in a work tree (cached 3 s, dropped on any watched change), else a walk of up to 20,000 entries that skips `node_modules` and dot folders. Tracked files gone from disk are dropped. The client draws the matches as a tree with every folder on the way open, and lights the words.
- **Following the disk.** Each folder listed while the space has a Files pane gets an `fs.watch` (at most 300 per space, the oldest let go). Only names coming and going count, so an edit inside a file says nothing: `rename` events are debounced 150 ms, the folder is read again, and `files.changed {space, dir}` goes out when its names are not the ones last told (macOS reports an edit of a recently made file as `rename` too, so the event alone cannot say). The client lists that folder again if it holds it; the open folders stay open. A new watch looks once more a second later, here and for the file of a pane (lib/routes/panes.js): macOS starts a watch a moment after `fs.watch()` returns and never tells of what happened in that moment. Closing the space's Files pane drops its watches. After a dropped socket the client lists every folder it holds again, which also renews the watches of a restarted server.
- **Opening.** A click on a file is `POST /api/pane/open` with the absolute path, so it becomes its own pane and the active one; the explorer stays. A file already open is marked `open` and the one showing now is lit.
- **Kept per space in `localStorage`** (`aimeros.files.<space>`): the open folders and the eye. Keys: ↓ from the filter into the tree, ↑/↓ between rows, → opens a folder, ← closes it or goes to the parent, Enter in the filter opens the only match, Esc clears it.

## Schedules

A schedule is a file: `<space folder>/.aimeros/schedules/<name>.sh` or `<name>.md`. The file is the source of truth; AimerOS keeps only run history. The format agents write is in [skill/schedules.md](../../skill/schedules.md).

- **Files.** `lib/schedule.js` is pure: `parse(text, ext)` reads `.md` frontmatter or `# key: value` comments (keys `every`, `timeout`, `notify`, `paused`, `description`) at the top of a `.sh` into `{every, spec, when, timeout, notify, paused, description, body, error}`. `description` falls back to the first plain comment (`.sh`, else the first command) or the prompt's first line (`.md`); a `.sh` body is the script without the shebang and the setting lines; a line it cannot read is `error`, shown to the user, never a throw. `parseEvery` takes `HH:MM` lists with optional day words (`weekdays`, `weekends`, `daily`, `mondays`, `monday and thursday`), `every <duration>` (a minute or more), or 5-field cron, in local time. `nextAfter(spec, ms)`, `due(spec, anchor, now)`, `setPaused(text, ext, bool)`, `scan(folder, cache)`.
- **Ownership by folder.** A schedule's id is its file's absolute path. It belongs to the first space (herdr's order) whose folder holds it. Folders that ever held schedules are kept in the store (`sched.folder`); one with no space is scanned too and its schedules are **orphans**: `space: null`, never due, Run now refused.
- **The runner** (`lib/runner.js`, started by `lib/routes/schedules.js`) ticks every `AIMEROS_SCHED_TICK` ms (30 000), and rescans on any herdr doc change and on `GET /api/schedules`. Due means `nextAfter(spec, anchor) <= now`, where the anchor is the last run's start, else when this process first saw the schedule: a machine that was off across several slots runs once. A due schedule still running gets a `skipped` run, which moves the anchor. It is built on injected deps (`now`, `later`, `spaces`, `term`, `open`, `close`, `kill`, `read`, `transcript`) so `test/runner.test.js` drives it with a fake clock.
- **A run is a tab** opened through `ctx.tabs.open(space, argv, {name, labels})` (lib/routes/herdr.js, the same path as `POST /api/tab/new`), named after the schedule, its terminal labelled `aimeros.run: <run id>` and not kept. A `.sh` runs `bash -c 'bash "$1"; c=$?; printf "── exit %s ──"; echo $c > <state>/runs/<id>.exit; exec bash'`, so a failed run's tab stays on its output; the runner watches the exit file every second. A `.md` runs `claude <body>`; `status` done (or idle after working) passes, error fails, the terminal vanishing fails, blocked waits for the timeout. A timeout reads the output, kills the terminal and records `timeout`.
- **After a run.** A shell run's screen (`terminal.read`, 5000 lines, cut after the exit line) goes to `<state>/runs/<id>.txt` and its summary is the last non-empty line before the exit line. A Claude run keeps its transcript path and the first line of the last assistant message. A passing run's tab closes after `AIMEROS_SCHED_GRACE` ms (10 000) through `ctx.tabs.close(space, tab, {keepSpace: true})`, which never closes a space's last tab. A failing one stays. `notify` `on-fail` (default) or `always` sends `{type: "act", act: {kind: "run.end", …}}`; `never` keeps its failures off the badge.
- **Restart.** Open runs in the store are watched again when their terminal is live, else ended as `fail`.
- **State.** `state.schedules = {list, failures}`. Each entry: `{id, name, kind: "shell"|"claude", description, preview (the body, up to 20 000 chars), folder, rel, file, space, spaceName, orphan, every, when, paused, error, timeout, notify, next, running, last: {id, result, ended, summary}, runs: [the last 30 as {id, result ("running" while open), started, ended, terminal, tab, summary}], unacked}`. `failures` counts failed runs not yet acked.
- **Client** (`features/schedules.js`, `css/schedules.css`). `runOf(state, terminal)` and `runDot(run, conv)` let the tab strip and the sidebar draw a run's tab as a clock with its dot. `#runhead`, a row of `#left` under the strip, shows over a run's tab: name, result, when and next, Run now / Pause / Edit (Edit opens the file as a pane), and the run squares; a square opens its run's tab while it is open, else `#runview` with the output or transcript. Schedules in the sidebar's foot menu (`#sched-btn`, above Settings; "Usage limits") carries the failure badge, as the Menu button does, and opens `#schedules`, every schedule with failures first and orphans last; opening it acks the failures. Closing a space's last tab says how many schedules will pause.
- **The Schedules pane.** A built-in pane kind: `POST /api/pane/open {target: "schedules"}` (CLI `aimeros pane open schedules`) stores `{kind: "schedules", title: "Schedules", path: null, url: null}`, one per space (opening it again switches to it); `/pane/<id>/raw` is a 404 for it. `panes.js` draws its handle as a clock with `Schedules · N` (N = the space's schedules), its address line as `<folder>/.aimeros/schedules`, offers it first in the adder, and fills its node through `AM.schedulesPane(node)`, set by `features/schedules.js`, which redraws it on every state. The pane lists the space's schedules as cards (icon, name, description, when and next, the last 14 squares, a pill: Succeeded, Failed, Running, Paused). A card opens to Run now / Pause or Resume, the script or prompt, and the last 10 runs (time, result, took, summary, Open run → `#runview`). New schedule opens a form (name, type, description, every, body) that posts to `/api/schedule/new`.
- **Script preview.** The sheet's rows and the pane's cards show the body (first 12 lines, then Show all) with an Edit button that opens the file as a pane; folded by default in the sheet, open in the pane.

## Usage limits

How much of the 5-hour and the weekly window Claude and Codex have used, read on the machine that runs AimerOS (`lib/usage.js`, `lib/routes/usage.js`) and shown in the sidebar's foot (`features/menu.js`, `css/menu.css`).

```js
usage = { claude, codex }                       // each null (nothing to show) or:
{ at: 1797520357209,                            // when the figure was true, ms
  five: { pct: 84, resets: 1797524677209 },     // the 5-hour window: 0-100, and when it ends (ms, or null); null when there is none
  week: { pct: 41.6, resets: 1797779557209 } }  // the weekly window
```

- **Codex** writes its limits itself: a `token_count` event in `<codex home>/sessions/YYYY/MM/DD/*.jsonl` carries `rate_limits: {primary, secondary}`, each `{used_percent, window_minutes, resets_at}`. Which of the two is the 5-hour one depends on the plan, so `window_minutes` says it (300, or 10080). `readCodex` lists the last 7 day folders, takes the 3 files written last and reads the final 128 KB of each; the newest reading wins. `at` is the event's own time, so an idle Codex shows an old figure with its age.
- **Claude** is asked: `GET https://api.anthropic.com/api/oauth/usage`, the endpoint Claude Code's own `/usage` reads, with the access token Claude Code keeps in `<claude home>/.credentials.json`. The reply's `five_hour` and `seven_day` are `{utilization, resets_at}` or null. The token goes to that host only, and is never logged or stored. AimerOS never renews it: a token past its `expiresAt` is not sent, and Claude Code renews it the next time it runs. No file (on macOS Claude Code uses the Keychain), an expired token or a refusal all mean no new reading. The other source, the `rate_limits` field Claude Code gives a status line command, was left aside: it needs a hook in the user's own status line script, and says nothing while no session is drawing.
- **Homes.** `AIMEROS_CODEX_HOME`, else `CODEX_HOME`, else `~/.codex`; `AIMEROS_CLAUDE_HOME`, else `CLAUDE_CONFIG_DIR`, else `~/.claude`. Under `AIMEROS_TEST` only the `AIMEROS_*` ones count, so a test never reads the user's own, and `POST /api/test/usage {usage}` sets the figures.
- **Polling.** Every 60 s: Codex's files each time, Claude every 5 minutes. `GET /api/usage` returns `{usage}` after the same poll; `?fresh=1` (the menu opening) asks Claude again when the last ask is a minute old or more. A failed ask keeps the last reading. A window whose `resets` has passed is dropped, on the server and in the page, and an agent with no window left is null. A change is broadcast as `{type: "usage", usage}`. The page drops the answer of a `GET /api/usage` when a broadcast came while it was asking: every change is broadcast, in order, so that answer has nothing newer, and applied after the broadcast it would put the older figures back.
- **The push** at 90% is in docs/notifications.md, "Automatic pushes". `crossed(usage, sent, {now})` is the rule, pure: `sent` maps `claude.five` to the time that window ends.
- **The foot.** `mountFoot(AM, foot, done)` builds `#sidefoot` once: `#menu-btn` (the menu icon, "Menu", `.umini`, the `.badge.bad` of failed schedules) and `#sidemenu[role=menu]`, hidden until the button is pressed: `.usage`, `.msep`, `#sched-btn`, `#spend-btn` (with `.uspark`, see "Usage by space"), `#settings-btn`. `.umini` holds one `.uag.<agent>` per agent with data: its mark and two `.ubar[data-win]`, the 5 hours over the week; a window with no data keeps its place as `.ubar.none` (invisible), so the top bar is always the 5 hours. `.usage` holds per agent a `.uh` (mark, name, "updated 1 min ago") and one `.uln[data-agent][data-win]` per window with data: label, `.ubig` bar, `.up` percentage, `.ur` "resets 14:30 (in 1h12)", with the weekday when that is a day or more away. The fill's class is `ok` under 80%, `warn` from 80, `bad` from 95. No data at all: no bars, and the menu is only Schedules, Usage by space and Settings. The menu is absolute over the button inside `#side`, so it is the same in the phone's drawer; in the fold the button is its icon and the menu opens at 276 px beside the rail. Esc, a press outside `#sidefoot` or the button again close it; picking an item closes it and the drawer.

## Usage by space

What each space's conversations cost over the last 7, 14 or 30 days, at API list price: Claude Code's and Codex's tokens, read from their own transcripts on the machine that runs AimerOS. An estimate: on a subscription it shows weight, not a bill.

- **Index** (`lib/spend.js`). `open({file, claudeHome, codexHome})` keeps `<state>/spend-index.json`: per transcript file `{kind, size, mtime, off, conv, cwd, first, last, session | thread, parentThread?, st, days: {YYYY-MM-DD: {model: {in, out, w5, w1, r, n}}}}`. `scan()` lists `<claude home>/projects/*/*.jsonl` and `*/<session>/subagents/*.jsonl` (they count for `<session>.jsonl`), and `<codex home>/sessions/YYYY/MM/DD/*.jsonl` of the last 40 days; a file whose size and mtime are unchanged is skipped, any other is read from `off`, whole lines only, in 8 MB chunks with an event-loop turn between them. A file that shrank is read again from the start. Files quiet for 35 days and days older than 40 are dropped. Days are the server's local calendar. On this author's machine the first index (≈4 GB of transcripts) took about 10 s, with the event loop never held more than ~15 ms; an incremental scan, tens of ms.
- **Claude** (`claudeLine`). An `assistant` entry with `message.usage`: `input_tokens` → `in`, `output_tokens` → `out`, `cache_creation_input_tokens` split by `cache_creation.ephemeral_1h_input_tokens` into `w1` and `w5`, `cache_read_input_tokens` → `r`. Claude Code writes one entry per content block of a reply, all with the same `message.id`: the last 64 ids per file are remembered, and a repeat adds only what grew. `<synthetic>` entries are skipped.
- **Codex** (`codexLine`). `token_count` events carry `total_token_usage`, a running total: each counts how much it grew since the previous (the same total twice adds nothing); a total that went down counts its `last_token_usage`. `input_tokens` includes `cached_input_tokens` (→ `r`) and `cache_write_input_tokens` (→ `w5`); the rest is `in`. The model is the latest `turn_context`'s. `session_meta` gives the thread id, the folder, and `parent_thread_id` for a sub-session, which counts for its parent's rollout.
- **Prices** (`lib/prices.js`). USD per million tokens per model and kind, list prices (Anthropic first-party; OpenAI standard tier, short context). A date suffix or `[1m]` folds to the model. A model not in the table (`codex-auto-review`) has no price: its tokens count, its cost is left out and the sheet says how many tokens that is.
- **Ledger** (`lib/ledger.js`, `<state>/spend-ledger.json`): `{convs: {<transcript path>: {space, terminal, title, agent, parent, exact, at}}, spaces: {<id>: {name, theme, folder, closed}}}`. `lib/routes/spend.js` writes it: every minute it asks `resolve()` (lib/transcript.js) for each live agent terminal, at most 6 a tick and each again after 5 minutes (a Claude terminal moves on `/clear`), and server.js tells it what it resolves for an open chat. The space is the one of the terminal at the top of the parent chain, so workers count in their lead's space. Open spaces' names and themes are refreshed each tick; a space that closed keeps its last name, marked closed.
- **Backfill.** What was never resolved live is guessed every 10 minutes (and at start). `guess(file, terminals)` reads `terminal.list {all: true}` (finished terminals keep `created_ms`, `finished_ms`, `cwd`, `argv`, labels): a terminal whose argv holds the session or thread id; else one in the same folder that was alive while the transcript was written: alive across all of it first, then an agent of the same kind, then the longest overlap, then the latest started (a resumed session can outlive the terminal it began in). Its space is `herdr.space` of the top of its parent chain, named from `where`. A transcript no terminal explains (hc removed it: an `hc run` worker in a worktree) goes to `byFolder(file, {convs, files, spaces})`: the space holding at least two thirds of the other transcripts of that folder; else the one space whose folder is that folder or above it; else the one space whose folder has the same name, up to the first dot (`…/treehouse/x/1/aimeros`, `devbot.ui`). A guess never replaces an exact entry. What is left is Unassigned (`_none`), shown last and grey.
- **Head** (`readHead`, once per file, `hd`): `entry`, what started it (Claude's `entrypoint`: `cli`, `sdk-cli` for `claude -p`; Codex's session `source`: `cli`, `exec`), and `prompt`, the first thing asked, one line, a slash command with its first argument line (`/brains Ingest …`); a bare `/model` is skipped. `headless(file)`: `entry` starts with sdk, exec or mcp.
- **Schedule runs** (`runOf` in lib/ledger.js, every tick, over the runs the store keeps). A transcript belongs to a run when it is the run's `transcript`; else when it was written in the run's terminal while it ran (a guessed terminal only inside the run's own time, an exact one with 30 s of slack); else when it is headless, in the run's folder (or below), and began while the run ran (30 s slack; a run whose own time holds it first, then the latest started), unless the ledger knows it exactly as another terminal's. The match is kept in the ledger as `run: {id, schedule, name, space, started}` for good (the store keeps a schedule's last 200 runs), and a later `record` keeps it. A run's transcript counts in the run's space, as `sched`; a run with no space in `_sched` ("Schedules with no space").
- **Folding** (`fold`, one space). Every transcript of one terminal is one conversation (`key: t:<terminal>`): its sessions (after /clear, restarts) and the headless ones it ran; `sessions`, `headless`, and `parts`: sessions one by one, headless grouped by prompt with dates and numbers aside. Its title is the ledger's latest, else its first session's prompt. Schedule transcripts go under `schedules` by schedule, with their runs; transcripts with no terminal into `other`, grouped the same way.
- **API.** `GET /api/usage/spaces?days=7|14|30` → `{days: [YYYY-MM-DD], total: {usd, claude, codex, tokens, unpriced, byDay}, spaces: [{id, name, theme, closed, none?, usd, claude, codex, tokens, unpriced, byDay, sched, schedByDay}], updated}` (`total` has `sched` and `schedByDay` too), spaces by cost, Unassigned last. `&space=<id>` → `{days, space, byDay, schedByDay, tokens: {in, out, w, r}, convs, schedules, other}`, each conv `{key, title, agent, model (the costliest), usd, tokens, unpriced, requests, terminal, parent, sessions, headless, parts, ended, cwd, kids?}`, workers under their lead (by terminal parent); each schedule `{id, name, usd, tokens, model, last, runs: [{id, started, usd, n, result}]}`; `other` `{usd, tokens, n, headless, groups: [{title, n, usd, headless}]}` or null. A request rescans when the last scan is 20 s old; before the first index is done it answers `{indexing: true}` after 1.5 s and the page asks again. Tests: under `AIMEROS_TEST` only the `AIMEROS_*` homes are read, the terminal → transcript map is `<state>/test-transcripts.json`, and `POST /api/test/spend` runs a full tick.
- **Client** (`features/spend.js`, `css/spend.css`). `#spend-btn` in the foot menu, under Schedules, draws a 14-day sparkline (`.uspark`) when the menu opens, and emits `spend.open`. The sheet `#spend` (bottom sheet on the phone, a 460 px panel on the desk): `.useg` 7d/14d/30d; `.utot` total and `.usplit` Claude/Codex/tokens in words only (no swatches: the colours here are the spaces'). The top six spaces get one colour each (`colours`): the theme accent when it is at least 22 OKLab×100 from every colour already given and not greyish, else the first slot of the dataviz categorical palette (dark or light steps by the window's `color-scheme`) that is; the rest and Unassigned fold into one grey Others row (`[data-row=_others]`, one space alone keeps its name). That one colour is the bar segments (`.ustack i[data-k]`), the row's `.utrack` and the `.usw` swatch by its name, so the list is the legend; `.utip`, the day's breakdown, uses the same swatches. Schedules are the same colour hatched (`i.sch`) in the bars and at the end of a row's track, with one `.ukey` line drawn with the hatch. Tapping a segment picks its space out (`view.hl`: the others dim in the chart and the list) and shows its day; tapping a row picks it out, tapping it again ("open ›") opens the space, and Others opens to its spaces (`.umembers`, each opens). The space: back button, its bars in its colour (schedules hatched), `.utok` tokens by kind, then sections (`.uh2[data-sec]`): Conversations (`.uconv[data-open=t:…]`, tap shows its `.uparts`), workers as `.uconv.kid` (four, then "N more workers"); Schedules (`.uconv.sched`, tap shows its runs `.uconv.part.run`); Other (`.uconv.other`, one row, tap shows its groups). Every list shows six rows and folds the rest into a `.uconv.more` "N more · $X" that opens them.

## The Changes pane

A built-in pane kind, `git` (title Changes): git status plus git diff of the space's folder. Read-only: nothing stages, commits or writes.

- **Server** (`lib/routes/git.js`). `GET /api/git?space=` (or `?terminal=`). git runs through `execFile` with a 10 s timeout, never a shell, with `GIT_OPTIONAL_LOCKS=0` so a poll never takes the index lock, and `--no-ext-diff --no-textconv`. Not a repo (or no folder, or no git) answers `{repo: false, folder, reason}`. A repo answers `{repo: true, root, sig, branch, detached, oid, upstream, ahead, behind, staged, unstaged, untracked, total, shown, limits}`; paths are relative to `root` (the whole repository, as `git status` shows it). Each file: `{path, orig?, code (M A D R C T U ?), status, added, removed, lines (the unified patch from the first @@), binary?, tooBig?, skipped?, truncated? (the patch's full length), size?}`. Untracked files are read directly (a symlink shows its target) and sent as an all-added patch.
- **Caps** (`LIMITS`). 500 files listed; a file over 2 000 changed lines, or an untracked file over 256 KB, is `tooBig`; one patch is cut at 1 500 lines (`truncated`); 20 000 patch lines in all, then `skipped`. Binary (numstat `-`, or a NUL in an untracked file's first 8 KB) is `binary`. The client says each of these in words.
- **Cheap refresh.** `sig` hashes the porcelain v2 status (which carries HEAD and the index hashes) with each changed file's size and mtime. `?since=<sig>` answers `{repo: true, same: true, sig}` when nothing moved, after one `git status` and a stat per changed file. Concurrent identical requests share one answer.
- **Client** (`features/git.js`, `css/git.css`). `draw` builds the pane once and loads; later state pushes change nothing. While the pane is `.on` and the page visible, it polls every 3 s with `since`. The address line's reload asks without `since`. Branch, upstream and ↑ahead ↓behind, then Staged / Changes / Untracked, one fold per file (open by default when there are 12 files or fewer); Expand all / Collapse all; Unified or Side by side, the latter offered only when the pane is 600 px or wider (a `ResizeObserver` decides). A file name opens `root/path` as a pane (`/api/pane/open`); a deleted file's name is plain text. The handle counts the changed files. Folds, the view and the scroll survive every redraw. `rowsOf(lines)` and `pairsOf(rows)` turn a patch into rows and side-by-side pairs.
- **Tests.** `test/git.test.js` (parsers, route, `since`), `test/e2e/git.e2e.js` (not a repo, sections, fold, side by side, open a file, live refresh, phone).

## Browser

`features/browser.js`, `css/browser.css`, `lib/routes/browser.js`.

- **The start page** is the built-in pane `browser` (one per space, like the others): an address field and the space's recent addresses. Going to an address turns that pane into an ordinary `url` pane in place (same id, same place in the strip), so the next Web page tile opens a fresh start page.
- **`POST /api/pane/navigate {space, pane, url}`** takes a `browser` or `url` pane (by id or title) and an address as typed: no scheme gets `https://`, or `http://` for localhost and IP addresses; anything but http(s) with a dotted host or localhost is a 400. It applies `pane.patch` with `{kind: 'url', url, title: host + path, frameable: null, reason: null}`, sends the act `pane.navigate {pane, title, url}`, and reruns `frame.check` in the background. CLI: `aimeros pane navigate <pane> <url>`.
- **`pane.patch` may move a pane**: besides `frameable` and `reason` it takes `kind`, `url` and `title`. A framing verdict carries `url` on the op, and the store drops it when the pane is no longer at that address, so a slow check for the page you left cannot paint the new one.
- **The address line of a url pane is an input** (`panes.js` drawAddr, `input[data-nav]`); `browser.js` listens on `#addr`: Enter navigates, Escape or leaving the field puts the address back. `drawView` refills a pane whose `url` changed (`n.dataset.url`), so the iframe or the refusal card follows.
- **The browser extension** (`extension/`, its README has the protocol): its content script on this page answers a `postMessage` hello with the domains its rule covers in this browser (the server's `settings.extension.unlocked`, as it last read them) and tells about frames the browser refused. A pane's **Unlock** posts the domain to it: it puts the rule in and has the server keep the domain (POST /api/extension/unlock). `panes.js` frames an unlocked domain whatever `frameable` says; a refused one (by the server's check or by the browser) gets the card with `Unlock <domain>` (`data-unlock`, shape `card unlockable`) when the extension is there, `Open in a tab` otherwise.
- **Recent addresses**: `GET /api/browser/recent?space=` → `{recent: [{url, title, at}]}`, newest first, 12 per space, kept in `$AIMEROS_STATE/browser-recent.json`. Only navigations are recorded, not `pane open <url>`.

## Plugins

The contract for a plugin's author is `docs/plugins.md`. This is how it is built.

- **`lib/plugins.js`** is the manager: `create({ROOT, STATE, store, dir, hooks})` → `scan()`, `list()`, `enabled()`, `enable(id, on)`, `setSettings(id, patch)`, `reload(id)`, `health(id)`, `handle(id, method, rest, req)`, `viewFile(id, rel)`, `paneFor(target, {cwd})`, `cli(body)`, `skill(id)`, `skills()`. It emits `change` when the summary of the enabled plugins changes, and `server.js` pushes the state. Pure and exported for tests: `validate(raw, dir)`, `discover(roots)`, `coerce(schema, value)`, `formatTarget`, `parseTarget`, `matchRoute`, `makeRouter`.
- **Found in** `<repo>/plugins/*`, `<repo>/plugins/examples/*`, then `AIMEROS_PLUGINS` (default `~/.aimeros/plugins`), in that order; `source` is `builtin`, `example` or `user`. A second plugin with a taken id is listed with an error and never loaded.
- **`lib/routes/plugins.js`** makes the manager (`ctx.plugins`), adds `model.extra.plugins`, and holds the routes. A backend's routes are dispatched by the manager under `/api/plugins/<id>/`, so they pass the same origin guard as every route.
- **On and settings** are the store's `plugins: {[id]: {on, settings}}`, outside `settings`: `settings` is sent whole to browsers, and a plugin's may hold a secret. `list()` gives `values` (non-secret) and `secrets: {key: true|false}` (set or not).
- **A backend** is `require`d when its plugin is enabled, at boot or by the switch, and never before. Turning it off, a reload, or a changed `plugin.json` calls its `dispose()` and drops every module under the plugin's folder from `require.cache`. A load error is kept as the plugin's `error`; its routes then answer 503.
- **A view** is served from `/plugins/<id>/…`, only from the plugin's `views/` (the real path is checked, so a link out is refused), with `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads`. The iframe carries the same `sandbox`. With no `allow-same-origin` the page's origin is opaque: no access to the app's DOM, storage, cookies or API. `/assets/*` and the font answer `Access-Control-Allow-Origin: null` to an `Origin: null` request, so a sandboxed page can load the bridge as a module and the app's font.
- **The bridge.** `public/next/aimeros-plugin.js` (the view's side, `window.aimeros`) posts `{aimerosPlugin: 1, id, type, …}` to its parent; `public/next/features/plugins.js` answers `{aimerosPlugin: 1, re, ok, result | error, status}` and sends events `{aimerosPlugin: 1, event, data}` (`theme`, `settings`, `visible`, `file`, `link`, `links`). The parent finds the pane by the frame that sent the message (`event.source`), and the plugin by the pane: a message cannot name a plugin. `fetch` is confined to `/api/plugins/<that id>/` after the URL is folded.
- **A plugin pane** is `{kind: "plugin", title, path, url}`: `url` is its target `plugin:<id>/<view>?<query>` (keys sorted, so the same view with the same params is the same pane), `path` the bound file of a `file: true` view, else null. A bound pane is watched like a file pane (`pane.changed` → the view's `file` event) and read and saved through `/api/pane/source` and `/api/pane/save`.
- **`ctx.agent(who)` and `ctx.tell(who, text)`** are hooks the routes file gives the manager (`agent`, `tell`), each called with the plugin's id added to `who`. `who.terminal` is taken as it is; `who.pane` must be a pane whose target is that plugin's, and stands for its `by` (the terminal that opened it; `user` is nobody). The terminal is read fresh (`terminal.get`); it counts as an agent when `agentKind()` knows it or it reports a status app, so a shell is never typed into. `tell` refuses a blocked agent (409) and sends with `terminal.send` without `force`, which waits for a person's unfinished draft and queues behind a turn. The CLI always sends `terminal` with a plugin's verb and with `pane open`, also beside `--space`, so `who` and the pane's `by` name the caller wherever the pane opens.
- **A plugin's skill** may open with front matter; `skillOf()` splits it into the `description` and the notes. `skills()` lists the enabled plugins' notes for `aimeros skill install`, which writes them as skills of the agent's own (`pluginSkill()` in `lib/cli.js`).
- **The CLI** sends any first word that is not one of its own commands to `POST /api/plugin/cli`. The backend's `cli()` answers, else the manifest's verb (its words become the params named in `args`). The server opens the pane through `ctx.panes.open`, so dedupe, `--background` and `by` are those of `pane open`.
- **`plugins/github`**: `lib/ref.js` (what names a pull request; a git remote → owner/repo), `lib/gh.js` (runs `gh api`; maps its failures to 401 not logged in, 503 no gh, the HTTP status otherwise), `lib/queries.js` (GraphQL), `lib/shape.js` (answers → plain objects), `backend.js` (routes, caches, CLI). `AIMEROS_GH` names the program to run as `gh`. `lib/log.js` cuts an Actions job log down to the step that failed. The views are one page, `views/app.html`, for `pr`, `issue` and `prs`: `lib.js` is the logic with no DOM (the diff parser, what counts as generated, the folded lines, the colours of code, the words; also `require`d by the tests), `draw.js` turns the state into HTML, `app.js` holds the state, asks the backend through the bridge, patches the slots that changed and acts on clicks, keys, the drag over line numbers and the swipe. Drafts of a review and viewed marks live in `<dataDir>/local.json` through `/pr/local`. `POST /pr/review` answers 428 without `confirm: true`, and sends the replies that waited after the review itself.
- **`plugins/browser`**: `lib/cdp.js` (the DevTools Protocol over Node's own WebSocket, flat sessions), `lib/chrome.js` (finds the program, starts it headless on 127.0.0.1 with a user-data-dir of the plugin's, takes back its own left running (`chrome.json` in `ctx.dataDir` keeps pid, port and what it was started with; the process carries `--aimeros-browser`), restarts it when it dies, tracks the tabs), `lib/profiles.js` (the profiles of this machine from each `Local State`, the plugin's own, the copy, the lock), `backend.js` (viewers: one protocol session and one screencast per watching pane; `/input`, `/pick`, tabs, follow, the CLI, status, `options` and `configured`). The view is `views/live.html`; `views/lib.js` is its arithmetic (pure, loaded by the tests). `AIMEROS_BROWSER_PORT`, `AIMEROS_BROWSER_BIN` and `AIMEROS_BROWSER_PROFILES` are for tests. Every route of the pane's needs an `Origin` header.
- **`plugins/slack`**: `lib/ref.js` (a permalink → channel, ts, thread; and back), `lib/api.js` (the Web API with the user token: errors made plain, `missing_scope` names the scope, a 429 holds every call until Slack's `Retry-After`; `download()` fetches a file only from `files.slack.com`, without following a redirect), `lib/shape.js` (answers → plain objects; a file's address stays on the server), `backend.js` (routes, caches, drafts and followed threads in `ctx.dataDir/local.json`, the poller, CLI, status). `AIMEROS_SLACK_API` names where Slack is and `AIMEROS_SLACK_POLL_MS` the poller's interval (tests). The views are one page, `views/app.html`, for `thread`, `inbox` and `search`; `views/lib.js` (pure, also loaded by the tests and the backend) turns mrkdwn into HTML and into one plain line, and merges the inbox's lists. `POST /send` needs `confirm: true` and an `Origin` header: the CLI and a script send none.
- **`plugins/gps`**: `views/nav.js` (the arithmetic, shared by the view and the backend: distances, where a fix is along a line, off the route or not, a manoeuvre in words, what is said ahead of a turn), `lib/osm.js` (tiles with their disk cache, Nominatim or Photon, OSRM, Overpass; one call at a time to a host, with a pause), `backend.js` (the fix in memory, `trip.json`, the routes, the verbs, the re-route and what the agent is told), `views/map.js` (Leaflet under a CSS turn, the gestures, the banner, the sheet, the target).
- **`plugins/fly`**: no backend. `views/fly.html` is Fly With Me's page, `views/fly-with-me/` its engine and scenery library as upstream has them (`src/main.js` changed only where a comment says `[aimeros]`), `views/vendor/three/` three.js 0.185.1, `views/music/` Infinitary's ambient player, composer, instruments, styles and loudness meter as plain modules (`ambient.js` is the plugin's own driver; `balance.js` and `loudness.js` are for the tests, which hold each style's rendered loudness to Infinitary's), `views/tilt.js` a phone's angles as a turn and a climb (pure), `views/sound.js` the Sound panel's numbers (pure: the kept record `fly-sound`, what each part plays at, the intensities, the settings it mirrors), and `views/host.js` what joins them to the pane: the engine's `localStorage` records kept in `A.store` and read before the engine is imported, held keys and tilt written into the engine's `control` every frame, `A.on('visible')` → `__fly.setHostHidden`, and the Sound panel, which gives the music its volume and level and the engine its five gains (`__fly.setMix`). `views/package.json` (`"type": "module"`) is there so the tests can import the view's modules. `window.__flyHost.debug()` is the view's reading for tests.
- **Device permissions.** `validate()` keeps a view's `permissions` (`PERMISSIONS` in `lib/plugins.js`: `motion`, `geolocation`, `wake-lock`, `speech`) and leaves the key out when none was asked. The view rides on the state, and `allowFor(view)` in `features/plugins.js` turns the names into the frame's `allow` (`ALLOW`); a view with none gets no `allow` attribute. The served page's `Content-Security-Policy: sandbox` is unchanged. Three of them are also bridge calls that the app's page answers itself (`features/plugins.js`): `position.start`/`position.stop` (`geoWant`, one `watchPosition` while a frame that asked is `shown()`; `geoSync()` runs from `tellVisible()`), `wakeLock.request`/`wakeLock.release` (`wakeWant`, one screen lock, taken again on `visibilitychange`) and `say` (`AM.speech.say` in `features/voice.js`: the app's queue, `false` while a call holds the speech). `may(hit, name)` refuses a view that did not ask.
- **Setup notes.** A manifest's `help` names a Markdown file; `P.help(id)` reads it (on or off) for `GET /api/plugin/help`, and the plugin's page in Settings (`features/plugins.js`, `helpHtml`) renders it with `marked` and `DOMPurify` (no images, forms or styles), opens its links in the browser and gives each fenced block a Copy button.
- **`A.conv`.** The bridge in `features/plugins.js` tells each view the conversation on screen when it belongs to the pane's space (`convFor`), in the answer to `hello` and as a `conv` event when the user goes elsewhere.
- **Links.** `contributes.links` patterns are compiled by `linkPattern()` in `lib/plugins.js` to the source of a regular expression, with the settings filled in and the ones whose `when` is off left out; they ride on the state as `plugins[].links = [{re, view, params}]`. `public/next/links.js` (pure, also imported by the tests) matches an address against them and finds addresses in text. `features/plugins.js` holds `AM.plugins.linkFor(url)` and `openLink(url, space)`, and one capture-phase click listener on the document for the app's own page (chat, markdown panes, notices); it skips modifier keys, `[data-popout]` and `[data-outside]`. An html pane is a sandbox, so `pick-in.js` (already injected there) asks for the patterns (`{aimeros: 'links?'}` → `{aimeros: 'links', links}`), stops a matching click and posts `{aimeros: 'link', url}`; the app opens only what `linkFor` matches, whatever the page says. A plugin's view does the same through the bridge (`openLink`). The terminal has a link provider (`chat.js`) over `urlsIn()`. The address is not part of the pane's target: it waits in `arriving` and reaches the view in the `hello` answer or as a `link` event.
- **Tests.** `boot()` gives each test a plugins folder of its own (`t.pluginsDir`) and a `gh` that does not exist, unless `AIMEROS_GH` is set before it: `test/fixtures/github/fake-gh.js` answers `gh api` from made-up files. It tells two made-up stories: `acme/rocket` (small, fixed) and `kestrel-labs/courier` (`courier/`, what the views are drawn against; `FAKE_GH_STORY=courier` makes the lists courier's, and `FAKE_GH_STATE` names a file where what is posted is kept and read back). `test/plugins.test.js`, `test/plugin-github.test.js`, `test/plugin-github-views.test.js`, `test/e2e/plugins.e2e.js`, `test/e2e/plugin-github.e2e.js`, `test/e2e/plugin-links.e2e.js`, `test/e2e/plugin-tell.e2e.js`. An agent in a test is `test/fixtures/plugins/claude`, a script that keeps the lines typed into it: its name is what makes the terminal an agent's (`boot({spaces: [{argv: [node, <that file>, <out file>]}]})`). In headless Chrome the click made from an emulated tap inside a sandboxed frame lands off by the frame's offset, so the phone tests click inside a view.
