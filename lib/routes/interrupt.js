// Esc in the chat (docs/internals.md, "Keyboard shortcuts"): the stop key, sent to an agent in the middle of a
// turn. Only then: the same key on an agent at rest clears its prompt or opens its history, and on a blocked one
// it cancels the question, which is the blocked card's to answer.
const fail = (status, message) => Object.assign(new Error(message), { status });

module.exports = (ctx) => {
  ctx.route('POST', '/api/interrupt', async ({ body }) => {
    const t = body.t || body.terminal;
    if (!t || typeof t !== 'string') throw fail(400, 'need t');
    let term;
    try { term = await ctx.hc.call('terminal.get', { terminal: t }); } catch (e) {
      if (e.data && e.data.kind === 'not_found') throw fail(404, 'no such terminal');
      throw e;
    }
    // Tests (AIMEROS_TEST): the statuses POST /api/test/status set, which terminal.get does not know.
    const st = ctx.fakeStatus && ctx.fakeStatus.has(term.address) ? ctx.fakeStatus.get(term.address) : term.status && term.status.state;
    if (term.state !== 'live') throw fail(409, 'This terminal has finished.');
    if (st !== 'working') throw fail(409, 'It is not in the middle of a turn.');
    await ctx.hc.call('terminal.keys', { terminal: term.address, keys: ['esc'] });
    return { ok: true };
  });
};
