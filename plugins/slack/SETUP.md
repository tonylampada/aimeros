The plugin reads Slack as you, with a token of a Slack app that you create for yourself. It takes about three minutes, and nothing is shared with anyone: the app lives in your workspace and its token stays on the machine that runs AimerOS.

### 1. Create the app

1. Open [api.slack.com/apps](https://api.slack.com/apps?new_app=1) and press **Create New App**.
2. Choose **From a manifest** (Slack sometimes labels it **Paste a manifest**).
3. Pick the workspace, then paste this manifest in place of the one shown (the **YAML** tab) and press **Next**, then **Create**:

```yaml
display_information:
  name: AimerOS
  description: Reads my Slack in AimerOS
oauth_config:
  scopes:
    user:
      - channels:history
      - groups:history
      - im:history
      - mpim:history
      - channels:read
      - groups:read
      - im:read
      - mpim:read
      - users:read
      - search:read
      - files:read
      - emoji:read
      - reactions:write
      - chat:write
      - files:write
      - usergroups:read
settings:
  org_deploy_enabled: false
  socket_mode_enabled: false
  token_rotation_enabled: false
```

### 2. Install it to the workspace

1. In the app's page, open **Install App** in the sidebar (or **OAuth & Permissions**) and press **Install to Workspace**, then **Allow**.
2. If the workspace asks for approval, the button reads **Request to Install**: an admin has to approve the app first. Slack tells you when they did; then install it.

### 3. Paste the token

1. Still in the app's page, open **OAuth & Permissions**. Under **OAuth Tokens**, copy the **User OAuth Token**. It starts with `xoxp-`.
2. Paste it in the **Token** field below and press Enter.
3. **Status** above should now read "Connected as *you* in *your workspace*". If it names a missing scope, add it under **OAuth & Permissions → User Token Scopes**, press **Reinstall to Workspace**, and paste the new token.

### What the scopes are for

| Scope | Used for |
|---|---|
| `channels:history`, `groups:history`, `im:history`, `mpim:history` | Reading a channel or a thread: a public channel, a private one, a direct message, a group message |
| `channels:read`, `groups:read`, `im:read`, `mpim:read` | A conversation's name and topic, finding a channel by its name, and which direct messages are unread |
| `users:read` | Names and pictures |
| `search:read` | Search, and the inbox's mentions and bookmarks |
| `files:read` | Pictures and files of a message |
| `emoji:read` | The emoji your workspace made (`:its-own:`), shown as pictures. Without it they stay as their names |
| `reactions:write` | Adding a reaction to a message, or taking yours back, when you tap one |
| `chat:write` | Posting a reply or a message, as you, when you press Send and confirm |
| `files:write` | A picture or a file that goes with a reply or a message you send. Without it everything else works; attaching one says the scope is missing |
| `usergroups:read` | The workspace's groups of people (`@team`), so a draft can name one and the box lists them when you type `@`. Without it everything else works, and a group's name stays text |

### Good to know

- The token does not expire. To take the plugin's access away, remove the app in its page (**Basic Information → Delete App**), or clear the Token field here.
- It is a **user** token: the plugin sees what you see, and a reply, a message or a reaction is yours. There is no bot.
- A scope added later (the status names one that is missing, as it does for `files:write` on an app made before the plugin could attach files): add it under **OAuth & Permissions → User Token Scopes**, press **Reinstall to Workspace**, and paste the token again if it changed.
- An app you install in your own workspace keeps Slack's ordinary rate limits. Slack's lower limits of 2025 are for apps distributed to other workspaces.
