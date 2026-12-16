// The extension download (lib/routes/extension.js, lib/zip.js): a valid zip of extension/ under one top folder.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const { zip } = require('../lib/zip');
const { boot } = require('./helpers/core');

// Reads a zip through its central directory and checks every entry's CRC: { name: Buffer }.
function unzip(buf) {
  const e = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(e >= 0, 'an end of central directory');
  const n = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  const out = {};
  for (let i = 0; i < n; i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50);
    const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), size = buf.readUInt32LE(p + 20);
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), at = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    assert.equal(buf.readUInt32LE(at), 0x04034b50, `${name}: a local header`);
    const start = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28);
    const body = buf.subarray(start, start + size);
    const data = method === 8 ? zlib.inflateRawSync(body) : body;
    assert.equal(zlib.crc32(data) >>> 0, crc, `${name}: CRC`);
    out[name] = data;
    p += 46 + nl + xl + cl;
  }
  return out;
}

test('zip: stored and deflated entries, folders, UTF-8 names', () => {
  const big = Buffer.from('hello '.repeat(500));
  const files = unzip(zip([{ name: 'top/' }, { name: 'top/a.txt', data: big }, { name: 'top/ç.bin', data: Buffer.from([1, 2, 3]) }, { name: 'top/empty' }]));
  assert.deepEqual(Object.keys(files), ['top/', 'top/a.txt', 'top/ç.bin', 'top/empty']);
  assert.ok(files['top/a.txt'].equals(big));
  assert.deepEqual([...files['top/ç.bin']], [1, 2, 3]);
});

let t;
test.before(async () => { t = await boot(); });
test.after(async () => { await t.stop(); });

test('GET /api/extension.zip: extension/ under aimeros-extension-<version>/, named after the version', async () => {
  const { version } = await t.get('/api/extension');
  assert.equal(version, JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'extension', 'manifest.json'), 'utf8')).version);
  const r = await fetch(t.url + '/api/extension.zip');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/zip');
  const top = `aimeros-extension-${version}`;
  assert.equal(r.headers.get('content-disposition'), `attachment; filename="${top}.zip"`);
  const buf = Buffer.from(await r.arrayBuffer());
  const files = unzip(buf);
  assert.ok(Object.keys(files).every((n) => n.startsWith(top + '/')), 'one top folder');
  assert.equal(JSON.parse(files[`${top}/manifest.json`]).version, version);
  assert.ok(files[`${top}/lib/shared.js`], 'subfolders too');
  // and the system unzip agrees, when there is one
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aimeros-zip-'));
  try {
    fs.writeFileSync(path.join(dir, 'x.zip'), buf);
    try { execFileSync('unzip', ['-tq', path.join(dir, 'x.zip')]); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
