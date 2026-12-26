// A stand-in for the servers the GPS plugin asks (plugins/gps/lib/osm.js): a tile server, Nominatim, Photon, an
// OSRM router and Overpass, in one process, for a town that does not exist. "Porto Nulo" stands on Null Island
// (0° N, 0° E, open sea): a grid of avenues (east to west) and streets (north to south) 0.002° apart, about
// 222 m. No test touches a real server, and no place here is anybody's.
//   const osm = await start();  osm.url, osm.settings (the plugin's settings pointed here), osm.calls, osm.stop()
const http = require('http');
const zlib = require('zlib');

const STEP = 0.002; // the grid
const TOWN = [-0.002, -0.002, 0.042, 0.042]; // south, west, north, east: land; the rest is sea
const AVENUES = ['do Farol', 'das Gaivotas', 'Atlântica', 'dos Navegantes', 'da Bússola', 'do Cais', 'das Marés', 'do Meridiano', 'do Equador', 'dos Ventos', 'da Âncora', 'do Sextante', 'das Velas', 'do Horizonte', 'da Aurora', 'do Recife', 'das Conchas', 'do Estaleiro', 'da Enseada', 'do Mirante', 'das Ilhas', 'do Poente'];
const STREETS = ['Um', 'Dois', 'Três', 'Quatro', 'Cinco', 'Seis', 'Sete', 'Oito', 'Nove', 'Dez', 'Onze', 'Doze', 'Treze', 'Catorze', 'Quinze', 'Dezesseis', 'Dezessete', 'Dezoito', 'Dezenove', 'Vinte', 'Vinte e Um', 'Vinte e Dois'];
const band = (v) => Math.max(0, Math.min(21, Math.round(v / STEP)));
const avenue = (lat) => `Avenida ${AVENUES[band(lat)]}`; // the avenue that runs along this latitude
const street = (lon) => `Rua ${STREETS[band(lon)]}`;
const PLACES = [
  { name: 'Padaria Aurora', lat: 0.012, lon: 0.018, type: 'bakery', road: 'Avenida das Marés', n: '120' },
  { name: 'Praça do Farol', lat: 0.02, lon: 0.03, type: 'square', road: 'Avenida da Âncora' },
  { name: 'Mercado Girassol', lat: 0.006, lon: 0.022, type: 'supermarket', road: 'Avenida dos Navegantes', n: '48' },
  { name: 'Mercado Girassol Norte', lat: 0.03, lon: 0.008, type: 'supermarket', road: 'Avenida do Recife', n: '7' },
  { name: 'Cais do Porto', lat: 0.002, lon: 0.036, type: 'pier', road: 'Avenida das Gaivotas' },
  { name: 'Estação Central', lat: 0.024, lon: 0.012, type: 'station', road: 'Avenida das Velas' },
];
const POIS = [
  { name: 'Posto Estrela', lat: 0.0101, lon: 0.015, tags: { amenity: 'fuel' } },
  { name: 'Posto Cometa', lat: 0.018, lon: 0.0202, tags: { amenity: 'fuel' } },
  { name: 'Posto do Outro Lado', lat: 0.038, lon: 0.002, tags: { amenity: 'fuel' } },
  { name: 'Farmácia Maré Alta', lat: 0.011, lon: 0.0162, tags: { amenity: 'pharmacy' } },
  { name: 'Café do Meridiano', lat: 0.0142, lon: 0.0181, tags: { amenity: 'cafe' } },
];

const R = 6371008.8, rad = (d) => (d * Math.PI) / 180;
const dist = (a, b) => { const h = Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };

// ---------- a tile: sea, land, the grid of streets ----------
const tiles = new Map();
function crc(buf) { return zlib.crc32(buf); }
function png(w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(body) >>> 0); return Buffer.concat([len, body, c]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}
function tile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  if (tiles.has(key)) return tiles.get(key);
  const n = 256 * 2 ** z, rgb = Buffer.alloc(256 * 256 * 3), perPx = 360 / n, wide = z >= 16 ? 5 : z >= 14 ? 3 : z >= 12 ? 1 : 0;
  const lats = [];
  for (let py = 0; py < 256; py++) lats.push((Math.atan(Math.sinh(Math.PI * (1 - (2 * (y * 256 + py + 0.5)) / n))) * 180) / Math.PI);
  for (let px = 0; px < 256; px++) {
    const lon = ((x * 256 + px + 0.5) / n) * 360 - 180, dLon = Math.abs(lon - Math.round(lon / STEP) * STEP) / perPx;
    for (let py = 0; py < 256; py++) {
      const lat = lats[py], land = lat >= TOWN[0] && lat <= TOWN[2] && lon >= TOWN[1] && lon <= TOWN[3];
      const dLat = Math.abs(lat - Math.round(lat / STEP) * STEP) / perPx;
      const road = land && wide && (dLon < wide || dLat < wide);
      const c = !land ? [170, 211, 223] : road ? [255, 255, 255] : (band(lat) + band(lon)) % 5 === 0 ? [205, 235, 176] : [242, 239, 233];
      rgb.set(c, (py * 256 + px) * 3);
    }
  }
  const out = png(256, 256, rgb);
  if (tiles.size < 400) tiles.set(key, out);
  return out;
}

// ---------- a route: along the avenue, up the street, along the next avenue ----------
function bearingOf(a, b) { return (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI; } // flat: 0 north, 90 east
function leg(a, b) { const n = Math.max(1, Math.round(dist(a, b) / 40)), out = []; for (let i = 0; i <= n; i++) out.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]); return out; }
function route(from, to, speed = 10) {
  const far = (a, b) => dist(a, b) > 15;
  // The corners: half the way east or west on the avenue of the start, north or south on a street, the rest.
  const mid = Math.round((from[1] + (to[1] - from[1]) / 2) / STEP) * STEP;
  const corners = [from, [from[0], mid], [to[0], mid], to].filter((p, i, all) => i === 0 || far(all[i - 1], p));
  if (corners.length < 2) corners.push(to);
  const steps = [];
  for (let i = 0; i < corners.length - 1; i++) {
    const a = corners[i], b = corners[i + 1], pts = leg(a, b), d = dist(a, b), bear = (bearingOf(a, b) + 360) % 360;
    const name = Math.abs(a[0] - b[0]) < 1e-9 ? avenue(a[0]) : street(a[1]);
    let maneuver;
    if (i === 0) maneuver = { type: 'depart', bearing_after: Math.round(bear), location: [a[1], a[0]] };
    else {
      const before = (bearingOf(corners[i - 1], a) + 360) % 360, t = ((bear - before + 540) % 360) - 180;
      maneuver = { type: 'turn', modifier: Math.abs(t) < 20 ? 'straight' : t > 0 ? 'right' : 'left', bearing_before: Math.round(before), bearing_after: Math.round(bear), location: [a[1], a[0]] };
    }
    steps.push({ name, distance: d, duration: d / speed, geometry: { type: 'LineString', coordinates: pts.map((p) => [p[1], p[0]]) }, maneuver, mode: 'driving' });
  }
  const end = corners[corners.length - 1];
  steps.push({ name: steps[steps.length - 1].name, distance: 0, duration: 0, geometry: { type: 'LineString', coordinates: [[end[1], end[0]], [end[1], end[0]]] }, maneuver: { type: 'arrive', location: [end[1], end[0]] } });
  const distance = steps.reduce((s, x) => s + x.distance, 0);
  return { code: 'Ok', routes: [{ distance, duration: distance / speed, legs: [{ distance, duration: distance / speed, steps }] }], waypoints: [{ location: [from[1], from[0]] }, { location: [to[1], to[0]] }] };
}

// ---------- the server ----------
async function start({ slow = 0 } = {}) {
  const calls = [];
  const state = { down: new Set(), speed: 10 };
  const json = (res, code, body) => { const b = Buffer.from(JSON.stringify(body)); res.writeHead(code, { 'content-type': 'application/json', 'content-length': b.length }); res.end(b); };
  const nominatim = (p) => ({ lat: String(p.lat), lon: String(p.lon), name: p.name, type: p.type, display_name: `${p.name}, ${p.road}, Porto Nulo, Ilha Nula`, address: { amenity: p.name, road: p.road, house_number: p.n, suburb: 'Porto Nulo', country: 'Ilha Nula' } });
  const matches = (q) => { const words = String(q || '').toLowerCase().split(/[\s,]+/).filter((w) => w.length > 2); return PLACES.filter((p) => words.some((w) => p.name.toLowerCase().includes(w))); };
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'), ua = req.headers['user-agent'] || '';
    let body = '';
    if (req.method === 'POST') for await (const d of req) body += d;
    const kind = u.pathname.split('/')[1];
    calls.push({ kind, path: u.pathname, query: Object.fromEntries(u.searchParams), body, ua, referer: req.headers.referer || null, at: Date.now() });
    if (slow) await new Promise((r) => setTimeout(r, slow));
    if (state.down.has(kind)) return json(res, 503, { error: 'down' });
    let m;
    if ((m = /^\/tiles\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(u.pathname))) {
      const b = tile(+m[1], +m[2], +m[3]);
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': b.length });
      return res.end(b);
    }
    if (u.pathname === '/nominatim/search') {
      let found = matches(u.searchParams.get('q'));
      const vb = (u.searchParams.get('viewbox') || '').split(',').map(Number);
      if (u.searchParams.get('bounded') === '1' && vb.length === 4) found = found.filter((p) => p.lon >= vb[0] && p.lon <= vb[2] && p.lat <= vb[1] && p.lat >= vb[3]);
      return json(res, 200, found.slice(0, Number(u.searchParams.get('limit')) || 10).map(nominatim));
    }
    if (u.pathname === '/nominatim/reverse') {
      const lat = Number(u.searchParams.get('lat')), lon = Number(u.searchParams.get('lon'));
      if (!(lat >= TOWN[0] && lat <= TOWN[2] && lon >= TOWN[1] && lon <= TOWN[3])) return json(res, 200, { error: 'Unable to geocode' });
      const near = PLACES.find((p) => dist([p.lat, p.lon], [lat, lon]) < 30);
      return json(res, 200, near ? nominatim(near) : { lat: String(lat), lon: String(lon), display_name: `${avenue(lat)}, Porto Nulo`, address: { road: avenue(lat), house_number: String(100 + band(lon) * 10), suburb: 'Porto Nulo' } });
    }
    if (u.pathname === '/photon/api') return json(res, 200, { type: 'FeatureCollection', features: matches(u.searchParams.get('q')).map((p) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: { name: p.name, street: p.road, housenumber: p.n, city: 'Porto Nulo', osm_value: p.type } })) });
    if (u.pathname === '/photon/reverse') return json(res, 200, { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [Number(u.searchParams.get('lon')), Number(u.searchParams.get('lat'))] }, properties: { street: avenue(Number(u.searchParams.get('lat'))), city: 'Porto Nulo' } }] });
    if ((m = /^\/osrm(?:-(car|bike|foot))?\/route\/v1\/(\w+)\/(-?[\d.]+),(-?[\d.]+);(-?[\d.]+),(-?[\d.]+)$/.exec(u.pathname))) {
      const from = [+m[4], +m[3]], to = [+m[6], +m[5]];
      if (!(to[0] >= TOWN[0] && to[0] <= TOWN[2] && to[1] >= TOWN[1] && to[1] <= TOWN[3])) return json(res, 400, { code: 'NoRoute', message: 'Impossible route between points' });
      return json(res, 200, route(from, to, m[1] === 'foot' ? 1.4 : m[1] === 'bike' ? 4.5 : state.speed));
    }
    if (u.pathname === '/overpass/api/interpreter' && req.method === 'POST') {
      const data = new URLSearchParams(body).get('data') || '';
      const a = /around:(\d+),([-\d.,]+)\)\["(\w+)"="(\w+)"\]/.exec(data);
      if (!a) return json(res, 400, { remark: 'bad query' });
      const nums = a[2].split(',').map(Number), line = [];
      for (let i = 0; i + 1 < nums.length; i += 2) line.push([nums[i], nums[i + 1]]);
      // Near enough to a point of the line (the test's lines are dense: a point every 40 m).
      const hit = POIS.filter((p) => p.tags[a[3]] === a[4] && line.some((q) => dist(q, [p.lat, p.lon]) <= Number(a[1]) + 25));
      return json(res, 200, { elements: hit.map((p, i) => (i % 2 ? { type: 'way', id: 100 + i, center: { lat: p.lat, lon: p.lon }, tags: { ...p.tags, name: p.name } } : { type: 'node', id: 100 + i, lat: p.lat, lon: p.lon, tags: { ...p.tags, name: p.name } })) });
    }
    json(res, 404, { error: 'the fake OSM has no such address' });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url, calls, state, PLACES, POIS, STEP, avenue, street,
    settings: { tileServer: `${url}/tiles/{z}/{x}/{y}.png`, geocoder: 'nominatim', geocodeServer: `${url}/nominatim`, routeServer: `${url}/osrm-{profile}`, poiServer: `${url}/overpass/api/interpreter` },
    of: (kind) => calls.filter((c) => c.kind === kind),
    stop: () => new Promise((ok) => { server.closeAllConnections(); server.close(() => ok()); }),
  };
}

module.exports = { start, route, tile, PLACES, POIS, STEP, avenue, street, dist };
