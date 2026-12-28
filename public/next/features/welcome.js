// The first page: with no space yet, where "Pick a terminal." stands it says what a space is and offers to make
// the first one (the sidebar's New space form, features/sidebar.js). While no plugin is on, it also names the
// ones that ship with AimerOS and where to turn them on. With a space, everything is as before.
export function mount(AM) {
  const { esc } = AM.ui;
  const box = document.querySelector('#empty > div'), pick = box.querySelector('p');
  const el = document.createElement('div');
  el.className = 'welcome';
  el.hidden = true;
  el.innerHTML = `<h3>Welcome to AimerOS</h3>
    <p>A space is a folder you work in: its agents, its terminals and the panes beside them.</p>
    <button type="button" class="wbig" id="space-first">Create your first space</button>
    <p class="wplug" hidden></p>`;
  box.appendChild(el);
  const plug = el.querySelector('.wplug');
  el.querySelector('#space-first').onclick = () => AM.emit('space.new');
  plug.onclick = (e) => { if (e.target.closest('button')) AM.emit('settings.open', { section: 'plugins' }); };

  // The names of the plugins that ship with it: asked once, the first time the line is due.
  let builtin = null;
  async function names() {
    builtin = [];
    try { builtin = (await AM.get('/api/plugins')).plugins.filter((p) => p.source === 'builtin').map((p) => p.name); } catch { builtin = null; }
    render();
  }

  function render() {
    const st = AM.state;
    if (!st) return;
    const none = !st.spaces.length;
    document.body.classList.toggle('nospaces', none);
    box.classList.toggle('first', none);
    el.hidden = !none;
    pick.hidden = none;
    const line = none && !(st.plugins || []).length;
    if (line && builtin === null) names();
    plug.hidden = !(line && builtin && builtin.length);
    if (!plug.hidden) plug.innerHTML = `<b>Plugins:</b> ${esc(builtin.join(', '))}. They come built in and start off: turn them on in <button type="button">Settings → Plugins</button>.`;
  }
  AM.on('state', render);
  render();
}
