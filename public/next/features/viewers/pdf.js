import { saveLink } from '../../save.js';

// Native PDF plugins are blocked by the pane's sandbox. Keep only one page bitmap per pane.
export async function pdf(host, url, signal, previous, filename) {
  const lib = await import('./vendor/pdfjs/pdf.min.js');
  if (signal.aborted) return;
  lib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.js', import.meta.url).href;
  const task = lib.getDocument({ url, isEvalSupported: false });
  signal.addEventListener('abort', () => task.destroy(), { once: true });
  const doc = await task.promise;
  if (signal.aborted) return;
  host.innerHTML = '<div class="tools"><button aria-label="Previous page">‹</button><span></span><button aria-label="Next page">›</button><button aria-label="Zoom PDF">Zoom</button></div><div class="sheet"></div>';
  const [back, next, zoom] = host.querySelectorAll('button');
  host.firstElementChild.append(saveLink('Download', url, filename));
  const sheet = host.lastElementChild;
  let page = Math.min(previous || 1, doc.numPages);
  async function paint(number) {
    back.disabled = next.disabled = true;
    const src = await doc.getPage(number);
    const size = src.getViewport({ scale: 1 });
    const scale = Math.min(2.5, 2400 / Math.max(size.width, size.height));
    const viewport = src.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await src.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    src.cleanup();
    sheet.replaceChildren(canvas);
    host.dataset.page = page = number;
    host.querySelector('span').textContent = `${page} / ${doc.numPages}`;
    back.disabled = page === 1;
    next.disabled = page === doc.numPages;
    host.scrollTop = 0;
  }
  function turn(delta) {
    paint(page + delta).catch(() => {
      host.querySelector('span').textContent = 'Page unavailable';
      back.disabled = page === 1;
      next.disabled = page === doc.numPages;
    });
  }
  back.onclick = () => turn(-1);
  next.onclick = () => turn(1);
  zoom.onclick = () => { zoom.textContent = sheet.classList.toggle('wide') ? 'Fit' : 'Zoom'; };
  await paint(page);
}
