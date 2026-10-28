import { crc32, inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { buildZip, ZIP_MAX_CONTENT_BYTES, ZIP_MAX_ENTRIES } from './zip.js';

/** Reads the archive back through its central directory, checking each entry's sizes and CRC-32. */
function readZip(zip: Buffer): Map<string, Buffer> {
  const end = zip.subarray(zip.length - 22);
  expect(end.readUInt32LE(0)).toBe(0x06054b50);
  const count = end.readUInt16LE(10);
  let at = end.readUInt32LE(16);
  const files = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    expect(zip.readUInt32LE(at)).toBe(0x02014b50);
    const crc = zip.readUInt32LE(at + 16);
    const compressed = zip.readUInt32LE(at + 20);
    const size = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    expect(zip.readUInt32LE(local)).toBe(0x04034b50);
    const start = local + 30 + zip.readUInt16LE(local + 26);
    const content = inflateRawSync(zip.subarray(start, start + compressed));
    expect(content.length).toBe(size);
    expect(crc32(content)).toBe(crc);
    files.set(name, content);
    at += 46 + nameLength;
  }
  expect(at).toBe(end.readUInt32LE(16) + end.readUInt32LE(12));
  return files;
}

describe('buildZip', () => {
  it('stores every entry under its UTF-8 name with the same bytes', () => {
    const entries = [
      {
        name: 'Backend Engineer-JD.txt',
        content: Buffer.from('Build APIs.\n'),
      },
      { name: 'सेल्स-JD.txt', content: Buffer.from('नमस्ते '.repeat(200)) },
    ];
    const files = readZip(buildZip(entries, new Date(2026, 9, 28, 10, 30, 12)));
    expect([...files.keys()]).toEqual(entries.map((e) => e.name));
    for (const { name, content } of entries) {
      expect(files.get(name)).toEqual(content);
    }
  });

  it('writes an empty archive for no entries', () => {
    const zip = buildZip([]);
    expect(zip.length).toBe(22);
    expect(readZip(zip).size).toBe(0);
  });

  it('keeps a date before 1980 inside the DOS range', () => {
    const zip = buildZip(
      [{ name: 'a.txt', content: Buffer.from('x') }],
      new Date(1970, 0, 1),
    );
    expect(zip.readUInt16LE(12) >> 9).toBe(0);
  });

  it('stores an empty file', () => {
    const files = readZip(
      buildZip([{ name: 'empty.txt', content: Buffer.alloc(0) }]),
    );
    expect(files.get('empty.txt')?.length).toBe(0);
  });

  it('clamps a year after 2107 to the last the DOS date can hold', () => {
    const zip = buildZip(
      [{ name: 'a.txt', content: Buffer.from('x') }],
      new Date(2200, 5, 15),
    );
    // Local header: time at 10, date at 12; year is the top 7 bits, offset from 1980.
    expect(zip.readUInt16LE(12) >> 9).toBe(2107 - 1980);
    expect(zip.readUInt16LE(12) & 0x1f).toBe(15);
  });

  describe('refuses what a classic archive cannot hold or what is unsafe to unpack', () => {
    const file = (name: string) => ({ name, content: Buffer.from('x') });

    it.each(['a/b.txt', 'a\\b.txt', '../up.txt', '/abs.txt', 'dir/'])(
      'a name with a path separator: %s',
      (name) => {
        expect(() => buildZip([file(name)])).toThrow(/not a valid file name/);
      },
    );

    it('an empty name', () => {
      expect(() => buildZip([file('')])).toThrow(/not a valid file name/);
    });

    it('two names that differ only by case, but not two different names', () => {
      expect(() =>
        buildZip([file('Sales-JD.txt'), file('sales-jd.TXT')]),
      ).toThrow(/Two zip entries/);
      expect(() =>
        buildZip([file('Sales-JD.txt'), file('Sales (2)-JD.txt')]),
      ).not.toThrow();
    });

    it('more entries than a classic archive lists, before compressing any', () => {
      const entries = Array.from({ length: ZIP_MAX_ENTRIES + 1 }, (_, i) =>
        file(`f${i}.txt`),
      );
      expect(() => buildZip(entries)).toThrow(/at most 65535 files/);
    });

    it('accepts the largest entry count', () => {
      const entries = Array.from({ length: ZIP_MAX_ENTRIES }, (_, i) =>
        file(`f${i}.txt`),
      );
      expect(readZip(buildZip(entries)).size).toBe(ZIP_MAX_ENTRIES);
    });

    it('more content than the 32-bit offsets can address, before compressing any', () => {
      // A Buffer that long cannot be allocated in a test; only its length is read before the check.
      const huge = { length: ZIP_MAX_CONTENT_BYTES + 1 } as Buffer;
      expect(() => buildZip([{ name: 'big.bin', content: huge }])).toThrow(
        /too large/,
      );
      const split = { length: ZIP_MAX_CONTENT_BYTES / 2 + 1 } as Buffer;
      expect(() =>
        buildZip([
          { name: 'a.bin', content: split },
          { name: 'b.bin', content: split },
        ]),
      ).toThrow(/too large/);
    });
  });
});
