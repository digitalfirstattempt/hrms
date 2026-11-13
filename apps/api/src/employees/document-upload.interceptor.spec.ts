import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  ForbiddenException,
  PayloadTooLargeException,
} from '@nestjs/common';
import {
  DOCUMENT_ONE_FILE,
  DOCUMENT_TOO_LARGE,
  DocumentUploadInterceptor,
} from './document-upload.interceptor.js';

// The multer interceptor this class extends; the spec makes it fail the way multer does.
const parent = Object.getPrototypeOf(DocumentUploadInterceptor.prototype) as {
  intercept: (c: ExecutionContext, n: CallHandler) => Promise<unknown>;
};
const ctx = {} as ExecutionContext;
const next = {} as CallHandler;

afterEach(() => vi.restoreAllMocks());

describe('DocumentUploadInterceptor', () => {
  it('turns the multer size error into the 2 MB sentence as a 400', async () => {
    vi.spyOn(parent, 'intercept').mockRejectedValue(new PayloadTooLargeException());
    await expect(new DocumentUploadInterceptor().intercept(ctx, next)).rejects.toMatchObject({ message: DOCUMENT_TOO_LARGE, status: 400 });
  });

  it('turns any other multer 400 (a second file, a text field) into the one-document sentence', async () => {
    vi.spyOn(parent, 'intercept').mockRejectedValue(new BadRequestException('Unexpected field'));
    await expect(new DocumentUploadInterceptor().intercept(ctx, next)).rejects.toThrow(DOCUMENT_ONE_FILE);
  });

  it('lets any other error through untouched', async () => {
    const boom = new ForbiddenException('no');
    vi.spyOn(parent, 'intercept').mockRejectedValue(boom);
    await expect(new DocumentUploadInterceptor().intercept(ctx, next)).rejects.toBe(boom);
  });

  it('passes the stream through when the upload is fine', async () => {
    const stream = { ok: true };
    vi.spyOn(parent, 'intercept').mockResolvedValue(stream);
    expect(await new DocumentUploadInterceptor().intercept(ctx, next)).toBe(stream);
  });
});
