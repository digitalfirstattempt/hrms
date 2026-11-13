import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { crc32, deflateSync } from 'node:zlib';
import { Controller, Get, HttpStatus, INestApplication } from '@nestjs/common';
import { LOGO_MAX_DIMENSION } from '@fa/shared';
import request from 'supertest';
import { Public } from './../src/auth/public.decorator.js';
import { FileStorageService } from './../src/common/file-storage.service.js';
import {
  LOGO_NOT_AN_IMAGE,
  LOGO_TOO_BIG_PIXELS,
  LOGO_UNSUPPORTED,
  inspectLogo,
  pdfImageOf,
} from './../src/common/logo-image.js';
import {
  fitText,
  formatInr,
  pdfString,
  renderPdf,
  textWidth,
  wrapText,
  type PdfImageData,
} from './../src/common/pdf.js';
import { storedFileDownload } from './../src/common/stored-file-download.js';
import {
  ZIP_MAX_CONTENT_BYTES,
  ZIP_MAX_ENTRIES,
  buildZip,
} from './../src/common/zip.js';
import { Prisma } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CLIENT_VERSION = 'e2e';

function chunk(type: string, body: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  const typed = Buffer.concat([Buffer.from(type, 'latin1'), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed));
  return Buffer.concat([length, typed, crc]);
}

type PngOptions = {
  width?: number;
  height?: number;
  colorType?: number;
  bitDepth?: number;
  interlace?: number;
  compression?: number;
  filterMethod?: number;
  filters?: number[];
  raw?: Buffer;
  palette?: Buffer | null;
  ihdrLength?: number;
  skipIdat?: boolean;
  skipIend?: boolean;
  skipIhdr?: boolean;
  extra?: Buffer[];
};

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** A PNG written by hand: any colour type, any filter on each row, and every kind of damage a test needs. */
function png(options: PngOptions = {}): Buffer {
  const width = options.width ?? 6;
  const height = options.height ?? 5;
  const colorType = options.colorType ?? 6;
  const header = Buffer.alloc(options.ihdrLength ?? 13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = options.bitDepth ?? 8;
  header[9] = colorType;
  header[10] = options.compression ?? 0;
  header[11] = options.filterMethod ?? 0;
  header[12] = options.interlace ?? 0;
  const stride = width * (CHANNELS[colorType] ?? 1);
  let seed = 7;
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(stride + 1);
    row[0] = options.filters?.[y] ?? 0;
    for (let x = 0; x < stride; x++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      // Palette pixels must be a valid index; every other type takes any byte.
      row[x + 1] = colorType === 3 ? (x + y) % 2 : (seed >> 8) & 0xff;
    }
    rows.push(row);
  }
  const raw = options.raw ?? Buffer.concat(rows);
  const parts: Buffer[] = [SIGNATURE];
  if (!options.skipIhdr) parts.push(chunk('IHDR', header));
  if (options.palette !== null && (colorType === 3 || options.palette)) {
    parts.push(chunk('PLTE', options.palette ?? Buffer.alloc(6, 9)));
  }
  parts.push(chunk('tEXt', Buffer.from('Comment\0Deepa')));
  parts.push(...(options.extra ?? []));
  if (!options.skipIdat) parts.push(chunk('IDAT', deflateSync(raw)));
  if (!options.skipIend) parts.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

/** A JPEG made of the marker segments a test lists, after the start marker. */
function jpeg(...segments: number[][]): Buffer {
  return Buffer.from([0xff, 0xd8, ...segments.flat()]);
}
const sof = (
  marker: number,
  options: {
    precision?: number;
    height?: number;
    width?: number;
    components?: number;
    length?: number;
  } = {},
) => {
  const components = options.components ?? 3;
  const length = options.length ?? 8 + 3 * components;
  const body = Buffer.alloc(Math.max(length, 8));
  body.writeUInt16BE(length, 0);
  body[2] = options.precision ?? 8;
  body.writeUInt16BE(options.height ?? 4, 3);
  body.writeUInt16BE(options.width ?? 6, 5);
  body[7] = components;
  return [0xff, marker, ...body.subarray(0, length)];
};
const app0 = [0xff, 0xe0, 0x00, 0x04, 0x01, 0x02];

const THROWN: Record<string, () => Error> = {
  unique: () =>
    new Prisma.PrismaClientKnownRequestError('x', {
      code: 'P2002',
      clientVersion: CLIENT_VERSION,
    }),
  foreign: () =>
    new Prisma.PrismaClientKnownRequestError('x', {
      code: 'P2003',
      clientVersion: CLIENT_VERSION,
    }),
  missing: () =>
    new Prisma.PrismaClientKnownRequestError('x', {
      code: 'P2025',
      clientVersion: CLIENT_VERSION,
    }),
  conflict: () =>
    new Prisma.PrismaClientKnownRequestError('x', {
      code: 'P2034',
      clientVersion: CLIENT_VERSION,
    }),
  pool: () =>
    new Prisma.PrismaClientKnownRequestError('x', {
      code: 'P2024',
      clientVersion: CLIENT_VERSION,
    }),
  closed: () =>
    new Prisma.PrismaClientKnownRequestError('x', {
      code: 'P2028',
      clientVersion: CLIENT_VERSION,
    }),
  other: () =>
    new Prisma.PrismaClientKnownRequestError('x', {
      code: 'P2999',
      clientVersion: CLIENT_VERSION,
    }),
  init: () =>
    new Prisma.PrismaClientInitializationError('x', CLIENT_VERSION, 'P1001'),
  initPlain: () =>
    new Prisma.PrismaClientInitializationError('x', CLIENT_VERSION),
  validation: () =>
    new Prisma.PrismaClientValidationError('x', {
      clientVersion: CLIENT_VERSION,
    }),
  unknown: () =>
    new Prisma.PrismaClientUnknownRequestError('x', {
      clientVersion: CLIENT_VERSION,
    }),
  panic: () => new Prisma.PrismaClientRustPanicError('x', CLIENT_VERSION),
};

/** One probe class per route: a failing database call, and three downloads whose stream breaks. */
@Controller('common-probe')
class FailureProbeController {
  @Public()
  @Get('db/unique')
  unique(): never {
    throw THROWN.unique();
  }
  @Public()
  @Get('db/foreign')
  foreign(): never {
    throw THROWN.foreign();
  }
  @Public()
  @Get('db/missing')
  missing(): never {
    throw THROWN.missing();
  }
  @Public()
  @Get('db/conflict')
  conflict(): never {
    throw THROWN.conflict();
  }
  @Public()
  @Get('db/pool')
  pool(): never {
    throw THROWN.pool();
  }
  @Public()
  @Get('db/closed')
  closed(): never {
    throw THROWN.closed();
  }
  @Public()
  @Get('db/other')
  other(): never {
    throw THROWN.other();
  }
  @Public()
  @Get('db/init')
  init(): never {
    throw THROWN.init();
  }
  @Public()
  @Get('db/init-plain')
  initPlain(): never {
    throw THROWN.initPlain();
  }
  @Public()
  @Get('db/validation')
  validation(): never {
    throw THROWN.validation();
  }
  @Public()
  @Get('db/unknown')
  unknown(): never {
    throw THROWN.unknown();
  }
  @Public()
  @Get('db/panic')
  panic(): never {
    throw THROWN.panic();
  }

  @Public()
  @Get('file/missing')
  missingFile() {
    return storedFileDownload({
      stream: new Readable({
        read() {
          this.destroy(
            Object.assign(new Error('/secret/path'), { code: 'ENOENT' }),
          );
        },
      }),
      fileName: 'a.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 10,
    });
  }
  @Public()
  @Get('file/broken')
  brokenFile() {
    return storedFileDownload({
      stream: new Readable({
        read() {
          this.destroy(new Error('/secret/path'));
        },
      }),
      fileName: 'a.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 10,
    });
  }
  @Public()
  @Get('file/half')
  halfFile() {
    let sent = false;
    return storedFileDownload({
      stream: new Readable({
        read() {
          if (!sent) {
            sent = true;
            this.push(Buffer.from('partial body'));
            return;
          }
          setTimeout(() => this.destroy(new Error('/secret/path')), 30);
        },
      }),
      fileName: 'a.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 5000,
    });
  }
}

/** The helpers in `src/common`, through the routes and uploads that use them and, for the pure ones, called with the inputs no route can send. */
describe('Common helpers, branch cases (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let cookie: string;
  let uploadDir: string;
  const previousUploadDir = process.env.UPLOAD_DIR;

  const upload = (data: Buffer) =>
    request(app.getHttpServer())
      .put('/api/v1/agency-branding/logo')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', data, 'logo.png');

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-common-branches-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp({
      controllers: [FailureProbeController],
    }));
    const agency = await prisma.agency.create({
      data: { name: 'Deepa Common Branches' },
    });
    agencyId = agency.id;
    cookie = await sessionFor(await createDeepa('BOSS', null, { agencyId }));
  });

  afterAll(async () => {
    await prisma.agencyNotificationTemplate.deleteMany({ where: { agencyId } });
    await prisma.agencyBranding.deleteMany({ where: { agencyId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.delete({ where: { id: agencyId } });
    await app.close();
    await rm(uploadDir, { recursive: true, force: true });
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
  });

  describe('logo upload: PNG', () => {
    it('takes every colour type and every row filter, and ignores chunks it does not need', async () => {
      const accepted: [string, Buffer][] = [
        ['grey', png({ colorType: 0, filters: [0, 1, 2, 3, 4] })],
        ['rgb', png({ colorType: 2, filters: [4, 3, 2, 1, 0] })],
        [
          'palette',
          png({ colorType: 3, palette: Buffer.from([1, 2, 3, 4, 5, 6]) }),
        ],
        ['grey with alpha', png({ colorType: 4, filters: [1, 4, 4, 3, 2] })],
        [
          'rgba',
          png({
            colorType: 6,
            width: 9,
            height: 9,
            filters: [4, 4, 4, 4, 4, 4, 4, 4, 4],
          }),
        ],
        [
          'a palette on a colour image',
          png({ colorType: 2, palette: Buffer.alloc(6, 1) }),
        ],
        [
          'a chunk of its own',
          png({ extra: [chunk('pHYs', Buffer.alloc(9))] }),
        ],
      ];
      for (const [name, file] of accepted) {
        const res = await upload(file);
        expect(res.status, `${name}: ${JSON.stringify(res.body)}`).toBeLessThan(
          300,
        );
      }
    });

    it('refuses a PNG that is damaged, odd or too big, with the one unsupported sentence', async () => {
      const wide = png({
        width: LOGO_MAX_DIMENSION + 1,
        height: 1,
        raw: Buffer.alloc(1),
      });
      const cases: [string, Buffer, string][] = [
        [
          'a header of the wrong length',
          png({ ihdrLength: 12 }),
          LOGO_UNSUPPORTED,
        ],
        ['16 bits a channel', png({ bitDepth: 16 }), LOGO_UNSUPPORTED],
        ['interlaced', png({ interlace: 1 }), LOGO_UNSUPPORTED],
        ['an unknown compression', png({ compression: 1 }), LOGO_UNSUPPORTED],
        [
          'an unknown filter method',
          png({ filterMethod: 1 }),
          LOGO_UNSUPPORTED,
        ],
        ['no header', png({ skipIhdr: true }), LOGO_UNSUPPORTED],
        ['no pixel data', png({ skipIdat: true }), LOGO_UNSUPPORTED],
        ['no end', png({ skipIend: true }), LOGO_UNSUPPORTED],
        ['colour type 1', png({ colorType: 1 }), LOGO_UNSUPPORTED],
        [
          'a palette image with no palette',
          png({ colorType: 3, palette: null }),
          LOGO_UNSUPPORTED,
        ],
        [
          'a palette that is too short',
          png({ colorType: 3, palette: Buffer.from([1, 2, 3]) }),
          LOGO_UNSUPPORTED,
        ],
        [
          'pixel data of the wrong size',
          png({ raw: Buffer.alloc(7) }),
          LOGO_UNSUPPORTED,
        ],
        [
          'pixel data that is not compressed',
          Buffer.concat([
            SIGNATURE,
            chunk('IHDR', png().subarray(16, 29)),
            chunk('IDAT', Buffer.from('not deflate')),
            chunk('IEND', Buffer.alloc(0)),
          ]),
          LOGO_UNSUPPORTED,
        ],
        [
          'a filter it does not know',
          png({ filters: [9, 0, 0, 0, 0] }),
          LOGO_UNSUPPORTED,
        ],
        [
          'a chunk that runs past the end',
          Buffer.concat([
            png({ skipIend: true, skipIdat: true }),
            Buffer.from([
              0x7f, 0xff, 0xff, 0xff, 0x49, 0x44, 0x41, 0x54, 1, 2, 3, 4,
            ]),
          ]),
          LOGO_UNSUPPORTED,
        ],
        [
          'no pixels at all',
          png({ width: 0, height: 1, raw: Buffer.alloc(0) }),
          LOGO_UNSUPPORTED,
        ],
        ['too wide', wide, LOGO_TOO_BIG_PIXELS],
        ['not an image', Buffer.from('GIF89a......'), LOGO_NOT_AN_IMAGE],
        ['a PNG signature and nothing else', SIGNATURE, LOGO_UNSUPPORTED],
      ];
      for (const [name, file, message] of cases) {
        const res = await upload(file);
        expect(res.status, name).toBe(400);
        expect((res.body as { message: string }).message, name).toBe(message);
      }
    });
  });

  describe('logo upload: JPEG', () => {
    it('takes baseline, extended and progressive files, gray or colour, past markers it skips', async () => {
      const accepted: [string, Buffer][] = [
        ['baseline colour', jpeg(sof(0xc0))],
        ['extended gray', jpeg(sof(0xc1, { components: 1 }))],
        ['progressive', jpeg(sof(0xc2))],
        ['after an APP0 segment', jpeg(app0, sof(0xc0))],
        [
          'after fill bytes and restart markers',
          jpeg([0xff, 0xff, 0xd0, 0xff, 0x01], app0, sof(0xc0)),
        ],
        ['after another start marker', jpeg([0xff, 0xd8], sof(0xc0))],
      ];
      for (const [name, file] of accepted) {
        const res = await upload(file);
        expect(res.status, `${name}: ${JSON.stringify(res.body)}`).toBeLessThan(
          300,
        );
      }
    });

    it('refuses a JPEG the PDF cannot take', async () => {
      const cases: [string, Buffer, string][] = [
        ['only a start marker', Buffer.from([0xff, 0xd8]), LOGO_UNSUPPORTED],
        [
          'a byte that is not a marker',
          jpeg([0x00, 0x01, 0x02, 0x03]),
          LOGO_UNSUPPORTED,
        ],
        [
          'pixels before any frame header',
          jpeg([0xff, 0xda, 0x00, 0x04, 0x01, 0x02]),
          LOGO_UNSUPPORTED,
        ],
        ['no frame header', jpeg(app0), LOGO_UNSUPPORTED],
        [
          'a frame header that is too short',
          jpeg(sof(0xc0, { length: 4 })),
          LOGO_UNSUPPORTED,
        ],
        [
          'a frame header past the end',
          Buffer.concat([jpeg(sof(0xc0)).subarray(0, 12)]),
          LOGO_UNSUPPORTED,
        ],
        [
          '12 bits a sample',
          jpeg(sof(0xc0, { precision: 12 })),
          LOGO_UNSUPPORTED,
        ],
        [
          'four components',
          jpeg(sof(0xc0, { components: 4 })),
          LOGO_UNSUPPORTED,
        ],
        ['no width', jpeg(sof(0xc0, { width: 0 })), LOGO_UNSUPPORTED],
        [
          'too tall',
          jpeg(sof(0xc0, { height: LOGO_MAX_DIMENSION + 1 })),
          LOGO_TOO_BIG_PIXELS,
        ],
      ];
      for (const [name, file, message] of cases) {
        const res = await upload(file);
        expect(res.status, name).toBe(400);
        expect((res.body as { message: string }).message, name).toBe(message);
      }
      expect(inspectLogo(jpeg(sof(0xc0))).ok).toBe(true);
    });

    it('turns a stored image into PDF data, and says so when stored bytes cannot be used', () => {
      expect(pdfImageOf(jpeg(sof(0xc0, { components: 1 })))).toMatchObject({
        kind: 'jpeg',
        components: 1,
      });
      expect(pdfImageOf(png({ colorType: 6 }))).toMatchObject({
        kind: 'flate',
      });
      expect(pdfImageOf(png({ colorType: 2 })).kind).toBe('flate');
      expect(() => pdfImageOf(Buffer.from([0xff, 0xd8, 0x00]))).toThrow(
        'Not a usable JPEG.',
      );
      expect(() => pdfImageOf(Buffer.from('plain text'))).toThrow(
        'Not a usable PNG.',
      );
    });
  });

  describe('database errors and downloads', () => {
    it.each([
      ['unique', HttpStatus.CONFLICT],
      ['foreign', HttpStatus.CONFLICT],
      ['missing', HttpStatus.NOT_FOUND],
      ['conflict', HttpStatus.CONFLICT],
      ['pool', HttpStatus.SERVICE_UNAVAILABLE],
      ['closed', HttpStatus.SERVICE_UNAVAILABLE],
      ['other', HttpStatus.INTERNAL_SERVER_ERROR],
      ['init', HttpStatus.SERVICE_UNAVAILABLE],
      ['init-plain', HttpStatus.SERVICE_UNAVAILABLE],
      ['validation', HttpStatus.INTERNAL_SERVER_ERROR],
      ['unknown', HttpStatus.INTERNAL_SERVER_ERROR],
      ['panic', HttpStatus.INTERNAL_SERVER_ERROR],
    ])(
      'a Prisma %s error answers %i without its message',
      async (kind, status) => {
        const res = await request(app.getHttpServer()).get(
          `/api/v1/common-probe/db/${kind}`,
        );
        expect(res.status).toBe(status);
        expect(JSON.stringify(res.body)).not.toContain('"x"');
      },
    );

    it('a stored file that is gone answers 404 and a broken read 500, never the path, and a cut body is dropped', async () => {
      const gone = await request(app.getHttpServer()).get(
        '/api/v1/common-probe/file/missing',
      );
      expect(gone.status).toBe(404);
      expect(JSON.stringify(gone.body)).not.toContain('secret');
      const broken = await request(app.getHttpServer()).get(
        '/api/v1/common-probe/file/broken',
      );
      expect(broken.status).toBe(500);
      expect(JSON.stringify(broken.body)).not.toContain('secret');
      // Part of the body went out: the connection is cut, so no client takes a short file for a whole one.
      await expect(
        request(app.getHttpServer()).get('/api/v1/common-probe/file/half'),
      ).rejects.toThrow();
    });
  });

  describe('pure helpers with inputs no route sends', () => {
    it('stores files only under keys it made, and answers null for a file that is not there', async () => {
      const storage = app.get(FileStorageService);
      const key = storage.newKey('.txt');
      expect(await storage.read(key)).toBeNull();
      await storage.write(key, Buffer.from('Deepa'));
      const found = await storage.read(key);
      expect(found?.size).toBe(5);
      found?.stream.destroy();
      await expect(storage.write(key, Buffer.from('again'))).rejects.toThrow();
      await storage.remove(key);
      await storage.remove(key);
      expect(() => storage.newKey('/../x')).toThrow('Invalid storage key.');
      await expect(storage.read('../outside.txt')).rejects.toThrow(
        'Invalid storage key.',
      );
      await expect(storage.remove(`${randomUUID()}.TXT`)).rejects.toThrow();
    });

    it('refuses an archive a classic zip cannot hold', () => {
      const file = (name: string) => ({ name, content: Buffer.from('x') });
      expect(() =>
        buildZip(
          Array.from({ length: ZIP_MAX_ENTRIES + 1 }, (_, i) => file(`f${i}`)),
        ),
      ).toThrow('at most');
      expect(() => buildZip([file('')])).toThrow('not a valid file name');
      expect(() => buildZip([file('a/b.txt')])).toThrow(
        'not a valid file name',
      );
      expect(() => buildZip([file('A.txt'), file('a.TXT')])).toThrow(
        'Two zip entries',
      );
      const huge = {
        name: 'big.bin',
        content: { length: ZIP_MAX_CONTENT_BYTES + 1 } as unknown as Buffer,
      };
      expect(() => buildZip([huge])).toThrow('too large');
      expect(buildZip([file('ok.txt')]).readUInt32LE(0)).toBe(0x04034b50);
    });

    it('formats rupees, escapes text, measures and wraps it, and writes a PDF with every image kind', () => {
      expect(formatInr(-123456)).toBe('INR -1,234.56');
      expect(formatInr(5)).toBe('INR 0.05');
      expect(pdfString('Café (Deepa) \\ ₹ \n')).toBe(
        '(Café \\(Deepa\\) \\\\ ? ?)',
      );
      expect(textWidth('Aé₹', 10, true)).toBeGreaterThan(0);
      expect(fitText('short', 10, 500)).toBe('short');
      expect(fitText('a long line of words here', 10, 40).endsWith('...')).toBe(
        true,
      );
      expect(fitText('abc', 10, 1)).toBe('...');
      expect(wrapText('one two three\n\nfour', 10, 40)).toContain('');
      expect(wrapText('x'.repeat(80), 10, 40).length).toBeGreaterThan(1);
      expect(
        wrapText('a bb ' + 'y'.repeat(60), 10, 40, true).length,
      ).toBeGreaterThan(2);
      expect(() => renderPdf([])).toThrow('at least one page');

      const gray: PdfImageData = {
        kind: 'jpeg',
        width: 6,
        height: 4,
        components: 1,
        bytes: jpeg(sof(0xc0, { components: 1 })),
      };
      const colour: PdfImageData = { ...gray, components: 3 };
      const flat = pdfImageOf(png({ colorType: 6 }));
      const opaque = pdfImageOf(png({ colorType: 2 }));
      const placed = (data: PdfImageData) => ({
        x: 10,
        y: 10,
        width: 20,
        height: 20,
        data,
      });
      const page = (images: ReturnType<typeof placed>[]) => ({
        texts: [
          {
            x: 10,
            y: 800,
            size: 10,
            text: 'Deepa',
            color: [0.1, 0.2, 0.3] as const,
          },
          { x: 10, y: 780, size: 10, text: 'Deepa', gray: 0.5, bold: true },
        ],
        lines: [{ x1: 0, y1: 0, x2: 10, y2: 10 }],
        images,
      });
      const bytes = renderPdf([
        page([
          placed(gray),
          placed(colour),
          placed(flat),
          placed(opaque),
          placed(gray),
        ]),
        page([placed(gray)]),
        { texts: [], lines: [] },
      ]);
      const text = bytes.toString('latin1');
      expect(text.startsWith('%PDF-1.4')).toBe(true);
      expect(text).toContain('/DCTDecode');
      expect(text).toContain('/SMask');
      expect(renderPdf(page([])).length).toBeGreaterThan(100);
    });
  });
});
