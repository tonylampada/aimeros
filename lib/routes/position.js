// The position of a device, sent by the native app itself (docs/native-shell.md, "The position"). A page is
// frozen when the phone's screen locks, so a view's `A.position` stops there; the app goes on reading the
// position and posts each fix here, as the paired device it is. With each fix it names who asked (`for`): the
// plugins whose views called A.position.start() on that device, as the page told it. A fix is handed to those
// plugins' backends (exports.position, docs/plugins.md) and to nothing else: none is kept here, written to
// disk or logged. The answer says whether anybody still wants the next one, which is how the app learns to stop.
const ID = /^[a-z][a-z0-9-]{1,31}$/;
const FOR_MAX = 8;
const fail = (status, message) => Object.assign(new Error(message), { status });
const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

module.exports = (ctx) => {
  ctx.route('POST', '/api/device/position', async ({ body, req }) => {
    // A view's signature opens its plugin's own routes and nothing else (lib/gate.js); said here too.
    if (req.view) throw fail(403, 'only a paired device sends its position');
    const f = body.fix && typeof body.fix === 'object' ? body.fix : {};
    const lat = num(f.lat, -90, 90), lon = num(f.lon, -180, 180);
    if (lat == null || lon == null) throw fail(400, 'need fix: { lat, lon, accuracy?, heading?, speed?, altitude?, at? }');
    const fix = {
      lat, lon, accuracy: num(f.accuracy, 0, 1e7), heading: num(f.heading, 0, 360), speed: num(f.speed, 0, 1000),
      altitude: num(f.altitude, -1e5, 1e6), at: num(f.at, 0, 1e14) || Date.now(),
      device: req.device ? { id: req.device.id, name: req.device.name } : null,
    };
    const asked = [...new Set((Array.isArray(body.for) ? body.for : []).filter((x) => typeof x === 'string' && ID.test(x)))].slice(0, FOR_MAX);
    const wanted = await Promise.all(asked.map((id) => ctx.plugins.position(id, fix)));
    return { keep: wanted.some(Boolean) };
  });
};
