// A picture or a video of the conversation, shown over the app. It never leaves the page, so there is always a
// way back: a link to the bare file has none in the iPhone app or in a Home-screen app.
import { AM } from '../core.js';
import { save } from '../save.js';

let box, stage, shown;

function make() {
  const { icon } = AM.ui;
  box = document.createElement('div');
  box.id = 'lightbox';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.innerHTML = `<div class="lbar"><span class="lname"></span><button data-save>${icon('download')}Save</button><button data-close aria-label="Close">${icon('x')}</button></div><div class="lstage"></div>`;
  stage = box.lastElementChild;
  // #overlays: the keyboard shortcuts stand down while something is there (keys.js).
  document.querySelector('#overlays').append(box);
  box.addEventListener('click', (e) => {
    if (e.target.closest('[data-save]')) save(shown.src, shown.name);
    else if (e.target.closest('[data-close]') || e.target === stage) close();
    else if (e.target.tagName === 'IMG') size(e.target, e.target.classList.contains('zoomed') ? 0 : e.target.offsetWidth * 2.5);
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !box.hidden) { e.stopPropagation(); close(); } }, true);
  // Two fingers size the picture; the stage scrolls to move around it.
  let pinch = null;
  const gap = (e) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
  stage.addEventListener('touchstart', (e) => {
    const img = stage.querySelector('img');
    pinch = img && e.touches.length === 2 ? { img, gap: gap(e), width: img.offsetWidth } : null;
  }, { passive: true });
  stage.addEventListener('touchmove', (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    size(pinch.img, pinch.width * gap(e) / pinch.gap);
  }, { passive: false });
}

// Wider than it fits, up to six times; at its fitted width or under, back to fitting.
function size(img, width) {
  if (!img.dataset.fit) img.dataset.fit = img.offsetWidth;
  const fit = +img.dataset.fit;
  const on = width > fit * 1.05;
  img.classList.toggle('zoomed', on);
  img.style.width = on ? Math.min(width, fit * 6) + 'px' : '';
}

export function show(src, name, video) {
  if (!box) make();
  const media = document.createElement(video ? 'video' : 'img');
  if (video) { media.controls = true; media.playsInline = true; } else media.alt = name;
  media.src = src;
  stage.replaceChildren(media);
  box.querySelector('.lname').textContent = name;
  shown = { src, name };
  box.hidden = false;
  box.querySelector('[data-close]').focus();
}

function close() {
  box.hidden = true;
  stage.replaceChildren();
}
