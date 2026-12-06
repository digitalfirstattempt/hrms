import { deflateSync, inflateSync } from 'node:zlib';
import { LOGO_MAX_DIMENSION, type LogoMimeType } from '@fa/shared';
import type { PdfImageData } from './pdf.js';

/**
 * Reading an uploaded logo (T-827, D-690). No image library: a PNG or JPEG is checked by its own bytes
 * (the name and the browser's type are never trusted), and the PDF writer gets either the JPEG as it is
 * or the PNG's pixels as 8-bit RGB with an optional alpha plane. Only what the PDF can carry is accepted:
 * 8-bit, not interlaced PNG; baseline or progressive JPEG with one or three components.
 */

export type LogoInfo = {
  mimeType: LogoMimeType;
  extension: '.png' | '.jpg';
  width: number;
  height: number;
};

export type LogoCheck =
  { ok: true; info: LogoInfo } | { ok: false; error: string };

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

export const LOGO_NOT_AN_IMAGE = 'The logo must be a PNG or a JPEG image.';
export const LOGO_UNSUPPORTED =
  'This image cannot be used on an invoice. Save it as a standard 8-bit PNG (not interlaced) or an RGB JPEG and upload it again.';
export const LOGO_TOO_BIG_PIXELS = `The logo can be at most ${LOGO_MAX_DIMENSION} pixels wide or tall.`;

function fail(error: string): LogoCheck {
  return { ok: false, error };
}

type Png = {
  width: number;
  height: number;
  colorType: number;
  data: Buffer;
  palette: Buffer | null;
};

/** Chunks of a PNG, or null when the bytes do not hold a well-formed one up to IEND. */
function readPng(buffer: Buffer): Png | null {
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return null;
  }
  let offset = 8;
  let header: { width: number; height: number; colorType: number } | null =
    null;
  let palette: Buffer | null = null;
  const parts: Buffer[] = [];
  let ended = false;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    const start = offset + 8;
    const end = start + length;
    if (end + 4 > buffer.length) return null;
    const body = buffer.subarray(start, end);
    if (type === 'IHDR') {
      if (length !== 13) return null;
      const bitDepth = body[8];
      const interlace = body[12];
      if (
        bitDepth !== 8 ||
        interlace !== 0 ||
        body[10] !== 0 ||
        body[11] !== 0
      ) {
        return null;
      }
      header = {
        width: body.readUInt32BE(0),
        height: body.readUInt32BE(4),
        colorType: body[9] ?? -1,
      };
    } else if (type === 'PLTE') {
      palette = body;
    } else if (type === 'IDAT') {
      parts.push(body);
    } else if (type === 'IEND') {
      ended = true;
      break;
    }
    offset = end + 4;
  }
  if (!header || !ended || parts.length === 0) return null;
  if (![0, 2, 3, 4, 6].includes(header.colorType)) return null;
  if (header.colorType === 3 && !palette) return null;
  return { ...header, data: Buffer.concat(parts), palette };
}

/** Width and height of a JPEG and its component count, or null for anything the PDF cannot take. */
function readJpeg(
  buffer: Buffer,
): { width: number; height: number; components: 1 | 3 } | null {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8)
    return null;
  let offset = 2;
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) return null;
    const marker = buffer[offset + 1] ?? 0;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (
      marker === 0xd8 ||
      (marker >= 0xd0 && marker <= 0xd7) ||
      marker === 0x01
    ) {
      offset += 2;
      continue;
    }
    const length = buffer.readUInt16BE(offset + 2);
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (length < 8 || offset + 2 + length > buffer.length) return null;
      const precision = buffer[offset + 4];
      const height = buffer.readUInt16BE(offset + 5);
      const width = buffer.readUInt16BE(offset + 7);
      const components = buffer[offset + 9];
      if (precision !== 8 || (components !== 1 && components !== 3))
        return null;
      return { width, height, components };
    }
    // Scan data or the end of the image before any frame header: nothing usable follows.
    if (marker === 0xda || marker === 0xd9) return null;
    offset += 2 + length;
  }
  return null;
}

/**
 * Checks the bytes of an uploaded logo. The PNG is also decoded once, so a file whose pixel data is
 * corrupt is refused at upload and never reaches an invoice.
 */
export function inspectLogo(buffer: Buffer): LogoCheck {
  const isPng = buffer.subarray(0, 8).equals(PNG_SIGNATURE);
  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8;
  if (!isPng && !isJpeg) return fail(LOGO_NOT_AN_IMAGE);
  let info: LogoInfo;
  if (isPng) {
    const png = readPng(buffer);
    if (!png) return fail(LOGO_UNSUPPORTED);
    info = {
      mimeType: 'image/png',
      extension: '.png',
      width: png.width,
      height: png.height,
    };
  } else {
    const jpeg = readJpeg(buffer);
    if (!jpeg) return fail(LOGO_UNSUPPORTED);
    info = {
      mimeType: 'image/jpeg',
      extension: '.jpg',
      width: jpeg.width,
      height: jpeg.height,
    };
  }
  if (info.width < 1 || info.height < 1) return fail(LOGO_UNSUPPORTED);
  if (info.width > LOGO_MAX_DIMENSION || info.height > LOGO_MAX_DIMENSION) {
    return fail(LOGO_TOO_BIG_PIXELS);
  }
  if (isPng) {
    try {
      pdfImageOf(buffer);
    } catch {
      return fail(LOGO_UNSUPPORTED);
    }
  }
  return { ok: true, info };
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** The scanlines of a PNG with their filters undone, `stride` bytes per row. */
function unfilter(
  raw: Buffer,
  width: number,
  height: number,
  bpp: number,
): Buffer {
  const stride = width * bpp;
  if (raw.length !== (stride + 1) * height) {
    throw new Error('The PNG pixel data has the wrong size.');
  }
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const value = raw[src + x] ?? 0;
      const left = x >= bpp ? (out[dst + x - bpp] ?? 0) : 0;
      const up = y > 0 ? (out[dst - stride + x] ?? 0) : 0;
      const upLeft = y > 0 && x >= bpp ? (out[dst - stride + x - bpp] ?? 0) : 0;
      let add: number;
      switch (filter) {
        case 0:
          add = 0;
          break;
        case 1:
          add = left;
          break;
        case 2:
          add = up;
          break;
        case 3:
          add = (left + up) >> 1;
          break;
        case 4:
          add = paeth(left, up, upLeft);
          break;
        default:
          throw new Error('The PNG uses an unknown filter.');
      }
      out[dst + x] = (value + add) & 0xff;
    }
  }
  return out;
}

/** The image as the PDF writer wants it. Throws when the bytes are not a usable PNG or JPEG. */
export function pdfImageOf(buffer: Buffer): PdfImageData {
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    const jpeg = readJpeg(buffer);
    if (!jpeg) throw new Error('Not a usable JPEG.');
    return { kind: 'jpeg', ...jpeg, bytes: buffer };
  }
  const png = readPng(buffer);
  if (!png) throw new Error('Not a usable PNG.');
  const channels = CHANNELS[png.colorType] ?? 0;
  const { width, height } = png;
  const expected = (width * channels + 1) * height;
  const raw = inflateSync(png.data, { maxOutputLength: expected });
  const pixels = unfilter(raw, width, height, channels);
  const count = width * height;
  const rgb = Buffer.alloc(count * 3);
  let alpha: Buffer | null = null;
  if (png.colorType === 4 || png.colorType === 6) alpha = Buffer.alloc(count);
  for (let i = 0; i < count; i++) {
    switch (png.colorType) {
      case 0: {
        const g = pixels[i] ?? 0;
        rgb[i * 3] = g;
        rgb[i * 3 + 1] = g;
        rgb[i * 3 + 2] = g;
        break;
      }
      case 2:
        pixels.copy(rgb, i * 3, i * 3, i * 3 + 3);
        break;
      case 3: {
        const index = (pixels[i] ?? 0) * 3;
        if (!png.palette || index + 3 > png.palette.length) {
          throw new Error('The PNG palette is too short.');
        }
        png.palette.copy(rgb, i * 3, index, index + 3);
        break;
      }
      case 4: {
        const g = pixels[i * 2] ?? 0;
        rgb[i * 3] = g;
        rgb[i * 3 + 1] = g;
        rgb[i * 3 + 2] = g;
        if (alpha) alpha[i] = pixels[i * 2 + 1] ?? 255;
        break;
      }
      default:
        pixels.copy(rgb, i * 3, i * 4, i * 4 + 3);
        if (alpha) alpha[i] = pixels[i * 4 + 3] ?? 255;
    }
  }
  return {
    kind: 'flate',
    width,
    height,
    rgb: deflateSync(rgb),
    alpha: alpha ? deflateSync(alpha) : null,
  };
}
