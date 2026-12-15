const { merge, effective, defaults } = require('../voice');
const sounds = require('../sounds');

module.exports = (ctx) => {
  const { store } = ctx;
  // Record even an empty first boot, so later environment changes cannot re-enable voice.
  if (!store.state.settings) store.apply({ op: 'settings', settings: { voice: defaults(process.env) } });

  // Sounds of a space: the global ones under its override; `?space=` or `?terminal=`, else the global ones.
  function soundsFor(url) {
    const all = sounds.global(store.state.settings);
    const { space, terminal } = Object.fromEntries(url.searchParams);
    const override = (space || terminal) && ctx.spaceFor({ space, terminal }).sounds;
    return override ? { ...all, ...override } : all;
  }

  ctx.route('GET', '/api/settings', ({ url }) => ({ voice: effective(ctx, url), sounds: soundsFor(url) }));
  ctx.route('PATCH', '/api/settings', ({ body }) => {
    const now = store.state.settings;
    const voice = body.voice === undefined ? now.voice : merge(now.voice, body.voice);
    const next = { ...now, voice };
    if (body.sounds !== undefined) next.sounds = sounds.mergeSounds(sounds.global(now), body.sounds);
    const { settings } = store.apply({ op: 'settings', settings: next });
    ctx.broadcast({ type: 'settings', settings });
    return settings;
  });
  ctx.route('PATCH', '/api/space/voice', ({ body }) => {
    const space = ctx.spaceFor(body);
    const voice = body.voice === null ? null : merge(space.voice || {}, body.voice);
    store.apply({ op: 'space.voice', space: space.id, voice });
    return { space: space.id, voice };
  });
  // `{on: false}` silences the space; a null field goes back to the global one; null brings all of them back.
  ctx.route('PATCH', '/api/space/sounds', ({ body }) => {
    const space = ctx.spaceFor(body);
    let value = null;
    if (body.sounds !== null) {
      const p = body.sounds && typeof body.sounds === 'object' ? body.sounds : null;
      const set = p && Object.fromEntries(Object.entries(p).filter(([, v]) => v !== null));
      value = sounds.mergeSounds(space.sounds || {}, set ?? body.sounds);
      for (const [k, v] of Object.entries(p || {})) if (v === null) delete value[k];
      if (!Object.keys(value).length) value = null;
    }
    store.apply({ op: 'space.sounds', space: space.id, sounds: value });
    return { space: space.id, sounds: value };
  });
};
