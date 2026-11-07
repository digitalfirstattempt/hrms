import { crc32, deflateSync, inflateSync } from 'node:zlib';
import {
  inspectLogo,
  LOGO_NOT_AN_IMAGE,
  LOGO_TOO_BIG_PIXELS,
  LOGO_UNSUPPORTED,
  pdfImageOf,
} from './logo-image.js';
import { A4, renderPdf } from './pdf.js';

function chunk(type: string, body: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  const typed = Buffer.concat([Buffer.from(type, 'latin1'), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed));
  return Buffer.concat([length, typed, crc]);
}

/** A PNG of `width` x `height` whose scanlines (without the filter byte) come from `row(y)`. */
function png(
  width: number,
  height: number,
  colorType: number,
  row: (y: number) => number[],
  options: { interlace?: number; bitDepth?: number; palette?: number[] } = {},
): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = options.bitDepth ?? 8;
  header[9] = colorType;
  header[12] = options.interlace ?? 0;
  const raw = Buffer.concat(
    Array.from({ length: height }, (_, y) => Buffer.from([0, ...row(y)])),
  );
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    ...(options.palette ? [chunk('PLTE', Buffer.from(options.palette))] : []),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A JPEG header with a start-of-frame segment; enough for the checks, not a picture. */
function jpeg(width: number, height: number, components: number): Buffer {
  const sof = Buffer.alloc(8 + components * 3);
  sof[0] = 8;
  sof.writeUInt16BE(height, 1);
  sof.writeUInt16BE(width, 3);
  sof[5] = components;
  const segment = Buffer.alloc(4);
  segment[0] = 0xff;
  segment[1] = 0xc0;
  segment.writeUInt16BE(sof.length + 2, 2);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment,
    sof,
    Buffer.from([0xff, 0xd9]),
  ]);
}

describe('inspectLogo', () => {
  it('reads an RGBA PNG', () => {
    const file = png(2, 2, 6, () => [255, 0, 0, 255, 0, 255, 0, 128]);
    expect(inspectLogo(file)).toEqual({
      ok: true,
      info: { mimeType: 'image/png', extension: '.png', width: 2, height: 2 },
    });
  });

  it('reads a JPEG by its frame header', () => {
    expect(inspectLogo(jpeg(300, 120, 3))).toEqual({
      ok: true,
      info: {
        mimeType: 'image/jpeg',
        extension: '.jpg',
        width: 300,
        height: 120,
      },
    });
  });

  it('refuses anything that is not an image, whatever it is called', () => {
    expect(inspectLogo(Buffer.from('%PDF-1.4 hello'))).toEqual({
      ok: false,
      error: LOGO_NOT_AN_IMAGE,
    });
    expect(
      inspectLogo(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')),
    ).toEqual({
      ok: false,
      error: LOGO_NOT_AN_IMAGE,
    });
  });

  it('refuses a PNG the PDF cannot carry', () => {
    const interlaced = png(1, 1, 2, () => [1, 2, 3], { interlace: 1 });
    const sixteen = png(1, 1, 2, () => [1, 2, 3, 4, 5, 6], { bitDepth: 16 });
    expect(inspectLogo(interlaced)).toEqual({
      ok: false,
      error: LOGO_UNSUPPORTED,
    });
    expect(inspectLogo(sixteen)).toEqual({
      ok: false,
      error: LOGO_UNSUPPORTED,
    });
  });

  it('refuses a truncated PNG and a CMYK JPEG', () => {
    const file = png(2, 2, 2, () => [1, 2, 3, 4, 5, 6]);
    expect(inspectLogo(file.subarray(0, file.length - 20))).toEqual({
      ok: false,
      error: LOGO_UNSUPPORTED,
    });
    expect(inspectLogo(jpeg(10, 10, 4))).toEqual({
      ok: false,
      error: LOGO_UNSUPPORTED,
    });
  });

  it('refuses a PNG whose pixel data does not match its size', () => {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(4, 0);
    header.writeUInt32BE(4, 4);
    header[8] = 8;
    header[9] = 2;
    const file = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync(Buffer.from([0, 1, 2, 3]))),
      chunk('IEND', Buffer.alloc(0)),
    ]);
    expect(inspectLogo(file)).toEqual({ ok: false, error: LOGO_UNSUPPORTED });
  });

  it('refuses a logo over the pixel limit', () => {
    expect(inspectLogo(jpeg(2001, 100, 3))).toEqual({
      ok: false,
      error: LOGO_TOO_BIG_PIXELS,
    });
  });
});

describe('pdfImageOf', () => {
  it('turns RGBA pixels into RGB and an alpha plane', () => {
    const file = png(2, 1, 6, () => [10, 20, 30, 255, 40, 50, 60, 128]);
    const data = pdfImageOf(file);
    expect(data.kind).toBe('flate');
    if (data.kind !== 'flate') return;
    expect([...inflateSync(data.rgb)]).toEqual([10, 20, 30, 40, 50, 60]);
    expect(data.alpha && [...inflateSync(data.alpha)]).toEqual([255, 128]);
  });

  it('undoes the Sub filter', () => {
    // One gray row, filter 1 (Sub): 10, +5, +5 gives 10, 15, 20.
    const header = Buffer.alloc(13);
    header.writeUInt32BE(3, 0);
    header.writeUInt32BE(1, 4);
    header[8] = 8;
    header[9] = 0;
    const file = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync(Buffer.from([1, 10, 5, 5]))),
      chunk('IEND', Buffer.alloc(0)),
    ]);
    const data = pdfImageOf(file);
    if (data.kind !== 'flate') throw new Error('expected a flate image');
    expect([...inflateSync(data.rgb)]).toEqual([
      10, 10, 10, 15, 15, 15, 20, 20, 20,
    ]);
    expect(data.alpha).toBeNull();
  });

  it('maps a palette image through its palette', () => {
    const file = png(2, 1, 3, () => [1, 0], { palette: [1, 2, 3, 4, 5, 6] });
    const data = pdfImageOf(file);
    if (data.kind !== 'flate') throw new Error('expected a flate image');
    expect([...inflateSync(data.rgb)]).toEqual([4, 5, 6, 1, 2, 3]);
  });
});

describe('an image on a PDF page', () => {
  it('is an XObject the page draws, with its soft mask', () => {
    const data = pdfImageOf(png(1, 1, 6, () => [1, 2, 3, 200]));
    const bytes = renderPdf({
      texts: [],
      lines: [],
      images: [{ x: 48, y: A4.height - 90, width: 40, height: 40, data }],
    });
    const text = bytes.toString('latin1');
    expect(text).toContain('/XObject << /Im0 8 0 R >>');
    expect(text).toContain('/SMask 7 0 R');
    expect(text).toContain('40 0 0 40 48 752 cm /Im0 Do');
    expect(text.match(/\/Subtype \/Image/g)).toHaveLength(2);
  });

  it('writes a JPEG once however many pages use it', () => {
    const data = pdfImageOf(jpeg(10, 10, 3));
    const image = { x: 0, y: 0, width: 10, height: 10, data };
    const bytes = renderPdf([
      { texts: [], lines: [], images: [image] },
      { texts: [], lines: [], images: [image] },
    ]);
    const text = bytes.toString('latin1');
    expect(text.match(/\/Subtype \/Image/g)).toHaveLength(1);
    expect(text.match(/\/DCTDecode/g)).toHaveLength(1);
  });
});
