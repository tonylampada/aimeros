// A small zip writer: deflate (or stored, when deflate does not help) entries, no Zip64, no dependency.
// zip([{ name, data, mtime? }]) → Buffer. Names use forward slashes; a trailing slash is a folder.
const zlib = require('zlib');

function dosTime(d) {
  const t = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const day = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return [t, day];
}

function zip(entries) {
  const local = [], central = [];
  let off = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const raw = e.data ? Buffer.from(e.data) : Buffer.alloc(0);
    const packed = raw.length ? zlib.deflateRawSync(raw, { level: 9 }) : raw;
    const deflate = packed.length < raw.length;
    const body = deflate ? packed : raw;
    const crc = zlib.crc32(raw) >>> 0;
    const [time, date] = dosTime(e.mtime || new Date());
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); // UTF-8 names
    h.writeUInt16LE(deflate ? 8 : 0, 8); h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(raw.length, 22);
    h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(0x0314, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(deflate ? 8 : 0, 10); c.writeUInt16LE(time, 12); c.writeUInt16LE(date, 14);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(raw.length, 24);
    c.writeUInt16LE(name.length, 28);
    const dir = e.name.endsWith('/');
    c.writeUInt32LE(((dir ? 0o40755 : 0o100644) << 16) >>> 0, 38); // unix mode, so unzip keeps sane permissions
    c.writeUInt32LE(off, 42);
    local.push(h, name, body);
    central.push(c, name);
    off += h.length + name.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...local, cd, end]);
}

module.exports = { zip };
