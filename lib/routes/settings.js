const { merge, mergeSpace, effective, defaults } = require('../voice');
const sounds = require('../sounds');
const push = require('../push');
const ext = require('../extension-settings');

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

  // Push from a space: the global switch under its override.
  function pushFor(url) {
    const { space, terminal } = Object.fromEntries(url.searchParams);
    return push.of(store.state.settings, (space || terminal) ? ctx.spaceFor({ space, terminal }) : null);
  }

  // `extension` is global only (lib/extension-settings.js): the same whatever space is asked for.
  ctx.route('GET', '/api/settings', ({ url }) => ({ voice: effective(ctx, url), sounds: soundsFor(url), push: pushFor(url), extension: ext.global(store.state.settings) }));
  ctx.route('PATCH', '/api/settings', ({ body }) => {
    const now = store.state.settings;
    const voice = body.voice === undefined ? now.voice : merge(now.voice, body.voice);
    const next = { ...now, voice };
    if (body.sounds !== undefined) next.sounds = sounds.mergeSounds(sounds.global(now), body.sounds);
    if (body.push !== undefined) next.push = push.merge(push.global(now), body.push);
    if (body.extension !== undefined) next.extension = ext.merge(ext.stored(now), body.extension);
    const { settings } = store.apply({ op: 'settings', settings: next });
    ctx.broadcast({ type: 'settings', settings });
    return settings;
  });
  ctx.route('PATCH', '/api/space/voice', ({ body }) => {
    const space = ctx.spaceFor(body);
    // Only the voice and the language: anything else is global (lib/voice.js, SPACE_KEYS).
    let voice = body.voice === null ? null : mergeSpace(space.voice, body.voice);
    if (voice && !Object.keys(voice).length) voice = null;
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
  // `{on: false}` mutes the space's pushes, `{on: true}` keeps them on whatever the global switch says; null inherits.
  ctx.route('PATCH', '/api/space/push', ({ body }) => {
    const space = ctx.spaceFor(body);
    const p = body.push;
    const value = p === null || (p && p.on === null) ? null : push.mergeSpace({}, p);
    store.apply({ op: 'space.push', space: space.id, push: value });
    return { space: space.id, push: value };
  });
};
