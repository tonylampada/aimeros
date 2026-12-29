// What the GitHub views work out from data, with no DOM and no network: a diff into files and lines, what a
// file is (written by hand, a lock file, generated, large), the code's colours, times and groups. The page
// reads it as window.GH; the tests require() it.
(function (root) {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const nf = (n) => Number(n || 0).toLocaleString('en-US');

  // ---------- a unified diff → files ----------
  // Each file: { p, old, dir, name, st: 'A'|'M'|'D'|'R', binary, add, del, items, sig }. An item is a hunk's
  // header { t: '@', label, o, n } or a line { t: ' '|'+'|'-', s, o?, n? } with its old and new line numbers.
  // A replaced line carries `hi`: the [from, to) of what changed inside it.
  const unquote = (p) => {
    if (!(p.startsWith('"') && p.endsWith('"'))) return p;
    const bytes = [];
    p.slice(1, -1).replace(/\\([0-7]{3})|\\(.)|([\s\S])/g, (m, oct, ch, raw) => {
      if (oct) bytes.push(parseInt(oct, 8));
      else for (const b of new TextEncoder().encode(ch ? ({ n: '\n', t: '\t' }[ch] || ch) : raw)) bytes.push(b);
      return '';
    });
    return new TextDecoder().decode(new Uint8Array(bytes));
  };
  function parseDiff(text) {
    const files = [];
    let f = null, o = 0, n = 0, left = 0, right = 0;
    const lines = String(text || '').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (l.startsWith('diff --git ')) {
        // The header's two paths are only a guess when a name has spaces: the lines below say it exactly.
        const m = /^diff --git (?:"a\/(.+?)"|a\/(.+?)) (?:"b\/(.+)"|b\/(.+))$/.exec(l);
        f = { p: m ? (m[3] || m[4]) : '', old: m ? (m[1] || m[2]) : '', st: 'M', binary: false, add: 0, del: 0, hunks: 0, items: [], raw: [] };
        files.push(f); left = right = 0;
        continue;
      }
      if (!f) continue;
      if (left > 0 || right > 0) {
        const c = l[0];
        if (c === '\\') continue; // "\ No newline at end of file"
        f.raw.push(l);
        if (c === '+') { f.items.push({ t: '+', s: l.slice(1), n: n++, h: f.hunks }); f.add++; right--; }
        else if (c === '-') { f.items.push({ t: '-', s: l.slice(1), o: o++, h: f.hunks }); f.del++; left--; }
        else { f.items.push({ t: ' ', s: l.slice(1), o: o++, n: n++, h: f.hunks }); left--; right--; }
        continue;
      }
      const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(l);
      if (h) {
        o = Number(h[1]); n = Number(h[3]); left = h[2] == null ? 1 : Number(h[2]); right = h[4] == null ? 1 : Number(h[4]);
        // A side with no lines names the line before it: "-0,0" is an empty old file.
        f.hunks++; // a line's `h`: the hunk it is in. A comment's range stays inside one.
        f.items.push({ t: '@', label: h[5] || '', o: left ? o : o + 1, n: right ? n : n + 1 });
        f.raw.push(l);
        if (!left) o++; if (!right) n++;
        continue;
      }
      if (l.startsWith('new file mode')) f.st = 'A';
      else if (l.startsWith('deleted file mode')) f.st = 'D';
      else if (l.startsWith('rename from ')) { f.st = 'R'; f.old = unquote(l.slice(12)); }
      else if (l.startsWith('rename to ')) { f.st = 'R'; f.p = unquote(l.slice(10)); }
      else if (l.startsWith('--- ')) { const p = unquote(l.slice(4).replace(/\t.*$/, '')); if (p !== '/dev/null') f.old = p.replace(/^a\//, ''); }
      else if (l.startsWith('+++ ')) { const p = unquote(l.slice(4).replace(/\t.*$/, '')); if (p !== '/dev/null') f.p = p.replace(/^b\//, ''); }
      else if (l.startsWith('Binary files ') || l.startsWith('GIT binary patch')) f.binary = true;
    }
    for (const x of files) {
      if (x.st === 'D') x.p = x.old || x.p;
      const i = x.p.lastIndexOf('/');
      x.dir = i < 0 ? '' : x.p.slice(0, i); x.name = x.p.slice(i + 1);
      x.lang = langOf(x.p);
      x.sig = hash(x.raw.join('\n')); // what "viewed" remembers: the file as it was when it was marked
      delete x.raw;
      words(x.items);
    }
    return files;
  }
  // Inside a run of removed lines followed by added ones, pair them in order and mark what differs, when the
  // two lines are alike enough for the marks to say something. `hi` is a list of [from, to) on each line: every
  // piece that differs, word by word. Two lines too long to compare by words get one mark, from the first
  // difference to the last: it covers too much, never too little.
  const PIECES = /[A-Za-z0-9_]+|\s+|[^A-Za-z0-9_\s]/g;
  function marks(x, y) {
    const X = x.match(PIECES) || [], Y = y.match(PIECES) || [];
    let pre = 0, suf = 0;
    while (pre < X.length && pre < Y.length && X[pre] === Y[pre]) pre++;
    while (suf < X.length - pre && suf < Y.length - pre && X[X.length - 1 - suf] === Y[Y.length - 1 - suf]) suf++;
    const n = X.length - pre - suf, m = Y.length - pre - suf, keepX = new Set(), keepY = new Set();
    if (n * m <= 4e6) {
      // The longest run of pieces the two middles share, in order.
      const T = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) T[i][j] = X[pre + i] === Y[pre + j] ? T[i + 1][j + 1] + 1 : Math.max(T[i + 1][j], T[i][j + 1]);
      for (let i = 0, j = 0; i < n && j < m;) {
        if (X[pre + i] === Y[pre + j]) { keepX.add(pre + i++); keepY.add(pre + j++); } else if (T[i + 1][j] >= T[i][j + 1]) i++; else j++;
      }
    }
    const side = (P, keep, line) => {
      const out = []; let at = 0, same = 0;
      P.forEach((w, i) => {
        const last = out[out.length - 1];
        if (i < pre || i >= P.length - suf || keep.has(i)) { if (w.trim()) same += w.length; }
        // Marks that touch are one, and so are two with only a space between them.
        else if (last && !line.slice(last[1], at).trim()) last[1] = at + w.length;
        else out.push([at, at + w.length]);
        at += w.length;
      });
      return { out, same };
    };
    const a = side(X, keepX, x), b = side(Y, keepY, y);
    return { x: a.out, y: b.out, same: a.same };
  }
  function words(L) {
    for (let a = 0; a < L.length;) {
      if (L[a].t !== '-') { a++; continue; }
      let b = a; while (b < L.length && L[b].t === '-') b++;
      let c = b; while (c < L.length && L[c].t === '+') c++;
      for (let q = 0; q < Math.min(b - a, c - b); q++) {
        const x = L[a + q].s, y = L[b + q].s;
        if (x.length > 5000 || y.length > 5000) continue;
        const m = marks(x, y), mx = Math.max(x.trim().length, y.trim().length);
        if (m.same > 3 && m.same >= mx * 0.3) { if (m.x.length) L[a + q].hi = m.x; if (m.y.length) L[b + q].hi = m.y; }
      }
      a = c;
    }
  }
  function hash(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }

  // ---------- what a file is ----------
  const LOCKS = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'cargo.lock', 'go.sum', 'gemfile.lock', 'poetry.lock',
    'uv.lock', 'pipfile.lock', 'composer.lock', 'flake.lock', 'podfile.lock', 'packages.lock.json', 'mix.lock', 'pubspec.lock', 'deno.lock']);
  // "src/gen/**, *.snap" → tests. A pattern with no slash is a file's name anywhere; `*` stays in a folder.
  function globs(text) {
    return String(text || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 40).map((g) => {
      const re = g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '.*');
      return new RegExp(g.includes('/') ? `^${re}$` : `(^|/)${re}$`);
    });
  }
  // → 'lock' | 'gen' | 'large' | null. Only a file that is none of them counts in the header's + and −.
  function kindOf(f, opts = {}) {
    const p = f.p.toLowerCase(), base = p.split('/').pop();
    if (LOCKS.has(base) || /\.lock$/.test(base)) return 'lock';
    if (/\.(min\.(js|css)|map|snap|pb\.go|g\.dart)$/.test(base) || /_pb2(_grpc)?\.pyi?$/.test(base) || /\.generated\./.test(base) || /(^|\/)(dist|build|vendor|node_modules|__snapshots__|__generated__|generated|gen|\.yarn)\//.test(p)) return 'gen';
    if ((opts.patterns || []).some((re) => re.test(f.p))) return 'gen';
    if (f.add + f.del > (opts.large || 400)) return 'large';
    return null;
  }

  // ---------- the lines to draw ----------
  // A file's items with the folded context between its hunks: { gap, id, n, label, from, to, off } stands for
  // the lines from..to of the new file that the diff left out (`off`: new line − old line there). `text` is
  // the file at the head commit, once it was asked for; an opened gap becomes its lines, marked `ex`, and one
  // opened in part keeps a smaller gap between them.
  function nodes(f, open = {}, text = null, key = '') {
    const out = [], L = f.items, all = text == null ? null : text.split('\n');
    if (all && all.length && all[all.length - 1] === '') all.pop();
    let prevN = 0, off = 0, gi = 0;
    const gap = (from, to, label) => {
      if (to < from) return;
      const id = `${key}:${gi++}`;
      // open[id]: 'all', or { a, b }: that many lines shown under the hunk above and over the hunk below.
      const o = open[id], total = to - from + 1, part = o && typeof o === 'object';
      const a = !all || !o ? 0 : part ? Math.min(o.a || 0, total) : total, b = part && all ? Math.min(o.b || 0, total - a) : 0;
      const line = (n) => { if (n <= all.length) out.push({ t: ' ', s: all[n - 1], n, o: n - off, ex: 1 }); };
      for (let n = from; n < from + a; n++) line(n);
      if (a + b < total) out.push({ gap: 1, id, n: total - a - b, label, from: from + a, to: to - b, off, ...(from === 1 ? { head: 1 } : {}), ...(label === '' && all && to === all.length ? { tail: 1 } : {}) });
      for (let n = to - b + 1; n <= to; n++) line(n);
    };
    for (let i = 0; i < L.length; i++) {
      const it = L[i];
      if (it.t === '@') {
        off = it.n - it.o;
        if (f.st !== 'A' && f.st !== 'D') gap(prevN + 1, it.n - 1, it.label);
        else if (it.label) out.push({ band: 1, label: it.label, at: it.n });
        continue;
      }
      out.push(it);
      if (it.n) prevN = it.n;
      if (it.t === ' ') off = it.n - it.o; else if (it.t === '+') off++; else off--;
    }
    // Below the last hunk: how much is left is known only once the file was read.
    if (f.st !== 'A' && f.st !== 'D' && L.length && !f.binary) {
      if (all) gap(prevN + 1, all.length, '');
      else out.push({ gap: 1, id: `${key}:${gi}`, n: null, label: '', from: prevN + 1, to: null, off, tail: 1 });
    }
    return out;
  }
  // Side by side: a removed run beside the added run that replaced it.
  function pairs(list) {
    const rows = [];
    for (let i = 0; i < list.length;) {
      const it = list[i];
      if (it.gap || it.band) { rows.push(it); i++; continue; }
      if (it.t === '-' || it.t === '+') {
        const D = [], A = [];
        while (list[i] && list[i].t === '-') D.push(list[i++]);
        while (list[i] && list[i].t === '+') A.push(list[i++]);
        for (let q = 0; q < Math.max(D.length, A.length); q++) rows.push({ L: D[q], R: A[q] });
        continue;
      }
      rows.push({ L: it, R: it }); i++;
    }
    return rows;
  }

  // ---------- the code's colours ----------
  const C_LIKE = 'js jsx ts tsx mjs cjs java go rs c h cc cpp hpp cs swift kt kts scala php dart zig m mm proto groovy gradle css scss less'.split(' ');
  const HASH = 'py rb sh bash zsh fish yml yaml toml pl r ex exs tf nix dockerfile makefile mk ini conf cfg env gitignore'.split(' ');
  function langOf(p) {
    const base = p.split('/').pop().toLowerCase(), ext = base.includes('.') ? base.split('.').pop() : base;
    if (ext === 'md' || ext === 'mdx' || ext === 'markdown') return 'md';
    if (C_LIKE.includes(ext)) return 'c';
    if (HASH.includes(ext)) return 'hash';
    if (ext === 'json' || ext === 'jsonc' || ext === 'json5') return 'data';
    return '';
  }
  const KW = new Set(('import export from const let var function return if else for while do switch case break continue new class extends implements interface type readonly private public protected async await try catch finally throw typeof instanceof in of as default void null undefined true false this super static enum namespace declare yield delete ' +
    'func package defer go chan map range struct select fallthrough nil fn pub mod use impl trait mut match loop where self crate dyn ref unsafe move ' +
    'def elif except lambda pass raise with None True False and or not is global nonlocal assert del end then begin module require unless until elsif rescue ensure val fun object override final abstract int string bool float double char long short byte').split(' '));
  function tok(s, lang) {
    if (!lang || s.length > 600) return [[s, '']];
    const t = s.trimStart();
    if (lang === 'c' && (t.startsWith('/*') || t.startsWith('* ') || t === '*' || t.startsWith('*/'))) return [[s, 'c']];
    if (lang === 'md') {
      if (/^#+ /.test(t)) return [[s, 'k']];
      return s.split(/(`[^`]*`)/).filter(Boolean).map((x) => [x, x[0] === '`' ? 's' : '']);
    }
    const re = lang === 'c'
      ? /(\/\/.*$|\/\*.*?\*\/)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b\d[\d_]*(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)/g
      : lang === 'hash'
        ? /(#.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(\b\d[\d_]*(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)/g
        : /(\/\/.*$)|("(?:[^"\\]|\\.)*")|(-?\b\d[\d_.]*\b)|([A-Za-z_$@][\w$@/.-]*)/g;
    const out = []; let last = 0, m;
    while ((m = re.exec(s))) {
      if (m.index > last) out.push([s.slice(last, m.index), '']);
      const rest = s.slice(re.lastIndex); let cls = '';
      if (m[1]) cls = 'c';
      else if (m[2]) cls = lang !== 'c' && /^\s*:/.test(rest) ? 'f' : 's';
      else if (m[3]) cls = 'n';
      else if (lang === 'data') cls = /^(true|false|null)$/.test(m[4]) ? 'k' : '';
      else cls = KW.has(m[4]) ? 'k' : /^[A-Z][A-Za-z0-9]*[a-z]/.test(m[4]) ? 't' : rest[0] === '(' ? 'f' : lang === 'hash' && /^\s*:(\s|$)/.test(rest) ? 'f' : '';
      out.push([m[0], cls]); last = re.lastIndex;
    }
    if (last < s.length) out.push([s.slice(last), '']);
    return out;
  }
  // A line as HTML: its tokens coloured, and <mark> around what changed inside it.
  // `hi`: the pieces of the line to mark, [[from, to), …] in order.
  function paint(s, lang, hi) {
    let pos = 0, out = '', inM = false, k = 0;
    const put = (x, c, m) => { if (!x) return; if (m && !inM) { out += '<mark>'; inM = true; } if (!m && inM) { out += '</mark>'; inM = false; } out += c ? `<span class="y-${c}">${esc(x)}</span>` : esc(x); };
    const R = (hi || []).filter((r) => r[0] < r[1]);
    for (const [t, c] of tok(s, lang)) {
      const end = pos + t.length;
      while (pos < end) {
        while (k < R.length && R[k][1] <= pos) k++;
        const r = R[k], marked = !!r && r[0] <= pos, next = Math.min(end, !r ? end : marked ? r[1] : r[0]);
        put(t.slice(t.length - (end - pos), t.length - (end - next)), c, marked);
        pos = next;
      }
    }
    // The indentation is one piece that never wraps: a long word after it breaks where it must, on the same row.
    return (out + (inM ? '</mark>' : '')).replace(/^[ \t]+/, '<span class="ws">$&</span>');
  }
  const indent = (s) => { const m = /^[ \t]*/.exec(s)[0]; let n = 0; for (const c of m) n += c === '\t' ? 4 : 1; return Math.min(n, 40); };

  // ---------- long names ----------
  // Where a path may go to the next line. A folder: only after a "/". A name: before a ".", after a "-" or a
  // "_", and where a lower-case letter or a digit meets a capital; never inside a word, and the last
  // extension stays with what is before it. → the pieces, in order.
  const dirParts = (dir) => String(dir || '').match(/[^/]*\/|[^/]+$/g) || [];
  function nameParts(name) {
    const s = String(name || ''), dot = s.lastIndexOf('.'), ext = dot > 0 && s.length - dot <= 7 ? s.slice(dot) : '';
    const body = ext ? s.slice(0, dot) : s, out = [];
    let a = 0;
    for (let i = 1; i < body.length; i++) {
      const p = body[i - 1], c = body[i];
      if (c === '.' || p === '-' || p === '_' || (/[a-z0-9]/.test(p) && /[A-Z]/.test(c))) { out.push(body.slice(a, i)); a = i; }
    }
    out.push(body.slice(a) + ext);
    return out.filter(Boolean);
  }
  // A name too long for its one line, cut in the middle: `k` of its letters stay, and the end is among them
  // with its whole extension, ".test.tsx" too. A folder is cut at its start: its last `k` letters stay.
  function midCut(name, k) {
    const n = String(name || '');
    if (k >= n.length) return n;
    const parts = n.split('.'), ext = parts.length > 2 ? parts.slice(-2).join('.').length + 1 : parts.length > 1 ? parts[parts.length - 1].length + 1 : 4;
    const tail = Math.max(0, Math.min(Math.max(Math.ceil(k * 0.4), Math.min(ext, k - 3)), k - 1));
    return n.slice(0, Math.max(0, k - tail)) + '…' + n.slice(n.length - tail);
  }
  const startCut = (dir, k) => { const d = String(dir || ''); return k >= d.length ? d : '…' + d.slice(d.length - Math.max(0, k)); };

  // ---------- threads ----------
  // Where a review thread sits: { s: 'n' | 'o', a, n } (the side, its first and last line), or null when
  // GitHub no longer says. An outdated thread has only the lines it had when it was written.
  function place(t) {
    const n = t.line != null ? t.line : t.originalLine;
    if (n == null) return null;
    const a = t.line != null ? (t.startLine != null ? t.startLine : n) : (t.originalStartLine != null ? t.originalStartLine : n);
    return { s: t.side === 'LEFT' ? 'o' : 'n', a: Math.min(a, n), n };
  }
  const stateOf = (t) => (t.resolved ? 'resolved' : t.outdated ? 'outdated' : 'open');
  // The code an outdated thread was about: the last line of the hunk GitHub kept with it.
  const hunkLine = (hunk) => { const l = String(hunk || '').split('\n').filter((x) => !x.startsWith('@@')); const s = l[l.length - 1] || ''; return s.slice(1); };
  const rangeLabel = (a, b, cap) => (a === b ? `${cap ? 'Line' : 'line'} ${a}` : `${cap ? 'Lines' : 'lines'} ${a}–${b}`);

  // ---------- times, counts, people ----------
  function ago(iso, now = Date.now()) {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return '';
    const s = Math.max(0, (now - t) / 1000), m = s / 60, h = m / 60, d = h / 24;
    if (s < 45) return 'just now';
    if (m < 60) return `${Math.max(1, Math.floor(m))} minute${Math.floor(m) > 1 ? 's' : ''} ago`;
    if (h < 24) return `${Math.floor(h)} hour${Math.floor(h) > 1 ? 's' : ''} ago`;
    if (d < 2) return 'yesterday';
    if (d < 30) return `${Math.floor(d)} days ago`;
    const dt = new Date(t), y = dt.getUTCFullYear() !== new Date(now).getUTCFullYear();
    return `on ${dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}${y ? `, ${dt.getUTCFullYear()}` : ''}`;
  }
  function agoShort(iso, now = Date.now()) {
    const s = Math.max(0, (now - Date.parse(iso)) / 1000);
    if (!Number.isFinite(s)) return '';
    return s < 3600 ? `${Math.max(1, Math.round(s / 60))}m` : s < 86400 ? `${Math.round(s / 3600)}h` : s < 86400 * 60 ? `${Math.round(s / 86400)}d` : s < 86400 * 365 ? `${Math.round(s / (86400 * 30))}mo` : `${Math.floor(s / (86400 * 365))}y`;
  }
  const dur = (sec) => (sec == null ? '' : sec < 60 ? `${sec}s` : sec < 3600 ? `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, '0')}s` : `${Math.floor(sec / 3600)}h ${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}m`);
  const initials = (login) => { const p = String(login || '?').replace(/\[bot\]$/, '').split(/[-_. ]+/).filter(Boolean); return ((p[0] || '?')[0] + (p[1] ? p[1][0] : (p[0] || '')[1] || '')).toUpperCase(); };
  // A colour of a person's own, the same every time: a hue from the name.
  const hue = (login) => { let h = 0; for (const c of String(login)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  const plural = (n, one, many) => `${nf(n)} ${n === 1 ? one : many || one + 's'}`;

  // "1 failing, 1 running, 10 passed", only the parts there are.
  function checkLine(c) {
    const parts = [];
    if (c.failed) parts.push(`${c.failed} failing`);
    if (c.pending) parts.push(`${c.pending} running`);
    if (c.passed) parts.push(`${c.passed} passed`);
    if (c.skipped) parts.push(`${c.skipped} skipped`);
    return parts.join(', ') || 'No checks';
  }
  // "1 approved · 1 requested changes"
  function reviewLine(reviewers) {
    const n = (s) => reviewers.filter((r) => r.state === s).length, parts = [];
    if (n('approved')) parts.push(`${n('approved')} approved`);
    if (n('changes_requested')) parts.push(`${n('changes_requested')} requested changes`);
    if (n('commented')) parts.push(`${n('commented')} commented`);
    return parts.join(' · ');
  }
  // The list's "Yours": what can merge first, then what is waiting on you, on others, and the drafts.
  function mineGroups(rows) {
    const g = [['Ready to merge', 'ok', []], ['Changes requested', 'bad', []], ['Waiting for review', '', []], ['Drafts', '', []]];
    for (const p of rows) g[p.state === 'draft' ? 3 : p.review === 'changes_requested' ? 1 : p.review === 'approved' ? 0 : 2][2].push(p);
    return g.filter((x) => x[2].length);
  }
  const reviewWord = (p) => (p.state === 'merged' ? ['', 'Merged'] : p.state === 'closed' ? ['', 'Closed'] : p.state === 'draft' ? ['', 'Draft'] : p.review === 'approved' ? ['ok', 'Approved'] : p.review === 'changes_requested' ? ['bad', 'Changes requested'] : p.review === 'review_required' ? ['', 'Review required'] : ['', 'No reviews yet']);
  // The search with one more label in it, as GitHub writes one: label:bug, label:"good first issue". Once.
  function withLabel(q, name) {
    const s = String(q || '').replace(/\s+/g, ' ').trim(), n = String(name || '').replace(/"/g, '').trim();
    const word = `label:${/\s/.test(n) ? `"${n}"` : n}`;
    return !n || ` ${s.toLowerCase()} `.includes(` ${word.toLowerCase()} `) ? s : `${s} ${word}`.trim();
  }
  const checkWord = (s) => ({ pass: ['ok', 'check', 'Checks pass'], fail: ['bad', 'x', 'Failing'], pending: ['warn', 'clock', 'Running'] }[s] || null);

  // ---- merging ----
  // A method of merging, in words: its name, and what becomes of the commits.
  const METHOD = { merge: 'Create a merge commit', squash: 'Squash and merge', rebase: 'Rebase and merge' };
  const methodName = (m) => METHOD[m] || 'Merge';
  function methodHint(m, commits, base) {
    const n = commits ? plural(commits, 'commit') : 'The commits', all = commits === 1 ? 'The commit' : commits ? `All ${n}` : n;
    if (m === 'squash') return commits === 1 ? `The commit goes onto ${base} as one` : `${commits ? `The ${n}` : n} become one on ${base}`;
    if (m === 'rebase') return `${all} ${commits === 1 ? 'is' : 'are'} replayed onto ${base}, with no merge commit`;
    return `${all} ${commits === 1 ? 'is' : 'are'} kept, joined to ${base} by a merge commit`;
  }
  // Where a pull request stands with merging, from what GitHub says of it (pr.merge.status is its
  // mergeStateStatus): → { kind, tone, title, text, act }, or null when there is nothing to merge (merged, closed).
  // `act` is what the button would do: 'merge', 'ready' (a draft), 'auto' (merge by itself once it can),
  // 'auto-off', 'github' (a merge queue: not from here), or null with the reason in `title` and `text`.
  // GitHub says "blocked" without saying by what: the reviews and the required checks are read for it. A check
  // counts when the branch's rules require it; when none is marked required, every check does.
  function mergeState(p) {
    const m = p && p.merge;
    if (!m || (p.state !== 'open' && p.state !== 'draft')) return null;
    const base = p.base, can = !!(p.viewer && p.viewer.canWrite), items = (p.checks && p.checks.items) || [];
    const req = items.some((c) => c.required) ? items.filter((c) => c.required) : items, word = req.length === items.length && !items.some((c) => c.required) ? '' : 'required ';
    const failing = req.filter((c) => c.state === 'fail'), running = req.filter((c) => c.state === 'pending');
    const names = (l) => l.slice(0, 3).map((c) => c.name).join(', ') + (l.length > 3 ? ` and ${l.length - 3} more` : '');
    const say = (kind, tone, title, text, act) => {
      const mine = act === 'ready' ? can || !!(p.viewer && p.viewer.isAuthor) : can;
      return { kind, tone, title, text: act && !mine ? `You need write access to ${p.repo} to ${act === 'ready' ? 'do that' : 'merge'}` : text, act: act && mine ? act : null };
    };
    if (p.state === 'draft') return say('draft', '', 'This is a draft', 'Mark it ready for review before it can merge', 'ready');
    if (m.auto) return say('auto', 'acc', 'Auto-merge is on', `${methodName(m.auto.method)}${m.auto.by ? `, set by ${m.auto.by}` : ''}: GitHub merges it once it can`, m.canAutoOff ? 'auto-off' : null);
    if (m.queue) return say('queue', '', m.queued ? 'In the merge queue' : 'Merges through a queue', `${base} takes merges from a queue: that is done on GitHub`, 'github');
    if (p.mergeable === 'conflicting' || m.status === 'dirty') return say('conflicts', 'bad', `Conflicts with ${base}`, 'Resolve them on the branch, then merge', null);
    if (m.status === 'clean' || m.status === 'has_hooks') return say('ready', 'ok', 'Ready to merge', `${methodName(m.method)} into ${base}`, m.methods.length ? 'merge' : null);
    if (m.status === 'unstable') {
      const f = items.filter((c) => c.state === 'fail').length, r = items.filter((c) => c.state === 'pending').length;
      return say('unstable', 'warn', 'Can merge', [f ? `${plural(f, 'check')} failing` : '', r ? `${plural(r, 'check')} still running` : ''].filter(Boolean).join(', ') + (f || r ? `: ${base} does not require ${f + r === 1 ? 'it' : 'them'}` : `${methodName(m.method)} into ${base}`), m.methods.length ? 'merge' : null);
    }
    const auto = m.canAuto ? 'auto' : null;
    if (m.status === 'behind') return say('behind', 'warn', `Behind ${base}`, `${base} takes only branches that are up to date: update the branch first`, auto);
    if (m.status === 'blocked') {
      const why = [];
      if (p.review && p.review.decision === 'changes_requested') why.push(['changes', 'bad', 'Changes were requested']);
      if (failing.length) why.push(['checks', 'bad', failing.length === 1 ? `A ${word}check is failing` : `${failing.length} ${word}checks are failing`, names(failing)]);
      if (p.review && p.review.decision === 'review_required') why.push(['review', 'warn', 'A review is required']);
      if (running.length) why.push(['running', 'warn', running.length === 1 ? `A ${word}check is still running` : `${running.length} ${word}checks are still running`, names(running)]);
      if (!why.length) return say('blocked', 'warn', `Blocked by the rules of ${base}`, 'GitHub does not say which: see the pull request there', auto);
      const [kind, tone, title, detail] = why[0], rest = why.slice(1).map((w) => w[2]);
      return say(kind, tone, title, [detail, rest.length ? `Also: ${rest.join(', ').toLowerCase()}` : ''].filter(Boolean).join('. ') || `${base} does not take it before that`, auto);
    }
    return say('checking', '', 'Checking whether it can merge', 'GitHub is still working it out', null);
  }

  // The next file that is not viewed, after `from` and then from the top; -1 when all are.
  function nextTodo(files, viewed, from) {
    for (let i = from + 1; i < files.length; i++) if (!viewed(i)) return i;
    for (let i = 0; i < from; i++) if (!viewed(i)) return i;
    return -1;
  }

  // ---------- a failed check's log ----------
  // A line cut where it names a file of this pull request: [text] or [text, fileIndex, line].
  function logParts(line, files) {
    const out = []; let last = 0, m;
    const re = /((?:[\w@.-]+\/)*[\w@.-]+\.[A-Za-z0-9]+):(\d+)(?::\d+)?/g;
    while ((m = re.exec(line))) {
      const fi = files.findIndex((f) => f.p === m[1] || f.p.endsWith('/' + m[1]) || m[1].endsWith('/' + f.p));
      if (fi < 0) continue;
      if (m.index > last) out.push([line.slice(last, m.index)]);
      out.push([m[0], fi, Number(m[2])]); last = re.lastIndex;
    }
    if (last < line.length || !out.length) out.push([line.slice(last)]);
    return out;
  }

  // ---------- what goes to the chat ----------
  function chatThread({ repo, n, url }, f, t, code, people) {
    const at = place(t), where = at ? `${f.p}, ${rangeLabel(at.a, at.n)}` : f.p;
    const fence = code && code.length ? `\`\`\`${f.name.includes('.') ? f.name.split('.').pop() : ''}\n${code.join('\n')}\n\`\`\`` : '';
    const head = `Review thread on ${repo}#${n}, ${where}${t.resolved ? ' (resolved)' : t.outdated ? ' (outdated: the code changed since)' : ''}:`;
    return [head, fence, ...people.map((c) => `${c.who}: ${c.text}`), t.url || url].filter(Boolean).join('\n\n');
  }
  function chatCheck({ repo, n }, c, d) {
    const head = `The check "${c.workflow ? `${c.workflow} / ` : ''}${c.name}" is failing on ${repo}#${n}${d && d.sha ? ` (${d.sha.slice(0, 7)})` : ''}.`;
    const step = d && d.failed ? `\nStep ${d.failed.n} of ${d.failed.of} failed: ${d.log && d.log.command ? d.log.command : d.failed.name}${d.log && d.log.exit != null ? ` (exit code ${d.log.exit})` : ''}` : '';
    const notes = d && d.annotations && d.annotations.length ? `\n\n${d.annotations.map((a) => `${a.path}:${a.line} ${a.message}`).join('\n')}` : '';
    const log = d && d.log && d.log.lines.length ? `\n\n\`\`\`\n${d.log.lines.join('\n')}\n\`\`\`` : '';
    return `${head}${step}${notes}${log}\n\n${(d && d.url) || c.url || ''}`.trim();
  }
  // ---------- what the user points at ----------
  // The app's target (docs/plugins.md, "What the user points at") asks the view what a thing is. Each answer
  // reads on its own, away from the screen: which pull request, which file and line, whose words, and the
  // address of that very thing on GitHub. `at` is { kind: 'pr' | 'issue', repo, n, url }.
  const tagOf = (at) => `${at.kind === 'issue' ? 'Issue' : 'PR'} #${at.n}`;
  const point = {
    // `side` is 'o' (the old file) or 'n'; `sign` is '+', '-' or '' for a line that did not change.
    line: (at, f, side, n, sign, text, anchor) => ({ kind: 'diff line', label: `${tagOf(at)} · ${f.p} · line ${n}${sign ? ` (${sign})` : ''}`, text, url: `${at.url}/files${anchor ? `#diff-${anchor}${side === 'o' ? 'L' : 'R'}${n}` : ''}` }),
    file: (at, f, anchor) => ({ kind: 'file', label: `${tagOf(at)} · ${f.p}`, text: `${{ A: 'added', D: 'deleted', R: 'renamed', M: 'changed' }[f.st] || 'changed'}, +${f.add} −${f.del}`, url: `${at.url}/files${anchor ? `#diff-${anchor}` : ''}` }),
    // One comment of a review thread: who, what, and the file and line it is on.
    thread: (at, t, c, url) => ({ kind: 'review comment', label: `${tagOf(at)} · ${t.path}${t.n ? `:${t.n}` : ''} · ${c.who}${t.state && t.state !== 'open' ? ` (${t.state})` : ''}`, text: c.text, url: url || at.url }),
    check: (at, c, d) => ({ kind: 'check', label: `${tagOf(at)} · check ${c.workflow ? `${c.workflow} / ` : ''}${c.name} · ${{ fail: 'failing', pending: 'running', pass: 'passed' }[c.state] || c.state}`,
      text: d && d.failed ? `Step ${d.failed.n} of ${d.failed.of} failed: ${d.log && d.log.command ? d.log.command : d.failed.name}${d.log && d.log.exit != null ? ` (exit code ${d.log.exit})` : ''}` : c.title || '', url: (d && d.url) || c.url || at.url }),
    // A pull request or an issue, as a row of a list, a linked card or the header of its own page.
    item: (origin, kind, repo, n, title) => ({ kind: kind === 'issue' ? 'issue' : 'pull request', label: `${repo}#${n}${title ? ` · ${title}` : ''}`, text: '', url: `${origin}/${repo}/${kind === 'issue' ? 'issues' : 'pull'}/${n}` }),
    comment: (at, who, text, url, what = 'comment') => ({ kind: what, label: `${tagOf(at)} · ${what} by ${who}`, text, url: url || at.url }),
    commit: (at, origin, short, message) => ({ kind: 'commit', label: `${tagOf(at)} · commit ${short}`, text: message, url: `${origin}/${at.repo}/commit/${short}` }),
  };

  // What the user typed, shown before GitHub rendered it: plain, with `code` and line breaks.
  const draftHtml = (text) => `<p>${esc(text).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\n/g, '<br>')}</p>`;

  Object.assign(root, { esc, nf, parseDiff, hash, globs, kindOf, nodes, pairs, langOf, tok, paint, marks, indent, place, stateOf, hunkLine, rangeLabel, ago, agoShort, dur, initials, hue, plural,
    checkLine, reviewLine, mineGroups, reviewWord, checkWord, methodName, methodHint, mergeState, withLabel, nextTodo, logParts, chatThread, chatCheck, point, draftHtml, dirParts, nameParts, midCut, startCut });
})(typeof module !== 'undefined' && module.exports ? module.exports : (window.GH = {}));
