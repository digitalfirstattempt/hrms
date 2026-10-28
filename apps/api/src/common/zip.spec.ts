import { crc32, inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { buildZip } from './zip.js';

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
});
