// A zip archive of a few small files, stored (not compressed): what `trustbutmask cowork-plugin`
// uploads to the Claude desktop app. Written here because the zip command is not on every system
// (WSL's Ubuntu has none by default), and a dependency for a few hundred bytes is not worth it.
// Names in UTF-8 (flag bit 11), every date 1980-01-01 so the same files give the same bytes.
// Plain JS like the other scripts the CLI runs.
import { crc32 } from 'node:zlib';

const DOS_DATE = (1 << 5) | 1; // 1980-01-01
const DOS_TIME = 0;

/** entries: [{ name: 'a/b.json', data: Buffer | string, mode?: 0o644 }] (a folder: 'a/', data '') → the archive's bytes. */
export function storedZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed: 2.0
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28); // no extra field
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4); // made by: Unix (the mode below), 2.0
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    // extra, comment, disk number, internal attributes: 0
    // A name ending in / is a folder (as zip -r writes them): Unix mode plus the MS-DOS folder bit.
    const folder = e.name.endsWith('/');
    central.writeUInt32LE(folder ? (((0o40755 << 16) | 0x10) >>> 0) : ((((e.mode ?? 0o644) | 0o100000) << 16) >>> 0), 38);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}
