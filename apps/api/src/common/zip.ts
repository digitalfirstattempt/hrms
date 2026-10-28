import { crc32, deflateRawSync } from 'node:zlib';

export type ZipEntry = { name: string; content: Buffer };

/** Local file header, central directory header and end-of-directory signatures (PKWARE APPNOTE 4.3). */
const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
/** General purpose flag bit 11: the names are UTF-8. */
const UTF8_NAMES = 0x0800;
const DEFLATE = 8;
/** Most entries a classic (non-ZIP64) archive can list: the entry count is 16 bits. */
export const ZIP_MAX_ENTRIES = 0xffff;
/**
 * Most content bytes one archive takes. A classic archive's sizes and offsets are 32 bits (4 GiB);
 * the 16 MiB left over covers the headers and deflate's worst-case growth on incompressible data
 * (about 0.03%), so an archive that passes this check never overflows an offset.
 */
export const ZIP_MAX_CONTENT_BYTES = 0xffffffff - 16 * 1024 * 1024;

/** Version needed to extract: 2.0 (deflate, no ZIP64). */
const VERSION = 20;

/** An MS-DOS time and date (2-second resolution, from 1980), the format a zip entry stores. */
function dosDateTime(at: Date): { time: number; date: number } {
  const year = Math.min(Math.max(at.getFullYear(), 1980), 2107);
  return {
    time:
      (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
  };
}

/**
 * A zip archive of these files, each deflated, with UTF-8 names. Written by hand because Node has
 * no zip writer and the archive is small (a handful of text files): no ZIP64. It throws, before it
 * compresses anything, on what a classic archive cannot hold or would make unsafe to unpack: more
 * than `ZIP_MAX_ENTRIES` entries, more than `ZIP_MAX_CONTENT_BYTES` of content, an empty name, a
 * name with a path separator (`/` or `\`, which an unzipper could turn into a folder or an escape
 * from one), or two names that differ only by case (they would overwrite each other on Windows
 * and macOS).
 */
export function buildZip(entries: ZipEntry[], at: Date = new Date()): Buffer {
  if (entries.length > ZIP_MAX_ENTRIES) {
    throw new Error(`A zip holds at most ${ZIP_MAX_ENTRIES} files.`);
  }
  const seen = new Set<string>();
  let total = 0;
  for (const { name, content } of entries) {
    if (name === '' || /[/\\]/.test(name)) {
      throw new Error(`"${name}" is not a valid file name for a zip entry.`);
    }
    if (seen.has(name.toLowerCase())) {
      throw new Error(`Two zip entries are named "${name}".`);
    }
    seen.add(name.toLowerCase());
    total += content.length;
  }
  if (total > ZIP_MAX_CONTENT_BYTES) {
    throw new Error('The files are too large for one zip.');
  }
  const { time, date } = dosDateTime(at);
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const { name, content } of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const data = deflateRawSync(content);
    const crc = crc32(content);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL, 0);
    local.writeUInt16LE(VERSION, 4);
    local.writeUInt16LE(UTF8_NAMES, 6);
    local.writeUInt16LE(DEFLATE, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(CENTRAL, 0);
    central.writeUInt16LE(VERSION, 4);
    central.writeUInt16LE(VERSION, 6);
    central.writeUInt16LE(UTF8_NAMES, 8);
    central.writeUInt16LE(DEFLATE, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);

    offset += local.length + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
