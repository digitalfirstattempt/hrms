import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  ForbiddenException,
  PayloadTooLargeException,
} from '@nestjs/common';
import {
  LOGO_ONE_FILE,
  LOGO_TOO_LARGE,
  LogoUploadInterceptor,
} from './logo-upload.interceptor.js';

// The multer interceptor this class extends; the spec makes it fail the way multer does.
const parent = Object.getPrototypeOf(LogoUploadInterceptor.prototype) as {
  intercept: (c: ExecutionContext, n: CallHandler) => Promise<unknown>;
};

const ctx = {} as ExecutionContext;
const next = {} as CallHandler;

afterEach(() => vi.restoreAllMocks());

describe('LogoUploadInterceptor', () => {
  it('turns multer size error into a plain 400 sentence', async () => {
    vi.spyOn(parent, 'intercept').mockRejectedValue(new PayloadTooLargeException());
    await expect(new LogoUploadInterceptor().intercept(ctx, next)).rejects.toMatchObject({
      message: LOGO_TOO_LARGE,
      status: 400,
    });
  });

  it('turns any other multer 400 (a second file, a text field) into the one-image sentence', async () => {
    vi.spyOn(parent, 'intercept').mockRejectedValue(new BadRequestException('Unexpected field'));
    await expect(new LogoUploadInterceptor().intercept(ctx, next)).rejects.toThrow(LOGO_ONE_FILE);
  });

  it('lets any other error through untouched', async () => {
    const boom = new ForbiddenException('no');
    vi.spyOn(parent, 'intercept').mockRejectedValue(boom);
    await expect(new LogoUploadInterceptor().intercept(ctx, next)).rejects.toBe(boom);
  });

  it('passes the stream through when the upload is fine', async () => {
    const stream = { ok: true };
    vi.spyOn(parent, 'intercept').mockResolvedValue(stream);
    expect(await new LogoUploadInterceptor().intercept(ctx, next)).toBe(stream);
  });
});
