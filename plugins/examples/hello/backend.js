// The backend of the example plugin (docs/plugins.md). It is loaded only while the plugin is enabled, and
// runs inside the AimerOS server as the user: keep credentials here, never in a view.
//
// routes(router, ctx): the routes live under /api/plugins/hello/. A handler gets { query, body, params } and
// returns what to send as JSON; ctx.fail(status, message) is a refusal.
exports.routes = (router, ctx) => {
  router.get('/greet', ({ query }) => {
    const { greeting, shout } = ctx.settings();
    const line = `${greeting}, ${String(query.name || 'world').slice(0, 80)}`;
    return { line: shout ? `${line.toUpperCase()}!` : `${line}.` };
  });
  // ctx.exec runs a program with its arguments (never a shell) and resolves { code, stdout, stderr }.
  router.get('/host', async () => ({ host: (await ctx.exec('uname', ['-sr'])).stdout.trim() }));
};

// cli(verb, { args, cwd, who }, ctx): what `aimeros hello <verb> …` does. Return { open: { view, params, title } }
// to open a view, { out } to print lines, both, or nothing to let the manifest's verb do its default.
exports.cli = (verb, { args }) => {
  if (verb === 'greet') return { open: { view: 'hello', params: { name: args.join(' ') || 'world' } }, out: `greeting ${args.join(' ') || 'world'}` };
};

// status(ctx): one line for Settings → Plugins.
exports.status = (ctx) => ({ ok: true, text: `Ready: says “${ctx.settings().greeting}”` });
