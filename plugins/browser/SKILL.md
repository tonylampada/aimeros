---
description: A real Chrome on this machine that you drive and the user watches live in a pane, and can take over. Use it for any browsing the user may want to see or help with ("open this site", "abre o navegador", "log in for me", "deixa eu ver o que você está fazendo no browser"), and whenever a login, a captcha or a 2FA code stands in your way: the user does that part in the pane. Run `aimeros browser endpoint` for its CDP address.
---

# Browser

One shared Chrome runs headless on the machine that runs AimerOS. You drive it through the Chrome DevTools Protocol (CDP); the user sees the same page, live, in the **Browser** pane, and can click, type, paste and scroll in it. Use this browser instead of starting one of your own, so the user can watch and step in.

```sh
aimeros browser endpoint        # prints the CDP address, e.g. http://127.0.0.1:9333 (starts Chrome when needed)
aimeros browser open [url]      # opens the pane beside the conversation; with a url, goes there first
aimeros browser status          # running or not, the profile, the tabs
```

## Connect your tool to it

Use the address `aimeros browser endpoint` prints (the port is a setting; `9333` unless changed).

| Tool | How |
|---|---|
| Playwright MCP | Its server must have been started with `--cdp-endpoint http://127.0.0.1:9333`. If your browser tools open a browser of their own instead, you are not on the shared one: tell the user (the one-line change is in Settings → Plugins → Browser → How to set this up), and use one of the rows below meanwhile. |
| agent-browser | `agent-browser --cdp 9333 open https://example.com`, then `agent-browser --cdp 9333 snapshot`, `click`, `fill`… (or `agent-browser connect 9333` once). |
| Chrome DevTools MCP | Started with `--browser-url=http://127.0.0.1:9333`. |
| A script | `const browser = await chromium.connectOverCDP('http://127.0.0.1:9333'); const page = browser.contexts()[0].pages()[0];` (Playwright), or `puppeteer.connect({ browserURL })`. |

- Work in the tabs that are there, or open a new one. Do not close the browser (`browser.close()` on a CDP connection only disconnects, which is fine) and do not close tabs you did not open.
- The pane follows the tab where something last happened. `aimeros browser open` makes sure the user has the pane.
- It is one browser with one profile: what the user logged in to is logged in for you too. That is the point, and the reason for the rules below.

## Rules

- **Never type the user's passwords, 2FA codes or card numbers**, even if you know them or find them. When a page asks for one, open the pane (`aimeros browser open`) and ask the user to do it there: "please log in in the Browser pane and tell me when you're done". The same for a captcha.
- What the user types or pastes in the pane goes to the page and never to you. Do not ask for a password in chat so that you can type it. On a phone the pane has a paste button for it (the clipboard icon beside the keyboard).
- Do not read, export or copy the profile's cookies, saved passwords or storage, and do not point another tool at the profile's folder.
- Do not change the debugging port's reach: it listens on 127.0.0.1 only.
- The user may be driving at the same time (the pane says who is). If the page changes under you, look again (a fresh snapshot) before the next action instead of fighting for the mouse.
- You cannot see the pane or use it: the picture and the input routes answer only the user's browser. Your eyes are your own tool's snapshot or screenshot.

## When the user points at something

A reference from the pane's ◎ arrives as `<pane-ref … label="Browser · <page title> · <element>" url="<page address>">text · selector: <css></pane-ref>`: the element's role and name, its text, and a CSS selector you can use on that page in the shared browser.
