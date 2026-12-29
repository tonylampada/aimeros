// Saving a file to the device: the one way for a picture over the chat, a PDF, a video, a file with no preview.
//  - Inside the app (docs/native-shell.md) the app fetches the file itself and puts up the system's sheet.
//  - On a touch device whose share sheet takes files (an iPhone: Save Image, Save to Files), the file is fetched
//    and handed to it. A link with `download` does nothing useful there.
//  - Anywhere else, the browser's own download.
import { AM } from './core.js';

const touch = () => matchMedia('(hover: none) and (pointer: coarse)').matches;
// Fetched and not handed over yet: { url, file }.
let held = null;

export async function save(url, name) {
  const at = new URL(url, location.href), shell = window.aimerosShell;
  if (shell && shell.save && at.origin === location.origin) return shell.post({ type: 'save', url: at.href, name });
  if (touch() && navigator.canShare) {
    try {
      if (!held || held.url !== at.href) {
        const r = await fetch(at);
        if (!r.ok) throw new Error('unavailable');
        const blob = await r.blob();
        held = { url: at.href, file: new File([blob], name, { type: blob.type }) };
      }
      if (navigator.canShare({ files: [held.file] })) {
        await navigator.share({ files: [held.file] });
        held = null;
        return;
      }
    } catch (e) {
      // Closed without saving.
      if (e.name === 'AbortError') { held = null; return; }
      // The fetch outlasted the tap that asked for it. The file is kept: the next tap hands it over at once.
      if (e.name === 'NotAllowedError' && held) return AM.ui.toast('Ready. Tap again to save.');
    }
  }
  const a = document.createElement('a');
  a.href = at.href;
  a.download = name;
  a.click();
}

// A link that saves: it keeps its address, for a middle click or a long press.
export function saveLink(text, url, name) {
  const a = document.createElement('a');
  a.textContent = text;
  a.href = url;
  a.download = name;
  a.onclick = (e) => { e.preventDefault(); save(url, name); };
  return a;
}
