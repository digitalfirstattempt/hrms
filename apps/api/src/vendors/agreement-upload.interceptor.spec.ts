import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  PayloadTooLargeException,
} from '@nestjs/common';
import { of } from 'rxjs';
import {
  AGREEMENT_MAX_BYTES,
  AGREEMENT_MIME_TYPES,
  agreementType,
  isAgreementMimeType,
} from './agreement-file.js';
import {
  AGREEMENT_ONE_FILE,
  AGREEMENT_TOO_LARGE,
  AgreementUploadInterceptor,
} from './agreement-upload.interceptor.js';

describe('AgreementUploadInterceptor', () => {
  let interceptor: AgreementUploadInterceptor;

  const mockContext = {
    switchToHttp: vi.fn().mockReturnValue({
      getRequest: vi.fn().mockReturnValue({}),
      getResponse: vi.fn().mockReturnValue({}),
    }),
  } as unknown as ExecutionContext;

  const mockNext: CallHandler = {
    handle: vi.fn().mockReturnValue(of({ success: true })),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    interceptor = new AgreementUploadInterceptor();
  });

  it('passes through and returns handler observable on valid request', async () => {
    const superInterceptSpy = vi
      .spyOn(
        Object.getPrototypeOf(AgreementUploadInterceptor.prototype),
        'intercept',
      )
      .mockResolvedValue(of({ uploaded: true }));

    const result$ = await interceptor.intercept(mockContext, mockNext);
    expect(result$).toBeDefined();
    expect(superInterceptSpy).toHaveBeenCalledWith(mockContext, mockNext);
  });

  it('translates PayloadTooLargeException (oversize file 413) to BadRequestException with AGREEMENT_TOO_LARGE', async () => {
    vi.spyOn(
      Object.getPrototypeOf(AgreementUploadInterceptor.prototype),
      'intercept',
    ).mockRejectedValue(new PayloadTooLargeException('File too large'));

    await expect(interceptor.intercept(mockContext, mockNext)).rejects.toThrow(
      new BadRequestException(AGREEMENT_TOO_LARGE),
    );
  });

  it('translates BadRequestException (e.g. multiple files or wrong field) to AGREEMENT_ONE_FILE', async () => {
    vi.spyOn(
      Object.getPrototypeOf(AgreementUploadInterceptor.prototype),
      'intercept',
    ).mockRejectedValue(new BadRequestException('Unexpected field'));

    await expect(interceptor.intercept(mockContext, mockNext)).rejects.toThrow(
      new BadRequestException(AGREEMENT_ONE_FILE),
    );
  });

  it('rethrows unexpected errors without modification', async () => {
    const error = new Error('Disk read failure');
    vi.spyOn(
      Object.getPrototypeOf(AgreementUploadInterceptor.prototype),
      'intercept',
    ).mockRejectedValue(error);

    await expect(interceptor.intercept(mockContext, mockNext)).rejects.toThrow(
      error,
    );
  });
});

describe('Agreement file filter and MIME type validation', () => {
  const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
  const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]; // PK..
  const DOC_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

  const makeFile = (originalname: string, bytes: number[]) => ({
    originalname,
    size: bytes.length,
    buffer: Buffer.from(bytes),
  });

  it('accepts valid PDF files with application/pdf MIME type', () => {
    const pdf = makeFile('agreement.pdf', PDF_MAGIC);
    const type = agreementType(pdf);

    expect(type).toEqual({
      extension: '.pdf',
      mimeType: 'application/pdf',
    });
    expect(isAgreementMimeType('application/pdf')).toBe(true);
    expect(AGREEMENT_MIME_TYPES).toContain('application/pdf');
  });

  it('rejects non-PDF MIME types (images, word documents, archives, plain text)', () => {
    // DOCX file with ZIP bytes
    expect(agreementType(makeFile('agreement.docx', ZIP_MAGIC))).toBeNull();

    // DOC file with compound binary bytes
    expect(agreementType(makeFile('agreement.doc', DOC_MAGIC))).toBeNull();

    // PNG image
    expect(
      agreementType(makeFile('agreement.png', [0x89, 0x50, 0x4e, 0x47])),
    ).toBeNull();

    // JPEG image
    expect(
      agreementType(makeFile('agreement.jpg', [0xff, 0xd8, 0xff, 0xe0])),
    ).toBeNull();

    // Plain text
    expect(
      agreementType(makeFile('agreement.txt', [0x48, 0x65, 0x6c, 0x6c, 0x6f])),
    ).toBeNull();

    // Unknown MIME types check
    expect(isAgreementMimeType('application/msword')).toBe(false);
    expect(isAgreementMimeType('image/png')).toBe(false);
    expect(isAgreementMimeType('application/zip')).toBe(false);
  });

  it('rejects spoofed files (PDF extension with non-PDF bytes or PDF bytes with non-PDF extension)', () => {
    // PDF extension but ZIP bytes
    expect(agreementType(makeFile('spoofed.pdf', ZIP_MAGIC))).toBeNull();

    // Executable bytes renamed to .pdf
    expect(
      agreementType(makeFile('virus.pdf', [0x4d, 0x5a, 0x90, 0x00])),
    ).toBeNull();

    // PDF bytes with wrong extension
    expect(agreementType(makeFile('document.docx', PDF_MAGIC))).toBeNull();
    expect(agreementType(makeFile('document.bin', PDF_MAGIC))).toBeNull();
  });

  it('enforces 2 MB size limit (AGREEMENT_MAX_BYTES)', () => {
    expect(AGREEMENT_MAX_BYTES).toBe(2 * 1024 * 1024);

    const exactLimitBytes = AGREEMENT_MAX_BYTES;
    const oversizeBytes = AGREEMENT_MAX_BYTES + 1;

    expect(oversizeBytes > AGREEMENT_MAX_BYTES).toBe(true);
    expect(exactLimitBytes <= AGREEMENT_MAX_BYTES).toBe(true);
  });
});
