// The door every request passes (docs/internals.md, "Pairing"): who is asking (lib/auth.js), over what, and for
// what. server.js calls enter() before anything else, for a request and for a websocket's upgrade alike.
//   - plain http from an address that is neither this machine nor a Tailscale one is refused: the key would
//     travel in the clear. A request a proxy on this machine passed on (tailscale serve) is https when it says so.
//   - /v/<signature>/… is a plugin's view (a sandboxed frame sends no cookie): the signature opens that plugin's
//     own files and its own routes, and nothing else.
//   - the pairing page and what it needs are open; everything else needs a device's key, as a cookie or as
//     `Authorization: Bearer`. This machine's address is never trusted without one.
const COOKIE = 'aimeros_key';
const COOKIE_AGE = 400 * 24 * 3600; // what browsers allow at most; it is set again each time the app loads

// What anybody may fetch: the pairing page and its assets, the icons and the manifest a home screen asks for
// with no cookie, and the files a sandboxed frame takes from the app (the plugin bridge, the picker's eye, the
// font). All of them are files of a public repository.
const OPEN = new Set([
  '/pair', '/manifest.json', '/icon.svg', '/mark.svg', '/icon-32.png', '/favicon.ico', '/icon-180.png', '/icon-192.png', '/icon-512.png',
  '/inter.woff2', '/inter-ext.woff2', '/assets/pair.js', '/assets/css/pair.css',
  '/assets/aimeros-plugin.js', '/assets/aimeros-plugin.css', '/assets/pick-in.js',
  '/api/auth/me', '/api/auth/claim',
]);

const address = (req) => String((req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/i, '');
const loopback = (a) => a === '::1' || /^127\./.test(a);
// 100.64.0.0/10 and fd7a:115c:a1e0::/48: the addresses Tailscale gives. Its links are encrypted already.
function tailscale(a) {
  const m = /^100\.(\d+)\./.exec(a);
  return (m ? +m[1] >= 64 && +m[1] <= 127 : false) || /^fd7a:115c:a1e0:/i.test(a);
}
// A request a proxy passed on carries who it came from; one made on this machine itself does not.
const forwarded = (req) => !!(req.headers['x-forwarded-for'] || req.headers['x-forwarded-proto'] || req.headers.forwarded);
function scheme(req) {
  if (req.socket && req.socket.encrypted) return 'https';
  // Only a proxy on this machine is believed.
  const said = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return loopback(address(req)) && said === 'https' ? 'https' : 'http';
}
// The address the browser used, as the page's origin: for the link a pairing code is given with.
function originOf(req) {
  const host = String(req.headers['x-forwarded-host'] && loopback(address(req)) ? req.headers['x-forwarded-host'] : req.headers.host || '').split(',')[0].trim();
  return /^[\w.\-[\]:]+$/.test(host) ? `${scheme(req)}://${host}` : null;
}

function keyOf(req) {
  const bearer = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization || '');
  if (bearer) return { key: bearer[1], how: 'bearer' };
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return { key: part.slice(i + 1).trim(), how: 'cookie' };
  }
  return { key: null, how: null };
}
// HttpOnly: the page's scripts never see the key. Strict: no other site's request carries it (a link from
// another site lands on the pairing page, which sees the device is paired and loads the app itself).
// Secure only over https: http://localhost must keep working.
const cookie = (req, key) => `${COOKIE}=${key || ''}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${key ? COOKIE_AGE : 0}${scheme(req) === 'https' ? '; Secure' : ''}`;

// A page the browser asked for itself, as opposed to a frame's document or a script's fetch.
function isDocument(req, url) {
  if (req.method !== 'GET' || url.pathname.startsWith('/api/')) return false;
  const dest = req.headers['sec-fetch-dest'];
  return dest ? dest === 'document' : /text\/html/.test(req.headers.accept || '');
}

// What a signature can open: a plugin's view files and its routes ("plugin:<id>"), or the files of a pane
// ("pane:<id>": an html page in a pane is a sandboxed frame too).
const VIEW = /^\/v\/([^/]+)(\/.*)$/;
const VIEW_OF = /^\/((?:api\/)?plugins|pane)\/([^/?#]+)(?:\/|$)/;
const scopeOf = (path) => { const m = VIEW_OF.exec(path); return m ? `${m[1] === 'pane' ? 'pane' : 'plugin'}:${m[2]}` : null; };
const SCOPE = /^(plugin|pane):[\w.-]{1,64}$/;

// → { device, how, view, path } when the request may go on (for a view: `view` is its scope and `path` what to
//   serve), or { deny: 'insecure' | 'unpaired' | 'view', status, document }.
function enter(auth, req, url) {
  const from = address(req);
  // Refused over plain http from elsewhere, all but the few open files the page that says so is drawn with.
  if (!auth.off && scheme(req) !== 'https' && !loopback(from) && !tailscale(from)) {
    const drawn = req.method === 'GET' && OPEN.has(url.pathname) && url.pathname !== '/pair' && !url.pathname.startsWith('/api/');
    if (!drawn) return { deny: 'insecure', status: 403, document: isDocument(req, url) };
    return { device: null, how: null, view: null, path: null };
  }
  const raw = String(req.url || '');
  const v = VIEW.exec(raw.split(/[?#]/)[0]);
  if (v) {
    const rest = raw.slice(3 + v[1].length); // what follows /v/<signature>, with its query
    // Where the address leads once `..` is folded, the way the routes will read it, must be where it says it leads.
    let folded = null;
    try { folded = new URL(rest, 'http://x').pathname; } catch {}
    const scope = folded && scopeOf(folded);
    const device = scope && SCOPE.test(scope) && scopeOf(rest.split(/[?#]/)[0]) === scope ? auth.viewCheck(v[1], scope) : null;
    if (!device) return { deny: 'view', status: 403, document: false };
    return { device, how: 'view', view: scope, path: rest };
  }
  const { key, how } = keyOf(req);
  const device = auth.check(key);
  if (device) return { device, how: auth.off ? 'off' : how, view: null, path: null };
  if (OPEN.has(url.pathname)) return { device: null, how: null, view: null, path: null };
  return { deny: 'unpaired', status: 401, document: isDocument(req, url) };
}

module.exports = { enter, cookie, keyOf, scheme, originOf, address, loopback, tailscale, forwarded, isDocument, OPEN, COOKIE, SCOPE };
