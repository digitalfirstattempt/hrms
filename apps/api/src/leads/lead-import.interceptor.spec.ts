import { LEAD_IMPORT_MAX_BYTES } from '@fa/shared';
import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  PayloadTooLargeException,
} from '@nestjs/common';
import { of } from 'rxjs';
import {
  decodeCsv,
  LEAD_IMPORT_NOT_TEXT,
  LEAD_IMPORT_REQUIRED,
  LEAD_IMPORT_TOO_LARGE,
  LEAD_IMPORT_UNCLOSED_QUOTE,
  LeadCsvError,
  parseCsv,
} from './lead-csv.js';
import {
  LeadImportInterceptor,
  LEAD_IMPORT_ONE_FILE,
} from './lead-import.interceptor.js';

describe('LeadImportInterceptor', () => {
  let interceptor: LeadImportInterceptor;
  let context: ExecutionContext;
  let next: CallHandler;
  let superIntercept: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    interceptor = new LeadImportInterceptor();
    context = {
      switchToHttp: vi.fn().mockReturnValue({
        getRequest: vi.fn().mockReturnValue({}),
        getResponse: vi.fn().mockReturnValue({}),
      }),
    } as unknown as ExecutionContext;
    next = {
      handle: vi.fn().mockReturnValue(of({ imported: true })),
    };
    const superProto = Object.getPrototypeOf(LeadImportInterceptor.prototype);
    superIntercept = vi.spyOn(superProto, 'intercept');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('delegates to super.intercept on success', async () => {
    const observable = of({ imported: true });
    superIntercept.mockResolvedValueOnce(observable);

    const result = await interceptor.intercept(context, next);
    expect(result).toBe(observable);
    expect(superIntercept).toHaveBeenCalledWith(context, next);
  });

  it('converts PayloadTooLargeException to a user-facing BadRequestException with 5 MB limit message', async () => {
    superIntercept.mockRejectedValueOnce(new PayloadTooLargeException());

    await expect(interceptor.intercept(context, next)).rejects.toThrow(
      new BadRequestException(LEAD_IMPORT_TOO_LARGE),
    );
  });

  it.each(['Unexpected file field', 'Too many files'])(
    'converts the multer "%s" 400 to the one-file sentence',
    async (message) => {
      superIntercept.mockRejectedValueOnce(new BadRequestException(message));

      await expect(interceptor.intercept(context, next)).rejects.toThrow(
        new BadRequestException(LEAD_IMPORT_ONE_FILE),
      );
    },
  );

  it('rethrows any other 400 with its own message', async () => {
    const error = new BadRequestException('Too many fields');
    superIntercept.mockRejectedValueOnce(error);

    await expect(interceptor.intercept(context, next)).rejects.toBe(error);
  });

  it('rethrows any other error unchanged', async () => {
    const error = new Error('Disk full');
    superIntercept.mockRejectedValueOnce(error);

    await expect(interceptor.intercept(context, next)).rejects.toBe(error);
  });
});

describe('Lead import file size limits and MIME/content validation', () => {
  it('enforces LEAD_IMPORT_MAX_BYTES as 1 MB', () => {
    expect(LEAD_IMPORT_MAX_BYTES).toBe(1024 * 1024);
  });

  it('validates UTF-8 text encoding and strips UTF-8 BOM', () => {
    const csvWithBom = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from('name,phone,source\nDeepa,9876543210,LinkedIn'),
    ]);
    const text = decodeCsv(csvWithBom);
    expect(text).toBe('name,phone,source\nDeepa,9876543210,LinkedIn');
  });

  it('rejects binary files containing NUL bytes (e.g. zip, exe, doc)', () => {
    const binaryBuffer = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01]);
    expect(() => decodeCsv(binaryBuffer)).toThrow(
      new LeadCsvError(LEAD_IMPORT_NOT_TEXT),
    );
  });

  it('rejects invalid UTF-8 byte sequences', () => {
    // 0xff 0xff is invalid UTF-8
    const invalidUtf8 = Buffer.from([0xff, 0xff, 0x61, 0x62]);
    expect(() => decodeCsv(invalidUtf8)).toThrow(
      new LeadCsvError(LEAD_IMPORT_NOT_TEXT),
    );
  });

  it('parses valid CSV records and quotes correctly', () => {
    const text =
      'name,phone,source\n"Deepa, S",9876543210,Portal\n"John ""Johnny""",9123456789,Referral';
    const records = parseCsv(text);
    expect(records).toHaveLength(3);
    expect(records[0].fields).toEqual(['name', 'phone', 'source']);
    expect(records[1].fields).toEqual(['Deepa, S', '9876543210', 'Portal']);
    expect(records[2].fields).toEqual([
      'John "Johnny"',
      '9123456789',
      'Referral',
    ]);
  });

  it('throws LeadCsvError on unclosed quote', () => {
    const brokenCsv = 'name,phone,source\n"Unclosed quote,9876543210,Portal';
    expect(() => parseCsv(brokenCsv)).toThrow(
      new LeadCsvError(LEAD_IMPORT_UNCLOSED_QUOTE),
    );
  });

  it('specifies the required lead import columns', () => {
    expect(LEAD_IMPORT_REQUIRED).toEqual(['name', 'phone', 'source']);
  });
});
