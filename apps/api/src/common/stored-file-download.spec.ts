import { Readable } from 'node:stream';
import {
  Controller,
  Get,
  Logger,
  type INestApplication,
  type StreamableFile,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
  FILE_NOT_READABLE,
  failDownload,
  storedFileDownload,
} from './stored-file-download.js';

const SERVER_PATH =
  '/srv/hrms/uploads/00000000-0000-4000-8000-000000000000.pdf';

/** A stream that fails on first read, as `createReadStream` does for a file that is gone. */
function failing(code: string): Readable {
  return new Readable({
    read() {
      const error: NodeJS.ErrnoException = new Error(
        `${code}: no such file or directory, open '${SERVER_PATH}'`,
      );
      error.code = code;
      this.destroy(error);
    },
  });
}

/** The stream the next request to the probe route serves; each test sets it. */
let stream: () => Readable;

@Controller('probe')
class Probe {
  @Get(':name')
  get(): StreamableFile {
    return storedFileDownload({
      stream: stream(),
      fileName: 'resume.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 12,
    });
  }
}

describe('storedFileDownload', () => {
  let app: INestApplication;
  let logError: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [Probe],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('streams a good file with its headers', async () => {
    stream = () => Readable.from([Buffer.from('%PDF-1.4 hi!')]);
    const res = await request(app.getHttpServer()).get('/probe/ok');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toContain('attachment');
    expect(res.body.toString()).toBe('%PDF-1.4 hi!');
    expect(logError).not.toHaveBeenCalled();
  });

  it('answers a missing file with a 404 in the error shape, no path, no file headers', async () => {
    stream = () => failing('ENOENT');
    const res = await request(app.getHttpServer()).get('/probe/missing');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.headers['content-disposition']).toBeUndefined();
    expect(res.body).toEqual({
      statusCode: 404,
      message: FILE_NOT_READABLE,
      error: 'Not Found',
    });
    expect(res.text).not.toContain('/srv');
    expect(logError).toHaveBeenCalledOnce();
    const logged = JSON.stringify(logError.mock.calls);
    expect(logged).toContain('ENOENT');
    expect(logged).not.toContain(SERVER_PATH);
  });

  it('answers any other read error with a 500 and no path', async () => {
    stream = () => failing('EACCES');
    const res = await request(app.getHttpServer()).get('/probe/denied');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      statusCode: 500,
      message: 'Internal Server Error',
    });
    expect(res.text).not.toContain('/srv');
    expect(JSON.stringify(logError.mock.calls)).not.toContain(SERVER_PATH);
  });
});

describe('failDownload', () => {
  function response(
    overrides: Partial<Parameters<StreamableFile['errorHandler']>[1]>,
  ) {
    const res = {
      destroyed: false,
      headersSent: false,
      statusCode: 200,
      send: vi.fn(),
      end: vi.fn(),
      destroy: vi.fn(),
      removeHeader: vi.fn(),
      status: vi.fn(),
      json: vi.fn(),
      ...overrides,
    };
    res.status.mockReturnValue(res);
    return res;
  }

  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('destroys the connection once the body has started', () => {
    const res = response({ headersSent: true });
    failDownload(new Error('boom'), res);
    expect(res.destroy).toHaveBeenCalledOnce();
    expect(res.end).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });

  it('does nothing more for a response that is already destroyed', () => {
    const res = response({ destroyed: true });
    failDownload(new Error('boom'), res);
    expect(res.destroy).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });
});
