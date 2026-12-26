// The GPS plugin's arithmetic, with no DOM and no network: distances on the globe, where a position is along a
// route, when it has left it, what a manoeuvre reads as, and how a distance, a time and a place are written.
// The view uses it as window.GN; the backend requires it, so both say the same of the same fix; node tests it
// (test/plugin-gps.test.js).
((root) => {
  const R = 6371008.8; // the Earth's mean radius, in metres
  const rad = (d) => (d * Math.PI) / 180, deg = (r) => (r * 180) / Math.PI;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

  // Two points [lat, lon] → metres between them (haversine).
  function dist(a, b) {
    const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  // The compass bearing from a to b, 0 to 360, 0 is north.
  function bearing(a, b) {
    const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]));
    const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
    return (deg(Math.atan2(y, x)) + 360) % 360;
  }
  // The smallest turn from one bearing to another, -180 to 180.
  const turn = (from, to) => ((((to - from + 540) % 360) + 360) % 360) - 180;
  // A point `m` metres from `a` on bearing `b`.
  function move(a, b, m) {
    const d = m / R, la = rad(a[0]), lo = rad(a[1]), br = rad(b);
    const lat = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(br));
    const lon = lo + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(lat));
    return [deg(lat), ((deg(lon) + 540) % 360) - 180];
  }
  // p against the segment a→b, on a flat patch around a (good to a metre over a few kilometres):
  // → { t: 0 to 1 along it, d: metres from it }.
  function onSegment(p, a, b) {
    const k = Math.cos(rad(a[0])), mx = (q) => rad(q[1] - a[1]) * k * R, my = (q) => rad(q[0] - a[0]) * R;
    const bx = mx(b), by = my(b), px = mx(p), py = my(p), len = bx * bx + by * by;
    const t = len > 0 ? clamp((px * bx + py * by) / len, 0, 1) : 0;
    return { t, d: Math.hypot(px - t * bx, py - t * by) };
  }

  // "-0.0123, 0.0456" → [lat, lon], or null when the words are no pair of coordinates.
  function parseLatLon(s) {
    const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(String(s == null ? '' : s));
    if (!m) return null;
    const lat = Number(m[1]), lon = Number(m[2]);
    return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
  }
  const fmtLatLon = (lat, lon, n = 5) => `${Number(lat).toFixed(n)}, ${Number(lon).toFixed(n)}`;

  // ---------- a route ----------
  // route: { id, dest: { lat, lon, name }, line: [[lat, lon], …], steps: [{ i, type, modifier, name, ref, exit,
  // dest, distance, duration, bearing }], distance, duration }. `i` is the index in `line` where the step's
  // manoeuvre is made. measure() adds what is worked out once: `cum` (metres from the start at each point), and
  // on each step `at` (metres from the start to its manoeuvre).
  function measure(route) {
    const cum = [0];
    for (let i = 1; i < route.line.length; i++) cum.push(cum[i - 1] + dist(route.line[i - 1], route.line[i]));
    route.cum = cum;
    route.length = cum[cum.length - 1] || 0;
    for (const s of route.steps) s.at = cum[clamp(s.i, 0, cum.length - 1)] || 0;
    return route;
  }

  // Where a fix is along the route. `hint` is the segment it was on last time: the line is searched near it
  // first, so a road that runs back beside itself does not steal the position, and the whole line only when
  // that is far off. → { seg, along, off, remaining, time, next, toNext, arrived }: metres from the start,
  // metres from the line, metres and seconds left, the index of the next manoeuvre ahead and metres to it.
  function progress(route, fix, hint) {
    if (!route.cum) measure(route);
    const p = [fix.lat, fix.lon], line = route.line, n = line.length;
    if (n < 2) return { seg: 0, along: 0, off: n ? dist(p, line[0]) : 0, remaining: 0, time: 0, next: -1, toNext: 0, arrived: n ? dist(p, line[0]) < 30 : false };
    const scan = (from, to) => {
      let best = null;
      for (let i = Math.max(0, from); i < Math.min(n - 1, to); i++) {
        const s = onSegment(p, line[i], line[i + 1]);
        if (!best || s.d < best.d) best = { seg: i, t: s.t, d: s.d };
      }
      return best;
    };
    let hit = hint == null ? null : scan(hint - 3, hint + 40);
    if (!hit || hit.d > 35) { const all = scan(0, n - 1); if (!hit || all.d < hit.d - 15) hit = all; }
    const along = route.cum[hit.seg] + hit.t * (route.cum[hit.seg + 1] - route.cum[hit.seg]);
    const remaining = Math.max(0, route.length - along);
    // The next manoeuvre: the first step whose point is still ahead (the departure is behind once under way).
    let next = -1;
    for (let k = 0; k < route.steps.length; k++) if (route.steps[k].at > along + 5 || (k === route.steps.length - 1 && next < 0)) { next = k; break; }
    const toNext = next >= 0 ? Math.max(0, route.steps[next].at - along) : 0;
    // Seconds left: what is left of the step under way, by its share, and every step after it.
    let time = 0;
    for (let k = 0; k < route.steps.length; k++) {
      const s = route.steps[k], end = k + 1 < route.steps.length ? route.steps[k + 1].at : route.length;
      if (end <= along) continue;
      const span = end - s.at;
      time += (s.duration || 0) * (span > 0 ? clamp((end - Math.max(along, s.at)) / span, 0, 1) : 0);
    }
    const toDest = dist(p, [route.dest.lat, route.dest.lon]);
    return { seg: hit.seg, along, off: hit.d, remaining, time, next, toNext, arrived: remaining < 30 || toDest < 35 };
  }
  // Off the route: further from the line than a wrong reading explains.
  const isOff = (p, fix) => p.off > Math.max(45, Math.min(num(fix.accuracy) || 0, 120) * 1.5 + 15);

  // How far ahead of a manoeuvre it is announced: about a minute at this speed, no nearer than 300 m and no
  // further than `cap`.
  const ahead = (speed, cap = 1000) => clamp((num(speed) || 0) * 60, Math.min(300, cap), cap);

  // ---------- words ----------
  const T = {
    en: {
      dirs: ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'],
      mod: { uturn: 'make a U-turn', 'sharp right': 'turn sharp right', right: 'turn right', 'slight right': 'bear right', straight: 'continue straight', 'slight left': 'bear left', left: 'turn left', 'sharp left': 'turn sharp left' },
      side: { left: 'on the left', right: 'on the right' }, keep: { left: 'keep left', right: 'keep right', straight: 'keep straight' },
      onto: (n) => ` onto ${n}`, on: (n) => ` on ${n}`, toward: (n) => ` toward ${n}`,
      head: (d) => `head ${d}`, cont: 'continue', merge: 'merge', ramp: 'take the ramp', exit: 'take the exit', fork: 'at the fork',
      end: 'at the end of the road', rb: 'at the roundabout', rbExit: (n) => `take the ${n} exit`, rbLeave: 'leave the roundabout',
      arrive: (n) => `arrive at ${n}`, arrived: (n) => `You have arrived at ${n}`, dest: 'your destination', ord: (n) => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10 < 4 ? n % 10 : 0]}`,
      inDist: (d, s) => `In ${d}, ${s}`, then: (s) => `then ${s}`, now: (s) => s,
      units: { m: 'm', km: 'km', ft: 'ft', mi: 'mi', min: 'min', h: 'h' },
      spoken: { m: (n) => `${n} metres`, km: (n) => `${n} kilometres`, ft: (n) => `${n} feet`, mi: (n) => `${n} miles` },
    },
    pt: {
      dirs: ['norte', 'nordeste', 'leste', 'sudeste', 'sul', 'sudoeste', 'oeste', 'noroeste'],
      mod: { uturn: 'faça o retorno', 'sharp right': 'vire acentuadamente à direita', right: 'vire à direita', 'slight right': 'mantenha-se à direita', straight: 'siga em frente', 'slight left': 'mantenha-se à esquerda', left: 'vire à esquerda', 'sharp left': 'vire acentuadamente à esquerda' },
      side: { left: 'à esquerda', right: 'à direita' }, keep: { left: 'mantenha-se à esquerda', right: 'mantenha-se à direita', straight: 'siga em frente' },
      onto: (n) => ` em ${n}`, on: (n) => ` por ${n}`, toward: (n) => ` sentido ${n}`,
      head: (d) => `siga para o ${d}`, cont: 'continue', merge: 'entre', ramp: 'pegue o acesso', exit: 'pegue a saída', fork: 'na bifurcação',
      end: 'no fim da via', rb: 'na rotatória', rbExit: (n) => `pegue a ${n} saída`, rbLeave: 'saia da rotatória',
      arrive: (n) => `chegada a ${n}`, arrived: (n) => `Você chegou a ${n}`, dest: 'seu destino', ord: (n) => `${n}ª`,
      inDist: (d, s) => `Em ${d}, ${s}`, then: (s) => `depois ${s}`, now: (s) => s,
      units: { m: 'm', km: 'km', ft: 'pés', mi: 'mi', min: 'min', h: 'h' },
      spoken: { m: (n) => `${n} metros`, km: (n) => `${n} quilômetros`, ft: (n) => `${n} pés`, mi: (n) => `${n} milhas` },
    },
  };
  const words = (lang) => T[lang] || T.en;
  const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
  const compass = (b, lang) => words(lang).dirs[Math.round((((b % 360) + 360) % 360) / 45) % 8];
  // The road a step leads onto, as it is named: "Rua das Laranjeiras (SP-270)", or what the sign says.
  const road = (s) => (s.name && s.ref && s.name !== s.ref ? `${s.name} (${s.ref})` : s.name || s.ref || '');

  // One manoeuvre in words, lower case, no full stop: "turn left onto Rua A".
  function phrase(step, lang, destName) {
    const W = words(lang), m = step.modifier || 'straight', name = road(step), onto = name ? W.onto(name) : '';
    const side = /left/.test(m) ? 'left' : /right/.test(m) ? 'right' : '';
    switch (step.type) {
      case 'depart': return W.head(compass(step.bearing || 0, lang)) + (name ? W.on(name) : '');
      case 'arrive': return W.arrive(destName || W.dest) + (side ? `, ${W.side[side]}` : '');
      case 'new name': return W.cont + (name ? W.on(name) : '');
      case 'continue': return m === 'straight' ? W.cont + (name ? W.on(name) : '') : W.mod[m] + (name ? W.on(name) : '');
      case 'merge': return W.merge + (side ? ` ${W.side[side]}` : '') + onto;
      case 'on ramp': return W.ramp + (side ? ` ${W.side[side]}` : '') + (step.dest ? W.toward(step.dest) : onto);
      case 'off ramp': return W.exit + (step.exit ? ` ${step.exit}` : '') + (side ? ` ${W.side[side]}` : '') + (step.dest ? W.toward(step.dest) : onto);
      case 'fork': return `${W.fork}, ${W.keep[side || 'straight']}` + (step.dest ? W.toward(step.dest) : onto);
      case 'end of road': return `${W.end}, ${W.mod[m] || W.mod.straight}` + onto;
      case 'roundabout': case 'rotary': return `${W.rb}, ${step.exit ? W.rbExit(W.ord(Number(step.exit))) : W.cont}` + onto;
      case 'roundabout turn': return `${W.rb}, ${W.mod[m] || W.mod.straight}` + onto;
      case 'exit roundabout': case 'exit rotary': return W.rbLeave + onto;
      default: return (W.mod[m] || W.cont) + onto; // turn, use lane, notification and whatever a server adds
    }
  }
  const instruction = (step, lang, destName) => cap(phrase(step, lang, destName));
  // Worth saying aloud or telling an agent: a turn, an exit, a roundabout, the arrival. Not a road that changes
  // its name, a lane, or the way out of a roundabout whose exit was already counted.
  function isTurn(step) {
    if (['depart', 'new name', 'use lane', 'notification', 'exit roundabout', 'exit rotary'].includes(step.type)) return false;
    if (step.type === 'continue' && (step.modifier || 'straight') === 'straight') return false;
    return true;
  }
  // The picture of a manoeuvre: one of the view's arrows.
  function arrow(step) {
    if (step.type === 'arrive') return 'arrive';
    if (step.type === 'depart') return 'straight';
    if (['roundabout', 'rotary', 'roundabout turn'].includes(step.type)) return 'roundabout';
    const m = step.modifier || 'straight';
    return { uturn: 'uturn', 'sharp right': 'sharp-right', right: 'right', 'slight right': 'slight-right', straight: 'straight', 'slight left': 'slight-left', left: 'left', 'sharp left': 'sharp-left' }[m] || 'straight';
  }

  // A distance as a driver reads it: "40 m", "350 m", "1.2 km", "12 km"; in feet and miles when asked.
  function distParts(m, units) {
    m = Math.max(0, Number(m) || 0);
    if (units === 'imperial') {
      const ft = m * 3.28084, mi = m / 1609.344;
      if (mi < 0.1) return { n: String(Math.max(50, Math.round(ft / 50) * 50)), u: 'ft' };
      return { n: mi < 10 ? mi.toFixed(1) : String(Math.round(mi)), u: 'mi' };
    }
    if (m < 100) return { n: String(Math.round(m / 10) * 10), u: 'm' };
    if (m < 1000) return { n: String(Math.round(m / 50) * 50), u: 'm' };
    return { n: m < 10000 ? (m / 1000).toFixed(1) : String(Math.round(m / 1000)), u: 'km' };
  }
  const fmtDist = (m, units, lang) => { const p = distParts(m, units); return `${p.n} ${words(lang).units[p.u]}`; };
  const sayDist = (m, units, lang) => { const p = distParts(m, units); return words(lang).spoken[p.u](p.n); };
  // Seconds → "under 1 min", "7 min", "1 h 05".
  function fmtDur(s, lang) {
    const U = words(lang).units, min = Math.round(Math.max(0, Number(s) || 0) / 60);
    if (min < 1) return `1 ${U.min}`;
    return min < 60 ? `${min} ${U.min}` : `${Math.floor(min / 60)} ${U.h} ${String(min % 60).padStart(2, '0')}`;
  }
  // The time of day `s` seconds from `now`, as a clock shows it: "14:32".
  function eta(now, s) {
    const d = new Date(now + Math.max(0, Number(s) || 0) * 1000);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  const fmtSpeed = (mps, units) => (units === 'imperial' ? `${Math.round((mps || 0) * 2.236936)} mph` : `${Math.round((mps || 0) * 3.6)} km/h`);

  // "In 800 m, turn left onto Rua A, then turn right onto Rua B": the next manoeuvre from where the fix is, with
  // the one after it when that comes within `soon` metres. `spoken` writes the distance out in words.
  function cue(route, p, { lang, units, spoken, soon = 250 } = {}) {
    const W = words(lang), s = route.steps[p.next];
    if (!s) return '';
    const d = spoken ? sayDist(p.toNext, units, lang) : fmtDist(p.toNext, units, lang);
    let text = p.toNext < 30 ? cap(phrase(s, lang, route.dest.name)) : W.inDist(d, phrase(s, lang, route.dest.name));
    const after = route.steps[p.next + 1];
    if (after && s.type !== 'arrive' && isTurn(after) && after.at - s.at <= soon) text += `, ${W.then(phrase(after, lang, route.dest.name))}`;
    return text;
  }

  // The view's own turning of a point: the map is drawn turned by `-bearing` (the way ahead is up), so a move
  // of (dx, dy) on the screen is this move on the map's own page.
  function unturn(dx, dy, bearingDeg) {
    const b = rad(bearingDeg);
    return [dx * Math.cos(b) - dy * Math.sin(b), dx * Math.sin(b) + dy * Math.cos(b)];
  }
  // An angle that goes on from `prev` to `next` the short way round (359 → 361, not 359 → 1).
  const unwrap = (prev, next) => prev + turn(prev, next);

  const api = { R, dist, bearing, turn, move, onSegment, parseLatLon, fmtLatLon, measure, progress, isOff, ahead, compass, road, phrase, instruction, isTurn, arrow, distParts, fmtDist, sayDist, fmtDur, eta, fmtSpeed, cue, unturn, unwrap, words, clamp };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GN = api;
})(typeof window !== 'undefined' ? window : globalThis);
