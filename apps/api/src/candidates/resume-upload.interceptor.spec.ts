import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  PayloadTooLargeException,
} from '@nestjs/common';
import { of } from 'rxjs';
import {
  ResumeUploadInterceptor,
  RESUME_ONE_FILE,
  RESUME_TOO_LARGE,
} from './resume-upload.interceptor.js';
import {
  hasSignature,
  isResumeMimeType,
  RESUME_MAX_BYTES,
  RESUME_MIME_TYPES,
  resumeType,
  storedFileName,
} from './resume-file.js';

describe('ResumeUploadInterceptor', () => {
  let interceptor: ResumeUploadInterceptor;
  let context: ExecutionContext;
  let next: CallHandler;
  let superIntercept: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    interceptor = new ResumeUploadInterceptor();
    context = {
      switchToHttp: vi.fn().mockReturnValue({
        getRequest: vi.fn().mockReturnValue({}),
        getResponse: vi.fn().mockReturnValue({}),
      }),
    } as unknown as ExecutionContext;
    next = {
      handle: vi.fn().mockReturnValue(of({ success: true })),
    };
    const superProto = Object.getPrototypeOf(ResumeUploadInterceptor.prototype);
    superIntercept = vi.spyOn(superProto, 'intercept');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('delegates to super.intercept on success', async () => {
    const observable = of({ uploaded: true });
    superIntercept.mockResolvedValueOnce(observable);

    const result = await interceptor.intercept(context, next);
    expect(result).toBe(observable);
    expect(superIntercept).toHaveBeenCalledWith(context, next);
  });

  it('converts PayloadTooLargeException to a user-facing BadRequestException with 2 MB limit message', async () => {
    superIntercept.mockRejectedValueOnce(new PayloadTooLargeException());

    await expect(interceptor.intercept(context, next)).rejects.toThrow(
      new BadRequestException(RESUME_TOO_LARGE),
    );
  });

  it('converts BadRequestException to a user-facing single file requirement sentence', async () => {
    superIntercept.mockRejectedValueOnce(
      new BadRequestException('Unexpected field or multiple files'),
    );

    await expect(interceptor.intercept(context, next)).rejects.toThrow(
      new BadRequestException(RESUME_ONE_FILE),
    );
  });

  it('rethrows any other error unchanged', async () => {
    const error = new Error('Storage write failed');
    superIntercept.mockRejectedValueOnce(error);

    await expect(interceptor.intercept(context, next)).rejects.toBe(error);
  });
});

describe('Resume file size limits and MIME type validation', () => {
  it('enforces RESUME_MAX_BYTES as exactly 2 MB', () => {
    expect(RESUME_MAX_BYTES).toBe(2 * 1024 * 1024);
  });

  it('validates allowed resume MIME types', () => {
    expect(RESUME_MIME_TYPES).toEqual([
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ]);
    expect(isResumeMimeType('application/pdf')).toBe(true);
    expect(isResumeMimeType('application/msword')).toBe(true);
    expect(
      isResumeMimeType(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ),
    ).toBe(true);
    expect(isResumeMimeType('image/png')).toBe(false);
    expect(isResumeMimeType('text/plain')).toBe(false);
    expect(isResumeMimeType('')).toBe(false);
  });

  it('validates magic bytes signatures using hasSignature', () => {
    const pdfMagic = [0x25, 0x50, 0x44, 0x46];
    expect(hasSignature(Buffer.from('%PDF-1.7'), pdfMagic)).toBe(true);
    expect(hasSignature(Buffer.from('not-pdf'), pdfMagic)).toBe(false);
    expect(hasSignature(Buffer.from('%PD'), pdfMagic)).toBe(false);
    expect(hasSignature(Buffer.alloc(0), pdfMagic)).toBe(false);
  });

  it('validates resume types based on extension and magic bytes', () => {
    const pdfBuffer = Buffer.from('%PDF-1.7');
    const docxBuffer = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]);
    const docBuffer = Buffer.from([
      0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1,
    ]);

    expect(
      resumeType({
        originalname: 'candidate.pdf',
        size: pdfBuffer.length,
        buffer: pdfBuffer,
      }),
    ).toEqual({
      extension: '.pdf',
      mimeType: 'application/pdf',
    });

    expect(
      resumeType({
        originalname: 'candidate.DOCX',
        size: docxBuffer.length,
        buffer: docxBuffer,
      }),
    ).toEqual({
      extension: '.docx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });

    expect(
      resumeType({
        originalname: 'candidate.doc',
        size: docBuffer.length,
        buffer: docBuffer,
      }),
    ).toEqual({
      extension: '.doc',
      mimeType: 'application/msword',
    });
  });

  it('rejects spoofed or invalid files', () => {
    const fakePdf = Buffer.from('<html><body>Not a PDF</body></html>');
    expect(
      resumeType({
        originalname: 'fake.pdf',
        size: fakePdf.length,
        buffer: fakePdf,
      }),
    ).toBeNull();

    const pdfContentWithExeExt = Buffer.from('%PDF-1.7');
    expect(
      resumeType({
        originalname: 'danger.exe',
        size: pdfContentWithExeExt.length,
        buffer: pdfContentWithExeExt,
      }),
    ).toBeNull();
  });

  it('sanitizes and truncates stored file names', () => {
    expect(storedFileName('Resume.pdf', '.pdf')).toBe('Resume.pdf');
    expect(storedFileName('/var/tmp/upload/My Resume.pdf', '.pdf')).toBe(
      'My Resume.pdf',
    );
    expect(storedFileName('', '.pdf')).toBe('resume.pdf');
    expect(storedFileName('.pdf', '.pdf')).toBe('resume.pdf');

    const longName = 'a'.repeat(250) + '.pdf';
    const stored = storedFileName(longName, '.pdf');
    expect(stored.length).toBe(200);
    expect(stored.endsWith('.pdf')).toBe(true);
  });
});
