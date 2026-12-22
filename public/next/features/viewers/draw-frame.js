// Inside a diagram pane's iframe (draw-frame.html): loads React and Excalidraw (vendor/README.md) and mounts
// one canvas. This is the only script that knows React exists. The page that made the frame is the same
// origin and drives it through window.draw: features/viewers/drawing.js holds all the logic, this only mounts.
(() => {
  const V = '/assets/features/viewers/vendor/';
  // The fonts and the lazy chunk are beside the bundle, and it reads this before it starts.
  window.EXCALIDRAW_ASSET_PATH = V + 'excalidraw/';
  const load = (src, there) => new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = V + src;
    s.onload = () => (there() ? ok() : no(new Error('The diagram editor did not start.')));
    s.onerror = () => no(new Error('The diagram editor could not be loaded.'));
    document.head.append(s);
  });

  // mount({ initialData, theme, name, viewMode, onChange }) → { api, setTheme(theme), unmount() }
  function mount(opts) {
    const { React, ReactDOM, ExcalidrawLib: lib } = window;
    return new Promise((ok, no) => {
      const root = ReactDOM.createRoot(document.getElementById('root'));
      let props;
      // No JSX without a build step: createElement by hand.
      const render = () => root.render(React.createElement(lib.Excalidraw, props));
      props = {
        initialData: opts.initialData,
        theme: opts.theme,
        name: opts.name,
        viewModeEnabled: !!opts.viewMode,
        // The frame holds nothing but the canvas, so its keys are the canvas's. It never takes the focus by itself.
        handleKeyboardGlobally: true,
        autoFocus: false,
        // The file is the pane's: no "open" that would swap the scene under it, and the theme is the app's.
        UIOptions: { canvasActions: { loadScene: false, saveToActiveFile: false, toggleTheme: false } },
        onChange: opts.onChange,
        excalidrawAPI: (api) => ok({
          api,
          setTheme(theme) { props = { ...props, theme }; render(); },
          unmount() { root.unmount(); },
        }),
      };
      try { render(); } catch (e) { no(e); }
    });
  }

  const ready = load('react.production.min.js', () => window.React)
    .then(() => load('react-dom.production.min.js', () => window.ReactDOM))
    .then(() => load('excalidraw/excalidraw.production.min.js', () => window.ExcalidrawLib))
    .then(() => ({ lib: window.ExcalidrawLib, mount }));
  ready.catch(() => {});
  window.draw = { ready };
})();
