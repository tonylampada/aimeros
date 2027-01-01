// The native app around the page, when there is one (docs/native-shell.md). It says what it can do
// (`shell.call`, `shell.save`, `shell.position`, `shell.speech`), takes messages (`shell.post`), and has one place where its
// own arrive (`receive`): they are handed out here by their `type`, so each feature hears its own.
// In a plain browser `shell` is null.
export const shell = window.aimerosShell || null;
const heard = new Map(); // type -> the functions that take it

export function onShell(type, fn) {
  if (!heard.has(type)) heard.set(type, []);
  heard.get(type).push(fn);
}
if (shell) {
  shell.receive = (msg) => {
    if (!msg || typeof msg.type !== 'string') return;
    for (const fn of heard.get(msg.type) || []) { try { fn(msg); } catch (e) { console.error(e); } }
  };
}
