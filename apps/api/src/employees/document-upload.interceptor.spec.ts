import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  InternalServerErrorException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { EMPLOYEE_DOCUMENT_MAX_BYTES } from '@fa/shared';
import { of } from 'rxjs';
import {
  DOCUMENT_ONE_FILE,
  DOCUMENT_TOO_LARGE,
  DocumentUploadInterceptor,
} from './document-upload.interceptor.js';

// `FileInterceptor(...)` is a mixin class: the multer work is its `intercept`, which ours wraps.
const Base = Object.getPrototypeOf(DocumentUploadInterceptor.prototype) as {
  intercept: (context: ExecutionContext, next: CallHandler) => Promise<unknown>;
};

describe('DocumentUploadInterceptor', () => {
  const context = {} as ExecutionContext;
  const next = { handle: vi.fn() } as CallHandler;
  let interceptor: DocumentUploadInterceptor;

  beforeEach(() => {
    interceptor = new DocumentUploadInterceptor();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('passes a single valid file through to the handler untouched', async () => {
    const stream = of('ok');
    const spy = vi.spyOn(Base, 'intercept').mockResolvedValue(stream);
    await expect(interceptor.intercept(context, next)).resolves.toBe(stream);
    expect(spy).toHaveBeenCalledWith(context, next);
  });

  it('turns an oversized file into a 400 with the 2 MB sentence', async () => {
    vi.spyOn(Base, 'intercept').mockRejectedValue(
      new PayloadTooLargeException('File too large'),
    );
    const error = await interceptor.intercept(context, next).catch((e) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getStatus()).toBe(400);
    expect(error.message).toBe(DOCUMENT_TOO_LARGE);
    expect(DOCUMENT_TOO_LARGE).toBe('The document must be 2 MB or smaller.');
  });

  it.each([
    'Too many files',
    'Unexpected file field',
    'Unexpected file field - other',
  ])(
    'turns the multer 400 (%s) into the one-file sentence and drops the original text',
    async (message) => {
      vi.spyOn(Base, 'intercept').mockRejectedValue(
        new BadRequestException(message),
      );
      const error = await interceptor.intercept(context, next).catch((e) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.message).toBe(DOCUMENT_ONE_FILE);
      expect(error.message).not.toContain(message);
    },
  );

  it.each([
    'Too many fields',
    'Too many parts',
    'Multipart: Malformed part header',
  ])('keeps the other 400 "%s" as it is', async (message) => {
    const original = new BadRequestException(message);
    vi.spyOn(Base, 'intercept').mockRejectedValue(original);
    await expect(interceptor.intercept(context, next)).rejects.toBe(original);
  });

  it('rethrows any other error as the very same instance', async () => {
    const plain = new Error('disk gone');
    const server = new InternalServerErrorException('boom');
    vi.spyOn(Base, 'intercept')
      .mockRejectedValueOnce(plain)
      .mockRejectedValueOnce(server);
    await expect(interceptor.intercept(context, next)).rejects.toBe(plain);
    await expect(interceptor.intercept(context, next)).rejects.toBe(server);
  });

  it('reads one in-memory file part of at most the document limit and no text fields', () => {
    const multer = (
      interceptor as unknown as {
        multer: { limits: Record<string, number> };
      }
    ).multer;
    expect(multer.limits).toEqual({
      fileSize: EMPLOYEE_DOCUMENT_MAX_BYTES,
      files: 1,
      fields: 0,
      parts: 1,
    });
  });
});
