import {
  Controller,
  Post,
  ServiceUnavailableException,
  UploadedFile,
  UseInterceptors,
  type INestApplication,
  type NestInterceptor,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
  DocumentUploadInterceptor,
  DOCUMENT_ONE_FILE,
  DOCUMENT_TOO_LARGE,
} from './document-upload.interceptor.js';
import { EMPLOYEE_DOCUMENT_MAX_BYTES } from '@fa/shared';

const MAX = EMPLOYEE_DOCUMENT_MAX_BYTES;

/** The file the probe route received, in the shape the services read it. */
@Controller('probe')
class Probe {
  @Post('upload')
  @UseInterceptors(DocumentUploadInterceptor)
  upload(@UploadedFile() file?: { originalname: string; size: number }) {
    return file
      ? { name: file.originalname, size: file.size }
      : { name: null, size: null };
  }
}

describe('DocumentUploadInterceptor', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [Probe],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const pdf = (size: number) => Buffer.alloc(size, 0x25);

  it('reads one file sent in the "file" field into memory', async () => {
    const res = await request(app.getHttpServer())
      .post('/probe/upload')
      .attach('file', pdf(1024), 'deepa.pdf');
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ name: 'deepa.pdf', size: 1024 });
  });

  it('accepts a file of exactly the size limit', async () => {
    const res = await request(app.getHttpServer())
      .post('/probe/upload')
      .attach('file', pdf(MAX), 'limit.pdf');
    expect(res.status).toBe(201);
    expect(res.body.size).toBe(MAX);
  });

  it('refuses a file one byte over the size limit with the plain sentence', async () => {
    const res = await request(app.getHttpServer())
      .post('/probe/upload')
      .attach('file', pdf(MAX + 1), 'big.pdf');
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(DOCUMENT_TOO_LARGE);
  });

  it('keeps the original file name, including non-ASCII letters', async () => {
    const res = await request(app.getHttpServer())
      .post('/probe/upload')
      .attach('file', pdf(10), 'Résumé Deepa.pdf');
    expect(res.status).toBe(201);
    expect(res.body.name).toBe('Résumé Deepa.pdf');
  });

  it('refuses a second file with the one-file sentence', async () => {
    const res = await request(app.getHttpServer())
      .post('/probe/upload')
      .attach('file', pdf(10), 'a.pdf')
      .attach('file', pdf(10), 'b.pdf');
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(DOCUMENT_ONE_FILE);
  });

  it('refuses a file sent in any field other than "file"', async () => {
    const res = await request(app.getHttpServer())
      .post('/probe/upload')
      .attach('document', pdf(10), 'a.pdf');
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(DOCUMENT_ONE_FILE);
  });

  it('refuses a text field sent along with the file', async () => {
    const res = await request(app.getHttpServer())
      .post('/probe/upload')
      .field('note', 'hello')
      .attach('file', pdf(10), 'a.pdf');
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(DOCUMENT_ONE_FILE);
  });

  it('lets a request with no file through, leaving the file undefined', async () => {
    const res = await request(app.getHttpServer())
      .post('/probe/upload')
      .send({ hello: 'deepa' });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ name: null, size: null });
  });

  it('passes an error that is not an upload error through unchanged', async () => {
    // The interceptor's own super.intercept is the parent's: fail there.
    vi.spyOn(
      Object.getPrototypeOf(
        DocumentUploadInterceptor.prototype,
      ) as NestInterceptor,
      'intercept',
    ).mockRejectedValueOnce(
      new ServiceUnavailableException('Storage is down.'),
    );
    const res = await request(app.getHttpServer())
      .post('/probe/upload')
      .attach('file', pdf(10), 'a.pdf');
    expect(res.status).toBe(503);
    expect(res.body.message).toBe('Storage is down.');
  });
});
