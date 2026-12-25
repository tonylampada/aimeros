# GitHub plugin

Shows a pull request or an issue in a pane beside the conversation, through the `gh` CLI that is logged in on the machine that runs AimerOS. Use it when the user asks to see, open or review a PR or an issue ("open PR 123 beside me").

```sh
aimeros gh pr 123                                   # a number: the repo is your folder's git remote, else the space folder's
aimeros gh pr acme/rocket#123                       # or owner/repo#n
aimeros gh pr https://github.com/acme/rocket/pull/123   # or the URL
aimeros gh issue 45                                 # an issue, named the same three ways
aimeros gh prs                                      # the list: the user's PRs, review requests, the repo's open ones
aimeros gh prs --search "org:acme author:app/acme-bot"   # one list across repos: any search of GitHub's, with each PR's labels
```

- Each prints the pane id. `--background` opens it without taking the user away from what they look at; `--space <s>` picks another space; `--title <t>` names the handle.
- The same PR opened twice is one pane (`plugin:github/pr?n=123&repo=acme/rocket`).
- `--search` takes GitHub's search syntax (`org:`, `repo:`, `author:name`, `author:app/<bot>`, `label:x`, `is:merged`, words). Open pull requests, the last updated first, unless the query says otherwise. Narrow it with one more qualifier: `aimeros gh prs --search "org:acme author:app/acme-bot label:bot-deps"`. The user can edit the search in the pane's field, and click a label to add it.
- You read and write GitHub yourself with `gh` as usual. The pane is for the user: comments and reviews are posted from it by them, after they confirm.
- Merging is the user's: the pane has Merge, Ready for review and auto-merge buttons, each asking before it acts. There is no `aimeros gh` verb for them, and the plugin's routes refuse a call that is not the pane's. To get a pull request merged, open it (`aimeros gh pr …`) and tell the user it is ready; do not merge it yourself unless they asked you to.
- A link to a pull request or an issue on github.com that you write in the chat opens in this pane when the user clicks it, on the file or comment it names (`…/pull/123/files#diff-…`, `#discussion_r…`). So link to the exact place.
- The user can hand you a review thread or a failing check with "Send to chat": it arrives as a message with the code or the log in it.
- "gh is not logged in": the user runs `gh auth login` on that machine. The status is in Settings → Plugins.
