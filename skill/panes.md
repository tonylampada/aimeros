## Panes: a file or a page beside the conversation

Open a pane when the user will read or watch something longer than a message: a status page they should watch while you work, a plan they will approve, a result they will read.

```sh
aimeros pane open docs/status.html                 # prints the pane id, e.g. p3k9x2
aimeros pane open https://example.com --title "Example" --background
aimeros pane list                                  # <id>  <kind>  <title>  <path or url>, * marks the active one
aimeros pane switch plan.md                        # by id or by title; prints "switched to <id>"
aimeros pane close plan.md                         # by id or by title; prints "closed <id>"
aimeros pane navigate <id|title> example.com/docs   # a web page pane (or the browser start page) goes there
```

- **What opens.** A path on this machine, relative to your cwd or absolute, or an `http(s)://` URL. Markdown is rendered. HTML runs live with the files beside it, so a page can load its own CSS, scripts and images by relative path. Images, PDF, audio and video show as themselves. A `.excalidraw` file opens as a diagram the user can draw on. Other text and code opens in an editor.
- **A file pane follows its file.** AimerOS reloads the pane each time the file changes on disk. For a status page, open it once and keep rewriting the file.
- **The user can edit a file pane.** Text and code open in an editor; Markdown, HTML and CSV open rendered with a Source toggle to the editor. The user saves with Ctrl/Cmd+S or Save. If you rewrite a file while the user has unsaved edits in its pane, they are asked to reload yours or overwrite with theirs, so say when you change a file they have open. A save from the pane never writes any file but that one.
- **Diagrams: `.excalidraw` files.** `aimeros pane open flow.excalidraw` shows the file on an Excalidraw canvas: the user draws, moves and types on it, with a mouse or a finger, and it saves to the file by itself, about a second after each change. A path that does not exist yet is created as an empty diagram, so the same command gives the user a blank canvas. To draw one yourself, write the file and open it: it is Excalidraw's own JSON (`{"type":"excalidraw","version":2,"elements":[…],"appState":{"viewBackgroundColor":"#ffffff"},"files":{}}`), the format the `excalidraw-diagram` skill produces, so use that skill for the element fields. Give every element an `id`, and every text element a `width` and `height` (Excalidraw drops a text of no size). When you rewrite the file the open canvas takes your version, shape by shape: a shape the user changed in the last second keeps their change, and shapes only you or only they added are all kept. Read the file again before you edit it, since the user's drawing is in it. The user can point at shapes for you with the target button: the reference carries the shape's `id` and its text.
- **Opening the same target again** switches to the pane that is already open and prints its id. Run `pane open` freely.
- **Panes belong to the space.** They stay open across conversations and after you finish, so the next agent in the space sees them in `pane list`. Close a pane when its content is done with.
- **`--background`** opens the pane and leaves the user looking at what they had. Use it for anything they did not just ask to see. Without it the new pane becomes the active one.
- **`--title`** names the pane's handle. The default is the file name, or the URL's host and path.
- **Two panes with the same title** make a title ambiguous: the error lists their ids, and you pick one by id.
- **A site that refuses framing** shows as a card with an "Open in browser" link. For your own output, open the file.
- **`aimeros pane open files`** opens the space's file explorer: its folder as a tree, git-ignored files left out, a filter over the whole folder. The user clicks a file to open it as its own pane. To show the user a file yourself, open the file, not the explorer.
- **`aimeros pane open schedules`** opens the space's built-in Schedules pane (no file behind it; one per space). See [schedules.md](schedules.md).
- **`aimeros pane open git`** opens the space's built-in Changes pane: the branch, ahead/behind its upstream, and every staged, unstaged and untracked file with its diff, refreshed on its own as files change. Read-only. Open it (with `--background` if the user did not ask) when you want the user to review what you changed; you read the changes yourself with `git status` and `git diff`.
- **`aimeros pane open browser`** opens the space's browser start page: an address field and the space's recent addresses. **`aimeros pane navigate <pane> <url>`** sends that start page, or any web page pane, to an address: the same pane, now an ordinary web page pane titled by host and path (it prints `<id> at <url>`). An address without a scheme gets `https://` (`http://` for localhost and IP addresses). Use it to move a page you opened instead of opening another; to show something new beside it, `pane open <url>`.
