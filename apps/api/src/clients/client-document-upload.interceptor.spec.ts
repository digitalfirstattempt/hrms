import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  PayloadTooLargeException,
} from '@nestjs/common';
import { of } from 'rxjs';
import { ClientDocumentUploadInterceptor } from './client-document-upload.interceptor.js';
import {
  DOCUMENT_ONE_FILE,
  DOCUMENT_TOO_LARGE,
} from '../employees/document-upload.interceptor.js';

describe('ClientDocumentUploadInterceptor', () => {
  const context = {} as ExecutionContext;
  const next = { handle: vi.fn() } as unknown as CallHandler;
  let interceptor: ClientDocumentUploadInterceptor;
  let superIntercept: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    interceptor = new ClientDocumentUploadInterceptor();
    superIntercept = vi.spyOn(
      Object.getPrototypeOf(ClientDocumentUploadInterceptor.prototype),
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
      new BadRequestException(DOCUMENT_TOO_LARGE),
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
        new BadRequestException(DOCUMENT_ONE_FILE),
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
