import { deflateSync, inflateSync } from 'node:zlib';
import { LOGO_MAX_DIMENSION } from '@fa/shared';
import {
  LOGO_NOT_AN_IMAGE,
  LOGO_TOO_BIG_PIXELS,
  LOGO_UNSUPPORTED,
  inspectLogo,
  pdfImageOf,
} from './logo-image.js';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** One PNG chunk; the reader never checks the CRC, so it is left zero. */
function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body, Buffer.alloc(4)]);
}

function ihdr(width: number, height: number, colorType: number, over: { depth?: number; interlace?: number } = {}): Buffer {
  const body = Buffer.alloc(13);
  body.writeUInt32BE(width, 0);
  body.writeUInt32BE(height, 4);
  body[8] = over.depth ?? 8;
  body[9] = colorType;
  body[12] = over.interlace ?? 0;
  return chunk('IHDR', body);
}

/** A PNG whose scanlines are `rows` (each already filtered, first byte the filter type). */
function png(
  width: number,
  height: number,
  colorType: number,
  rows: number[][],
  opts: { palette?: Buffer; depth?: number; interlace?: number; skipIend?: boolean; skipIdat?: boolean } = {},
): Buffer {
  const raw = Buffer.from(rows.flat());
  const parts = [SIGNATURE, ihdr(width, height, colorType, opts)];
  if (opts.palette) parts.push(chunk('PLTE', opts.palette));
  if (!opts.skipIdat) parts.push(chunk('IDAT', deflateSync(raw)));
  if (!opts.skipIend) parts.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

/** A 1x1 PNG of one colour type with filter 0. */
const pixel = (colorType: number, bytes: number[], palette?: Buffer) =>
  png(1, 1, colorType, [[0, ...bytes]], { palette });

function jpeg(over: { precision?: number; components?: number; width?: number; height?: number; markers?: Buffer[] } = {}): Buffer {
  const sof = Buffer.alloc(19);
  sof.writeUInt16BE(17, 0);
  sof[2] = over.precision ?? 8;
  sof.writeUInt16BE(over.height ?? 20, 3);
  sof.writeUInt16BE(over.width ?? 10, 5);
  sof[7] = over.components ?? 3;
  return Buffer.concat([Buffer.from([0xff, 0xd8]), ...(over.markers ?? []), Buffer.from([0xff, 0xc0]), sof]);
}

describe('inspectLogo', () => {
  it('refuses bytes that are neither a PNG nor a JPEG, whatever the file is called', () => {
    expect(inspectLogo(Buffer.from('GIF89a.....'))).toEqual({ ok: false, error: LOGO_NOT_AN_IMAGE });
    expect(inspectLogo(Buffer.alloc(0))).toEqual({ ok: false, error: LOGO_NOT_AN_IMAGE });
  });

  it('accepts a PNG and reports its size and type', () => {
    expect(inspectLogo(pixel(2, [1, 2, 3]))).toEqual({
      ok: true,
      info: { mimeType: 'image/png', extension: '.png', width: 1, height: 1 },
    });
  });

  it('accepts a JPEG with three components (and one) and reports its size', () => {
    expect(inspectLogo(jpeg())).toEqual({ ok: true, info: { mimeType: 'image/jpeg', extension: '.jpg', width: 10, height: 20 } });
    expect(inspectLogo(jpeg({ components: 1 })).ok).toBe(true);
  });

  it.each([
    ['a truncated PNG', Buffer.concat([SIGNATURE, Buffer.alloc(10)])],
    ['a PNG with 16-bit samples', png(1, 1, 2, [[0, 1, 2, 3]], { depth: 16 })],
    ['an interlaced PNG', png(1, 1, 2, [[0, 1, 2, 3]], { interlace: 1 })],
    ['a PNG with an unknown colour type', png(1, 1, 5, [[0, 1]])],
    ['a PNG with no IEND', png(1, 1, 2, [[0, 1, 2, 3]], { skipIend: true })],
    ['a PNG with no pixel data', png(1, 1, 2, [[0, 1, 2, 3]], { skipIdat: true })],
    ['a palette PNG without a palette', png(1, 1, 3, [[0, 0]])],
    ['a PNG whose pixel data is corrupt', png(1, 1, 2, [[0, 1, 2]])],
    ['a PNG with an unknown filter', png(1, 1, 0, [[9, 1]])],
    ['a JPEG with 12-bit precision', jpeg({ precision: 12 })],
    ['a JPEG with four components (CMYK)', jpeg({ components: 4 })],
    ['a JPEG that ends before its frame header', Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x04, 0, 0])],
    ['a JPEG with a stray byte where a marker belongs', Buffer.from([0xff, 0xd8, 0x00, 0x00, 0x00, 0x00])],
    ['a JPEG that reaches the scan before any frame header', Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x04, 0x00, 0x00])],
    ['a JPEG with zero width', jpeg({ width: 0 })],
  ])('refuses %s with the one "cannot be used on an invoice" sentence', (_n, bytes) => {
    expect(inspectLogo(bytes)).toEqual({ ok: false, error: LOGO_UNSUPPORTED });
  });

  it('refuses an image over the pixel limit in either direction', () => {
    expect(inspectLogo(jpeg({ width: LOGO_MAX_DIMENSION + 1 }))).toEqual({ ok: false, error: LOGO_TOO_BIG_PIXELS });
    expect(inspectLogo(jpeg({ height: LOGO_MAX_DIMENSION + 1 }))).toEqual({ ok: false, error: LOGO_TOO_BIG_PIXELS });
    expect(inspectLogo(jpeg({ width: LOGO_MAX_DIMENSION })).ok).toBe(true);
  });

  it('skips restart markers, padding bytes and standalone markers before the frame header', () => {
    const markers = [
      Buffer.from([0xff, 0xff]),
      Buffer.from([0xff, 0xd0]),
      Buffer.from([0xff, 0x01]),
      // an APP0 segment of length 4
      Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]),
    ];
    expect(inspectLogo(jpeg({ markers })).ok).toBe(true);
  });
});

describe('pdfImageOf', () => {
  const flate = (buffer: Buffer) => {
    const out = pdfImageOf(buffer);
    if (out.kind !== 'flate') throw new Error('expected flate');
    return { ...out, rgbBytes: [...inflateSync(out.rgb)], alphaBytes: out.alpha ? [...inflateSync(out.alpha)] : null };
  };

  it('hands a JPEG to the PDF as it is', () => {
    const bytes = jpeg();
    const out = pdfImageOf(bytes);
    expect(out).toMatchObject({ kind: 'jpeg', width: 10, height: 20, components: 3 });
    expect(out.kind === 'jpeg' && out.bytes).toBe(bytes);
  });

  it('throws for a broken JPEG or PNG so a logo that cannot print is never used', () => {
    expect(() => pdfImageOf(Buffer.from([0xff, 0xd8, 0, 0]))).toThrow('Not a usable JPEG.');
    expect(() => pdfImageOf(Buffer.from('nope'))).toThrow('Not a usable PNG.');
  });

  it('turns a grey pixel into equal red, green and blue with no alpha', () => {
    const out = flate(pixel(0, [200]));
    expect(out.rgbBytes).toEqual([200, 200, 200]);
    expect(out.alpha).toBeNull();
  });

  it('keeps RGB as it is', () => {
    expect(flate(pixel(2, [1, 2, 3])).rgbBytes).toEqual([1, 2, 3]);
  });

  it('looks up a palette colour, and refuses an index past the palette', () => {
    const palette = Buffer.from([10, 20, 30, 40, 50, 60]);
    expect(flate(pixel(3, [1], palette)).rgbBytes).toEqual([40, 50, 60]);
    expect(() => pdfImageOf(pixel(3, [5], palette))).toThrow('palette is too short');
  });

  it('splits grey with alpha into colour and a separate alpha plane', () => {
    const out = flate(pixel(4, [90, 128]));
    expect(out.rgbBytes).toEqual([90, 90, 90]);
    expect(out.alphaBytes).toEqual([128]);
  });

  it('splits RGBA into colour and a separate alpha plane', () => {
    const out = flate(pixel(6, [9, 8, 7, 64]));
    expect(out.rgbBytes).toEqual([9, 8, 7]);
    expect(out.alphaBytes).toEqual([64]);
  });

  it('undoes every scanline filter (sub, up, average, paeth) to the same pixels', () => {
    // 2x2 greyscale, wanted pixels: row0 = [10, 30], row1 = [20, 50]
    const rows = [
      [1, 10, 20], // sub: x1 = 30 - 10 = 20
      [4, 10, 10], // paeth: x0: left0 up0 upLeft0 -> p=0 -> a=0 => 10+... see below
    ];
    // Row 1 with paeth: x0 left=0,up=10,upLeft=0 -> predictor=10 -> 20 = 10 + 10; x1 left=20,up=30,upLeft=10 -> p=40 pa=20 pb=10 pc=30 -> up=30 -> 50 = 20 + 30
    rows[1] = [4, 10, 20];
    expect(flate(png(2, 2, 0, rows)).rgbBytes.filter((_v, i) => i % 3 === 0)).toEqual([10, 30, 20, 50]);

    const up = png(1, 2, 0, [[0, 7], [2, 3]]);
    expect(flate(up).rgbBytes.filter((_v, i) => i % 3 === 0)).toEqual([7, 10]);

    const average = png(2, 2, 0, [[0, 10, 30], [3, 15, 20]]);
    // x0: (0+10)>>1 = 5 -> 15+5 = 20 ; x1: (20+30)>>1 = 25 -> 20+25 = 45
    expect(flate(average).rgbBytes.filter((_v, i) => i % 3 === 0)).toEqual([10, 30, 20, 45]);
  });

  it('picks the left neighbour, the one above, or up-left by the paeth rule', () => {
    const greys = (b: Buffer) => flate(b).rgbBytes.filter((_v, i) => i % 3 === 0);
    // x1 of row 1: left 100, up 100, up-left 100 -> predictor 100 (left)
    expect(greys(png(2, 2, 0, [[0, 100, 100], [4, 0, 0]]))).toEqual([100, 100, 100, 100]);
    // x1 of row 1: left 100, up 0, up-left 100 -> the neighbour above (0) is closest
    expect(greys(png(2, 2, 0, [[0, 100, 0], [4, 0, 0]]))).toEqual([100, 0, 100, 0]);
    // x1 of row 1: left 0, up 200, up-left 100 -> predictor 100 is exactly the up-left
    expect(greys(png(2, 2, 0, [[0, 100, 200], [4, 156, 5]]))).toEqual([100, 200, 0, 105]);
  });
});

describe('inspectLogo and decoding agree', () => {
  it('uses the decoder once so a corrupt PNG never reaches an invoice', () => {
    const bad = png(1, 1, 3, [[0, 9]], { palette: Buffer.from([1, 2, 3]) });
    expect(inspectLogo(bad)).toEqual({ ok: false, error: LOGO_UNSUPPORTED });
  });
});
