import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  PayloadTooLargeException,
} from '@nestjs/common';
import { of } from 'rxjs';
import {
  JD_FILE_ONE_FILE,
  JD_FILE_TOO_LARGE,
  JdFileUploadInterceptor,
} from './jd-file-upload.interceptor.js';

describe('JdFileUploadInterceptor', () => {
  const context = {} as ExecutionContext;
  const next = { handle: vi.fn() } as unknown as CallHandler;
  let interceptor: JdFileUploadInterceptor;
  let superIntercept: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    interceptor = new JdFileUploadInterceptor();
    superIntercept = vi.spyOn(
      Object.getPrototypeOf(JdFileUploadInterceptor.prototype),
      'intercept',
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('passes the result through on success', async () => {
    const observable = of({});
    superIntercept.mockResolvedValueOnce(observable);

    await expect(interceptor.intercept(context, next)).resolves.toBe(
      observable,
    );
  });

  it('turns a too-large upload into the size sentence', async () => {
    superIntercept.mockRejectedValueOnce(new PayloadTooLargeException());

    await expect(interceptor.intercept(context, next)).rejects.toThrow(
      new BadRequestException(JD_FILE_TOO_LARGE),
    );
  });

  it.each([
    'Unexpected file field',
    'Unexpected file field - other',
    'Too many files',
  ])(
    'turns the multer "%s" 400 into the one-file sentence',
    async (message) => {
      superIntercept.mockRejectedValueOnce(new BadRequestException(message));

      await expect(interceptor.intercept(context, next)).rejects.toThrow(
        new BadRequestException(JD_FILE_ONE_FILE),
      );
    },
  );

  it.each([
    'Too many fields',
    'Too many parts',
    'Multipart: Malformed part header',
  ])('keeps the other 400 "%s" as it is', async (message) => {
    const error = new BadRequestException(message);
    superIntercept.mockRejectedValueOnce(error);

    await expect(interceptor.intercept(context, next)).rejects.toBe(error);
  });

  it('rethrows any other error unchanged', async () => {
    const error = new Error('Disk full');
    superIntercept.mockRejectedValueOnce(error);

    await expect(interceptor.intercept(context, next)).rejects.toBe(error);
  });
});
