// The GPS view. Leaflet draws the tiles, the route and the markers; everything a hand does is read here, because
// the map is drawn turned (the way ahead is up) and Leaflet's own dragging does not know of the turn.
//   - the position comes from the app's page through the bridge (A.position): a sandboxed frame is not given
//     it by every browser. It is posted to the backend while the pane shows, so an agent can ask where the user is;
//   - the trip (destination, route, pins) is the backend's: an agent sets it with a verb, and it comes down a
//     stream (A.stream('/watch'));
//   - nothing here asks another server: tiles, searches and routes all go through the backend.
// window.__gps is for the tests: what is held, and where a place is on the screen.
(async () => {
  const A = window.aimeros, N = window.GN, L = window.L;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  await A.ready;
  const API = '/api/plugins/gps';
  let set = A.settings || {};
  const lang = () => (set.lang === 'pt' ? 'pt' : 'en'), units = () => (set.units === 'imperial' ? 'imperial' : 'metric');
  const stage = $('stage'), rot = $('rot');

  const S = {
    fix: null, remote: false, anchor: null, heading: null, geo: 'asking', lastFixAt: 0,
    follow: true, rot: 0, turned: false, G: { ax: 0, ay: 0, w: 0, h: 0 },
    trip: { rev: -1, dest: null, route: null, pins: [], arrived: false, routing: false, error: null },
    route: null, prog: null, hint: null, routing: false,
    card: null, sheet: null, picking: false, aim: null, touched: 0, voice: false, wake: false, held: false,
  };

  // ---------- the pictures of a manoeuvre ----------
  const LEFT = {
    left: '<path d="M18 20v-6a4 4 0 0 0-4-4H6M10 5l-5 5 5 5"/>',
    'slight-left': '<path d="M15 20v-6L7 6.5M7 12.5v-6h6"/>',
    'sharp-left': '<path d="M16 20V7.5l-9 7.5M7 9v6h6"/>',
    uturn: '<path d="M17 20V10a5 5 0 0 0-10 0v6M3.5 12.5L7 16l3.5-3.5"/>',
  };
  const mirror = (p) => `<g transform="matrix(-1 0 0 1 24 0)">${p}</g>`;
  const ARROWS = {
    ...LEFT, right: mirror(LEFT.left), 'slight-right': mirror(LEFT['slight-left']), 'sharp-right': mirror(LEFT['sharp-left']),
    straight: '<path d="M12 20V5M6 11l6-6 6 6"/>',
    roundabout: '<circle cx="12" cy="11" r="4"/><path d="M12 20v-5M16 11h4.5M18 8.5l2.5 2.5-2.5 2.5"/>',
    arrive: '<path d="M12 21s-6-5.6-6-10a6 6 0 0 1 12 0c0 4.4-6 10-6 10z"/><circle cx="12" cy="11" r="2"/>',
    wait: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  };
  const arrowSvg = (k) => `<svg viewBox="0 0 24 24">${ARROWS[k] || ARROWS.straight}</svg>`;

  // ---------- the map ----------
  const map = L.map('map', { zoomControl: false, attributionControl: false, dragging: false, touchZoom: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, tap: false, zoomSnap: 0, minZoom: 2, maxZoom: 19, fadeAnimation: false, center: [0, 0], zoom: 2 });
  let tiles = null, tilesBig = null;
  function drawTiles() {
    const big = set.mapScale === 'large' || (set.mapScale !== 'normal' && A.textScale >= 1.25);
    if (tiles && big === tilesBig) return;
    if (tiles) tiles.remove();
    tilesBig = big;
    tiles = L.tileLayer(`${API}/tile/{z}/{x}/{y}.png`, { minZoom: 2, maxZoom: 19, maxNativeZoom: 19, tileSize: big ? 512 : 256, zoomOffset: big ? -1 : 0, keepBuffer: 1, updateWhenIdle: false }).addTo(map);
  }
  const svgLayer = L.svg({ padding: 0.3 }).addTo(map);
  const lineCase = L.polyline([], { renderer: svgLayer, className: 'gps-case', interactive: false }).addTo(map);
  const lineAll = L.polyline([], { renderer: svgLayer, className: 'gps-line', interactive: false }).addTo(map);
  const lineDone = L.polyline([], { renderer: svgLayer, className: 'gps-done', interactive: false }).addTo(map);
  const accCircle = L.circle([0, 0], { renderer: svgLayer, radius: 0, className: 'gps-acc', interactive: false });
  const icon = (html) => L.divIcon({ className: '', html, iconSize: [0, 0] });
  const meMarker = L.marker([0, 0], { icon: icon('<div class="gm gm-me" data-me><i></i></div>'), interactive: true, keyboard: false, zIndexOffset: 1000 });
  const pinLayer = L.layerGroup().addTo(map);
  let heldMarker = null;
  const pinHtml = (p, n) => `<div class="gm gm-pin" data-kind="${esc(p.kind || 'pin')}" ${p.kind === 'dest' ? 'data-dest' : p.kind === 'held' ? 'data-held' : `data-pin="${esc(p.id)}"`}><div class="up"><b></b><em>${n ? esc(n) : ''}</em>${p.label && p.kind !== 'held' ? `<span>${esc(p.label)}</span>` : ''}</div></div>`;

  // The stage is the pane; the map is a page of its own inside it. While the map follows and turns, that page
  // is a square big enough to cover the pane whichever way it is turned, pinned where the user's own mark
  // sits: low on the pane, so more of the way ahead shows. Otherwise it is just the pane.
  function layout() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    const c = map.getCenter(), z = map.getZoom(), G = S.G;
    S.turned = S.follow && set.headingUp !== false;
    if (S.turned) {
      G.ax = w / 2; G.ay = Math.round(h * (S.route && !S.trip.arrived ? 0.64 : 0.56));
      const side = 2 * Math.ceil(Math.hypot(Math.max(G.ax, w - G.ax), Math.max(G.ay, h - G.ay))) + 2;
      G.w = G.h = side;
    } else { G.ax = w / 2; G.ay = h / 2; G.w = w; G.h = h; }
    Object.assign(rot.style, { left: `${G.ax - G.w / 2}px`, top: `${G.ay - G.h / 2}px`, width: `${G.w}px`, height: `${G.h}px` });
    map.invalidateSize({ animate: false, pan: false });
    map.setView(c, z, { animate: false });
    turn();
  }
  // The map's turn: the way ahead up while it follows, north up otherwise. The angle goes on the short way round.
  function turn(now) {
    const want = S.turned && S.heading != null ? S.heading : 0;
    S.rot = N.unwrap(S.rot, want);
    stage.dataset.smooth = now ? '0' : '1';
    stage.style.setProperty('--rot', `${S.rot}deg`); // map.css turns the map by it, and the marks back
    drawMe();
  }
  // A point of the window → the place under it, and back.
  function placeAt(x, y) {
    const r = stage.getBoundingClientRect(), [lx, ly] = N.unturn(x - r.left - S.G.ax, y - r.top - S.G.ay, S.rot);
    const ll = map.containerPointToLatLng([S.G.w / 2 + lx, S.G.h / 2 + ly]);
    return [ll.lat, ll.lng];
  }
  function xyOf(lat, lon) {
    const r = stage.getBoundingClientRect(), p = map.latLngToContainerPoint([lat, lon]), [dx, dy] = N.unturn(p.x - S.G.w / 2, p.y - S.G.h / 2, -S.rot);
    return { x: r.left + S.G.ax + dx, y: r.top + S.G.ay + dy };
  }
  const here = () => (S.fix ? [S.fix.lat, S.fix.lon] : null);

  function setFollow(on, { quiet } = {}) {
    if (S.follow === on) return;
    S.follow = on;
    $('follow').setAttribute('aria-pressed', String(on));
    layout();
    turn(true); // at once: the map's page changes size with the following, and a slow turn would show its corners
    if (on && S.fix) { if (map.getZoom() < 14) map.setView(here(), 16, { animate: false }); else map.setView(here(), map.getZoom(), { animate: false }); }
    if (!quiet) wake();
  }

  // ---------- the hand: pan, pinch, wheel, tap, hold ----------
  const pts = new Map();
  let g = null; // the gesture under way
  const touch = () => { S.touched = Date.now(); };
  const zoomTo = (z, at) => {
    z = N.clamp(z, 2, 19);
    if (S.follow || !at) return map.setView(map.getCenter(), z, { animate: false });
    const before = placeAt(at.x, at.y);
    map.setView(map.getCenter(), z, { animate: false });
    const after = placeAt(at.x, at.y), c = map.getCenter();
    map.setView([c.lat + before[0] - after[0], c.lng + before[1] - after[1]], z, { animate: false });
  };
  stage.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    touch();
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { stage.setPointerCapture(e.pointerId); } catch {}
    if (pts.size === 1) {
      const mark = e.target.closest && e.target.closest('[data-pin],[data-dest],[data-held],[data-me]');
      g = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, at: Date.now(), moved: false, mark, hold: null };
      if (!mark) g.hold = setTimeout(() => { if (g && !g.moved && pts.size === 1) { const h = g; g = null; pts.clear(); held(h.x0, h.y0); } }, 550);
    } else if (pts.size === 2) {
      if (g && g.hold) clearTimeout(g.hold);
      const [a, b] = [...pts.values()];
      g = { pinch: true, d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: map.getZoom() };
    }
  });
  stage.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId);
    if (!p || !g) return;
    p.x = e.clientX; p.y = e.clientY;
    if (g.pinch) {
      if (pts.size < 2) return;
      const [a, b] = [...pts.values()];
      zoomTo(g.z0 + Math.log2((Math.hypot(a.x - b.x, a.y - b.y) || 1) / g.d0), { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      return;
    }
    if (e.pointerId !== g.id) return;
    if (!g.moved && Math.hypot(e.clientX - g.x0, e.clientY - g.y0) < 8) return;
    if (!g.moved) { g.moved = true; clearTimeout(g.hold); setFollow(false); g.x = e.clientX; g.y = e.clientY; return; } // the map stops turning under the finger first
    const [lx, ly] = N.unturn(e.clientX - g.x, e.clientY - g.y, S.rot);
    g.x = e.clientX; g.y = e.clientY;
    map.panBy([-lx, -ly], { animate: false });
    touch();
  });
  let lastTap = 0;
  const lift = (e) => {
    if (!pts.delete(e.pointerId) || !g) return;
    if (g.pinch) { if (pts.size < 2) g = null; return; }
    if (e.pointerId !== g.id) return;
    clearTimeout(g.hold);
    const was = g;
    g = null;
    if (e.type !== 'pointerup' || was.moved || Date.now() - was.at > 500) return;
    // A tap: on a mark, its card; twice on the map, closer.
    if (was.mark) return tapMark(was.mark);
    const now = Date.now();
    if (now - lastTap < 320) { lastTap = 0; zoomTo(Math.round(map.getZoom()) + 1, { x: e.clientX, y: e.clientY }); return; }
    lastTap = now;
    if (S.card) closeCard();
  };
  stage.addEventListener('pointerup', lift);
  stage.addEventListener('pointercancel', lift);
  stage.addEventListener('wheel', (e) => { e.preventDefault(); touch(); zoomTo(map.getZoom() - Math.sign(e.deltaY) * (e.ctrlKey ? 0.25 : 0.5), { x: e.clientX, y: e.clientY }); }, { passive: false });
  stage.addEventListener('contextmenu', (e) => e.preventDefault());
  $('zin').onclick = () => { touch(); map.setZoom(Math.round(map.getZoom() + 0.51), { animate: true }); };
  $('zout').onclick = () => { touch(); map.setZoom(Math.round(map.getZoom() - 0.51), { animate: true }); };
  $('follow').onclick = () => {
    touch();
    if (S.follow) return; // it is on: the button says so
    if (!S.fix) return A.toast(S.geo === 'denied' ? 'The location is off for this site' : 'No position yet');
    setFollow(true);
  };

  // ---------- a place: held under a finger, found by a search, or a pin ----------
  const awayText = (lat, lon) => (S.fix ? `${N.fmtDist(N.dist(here(), [lat, lon]), units(), lang())} · ` : '') + N.fmtLatLon(lat, lon);
  function showCard(place) {
    S.card = place;
    $('cname').textContent = place.name || N.fmtLatLon(place.lat, place.lon);
    $('csub').textContent = awayText(place.lat, place.lon);
    $('cpin').textContent = place.pin ? 'Remove' : 'Pin';
    $('cpin').hidden = place.kind === 'dest';
    $('cgo').textContent = place.kind === 'dest' ? 'End route' : 'Go here';
    $('cgo').className = place.kind === 'dest' ? 'bad' : 'pri';
    $('card').hidden = false;
    if (heldMarker) { heldMarker.remove(); heldMarker = null; }
    if (place.kind === 'held') heldMarker = L.marker([place.lat, place.lon], { icon: icon(pinHtml({ kind: 'held' })), interactive: true, keyboard: false }).addTo(map);
  }
  function closeCard() {
    S.card = null;
    $('card').hidden = true;
    if (heldMarker) { heldMarker.remove(); heldMarker = null; }
  }
  // A finger held on the map: that place, with its name once the backend has asked for it.
  async function held(x, y) {
    touch();
    const [lat, lon] = placeAt(x, y), place = { lat, lon, name: '', kind: 'held' };
    showCard(place);
    try { const r = await A.get('/reverse', { lat: lat.toFixed(6), lon: lon.toFixed(6) }); if (S.card === place && r.name) { place.name = r.name; $('cname').textContent = r.name; } } catch {}
  }
  function tapMark(el) {
    if (el.hasAttribute('data-me')) return S.fix && showCard({ lat: S.fix.lat, lon: S.fix.lon, name: S.remote ? 'The position of another device' : 'Your position', kind: 'me' });
    if (el.hasAttribute('data-held')) return;
    if (el.hasAttribute('data-dest')) return S.trip.dest && showCard({ ...S.trip.dest, kind: 'dest' });
    const p = S.trip.pins.find((x) => x.id === el.dataset.pin);
    if (p) showCard({ lat: p.lat, lon: p.lon, name: p.label, pin: p.id });
  }
  $('cx').onclick = closeCard;
  $('cgo').onclick = () => { const p = S.card; closeCard(); if (!p) return; if (p.kind === 'dest') return endRoute(); goTo(p); };
  $('cpin').onclick = async () => {
    const p = S.card;
    closeCard();
    if (!p) return;
    try { setTrip(p.pin ? await A.post('/unpin', { id: p.pin }) : await A.post('/pin', { lat: p.lat, lon: p.lon, label: p.name })); } catch (e) { A.toast(e.message); }
  };
  async function goTo(p) {
    S.routing = true; draw();
    try { setTrip(await A.post('/route', { lat: p.lat, lon: p.lon, name: p.name, from: S.fix && !S.remote ? here() : undefined }), null, true); }
    catch (e) { A.toast(e.message || 'No route'); }
    S.routing = false; draw();
  }
  async function endRoute() { try { setTrip(await A.post('/clear', { what: 'route' })); } catch (e) { A.toast(e.message); } }
  $('end').onclick = endRoute;
  $('bdone').onclick = (e) => { e.stopPropagation(); endRoute(); };

  // ---------- the sheet: a search, or the turns of the route ----------
  function openSheet(kind) {
    S.sheet = kind;
    closeCard();
    $('sheet').hidden = false;
    $('sform').hidden = kind !== 'search';
    $('stitle').hidden = kind !== 'steps';
    $('slist').innerHTML = '';
    $('snote').hidden = true;
    if (kind === 'search') { $('sq').value = ''; $('sq').focus(); note('Type a place or an address. On the map, hold a finger on a place to choose it.'); }
    else drawSteps();
  }
  function closeSheet() { S.sheet = null; $('sheet').hidden = true; $('sq').blur(); }
  const note = (t) => { $('snote').textContent = t; $('snote').hidden = !t; };
  $('find').onclick = () => openSheet('search');
  $('trip').onclick = () => openSheet('steps');
  $('banner').onclick = () => { if (S.route && !S.trip.arrived) openSheet('steps'); };
  $('sx').onclick = closeSheet;
  let found = [];
  $('sform').onsubmit = async (e) => {
    e.preventDefault();
    const q = $('sq').value.trim();
    if (!q) return;
    note('Searching…'); $('slist').innerHTML = '';
    try {
      const c = S.fix ? here() : [map.getCenter().lat, map.getCenter().lng];
      found = (await A.get('/search', { q, lat: c[0].toFixed(4), lon: c[1].toFixed(4) })).places || [];
      note(found.length ? '' : `Nothing found for "${q}".`);
      $('slist').innerHTML = found.map((p, i) => `<li data-found="${i}">${arrowSvg('arrive')}<div><b>${esc(p.name)}</b><small>${esc(awayText(p.lat, p.lon))}</small></div></li>`).join('');
    } catch (err) { note(err.message || 'The search failed.'); }
  };
  $('slist').onclick = (e) => {
    const li = e.target.closest('li');
    if (!li) return;
    if (li.classList.contains('endr')) { closeSheet(); return endRoute(); }
    if (li.dataset.found != null) {
      const p = found[Number(li.dataset.found)];
      closeSheet(); setFollow(false);
      map.setView([p.lat, p.lon], Math.max(map.getZoom(), 15), { animate: false });
      return showCard({ lat: p.lat, lon: p.lon, name: p.name, kind: 'held' });
    }
    if (li.dataset.step != null && S.route) {
      const s = S.route.steps[Number(li.dataset.step)], at = S.route.line[s.i];
      closeSheet(); setFollow(false);
      map.setView(at, Math.max(map.getZoom(), 17), { animate: false });
    }
  };
  function stepRef(k) {
    const r = S.route, s = r.steps[k], at = r.line[s.i];
    return { kind: 'maneuver', label: `GPS · turn ${k + 1} of ${r.steps.length} · ${N.instruction(s, lang(), r.dest.name)}`.slice(0, 200), text: `${N.fmtDist(s.at, units(), lang())} from the start of the route to ${r.dest.name}, at ${N.fmtLatLon(at[0], at[1])}` };
  }
  function drawSteps() {
    const r = S.route;
    if (!r) return closeSheet();
    $('stitle').textContent = `To ${r.dest.name}`;
    const on = S.prog ? S.prog.next : -1;
    $('slist').innerHTML = r.steps.map((s, k) => `<li data-step="${k}"${k === on ? ' data-on="1"' : ''}>${arrowSvg(N.arrow(s))}<div><b>${esc(N.instruction(s, lang(), r.dest.name))}</b><small>${esc(k === on && S.prog ? `in ${N.fmtDist(S.prog.toNext, units(), lang())}` : N.fmtDist(s.at, units(), lang()))}</small></div></li>`).join('') + '<li class="endr">End route</li>';
    const cur = $('slist').querySelector('[data-on]');
    if (cur) cur.scrollIntoView({ block: 'center' });
  }

  // ---------- the trip ----------
  function setTrip(trip, focus, mine) {
    if (!trip || trip.rev < S.trip.rev) return;
    const was = S.route && S.route.id, before = S.trip;
    S.trip = trip;
    S.route = trip.route ? N.measure(trip.route) : null;
    if ((S.route && S.route.id) !== was) {
      S.hint = null; S.prog = null; cues.far.clear(); cues.near.clear();
      const line = S.route ? S.route.line : [];
      lineCase.setLatLngs(line); lineAll.setLatLngs(line); lineDone.setLatLngs([]);
      if (S.route) {
        closeCard();
        if (S.fix && !S.remote) { S.follow = false; setFollow(true, { quiet: true }); if (map.getZoom() < 15.5) map.setView(here(), 17, { animate: false }); if (set.speak) say(`${lang() === 'pt' ? 'Rota para' : 'Route to'} ${S.route.dest.name}: ${N.sayDist(S.route.length, units(), lang())}, ${N.fmtDur(S.route.duration, lang())}.`); }
        else { setFollow(false, { quiet: true }); map.fitBounds(L.latLngBounds(line), { padding: [40, 40], animate: false }); }
      }
      layout();
    }
    if (trip.arrived && !before.arrived && set.speak) say(`${N.words(lang()).arrived(trip.dest.name)}.`);
    // The pins, numbered as the agent's list numbers them; the destination among them.
    pinLayer.clearLayers();
    let n = 0;
    for (const p of trip.pins) L.marker([p.lat, p.lon], { icon: icon(pinHtml(p, p.kind === 'poi' ? ++n : '')), interactive: true, keyboard: false }).addTo(pinLayer);
    if (trip.dest) L.marker([trip.dest.lat, trip.dest.lon], { icon: icon(pinHtml({ kind: 'dest', label: trip.dest.name })), interactive: true, keyboard: false, zIndexOffset: 500 }).addTo(pinLayer);
    if (focus === 'pins' && trip.pins.length) {
      setFollow(false);
      const b = L.latLngBounds(trip.pins.filter((p) => p.kind === 'poi').map((p) => [p.lat, p.lon]));
      if (S.fix) b.extend(here());
      if (b.isValid()) map.fitBounds(b, { padding: [70, 70], maxZoom: 17, animate: false });
    } else if (focus) {
      const p = trip.pins.find((x) => x.id === focus);
      if (p) { setFollow(false); map.setView([p.lat, p.lon], Math.max(map.getZoom(), 15), { animate: false }); }
    } else if (!S.fix && !S.route && before.rev < 0) {
      const all = [...trip.pins.map((p) => [p.lat, p.lon]), ...(trip.dest ? [[trip.dest.lat, trip.dest.lon]] : [])];
      if (all.length) map.fitBounds(L.latLngBounds(all), { padding: [60, 60], maxZoom: 15, animate: false });
    }
    if (S.fix) track();
    draw();
    wake();
    if (S.sheet === 'steps') drawSteps();
  }
  const refresh = async () => { try { const r = await A.get('/state'); setTrip(r.trip); if (r.fix && !mineIsLive()) onFix(r.fix, true); } catch {} };

  // ---------- the position ----------
  const mineIsLive = () => !!S.fix && !S.remote && Date.now() - S.lastFixAt < 15000;
  function drawMe() {
    const f = S.fix;
    if (!f) return;
    const el = meMarker.getElement() && meMarker.getElement().querySelector('.gm-me');
    if (!el) return;
    const arrow = S.heading != null;
    const want = arrow ? 'a' : 'd';
    if (el.dataset.shape !== want) { el.dataset.shape = want; el.innerHTML = arrow ? '<svg viewBox="0 0 24 24"><path d="M12 3.5l7 16.5-7-3.5-7 3.5z"/></svg>' : '<i></i>'; }
    if (arrow) { const h = N.unwrap(Number(el.dataset.h) || 0, S.heading); el.dataset.h = String(h); el.firstChild.style.transform = `rotate(${h}deg)`; }
    el.dataset.remote = S.remote ? '1' : '0';
    el.dataset.stale = Date.now() - S.lastFixAt > 15000 ? '1' : '0';
  }
  // A fix from this device (through the bridge), or the one another device posted (`remote`).
  function onFix(raw, remote) {
    const prev = S.fix, fix = { lat: raw.lat, lon: raw.lon, accuracy: raw.accuracy, heading: raw.heading, speed: raw.speed, at: raw.at || Date.now() };
    const first = !prev;
    if (!remote) {
      // What the device did not say is read from the move itself: the way from the last place it stood more
      // than a few metres off, and the speed between two readings.
      const p = [fix.lat, fix.lon];
      if (!S.anchor) S.anchor = { p, at: fix.at };
      const d = N.dist(S.anchor.p, p), dt = (fix.at - S.anchor.at) / 1000;
      if (d >= Math.max(5, Math.min(fix.accuracy || 0, 30) * 0.5)) {
        if (fix.heading == null) fix.heading = N.bearing(S.anchor.p, p);
        if (fix.speed == null && dt > 0.2 && dt < 20 && d / dt <= 90) fix.speed = d / dt; // faster than that is a jump of the reading, not a move
        S.anchor = { p, at: fix.at };
      } else if (fix.speed == null) fix.speed = dt > 4 ? 0 : prev && !S.remote ? prev.speed : null;
    }
    S.fix = fix; S.remote = !!remote; S.lastFixAt = Date.now();
    if (fix.heading != null && (fix.speed == null || fix.speed > 0.8 || S.heading == null)) S.heading = fix.heading;
    if (!remote) { S.geo = 'ok'; postFix(); }
    meMarker.setLatLng(here());
    if (!map.hasLayer(meMarker)) meMarker.addTo(map);
    accCircle.setLatLng(here()); accCircle.setRadius(fix.accuracy > 12 ? fix.accuracy : 0);
    if (!map.hasLayer(accCircle)) accCircle.addTo(map);
    if (first && S.follow) map.setView(here(), S.route ? 17 : 16, { animate: false });
    else if (S.follow) map.panTo(here(), { animate: true, duration: 0.9, easeLinearity: 1 });
    turn(first);
    track();
    draw();
    wake();
  }
  // Where the fix is along the route, and what follows from it on the page.
  function track() {
    if (!S.route || S.trip.arrived || !S.fix) { S.prog = null; return; }
    const p = S.prog = N.progress(S.route, S.fix, S.hint);
    S.hint = p.seg;
    const r = S.route, t = p.along - r.cum[p.seg], span = r.cum[p.seg + 1] - r.cum[p.seg], a = r.line[p.seg], b = r.line[p.seg + 1] || a, k = span > 0 ? t / span : 0;
    lineDone.setLatLngs([...r.line.slice(0, p.seg + 1), [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]]);
    if (!S.remote) speak(p);
  }

  // ---------- spoken cues (the "Spoken turn cues" setting) ----------
  // In the app's own voice, through the bridge. During a native call A.say answers false: the agent is the
  // one that speaks then, and the backend is told the pane is silent so that it tells the agent the turns.
  const cues = { far: new Set(), near: new Set() };
  async function say(text) { try { S.voice = (await A.say(text)) === true; } catch { S.voice = false; } }
  function speak(p) {
    if (!set.speak) { S.voice = false; return; }
    const s = S.route.steps[p.next];
    if (!s || !N.isTurn(s)) return;
    if (p.toNext <= N.ahead(S.fix.speed, 1000) && p.toNext > 90 && !cues.far.has(p.next)) { cues.far.add(p.next); say(`${N.cue(S.route, p, { lang: lang(), units: units(), spoken: true })}.`); }
    else if (p.toNext <= Math.max(45, (S.fix.speed || 0) * 4) && s.type !== 'arrive' && !cues.near.has(p.next)) { cues.near.add(p.next); cues.far.add(p.next); say(`${N.instruction(s, lang(), S.route.dest.name)}.`); }
  }

  // ---------- to the backend: the latest fix, one post at a time, one a second at most ----------
  let posting = false, pending = false, lastPost = 0, postTimer = 0;
  function postFix() { pending = true; pump(); }
  async function pump() {
    if (posting || !pending || !A.visible) return;
    const wait = 1000 - (Date.now() - lastPost);
    if (wait > 0) { clearTimeout(postTimer); postTimer = setTimeout(pump, wait); return; }
    posting = true; pending = false; lastPost = Date.now();
    try {
      const f = S.fix, r = await A.post('/fix', { pane: A.pane.id, fix: { lat: f.lat, lon: f.lon, accuracy: f.accuracy, heading: S.heading, speed: f.speed, at: f.at }, follow: S.follow, voice: !!(set.speak && S.voice) });
      if (r.rev !== S.trip.rev) refresh();
    } catch {}
    posting = false;
    if (pending) pump();
  }

  // ---------- what is said over the map ----------
  function draw() {
    const r = S.route, t = S.trip, p = S.prog, banner = $('banner'), U = units(), Lg = lang();
    let kind = '';
    if (t.arrived && t.dest) { kind = 'arrived'; $('barrow').innerHTML = arrowSvg('arrive'); $('bdist').textContent = Lg === 'pt' ? 'Você chegou' : 'Arrived'; $('binstr').textContent = t.dest.name; $('bthen').textContent = ''; }
    else if (r && p) {
      kind = 'turn';
      const s = r.steps[p.next], after = r.steps[p.next + 1];
      $('barrow').innerHTML = arrowSvg(N.arrow(s));
      $('bdist').textContent = N.fmtDist(p.toNext, U, Lg);
      $('binstr').textContent = N.instruction(s, Lg, r.dest.name);
      $('bthen').textContent = after && s.type !== 'arrive' ? `${N.words(Lg).then(N.phrase(after, Lg, r.dest.name))} · ${N.fmtDist(after.at - s.at, U, Lg)}` : '';
    } else if (r) { kind = 'wait'; $('barrow').innerHTML = arrowSvg('wait'); $('bdist').textContent = ''; $('binstr').textContent = `${N.fmtDist(r.length, U, Lg)} · ${N.fmtDur(r.duration, Lg)} to ${r.dest.name}`; $('bthen').textContent = S.geo === 'ok' ? '' : 'Waiting for your position'; }
    else if (t.dest) {
      const busy = t.routing || S.routing;
      kind = t.error && !busy ? 'bad' : 'wait';
      $('barrow').innerHTML = arrowSvg('wait'); $('bdist').textContent = '';
      $('binstr').textContent = busy ? `Working out the route to ${t.dest.name}…` : t.error ? `No route to ${t.dest.name}` : `To ${t.dest.name}`;
      $('bthen').textContent = busy ? '' : t.error || 'Waiting for your position';
    }
    banner.hidden = !kind; banner.dataset.kind = kind;
    $('bdone').hidden = kind !== 'arrived';
    document.body.dataset.banner = kind ? '1' : '0';
    document.body.dataset.route = t.dest ? '1' : '0';
    $('trip').hidden = !(r && !t.arrived); $('end').hidden = !t.dest;
    if (r && !t.arrived) {
      const left = p ? p.remaining : r.length, time = p ? p.time : r.duration;
      $('teta').textContent = N.eta(Date.now(), time);
      $('tleft').textContent = `${N.fmtDur(time, Lg)} · ${N.fmtDist(left, U, Lg)}`;
    }
    // The line under the banner: what is wrong with the position, when something is.
    const st = $('status'), stale = S.fix && Date.now() - S.lastFixAt > 15000;
    const msg = S.geo === 'denied' ? ['bad', 'The location is off for this site. Allow it in the browser, then reload.']
      : S.geo === 'none' ? ['', S.fix ? 'Showing the position of another device' : 'This device gives no location']
      : S.geo === 'unavailable' && !S.fix ? ['bad', 'The device cannot find its position']
      : !S.fix ? ['', 'Waiting for your position…']
      : S.remote ? ['', 'Showing the position of another device']
      : stale ? ['bad', 'Position lost'] : null;
    st.hidden = !msg;
    if (msg) { st.dataset.kind = msg[0]; st.textContent = msg[1]; }
    const sp = $('speed'), v = S.fix && !stale ? S.fix.speed : null;
    sp.hidden = !(v > 0.8);
    if (v > 0.8) sp.textContent = N.fmtSpeed(v, U);
    $('attr').textContent = set.attribution || '';
    drawMe();
  }

  // ---------- the screen stays on while there is something to follow ----------
  async function wake() {
    const want = set.keepAwake !== false && A.visible && !!S.fix && !S.remote && (S.follow || (!!S.route && !S.trip.arrived));
    if (want === S.wake) return;
    S.wake = want;
    try { if (want) S.held = (await A.wakeLock.request()) === true; else { S.held = false; await A.wakeLock.release(); } } catch { S.held = false; }
  }
  A.on('wakeLock', (h) => { S.held = !!h; });

  // ---------- ◎: pointing at a place of the map ----------
  // The map is many pictures; what the user means is the place under the pointer. So while the target is on,
  // a small mark is laid where the pointer aims and the target is told to look again: it finds the mark, and
  // the mark says which place it is. (The Agent browser plugin points into its one picture the same way.)
  let pickEl = null, finger = null;
  const unpick = () => { if (pickEl) { pickEl.remove(); pickEl = null; } };
  addEventListener('message', (e) => { if (e.source === parent && e.data && e.data.aimeros === 'pick') { S.picking = !!e.data.on; if (!S.picking) { unpick(); finger = null; S.aim = null; } } });
  function aimAt(x, y) {
    unpick();
    const under = document.elementFromPoint(x, y);
    if (!under || !stage.contains(under) || under.closest('[data-pin],[data-dest],[data-me],[data-held]')) return false;
    const [lat, lon] = placeAt(x, y);
    S.aim = { lat, lon };
    pickEl = document.createElement('div');
    pickEl.className = 'pickel';
    Object.assign(pickEl.style, { left: `${x}px`, top: `${y}px` });
    document.body.appendChild(pickEl);
    return true;
  }
  addEventListener('pointermove', (e) => {
    if (!S.picking || !e.isTrusted) return;
    if (e.pointerType === 'mouse') { if (aimAt(e.clientX, e.clientY)) pickEl.dispatchEvent(new PointerEvent('pointerover', { pointerType: 'mouse', bubbles: true })); return; }
    if (finger && e.pointerId === finger.id) aimed(e);
  }, true);
  addEventListener('pointerdown', (e) => {
    if (!S.picking || !e.isTrusted) return;
    if (e.pointerType === 'mouse') { if (e.target !== pickEl) aimAt(e.clientX, e.clientY); return; } // the mark under the pointer stays: the click that follows is on it
    finger = { id: e.pointerId, x: e.clientX, y: e.clientY };
    aimed(e);
  }, true);
  for (const t of ['pointerup', 'pointercancel']) addEventListener(t, (e) => { if (finger && e.pointerId === finger.id) finger = null; }, true);
  // A finger aims with a dot above it, which the target draws: where the dot is, is the place meant.
  function aimed(e) {
    finger.x = e.clientX; finger.y = e.clientY;
    requestAnimationFrame(() => {
      const dot = document.querySelector('[data-pickaim]');
      if (!dot || !S.picking || !finger) return;
      if (aimAt(parseFloat(dot.style.left), parseFloat(dot.style.top))) window.dispatchEvent(new PointerEvent('pointermove', { pointerId: finger.id, clientX: finger.x, clientY: finger.y, pointerType: 'touch', bubbles: true, cancelable: true }));
    });
  }
  const whereText = (lat, lon) => {
    const out = [];
    if (S.fix) out.push(`${N.fmtDist(N.dist(here(), [lat, lon]), units(), lang())} ${N.compass(N.bearing(here(), [lat, lon]), 'en')} of the position`);
    if (S.route) { const q = N.progress(S.route, { lat, lon }, null); if (q.off < 60) out.push(`on the route, ${N.fmtDist(Math.max(0, q.along - (S.prog ? S.prog.along : 0)), units(), lang())} ${S.prog ? 'ahead' : 'from its start'}`); }
    return out.join('; ');
  };
  A.refFor = (el) => {
    if (el.classList && el.classList.contains('pickel') && S.aim) return { el, kind: 'map point', label: `GPS · ${N.fmtLatLon(S.aim.lat, S.aim.lon)}`, text: whereText(S.aim.lat, S.aim.lon) };
    const mark = el.closest && el.closest('[data-pin],[data-dest],[data-me],[data-held]');
    if (mark) {
      const up = mark.querySelector('.up b') || mark.firstElementChild || mark; // what is drawn: the mark's own box has no size
      if (mark.hasAttribute('data-me') && S.fix) return { el: up, kind: 'position', label: `GPS · ${S.remote ? 'the position of another device' : 'your position'} · ${N.fmtLatLon(S.fix.lat, S.fix.lon)}`, text: S.fix.speed > 0.8 ? `moving at ${N.fmtSpeed(S.fix.speed, units())}` : 'standing still' };
      if (mark.hasAttribute('data-dest') && S.trip.dest) return { el: up, kind: 'destination', label: `GPS · destination · ${S.trip.dest.name}`.slice(0, 200), text: `${N.fmtLatLon(S.trip.dest.lat, S.trip.dest.lon)}${whereText(S.trip.dest.lat, S.trip.dest.lon) ? `; ${whereText(S.trip.dest.lat, S.trip.dest.lon)}` : ''}` };
      if (mark.hasAttribute('data-held') && S.card) return { el: up, kind: 'place', label: `GPS · ${S.card.name || N.fmtLatLon(S.card.lat, S.card.lon)}`.slice(0, 200), text: N.fmtLatLon(S.card.lat, S.card.lon) };
      const p = S.trip.pins.find((x) => x.id === mark.dataset.pin);
      if (p) return { el: up, kind: 'pin', label: `GPS · pin · ${p.label}`.slice(0, 200), text: `${N.fmtLatLon(p.lat, p.lon)}${whereText(p.lat, p.lon) ? `; ${whereText(p.lat, p.lon)}` : ''}` };
    }
    const li = el.closest && el.closest('#slist li[data-step]');
    if (li && S.route) return { el: li, ...stepRef(Number(li.dataset.step)) };
    const fl = el.closest && el.closest('#slist li[data-found]');
    if (fl && found[Number(fl.dataset.found)]) { const p = found[Number(fl.dataset.found)]; return { el: fl, kind: 'place', label: `GPS · ${p.name}`.slice(0, 200), text: N.fmtLatLon(p.lat, p.lon) }; }
    if (el.closest && el.closest('#banner') && S.route && S.prog) return { el: $('banner'), ...stepRef(S.prog.next), text: `in ${N.fmtDist(S.prog.toNext, units(), lang())}; ${N.fmtDist(S.prog.remaining, units(), lang())} and ${N.fmtDur(S.prog.time, lang())} left to ${S.route.dest.name}` };
    if (el.closest && el.closest('#card') && S.card) return { el: $('card'), kind: 'place', label: `GPS · ${S.card.name || N.fmtLatLon(S.card.lat, S.card.lon)}`.slice(0, 200), text: N.fmtLatLon(S.card.lat, S.card.lon) };
    return null;
  };

  // ---------- the app's side ----------
  document.body.dataset.phone = A.phone ? '1' : '0';
  const night = () => { stage.dataset.night = set.night === 'on' || (set.night !== 'off' && A.theme && !A.theme.light) ? '1' : '0'; };
  function settled() { night(); drawTiles(); layout(); draw(); wake(); }
  A.on('settings', (s) => { set = s || {}; settled(); if (S.sheet === 'steps') drawSteps(); });
  A.on('theme', night);
  A.on('textScale', () => { drawTiles(); });
  A.on('position', (f) => onFix(f, false));
  A.on('positionError', (e) => { S.geo = e.code === 'denied' ? 'denied' : S.fix && !S.remote ? S.geo : 'unavailable'; draw(); });
  let watch = null, again = 0;
  function listen() {
    if (watch || !A.visible) return;
    const mine = watch = A.stream('/watch', { pane: A.pane.id }, (m) => {
      if (m.t === 'trip') setTrip(m.trip, m.focus);
      else if (m.t === 'fix' && m.fix && !mineIsLive()) onFix(m.fix, true);
      else if (m.t === 'routing') { S.trip.routing = !!m.on; draw(); }
    });
    mine.done.then(() => { if (watch === mine) { watch = null; clearTimeout(again); again = setTimeout(listen, 3000); } });
  }
  A.on('visible', (v) => {
    if (!v) { if (watch) { const w = watch; watch = null; w.close(); } }
    else { listen(); refresh(); pump(); }
    wake();
  });
  new ResizeObserver(() => { stage.dataset.smooth = '0'; layout(); }).observe(stage);
  // Now and then: a position that stopped coming says so, and a map the user moved away while driving goes
  // back to following once it has been left alone.
  setInterval(() => {
    if (!A.visible) return;
    if (!S.follow && S.route && !S.trip.arrived && mineIsLive() && S.fix.speed > 2 && Date.now() - S.touched > 20000 && !S.card && !S.sheet && !S.picking) setFollow(true);
    draw();
  }, 2000);

  settled();
  await refresh();
  listen();
  try { await A.position.start({ highAccuracy: true }); }
  catch (e) { S.geo = e.status === 501 ? 'none' : 'unavailable'; draw(); }

  window.__gps = {
    map, xyOf, placeAt,
    state: () => ({
      geo: S.geo, fix: S.fix, remote: S.remote, heading: S.heading, follow: S.follow, turned: S.turned, rot: ((S.rot % 360) + 360) % 360,
      center: [map.getCenter().lat, map.getCenter().lng], zoom: map.getZoom(), night: stage.dataset.night === '1', bigTiles: !!tilesBig,
      route: S.route ? { id: S.route.id, dest: S.route.dest, length: S.route.length, steps: S.route.steps.length, points: S.route.line.length } : null,
      prog: S.prog, arrived: S.trip.arrived, rev: S.trip.rev, pins: S.trip.pins, dest: S.trip.dest, card: S.card, sheet: S.sheet,
      banner: $('banner').hidden ? null : { kind: $('banner').dataset.kind, dist: $('bdist').textContent, text: $('binstr').textContent, then: $('bthen').textContent },
      status: $('status').hidden ? null : $('status').textContent, wake: S.wake, held: S.held, voice: S.voice, tiles: stage.querySelectorAll('img.leaflet-tile-loaded').length,
    }),
  };
})();
