// The GPS plugin's dealings with other servers: map tiles, geocoding (Nominatim or Photon), routes (OSRM) and
// places of a kind (Overpass). They are public services run by volunteers, so every call from here says who
// asks (a User-Agent of the plugin's own), is kept (tiles on disk, answers in memory), and waits its turn: one
// call a second to a geocoder, a router or Overpass, a few tiles at a time. Nothing asked or answered is logged.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const N = require('../views/nav');

const fail = (status, message) => Object.assign(new Error(message), { status });
const TILE_TTL = 7 * 24 * 3600 * 1000; // a tile is kept a week before it is asked for again (OSM's tile policy)
const TILE_MEM = 300; // tiles kept in memory
const TILES_AT_ONCE = 4;
const ANSWER_TTL = 3600 * 1000, ANSWERS = 300;

// What an OSM tag says a place is, for the few kinds a driver asks for. The words are matched whole, lower case.
const KINDS = [
  { tag: ['amenity', 'fuel'], words: ['fuel', 'gas', 'gas station', 'petrol', 'petrol station', 'gasolina', 'posto', 'posto de gasolina', 'combustível', 'combustivel'], name: 'fuel' },
  { tag: ['amenity', 'charging_station'], words: ['charging', 'charger', 'ev', 'ev charger', 'charging station', 'carregador', 'recarga', 'eletroposto'], name: 'charging station' },
  { tag: ['amenity', 'pharmacy'], words: ['pharmacy', 'drugstore', 'farmácia', 'farmacia'], name: 'pharmacy' },
  { tag: ['amenity', 'restaurant'], words: ['restaurant', 'restaurante', 'food', 'comida'], name: 'restaurant' },
  { tag: ['amenity', 'fast_food'], words: ['fast food', 'lanchonete', 'lanche'], name: 'fast food' },
  { tag: ['amenity', 'cafe'], words: ['cafe', 'café', 'coffee', 'cafeteria'], name: 'café' },
  { tag: ['shop', 'bakery'], words: ['bakery', 'padaria'], name: 'bakery' },
  { tag: ['shop', 'supermarket'], words: ['supermarket', 'grocery', 'supermercado', 'mercado'], name: 'supermarket' },
  { tag: ['amenity', 'parking'], words: ['parking', 'car park', 'estacionamento'], name: 'parking' },
  { tag: ['amenity', 'hospital'], words: ['hospital', 'emergency', 'pronto socorro'], name: 'hospital' },
  { tag: ['amenity', 'atm'], words: ['atm', 'cash', 'caixa eletrônico', 'caixa eletronico'], name: 'ATM' },
  { tag: ['amenity', 'bank'], words: ['bank', 'banco'], name: 'bank' },
  { tag: ['amenity', 'toilets'], words: ['toilet', 'toilets', 'restroom', 'bathroom', 'banheiro'], name: 'toilets' },
  { tag: ['tourism', 'hotel'], words: ['hotel', 'hotels'], name: 'hotel' },
  { tag: ['amenity', 'police'], words: ['police', 'polícia', 'policia'], name: 'police' },
  { tag: ['highway', 'rest_area'], words: ['rest area', 'rest stop', 'área de descanso', 'area de descanso'], name: 'rest area' },
];
const kindOf = (what) => { const w = String(what || '').trim().toLowerCase().replace(/s$/, ''); return KINDS.find((k) => k.words.includes(w) || k.words.includes(String(what || '').trim().toLowerCase())) || null; };

// A setting that names a server → its address without a closing slash, or a refusal that says which setting.
function server(value, label) {
  let u;
  try { u = new URL(String(value || '').trim()); } catch { throw fail(400, `${label}: not a web address (Settings → Plugins → GPS)`); }
  if (!/^https?:$/.test(u.protocol)) throw fail(400, `${label}: an http(s) address`);
  return String(value).trim().replace(/\/+$/, '');
}

function create(ctx, { version = '0', pace = 1100, now = Date.now } = {}) {
  const set = () => ctx.settings();
  // Who asks, as the services' rules want it said: the program, and a way to reach whoever runs it when the
  // user gave one. Never the user's name or address unless they typed it into "Contact".
  const agent = () => { const c = String(set().contact || '').replace(/[\r\n]/g, ' ').trim().slice(0, 120); return `AimerOS-GPS/${version}${c ? ` (${c})` : ' (a self-hosted AimerOS plugin)'}`; };

  // ---------- one call at a time to each host, with a pause between ----------
  const lines = new Map(); // host -> the promise the next call waits on
  const paced = (host, fn) => {
    const prev = lines.get(host) || Promise.resolve();
    const mine = prev.then(fn, fn);
    const gap = mine.then(() => {}, () => {}).then(() => (pace > 0 ? new Promise((r) => { const t = setTimeout(r, pace); if (t.unref) t.unref(); }) : null));
    lines.set(host, gap);
    gap.then(() => { if (lines.get(host) === gap) lines.delete(host); });
    return mine;
  };
  async function ask(url, { method = 'GET', body, headers = {}, timeout = 15000, wait = true, binary = false } = {}) {
    const u = new URL(url);
    const go = async () => {
      let r;
      try { r = await fetch(u, { method, body, headers: { 'user-agent': agent(), accept: binary ? 'image/*' : 'application/json', ...headers }, signal: AbortSignal.timeout(timeout), redirect: 'follow' }); }
      catch (e) { throw fail(e.name === 'TimeoutError' ? 504 : 502, `${u.host} did not answer${e.name === 'TimeoutError' ? ` in ${Math.round(timeout / 1000)} s` : ''}`); }
      if (r.status === 429) throw fail(429, `${u.host} says it is asked too often: wait a little`);
      if (!r.ok) throw fail(r.status === 404 ? 404 : 502, `${u.host} answered ${r.status}`);
      if (binary) return { body: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') || '' };
      try { return await r.json(); } catch { throw fail(502, `${u.host} did not answer in JSON`); }
    };
    return wait ? paced(u.host, go) : go();
  }
  // Answers kept for an hour: the same question twice is one call.
  const kept = new Map();
  async function cached(key, fn) {
    const hit = kept.get(key);
    if (hit && now() - hit.at < ANSWER_TTL) return hit.v;
    const v = await fn();
    kept.delete(key); kept.set(key, { at: now(), v });
    if (kept.size > ANSWERS) kept.delete(kept.keys().next().value);
    return v;
  }

  // ---------- tiles ----------
  const mem = new Map(), flying = new Map(), queue = [];
  let busy = 0, written = 0;
  const tileRoot = () => path.join(ctx.dataDir, 'tiles');
  const typeOf = (b) => (b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b.slice(0, 4).toString('latin1') === 'RIFF' ? 'image/webp' : b.slice(0, 3).toString('latin1') === 'GIF' ? 'image/gif' : null);
  const slot = () => new Promise((ok) => { const go = () => { busy++; ok(); }; if (busy < TILES_AT_ONCE) go(); else queue.push(go); });
  const free = () => { busy--; const next = queue.shift(); if (next) next(); };
  // The oldest tiles go when the folder passes the "Tile cache" setting.
  function prune() {
    const max = Math.max(10, Number(set().tileCacheMB) || 200) * 1024 * 1024, files = [];
    const walk = (d) => { let names = []; try { names = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const n of names) { const f = path.join(d, n.name); if (n.isDirectory()) walk(f); else { try { const s = fs.statSync(f); files.push({ f, size: s.size, at: s.mtimeMs }); } catch {} } } };
    walk(tileRoot());
    let total = files.reduce((a, x) => a + x.size, 0);
    if (total <= max) return;
    for (const x of files.sort((a, b) => a.at - b.at)) { if (total <= max * 0.8) break; try { fs.unlinkSync(x.f); total -= x.size; } catch {} }
  }
  async function tile(z, x, y) {
    [z, x, y] = [z, x, y].map((v) => (/^\d{1,8}$/.test(String(v)) ? Number(v) : NaN));
    if (!(z >= 0 && z <= 22 && x >= 0 && y >= 0 && x < 2 ** z && y < 2 ** z)) throw fail(400, 'no such tile');
    const tpl = String(set().tileServer || '').trim();
    if (!/^https?:\/\/[^\s]+$/.test(tpl) || !/\{z\}/.test(tpl) || !/\{x\}/.test(tpl) || !/\{y\}/.test(tpl)) throw fail(400, 'Tile server: an address with {z}, {x} and {y} (Settings → Plugins → GPS)');
    const key = `${crypto.createHash('sha1').update(tpl).digest('hex').slice(0, 10)}/${z}/${x}/${y}`;
    const hit = mem.get(key);
    if (hit) { mem.delete(key); mem.set(key, hit); return hit; }
    if (flying.has(key)) return flying.get(key);
    const file = path.join(tileRoot(), key);
    const keep = (t) => { mem.set(key, t); if (mem.size > TILE_MEM) mem.delete(mem.keys().next().value); return t; };
    const job = (async () => {
      let old = null;
      try { const st = fs.statSync(file), body = fs.readFileSync(file), type = typeOf(body); if (type) { old = { body, type }; if (now() - st.mtimeMs < TILE_TTL) return keep(old); } } catch {}
      await slot();
      try {
        const url = tpl.replace('{s}', 'abc'[(x + y) % 3]).replace('{z}', z).replace('{x}', x).replace('{y}', y).replace('{r}', '');
        const got = await ask(url, { binary: true, wait: false });
        const type = typeOf(got.body);
        if (!type || got.body.length > 4 * 1024 * 1024) throw fail(502, 'the tile server did not send a picture');
        try { fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); fs.writeFileSync(file, got.body, { mode: 0o600 }); if (++written % 400 === 0) prune(); } catch {}
        return keep({ body: got.body, type });
      } catch (e) {
        if (old) return keep(old); // an old tile is better than a hole in the map
        throw e;
      } finally { free(); }
    })();
    flying.set(key, job);
    job.then(() => flying.delete(key), () => flying.delete(key));
    return job;
  }

  // ---------- geocoding ----------
  const place = (lat, lon, name, more = {}) => ({ lat: Number(lat), lon: Number(lon), name: String(name || '').replace(/\s+/g, ' ').trim().slice(0, 160) || N.fmtLatLon(lat, lon), ...more });
  // A Nominatim address, short: the thing's own name, the street and number, the district or the town.
  function nominatimName(r) {
    const a = r.address || {};
    const street = [a.road || a.pedestrian || a.footway || a.path, a.house_number].filter(Boolean).join(' ');
    const town = a.suburb || a.neighbourhood || a.city_district || a.village || a.town || a.city || a.municipality || a.county;
    const own = r.name || a.amenity || a.shop || a.tourism || a.building;
    const parts = [own && own !== street ? own : null, street || null, town && town !== own ? town : null].filter(Boolean);
    return parts.length ? [...new Set(parts)].join(', ') : String(r.display_name || '').split(',').slice(0, 3).join(',');
  }
  const photonName = (p) => [...new Set([p.name, [p.street, p.housenumber].filter(Boolean).join(' '), p.district || p.city || p.county].filter(Boolean))].join(', ');
  // Words → up to `limit` places, the nearest to `near` ([lat, lon]) first when the service can lean that way.
  async function search(q, { near, limit = 5, box } = {}) {
    q = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!q) throw fail(400, 'search for what?');
    const s = set(), base = server(s.geocodeServer, 'Geocoding server');
    return cached(`s|${s.geocoder}|${base}|${q}|${near ? near.map((v) => v.toFixed(2)).join(',') : ''}|${box ? box.join(',') : ''}|${limit}`, async () => {
      if (s.geocoder === 'photon') {
        const u = new URLSearchParams({ q, limit: String(limit) });
        if (near) { u.set('lat', near[0]); u.set('lon', near[1]); }
        if (box) u.set('bbox', [box[1], box[0], box[3], box[2]].join(','));
        const r = await ask(`${base}/api?${u}`);
        return ((r && r.features) || []).map((f) => place(f.geometry.coordinates[1], f.geometry.coordinates[0], photonName(f.properties || {}), { kind: (f.properties || {}).osm_value || '' }));
      }
      const u = new URLSearchParams({ q, format: 'jsonv2', addressdetails: '1', limit: String(limit) });
      // A box: [south, west, north, east]. `bounded` keeps the answers inside it; without, it only leans.
      const vb = box || (near ? [near[0] - 0.6, near[1] - 0.6, near[0] + 0.6, near[1] + 0.6] : null);
      if (vb) u.set('viewbox', [vb[1], vb[2], vb[3], vb[0]].join(','));
      if (box) u.set('bounded', '1');
      if (s.lang && s.lang !== 'en') u.set('accept-language', s.lang);
      const r = await ask(`${base}/search?${u}`);
      return (Array.isArray(r) ? r : []).map((x) => place(x.lat, x.lon, nominatimName(x), { kind: x.type || '' }));
    });
  }
  // A point → the name of where it is, or null when the service knows none.
  async function reverse(lat, lon) {
    const s = set(), base = server(s.geocodeServer, 'Geocoding server');
    return cached(`r|${s.geocoder}|${base}|${Number(lat).toFixed(4)},${Number(lon).toFixed(4)}`, async () => {
      if (s.geocoder === 'photon') {
        const r = await ask(`${base}/reverse?${new URLSearchParams({ lat, lon })}`);
        const f = r && r.features && r.features[0];
        return f ? photonName(f.properties || {}) || null : null;
      }
      const u = new URLSearchParams({ lat, lon, format: 'jsonv2', addressdetails: '1', zoom: '18' });
      if (s.lang && s.lang !== 'en') u.set('accept-language', s.lang);
      const r = await ask(`${base}/reverse?${u}`);
      return r && !r.error ? nominatimName(r) || null : null;
    });
  }

  // ---------- a route (OSRM's API) ----------
  const OSRM_PROFILE = { car: 'driving', bike: 'cycling', foot: 'walking' };
  async function route(from, to) {
    const s = set(), profile = OSRM_PROFILE[s.profile] ? s.profile : 'car';
    const tpl = server(s.routeServer, 'Routing server');
    // "{profile}" in the address is car, bike or foot (routing.openstreetmap.de/routed-{profile}); the path
    // names OSRM's own word for it.
    const base = tpl.replace('{profile}', profile);
    const at = (p) => `${Number(p[1]).toFixed(6)},${Number(p[0]).toFixed(6)}`;
    const r = await ask(`${base}/route/v1/${tpl.includes('{profile}') ? 'driving' : OSRM_PROFILE[profile]}/${at(from)};${at([to.lat, to.lon])}?overview=false&steps=true&geometries=geojson`, { timeout: 20000 });
    const leg = r && r.code === 'Ok' && r.routes && r.routes[0] && r.routes[0].legs && r.routes[0].legs[0];
    if (!leg) throw fail(r && r.code === 'NoRoute' ? 404 : 502, r && r.code === 'NoRoute' ? 'no route between those two places' : `the routing server said: ${String((r && (r.message || r.code)) || 'nothing').slice(0, 120)}`);
    const line = [], steps = [];
    for (const st of leg.steps || []) {
      const pts = ((st.geometry && st.geometry.coordinates) || []).map((c) => [c[1], c[0]]);
      const i = line.length ? line.length - 1 : 0; // a step opens on the point the one before it closed on
      for (const p of pts) { const last = line[line.length - 1]; if (!last || last[0] !== p[0] || last[1] !== p[1]) line.push(p); }
      const m = st.maneuver || {};
      steps.push({ i: Math.min(i, Math.max(0, line.length - 1)), type: String(m.type || 'turn'), modifier: m.modifier ? String(m.modifier) : '', name: String(st.name || ''), ref: String(st.ref || ''), exit: m.exit || (st.exits ? String(st.exits) : '') || '', dest: String(st.destinations || '').split(',')[0].trim(), distance: Number(st.distance) || 0, duration: Number(st.duration) || 0, bearing: Number(m.bearing_after) || 0 });
    }
    if (line.length < 2) throw fail(502, 'the routing server sent a route with no line');
    const out = N.measure({ id: crypto.randomBytes(4).toString('hex'), dest: { lat: to.lat, lon: to.lon, name: to.name || N.fmtLatLon(to.lat, to.lon) }, profile, line, steps, distance: Number(r.routes[0].distance) || 0, duration: Number(r.routes[0].duration) || 0 });
    delete out.cum; // worked out again by whoever reads it
    return out;
  }

  // ---------- places of a kind, near a point or along a line ----------
  // → { kind, places: [{ lat, lon, name, kind }] }, at most 40, unsorted: whoever asked knows what "near" means.
  async function near(what, { at, line, radius = 3000 }) {
    const s = set(), k = kindOf(what);
    if (k && String(s.poiServer || '').trim()) {
      const base = server(s.poiServer, 'Places server');
      // Along a line: within `radius` of it, the line thinned to at most 60 points.
      const pts = line && line.length > 1 ? line.filter((_, i) => i % Math.ceil(line.length / 60) === 0 || i === line.length - 1) : [at];
      const around = `around:${Math.round(radius)},${pts.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(',')}`;
      const data = `[out:json][timeout:15];nwr(${around})["${k.tag[0]}"="${k.tag[1]}"];out center 40;`;
      const r = await cached(`o|${base}|${data}`, () => ask(base, { method: 'POST', body: new URLSearchParams({ data }).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' }, timeout: 25000 }));
      const places = ((r && r.elements) || []).map((e) => {
        const lat = e.lat != null ? e.lat : e.center && e.center.lat, lon = e.lon != null ? e.lon : e.center && e.center.lon, t = e.tags || {};
        return lat == null ? null : place(lat, lon, t.name || t.brand || t.operator || k.name, { kind: k.name });
      }).filter(Boolean);
      return { kind: k.name, places };
    }
    // Any other words: the geocoder, inside a box around the point or the line.
    const all = line && line.length ? line : [at];
    const pad = radius / 111320, lats = all.map((p) => p[0]), lons = all.map((p) => p[1]);
    const box = [Math.min(...lats) - pad, Math.min(...lons) - pad, Math.max(...lats) + pad, Math.max(...lons) + pad];
    return { kind: '', places: await search(what, { box, limit: 20 }) };
  }

  return { tile, search, reverse, route, near, agent, prune, kindOf };
}

module.exports = { create, kindOf, KINDS, server };
