import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { LOGO_MAX_DIMENSION } from '@fa/shared';
import type { PdfImageData } from './pdf.js';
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

// Byte-level cases (r2-04): every refusal arm of the PNG and JPEG readers, and every PNG filter.
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The 13-byte IHDR body, with any byte overridable by index. */
function ihdrBody(
  width: number,
  height: number,
  colorType: number,
  over: Record<number, number> = {},
): Buffer {
  const body = Buffer.alloc(13);
  body.writeUInt32BE(width, 0);
  body.writeUInt32BE(height, 4);
  body[8] = 8;
  body[9] = colorType;
  for (const [index, value] of Object.entries(over))
    body[Number(index)] = value;
  return body;
}

const fileOf = (...chunks: Buffer[]) => Buffer.concat([SIGNATURE, ...chunks]);
const IEND = () => chunk('IEND', Buffer.alloc(0));

/** A PNG whose IDAT is `raw` (filter bytes included), so a test picks the filter of each row. */
function pngWithRaw(
  width: number,
  height: number,
  colorType: number,
  raw: number[],
  palette?: number[],
): Buffer {
  return fileOf(
    chunk('IHDR', ihdrBody(width, height, colorType)),
    ...(palette ? [chunk('PLTE', Buffer.from(palette))] : []),
    chunk('IDAT', deflateSync(Buffer.from(raw))),
    IEND(),
  );
}

/** A JPEG with one start-of-frame segment of the given marker, precision and component count. */
function jpegFrame(
  marker: number,
  precision: number,
  components: number,
  width = 10,
  height = 10,
): Buffer {
  const sof = Buffer.alloc(8 + components * 3);
  sof[0] = precision;
  sof.writeUInt16BE(height, 1);
  sof.writeUInt16BE(width, 3);
  sof[5] = components;
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(sof.length + 2, 2);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), head, sof]);
}

const grey = (data: PdfImageData) => {
  if (data.kind !== 'flate') throw new Error('expected a flate image');
  return [...inflateSync(data.rgb)];
};

describe('inspectLogo: refusals by byte (r2-04)', () => {
  const unsupported = { ok: false, error: LOGO_UNSUPPORTED };

  it('treats an empty buffer as not an image', () => {
    expect(inspectLogo(Buffer.alloc(0))).toEqual({
      ok: false,
      error: LOGO_NOT_AN_IMAGE,
    });
  });

  it('refuses a GIF even when it is called logo.png (the bytes decide)', () => {
    expect(inspectLogo(Buffer.from('GIF89a......'))).toEqual({
      ok: false,
      error: LOGO_NOT_AN_IMAGE,
    });
  });

  it('refuses a PNG of width 0 and a JPEG of height 0', () => {
    expect(
      inspectLogo(
        fileOf(
          chunk('IHDR', ihdrBody(0, 1, 0)),
          chunk('IDAT', deflateSync(Buffer.from([0]))),
          IEND(),
        ),
      ),
    ).toEqual(unsupported);
    expect(inspectLogo(jpegFrame(0xc0, 8, 3, 10, 0))).toEqual(unsupported);
    expect(inspectLogo(jpegFrame(0xc0, 8, 3, 0, 10))).toEqual(unsupported);
  });

  it('accepts a side of exactly the limit and refuses one more, in each direction', () => {
    expect(
      inspectLogo(jpegFrame(0xc0, 8, 3, LOGO_MAX_DIMENSION, 1)),
    ).toMatchObject({
      ok: true,
      info: { width: LOGO_MAX_DIMENSION, height: 1 },
    });
    expect(
      inspectLogo(jpegFrame(0xc0, 8, 3, 1, LOGO_MAX_DIMENSION)),
    ).toMatchObject({
      ok: true,
    });
    expect(
      inspectLogo(jpegFrame(0xc0, 8, 3, LOGO_MAX_DIMENSION + 1, 1)),
    ).toEqual({
      ok: false,
      error: LOGO_TOO_BIG_PIXELS,
    });
    expect(
      inspectLogo(jpegFrame(0xc0, 8, 3, 1, LOGO_MAX_DIMENSION + 1)),
    ).toEqual({
      ok: false,
      error: LOGO_TOO_BIG_PIXELS,
    });
  });

  it('refuses a PNG whose IHDR is not 13 bytes long', () => {
    const file = fileOf(
      chunk('IHDR', Buffer.alloc(12)),
      chunk('IDAT', deflateSync(Buffer.from([0, 0]))),
      IEND(),
      Buffer.alloc(8),
    );
    expect(inspectLogo(file)).toEqual(unsupported);
  });

  it.each([
    ['a non-zero compression method', { 10: 1 }],
    ['a non-zero filter method', { 11: 1 }],
    ['interlacing', { 12: 1 }],
    ['16 bits per channel', { 8: 16 }],
  ])('refuses a PNG with %s', (_name, over) => {
    const file = fileOf(
      chunk('IHDR', ihdrBody(1, 1, 0, over)),
      chunk('IDAT', deflateSync(Buffer.from([0, 0]))),
      IEND(),
    );
    expect(inspectLogo(file)).toEqual(unsupported);
  });

  it.each([1, 5, 7])('refuses colour type %i', (colorType) => {
    const file = fileOf(
      chunk('IHDR', ihdrBody(1, 1, colorType)),
      chunk('IDAT', deflateSync(Buffer.from([0, 0]))),
      IEND(),
    );
    expect(inspectLogo(file)).toEqual(unsupported);
  });

  it('refuses a palette PNG without a PLTE chunk', () => {
    expect(inspectLogo(pngWithRaw(1, 1, 3, [0, 0]))).toEqual(unsupported);
  });

  it('refuses a PNG with no IEND, and one with no IDAT', () => {
    const noEnd = fileOf(
      chunk('IHDR', ihdrBody(1, 1, 0)),
      chunk('IDAT', deflateSync(Buffer.from([0, 0]))),
      Buffer.alloc(12),
    );
    const noData = fileOf(chunk('IHDR', ihdrBody(1, 1, 0)), IEND());
    expect(inspectLogo(noEnd)).toEqual(unsupported);
    expect(inspectLogo(noData)).toEqual(unsupported);
  });

  it('refuses a PNG with no IHDR before IEND', () => {
    const file = fileOf(
      chunk('IDAT', deflateSync(Buffer.from([0, 0]))),
      IEND(),
      Buffer.alloc(16),
    );
    expect(inspectLogo(file)).toEqual(unsupported);
  });

  it('refuses a chunk that claims more bytes than the file holds', () => {
    const liar = Buffer.alloc(12);
    liar.writeUInt32BE(0xffff, 0);
    liar.write('IDAT', 4, 'latin1');
    expect(inspectLogo(fileOf(chunk('IHDR', ihdrBody(1, 1, 0)), liar))).toEqual(
      unsupported,
    );
  });

  it('skips an ancillary chunk and keeps the palette of a palette PNG', () => {
    const file = fileOf(
      chunk('IHDR', ihdrBody(1, 1, 3)),
      chunk('tEXt', Buffer.from('Comment\0hello')),
      chunk('PLTE', Buffer.from([7, 8, 9])),
      chunk('IDAT', deflateSync(Buffer.from([0, 0]))),
      IEND(),
    );
    expect(inspectLogo(file)).toMatchObject({ ok: true });
    expect(grey(pdfImageOf(file))).toEqual([7, 8, 9]);
  });

  it('refuses a PNG with a filter byte it does not know', () => {
    expect(inspectLogo(pngWithRaw(1, 1, 0, [5, 9]))).toEqual(unsupported);
  });

  it('refuses a PNG whose pixels inflate to more than its size says', () => {
    const file = fileOf(
      chunk('IHDR', ihdrBody(1, 1, 0)),
      chunk('IDAT', deflateSync(Buffer.alloc(500))),
      IEND(),
    );
    expect(inspectLogo(file)).toEqual(unsupported);
  });

  it('refuses a palette PNG whose pixel points past the palette', () => {
    expect(inspectLogo(pngWithRaw(2, 1, 3, [0, 0, 1], [1, 2, 3]))).toEqual(
      unsupported,
    );
  });

  it.each([
    ['SOF0 baseline', 0xc0],
    ['SOF1 extended', 0xc1],
    ['SOF2 progressive', 0xc2],
  ])('reads a %s JPEG with one component', (_name, marker) => {
    expect(inspectLogo(jpegFrame(marker, 8, 1, 40, 30))).toEqual({
      ok: true,
      info: {
        mimeType: 'image/jpeg',
        extension: '.jpg',
        width: 40,
        height: 30,
      },
    });
  });

  it('refuses a 12-bit JPEG, a two-component JPEG and a CMYK JPEG', () => {
    expect(inspectLogo(jpegFrame(0xc0, 12, 3))).toEqual(unsupported);
    expect(inspectLogo(jpegFrame(0xc0, 8, 2))).toEqual(unsupported);
    expect(inspectLogo(jpegFrame(0xc0, 8, 4))).toEqual(unsupported);
  });

  it('refuses a JPEG that starts scanning before any frame header', () => {
    const file = Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x04, 0x00, 0x00]);
    expect(inspectLogo(file)).toEqual(unsupported);
  });

  it('skips fill bytes and standalone markers before the frame header', () => {
    const frame = jpegFrame(0xc0, 8, 3, 21, 22).subarray(2);
    const file = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xff, 0xd0, 0xff, 0x01]),
      frame,
    ]);
    expect(inspectLogo(file)).toMatchObject({
      ok: true,
      info: { width: 21, height: 22 },
    });
  });

  it('steps over a segment it does not need to find the frame header', () => {
    const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x01, 0x02]);
    const frame = jpegFrame(0xc0, 8, 3, 5, 6).subarray(2);
    expect(
      inspectLogo(Buffer.concat([Buffer.from([0xff, 0xd8]), app0, frame])),
    ).toMatchObject({ ok: true, info: { width: 5, height: 6 } });
  });

  it('refuses a JPEG whose frame segment runs past the end of the file', () => {
    const file = jpegFrame(0xc0, 8, 3);
    file.writeUInt16BE(0xffff, 4);
    expect(inspectLogo(file)).toEqual(unsupported);
  });

  it('refuses a JPEG whose frame segment is shorter than its fixed fields', () => {
    const file = jpegFrame(0xc0, 8, 3);
    file.writeUInt16BE(4, 4);
    expect(inspectLogo(file)).toEqual(unsupported);
  });

  it('refuses a JPEG with a stray byte where a marker should start', () => {
    expect(
      inspectLogo(Buffer.from([0xff, 0xd8, 0x00, 0x00, 0x00, 0x00, 0x00])),
    ).toEqual(unsupported);
  });

  it('refuses a JPEG that is only the start-of-image marker', () => {
    expect(inspectLogo(Buffer.from([0xff, 0xd8]))).toEqual(unsupported);
  });
});

describe('pdfImageOf: filters and colour types (r2-04)', () => {
  it('turns a grey PNG into three equal bytes per pixel and no alpha', () => {
    const data = pdfImageOf(pngWithRaw(2, 1, 0, [0, 40, 200]));
    expect(grey(data)).toEqual([40, 40, 40, 200, 200, 200]);
    expect(data.kind === 'flate' && data.alpha).toBeNull();
  });

  it('turns a grey+alpha PNG into grey RGB and its own alpha plane', () => {
    const data = pdfImageOf(pngWithRaw(2, 1, 4, [0, 40, 255, 200, 7]));
    expect(grey(data)).toEqual([40, 40, 40, 200, 200, 200]);
    if (data.kind !== 'flate' || !data.alpha) throw new Error('expected alpha');
    expect([...inflateSync(data.alpha)]).toEqual([255, 7]);
  });

  it('keeps colour type 2 as it is, with no alpha', () => {
    const data = pdfImageOf(pngWithRaw(1, 1, 2, [0, 1, 2, 3]));
    expect(grey(data)).toEqual([1, 2, 3]);
    expect(data.kind === 'flate' && data.alpha).toBeNull();
  });

  it('undoes the Up filter against the row above', () => {
    // row 0: 10, 20 (none); row 1: Up of 1, 2 gives 11, 22.
    const data = pdfImageOf(pngWithRaw(2, 2, 0, [0, 10, 20, 2, 1, 2]));
    expect(grey(data)).toEqual([
      10, 10, 10, 20, 20, 20, 11, 11, 11, 22, 22, 22,
    ]);
  });

  it('undoes the Average filter from the left and the row above', () => {
    // row 1: x0 = 4 + (0 + 10) / 2 = 9; x1 = 4 + (9 + 20) / 2 = 18.
    const data = pdfImageOf(pngWithRaw(2, 2, 0, [0, 10, 20, 3, 4, 4]));
    expect(grey(data).filter((_, i) => i % 3 === 0)).toEqual([10, 20, 9, 18]);
  });

  it('undoes the Paeth filter from the left, above and above-left', () => {
    // row 1: x0 predicts 10 (above) gives 11; x1 predicts 20 (above) gives 21.
    const data = pdfImageOf(pngWithRaw(2, 2, 0, [0, 10, 20, 4, 1, 1]));
    expect(grey(data).filter((_, i) => i % 3 === 0)).toEqual([10, 20, 11, 21]);
  });

  it('uses the left byte as the Paeth predictor when it is the closest', () => {
    // row 0: 10, 10; row 1: x0 has no left, so it predicts above (10): 5 + 10 = 15; x1: left 15, up 10,
    // upLeft 10 gives p = 15, so left is exact: 2 + 15 = 17.
    const data = pdfImageOf(pngWithRaw(2, 2, 0, [0, 10, 10, 4, 5, 2]));
    expect(grey(data).filter((_, i) => i % 3 === 0)).toEqual([10, 10, 15, 17]);
  });

  it('wraps a filtered byte at 256 instead of overflowing', () => {
    // Sub: 250, then +10 wraps to 4.
    const data = pdfImageOf(pngWithRaw(2, 1, 0, [1, 250, 10]));
    expect(grey(data).filter((_, i) => i % 3 === 0)).toEqual([250, 4]);
  });

  it('throws for an unknown filter, a short palette and bytes that are no image', () => {
    expect(() => pdfImageOf(pngWithRaw(1, 1, 0, [9, 1]))).toThrow(
      'The PNG uses an unknown filter.',
    );
    expect(() => pdfImageOf(pngWithRaw(2, 1, 3, [0, 0, 1], [1, 2, 3]))).toThrow(
      'The PNG palette is too short.',
    );
    expect(() => pdfImageOf(Buffer.from('not an image'))).toThrow(
      'Not a usable PNG.',
    );
    expect(() => pdfImageOf(Buffer.from([0xff, 0xd8, 0x00]))).toThrow(
      'Not a usable JPEG.',
    );
  });

  it('hands a JPEG over as it is, with its size and components', () => {
    const file = jpegFrame(0xc2, 8, 1, 12, 9);
    expect(pdfImageOf(file)).toEqual({
      kind: 'jpeg',
      width: 12,
      height: 9,
      components: 1,
      bytes: file,
    });
  });
});

describe('inspectLogo and pdfImageOf: more byte cases (r2-04)', () => {
  const unsupported = { ok: false, error: LOGO_UNSUPPORTED };
  const pixel = deflateSync(Buffer.from([0, 0]));

  it.each([
    ['a bit depth of 16', { 8: 16 }],
    ['a bit depth of 1', { 8: 1 }],
    ['interlacing', { 12: 1 }],
    ['a compression method that is not 0', { 10: 1 }],
    ['a filter method that is not 0', { 11: 1 }],
  ])('refuses a PNG with %s', (_name, over) => {
    const file = fileOf(
      chunk('IHDR', ihdrBody(1, 1, 0, over)),
      chunk('IDAT', pixel),
      IEND(),
    );
    expect(inspectLogo(file)).toEqual(unsupported);
  });

  it('refuses an IHDR that is not 13 bytes long', () => {
    const file = fileOf(
      chunk('IHDR', Buffer.alloc(12)),
      chunk('IDAT', pixel),
      IEND(),
    );
    expect(inspectLogo(file)).toEqual(unsupported);
  });

  it('refuses a PNG that has IDAT data but no IHDR first', () => {
    expect(inspectLogo(fileOf(chunk('IDAT', pixel), IEND()))).toEqual(
      unsupported,
    );
  });

  it('refuses a huge declared size before inflating anything', () => {
    // A tiny IDAT that claims 2^31-1 by 2^31-1 pixels: refused on the size alone.
    const file = fileOf(
      chunk('IHDR', ihdrBody(0x7fffffff, 0x7fffffff, 6)),
      chunk('IDAT', pixel),
      IEND(),
    );
    expect(inspectLogo(file)).toEqual({
      ok: false,
      error: LOGO_TOO_BIG_PIXELS,
    });
  });

  it('accepts the last palette index and refuses one past the end', () => {
    const palette = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    expect(inspectLogo(pngWithRaw(1, 1, 3, [0, 2], palette))).toMatchObject({
      ok: true,
    });
    expect(inspectLogo(pngWithRaw(1, 1, 3, [0, 3], palette))).toEqual(
      unsupported,
    );
  });

  it('keeps an all-transparent alpha plane of zeros, not null', () => {
    const data = pdfImageOf(pngWithRaw(2, 1, 4, [0, 40, 0, 200, 0]));
    expect(data.kind === 'flate' && data.alpha).not.toBeNull();
    if (data.kind === 'flate' && data.alpha) {
      expect([...inflateSync(data.alpha)]).toEqual([0, 0]);
    }
  });

  it('refuses a JPEG whose segments run out before any frame header', () => {
    // SOI, an APP0 of length 2 (no body), then the file ends
    expect(
      inspectLogo(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02])),
    ).toEqual(unsupported);
  });

  it('refuses a JPEG that ends (EOI) before its frame header, even if a frame follows', () => {
    const frame = jpegFrame(0xc0, 8, 3, 21, 22).subarray(2);
    // EOI is followed by bytes that read like an empty segment, then a real frame header
    const file = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xd9, 0x00, 0x02]),
      frame,
    ]);
    expect(inspectLogo(file)).toEqual(unsupported);
  });

  it('pdfImageOf throws for a JPEG that is not usable', () => {
    expect(() => pdfImageOf(jpegFrame(0xc0, 12, 3))).toThrow(
      'Not a usable JPEG.',
    );
  });
});
