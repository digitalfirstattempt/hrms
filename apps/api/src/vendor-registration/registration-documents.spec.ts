import { BadRequestException } from '@nestjs/common';
import {
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  registrationDocumentsFor,
  VENDOR_REGISTRATION_DOCUMENTS,
} from '@fa/shared';
import type { FileStorageService } from '../common/file-storage.service.js';
import { documentType } from '../employees/document-file.js';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';
import type { LimitsService } from '../limits/limits.service.js';
import {
  createRegistrationRequests,
  removeStored,
  type RegistrationFiles,
  type StoredRegistrationDocument,
  storeRegistrationDocuments,
} from './registration-documents.js';

// Passes through to the real check; one test makes the second (write) pass see a file the first pass accepted as bad.
vi.mock('../employees/document-file.js', async (original) => {
  const actual =
    await original<typeof import('../employees/document-file.js')>();
  return { ...actual, documentType: vi.fn(actual.documentType) };
});

const PDF = Buffer.from('%PDF-1.4 test');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);

const file = (
  originalname: string,
  buffer: Buffer = PDF,
  size: number = buffer.length,
) => ({ originalname, buffer, size });

/** Every document of a vendor type as a valid PDF, keyed by field. */
function allFiles(type: 'FREELANCER' | 'AGENCY'): RegistrationFiles {
  return Object.fromEntries(
    registrationDocumentsFor(type).map((d) => [
      d.field,
      [file(`${d.field}.pdf`)],
    ]),
  );
}

function storageOf() {
  let n = 0;
  const storage = {
    newKey: vi.fn((ext: string) => `key-${++n}${ext}`),
    write: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
  };
  return { storage, asStorage: storage as unknown as FileStorageService };
}

async function fieldsOf(promise: Promise<unknown>) {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(BadRequestException);
  return (error as BadRequestException).getResponse() as {
    statusCode: number;
    message: string[];
    error: string;
    fields: Record<string, string[]>;
  };
}

describe('storeRegistrationDocuments (T-2065, D-2142)', () => {
  it('names a missing required document in a 400 and touches no storage', async () => {
    const { storage, asStorage } = storageOf();
    const files = allFiles('FREELANCER');
    delete files.pan;
    const body = await fieldsOf(
      storeRegistrationDocuments(asStorage, 'FREELANCER', files),
    );
    expect(body).toEqual({
      statusCode: 400,
      message: ['PAN card is needed.'],
      error: 'Bad Request',
      fields: { pan: ['PAN card is needed.'] },
    });
    expect(storage.newKey).not.toHaveBeenCalled();
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('refuses every document when there are no files at all', async () => {
    const { asStorage } = storageOf();
    const body = await fieldsOf(
      storeRegistrationDocuments(asStorage, 'AGENCY', undefined),
    );
    expect(Object.keys(body.fields)).toEqual(
      registrationDocumentsFor('AGENCY').map((d) => d.field),
    );
  });

  it('refuses an empty file', async () => {
    const { storage, asStorage } = storageOf();
    const files = allFiles('FREELANCER');
    files.aadhaar = [file('a.pdf', Buffer.alloc(0), 0)];
    const body = await fieldsOf(
      storeRegistrationDocuments(asStorage, 'FREELANCER', files),
    );
    expect(body.fields).toEqual({ aadhaar: ['The file is empty.'] });
    expect(body.message).toEqual(['The file is empty.']);
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('accepts exactly 2 MB and refuses one byte more', async () => {
    expect(EMPLOYEE_DOCUMENT_MAX_BYTES).toBe(2 * 1024 * 1024);
    const { storage, asStorage } = storageOf();
    const atLimit = allFiles('FREELANCER');
    atLimit.aadhaar = [file('a.pdf', PDF, EMPLOYEE_DOCUMENT_MAX_BYTES)];
    const stored = await storeRegistrationDocuments(
      asStorage,
      'FREELANCER',
      atLimit,
    );
    expect(stored.find((s) => s.document.field === 'aadhaar')?.sizeBytes).toBe(
      EMPLOYEE_DOCUMENT_MAX_BYTES,
    );
    expect(storage.write).toHaveBeenCalledTimes(3);

    const over = allFiles('FREELANCER');
    over.aadhaar = [file('a.pdf', PDF, EMPLOYEE_DOCUMENT_MAX_BYTES + 1)];
    const body = await fieldsOf(
      storeRegistrationDocuments(asStorage, 'FREELANCER', over),
    );
    expect(body.fields).toEqual({ aadhaar: [DOCUMENT_TOO_LARGE] });
    // Refused before any more writes: the earlier run's three are the only ones.
    expect(storage.write).toHaveBeenCalledTimes(3);
  });

  it('refuses a file that is not a PDF, JPG or PNG by its bytes', async () => {
    const { asStorage } = storageOf();
    const files = allFiles('FREELANCER');
    // The extension says PDF, the bytes say text.
    files.pan = [file('pan.pdf', Buffer.from('plain text'))];
    // A type the form never takes.
    files.bankProof = [file('proof.docx')];
    const body = await fieldsOf(
      storeRegistrationDocuments(asStorage, 'FREELANCER', files),
    );
    expect(body.fields).toEqual({
      pan: ['The file must be a PDF, JPG or PNG.'],
      bankProof: ['The file must be a PDF, JPG or PNG.'],
    });
  });

  it('checks empty before size before type', async () => {
    const { asStorage } = storageOf();
    const files = allFiles('FREELANCER');
    files.aadhaar = [file('a.txt', Buffer.alloc(0), 0)];
    files.pan = [
      file('p.txt', Buffer.from('x'), EMPLOYEE_DOCUMENT_MAX_BYTES + 1),
    ];
    const body = await fieldsOf(
      storeRegistrationDocuments(asStorage, 'FREELANCER', files),
    );
    expect(body.fields.aadhaar).toEqual(['The file is empty.']);
    expect(body.fields.pan).toEqual([DOCUMENT_TOO_LARGE]);
  });

  it('refuses a file for a field the vendor type does not ask for, with the field label', async () => {
    const { storage, asStorage } = storageOf();
    const files = allFiles('AGENCY');
    files.aadhaar = [file('own.pdf')];
    const label = VENDOR_REGISTRATION_DOCUMENTS.find(
      (d) => d.field === 'aadhaar',
    )?.label;
    const body = await fieldsOf(
      storeRegistrationDocuments(asStorage, 'AGENCY', files),
    );
    expect(body.fields).toEqual({
      aadhaar: [
        `${label} is not asked for this vendor type. Remove it and send again.`,
      ],
    });
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('ignores an absent field that the type does not ask for', async () => {
    const { asStorage } = storageOf();
    // FREELANCER: companyPan, authorisedAadhaar and authorisedPan are not wanted and not sent.
    await expect(
      storeRegistrationDocuments(
        asStorage,
        'FREELANCER',
        allFiles('FREELANCER'),
      ),
    ).resolves.toHaveLength(3);
  });

  it('reports several bad fields together, in field order', async () => {
    const { storage, asStorage } = storageOf();
    const files = allFiles('FREELANCER');
    delete files.aadhaar;
    delete files.pan;
    files.bankProof = [file('b.pdf', Buffer.alloc(0), 0)];
    const body = await fieldsOf(
      storeRegistrationDocuments(asStorage, 'FREELANCER', files),
    );
    expect(Object.keys(body.fields)).toEqual(['aadhaar', 'pan', 'bankProof']);
    expect(body.message).toEqual([
      'Aadhaar card is needed.',
      'PAN card is needed.',
      'The file is empty.',
    ]);
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('writes each wanted file once and returns its metadata in form order', async () => {
    const { storage, asStorage } = storageOf();
    const files = allFiles('FREELANCER');
    files.pan = [file('My PAN.png', PNG)];
    // An extra file under a second slot of a field is never read.
    files.aadhaar = [file('a.pdf'), file('second.pdf')];
    const stored = await storeRegistrationDocuments(
      asStorage,
      'FREELANCER',
      files,
    );
    expect(stored.map((s) => s.document.field)).toEqual([
      'aadhaar',
      'pan',
      'bankProof',
    ]);
    expect(storage.newKey.mock.calls).toEqual([['.pdf'], ['.png'], ['.pdf']]);
    expect(storage.write).toHaveBeenCalledTimes(3);
    expect(storage.write).toHaveBeenNthCalledWith(2, 'key-2.png', PNG);
    expect(stored[1]).toEqual({
      document: VENDOR_REGISTRATION_DOCUMENTS[1],
      key: 'key-2.png',
      fileName: 'My PAN.png',
      mimeType: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(stored[0].mimeType).toBe('application/pdf');
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('removes the files already written and rethrows the write error', async () => {
    const { storage, asStorage } = storageOf();
    storage.write
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('disk'));
    await expect(
      storeRegistrationDocuments(
        asStorage,
        'FREELANCER',
        allFiles('FREELANCER'),
      ),
    ).rejects.toThrow('disk');
    expect(storage.remove.mock.calls).toEqual([['key-1.pdf']]);
  });

  it('keeps the write error when a cleanup removal also fails, and still tries every file', async () => {
    const { storage, asStorage } = storageOf();
    storage.write
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('disk'));
    storage.remove.mockRejectedValueOnce(new Error('rm failed'));
    await expect(
      storeRegistrationDocuments(
        asStorage,
        'FREELANCER',
        allFiles('FREELANCER'),
      ),
    ).rejects.toThrow('disk');
    expect(storage.remove).toHaveBeenCalledTimes(2);
  });
});

describe('storeRegistrationDocuments write pass (T-2065)', () => {
  it('skips a file whose type is not found on the write pass and writes the others', async () => {
    const { storage, asStorage } = storageOf();
    const real = await vi.importActual<
      typeof import('../employees/document-file.js')
    >('../employees/document-file.js');
    // Validation sees every file as fine; on the write pass the first file's type is gone.
    const checks = registrationDocumentsFor('FREELANCER').length;
    let calls = 0;
    vi.mocked(documentType).mockImplementation((f) => {
      calls += 1;
      return calls === checks + 1 ? null : real.documentType(f);
    });
    try {
      const stored = await storeRegistrationDocuments(
        asStorage,
        'FREELANCER',
        allFiles('FREELANCER'),
      );
      const wanted = registrationDocumentsFor('FREELANCER');
      expect(stored.map((s) => s.document.field)).toEqual(
        wanted.slice(1).map((d) => d.field),
      );
      expect(storage.write).toHaveBeenCalledTimes(wanted.length - 1);
      expect(storage.newKey).toHaveBeenCalledTimes(wanted.length - 1);
    } finally {
      vi.mocked(documentType).mockImplementation(real.documentType);
    }
  });

  it('writes nothing and removes nothing when validation fails first', async () => {
    const { storage, asStorage } = storageOf();
    await fieldsOf(storeRegistrationDocuments(asStorage, 'AGENCY', undefined));
    expect(storage.newKey).not.toHaveBeenCalled();
    expect(storage.write).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
  });
});

describe('removeStored', () => {
  const entry = (key: string): StoredRegistrationDocument => ({
    document: VENDOR_REGISTRATION_DOCUMENTS[0],
    key,
    fileName: 'a.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 1,
  });

  it('removes nothing for an empty list', async () => {
    const { storage, asStorage } = storageOf();
    await removeStored(asStorage, []);
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('removes every key', async () => {
    const { storage, asStorage } = storageOf();
    await removeStored(asStorage, [entry('k1'), entry('k2')]);
    expect(storage.remove.mock.calls).toEqual([['k1'], ['k2']]);
  });

  it('resolves and tries every key when every removal fails', async () => {
    const { storage, asStorage } = storageOf();
    storage.remove.mockRejectedValue(new Error('rm failed'));
    await expect(
      removeStored(asStorage, [entry('k1'), entry('k2'), entry('k3')]),
    ).resolves.toBeUndefined();
    expect(storage.remove.mock.calls).toEqual([['k1'], ['k2'], ['k3']]);
  });

  it('tries every key even when one removal fails, and does not throw', async () => {
    const { storage, asStorage } = storageOf();
    storage.remove.mockRejectedValueOnce(new Error('rm failed'));
    await expect(
      removeStored(asStorage, [entry('k1'), entry('k2')]),
    ).resolves.toBeUndefined();
    expect(storage.remove).toHaveBeenCalledTimes(2);
  });
});

describe('createRegistrationRequests (T-2065)', () => {
  const ctx = { vendorId: 'v1', agencyId: 'a1', actorId: 'staff-1' };
  const entry = (
    index: number,
    sizeBytes: number,
  ): StoredRegistrationDocument => ({
    document: VENDOR_REGISTRATION_DOCUMENTS[index],
    key: `k${index}.pdf`,
    fileName: `f${index}.pdf`,
    mimeType: 'application/pdf',
    sizeBytes,
  });

  function setup() {
    const order: string[] = [];
    const tx = {
      vendorDocumentRequest: {
        create: vi.fn((args: { data: { kind: string } }) => {
          order.push(`request:${args.data.kind}`);
          return Promise.resolve({ id: `req-${order.length}` });
        }),
      },
      vendorDocumentRequestEvent: {
        create: vi.fn((args: { data: { kind: string } }) => {
          order.push(`event:${args.data.kind}`);
          return Promise.resolve({});
        }),
      },
    };
    const limits = {
      assertWithin: vi.fn(() => {
        order.push('limit');
        return Promise.resolve();
      }),
    };
    return { tx, limits, order };
  }
  const run = (
    s: ReturnType<typeof setup>,
    stored: StoredRegistrationDocument[],
  ) =>
    createRegistrationRequests(
      s.tx as never,
      s.limits as unknown as LimitsService,
      ctx,
      stored,
    );

  it('asserts the storage limit once for the total bytes, before any row', async () => {
    const s = setup();
    await run(s, [entry(0, 1000), entry(1, 2500)]);
    expect(s.limits.assertWithin).toHaveBeenCalledTimes(1);
    expect(s.limits.assertWithin).toHaveBeenCalledWith(
      s.tx,
      'a1',
      'STORAGE_BYTES',
      3500,
    );
    expect(s.order[0]).toBe('limit');
  });

  it('asserts zero bytes and writes no request when nothing was stored', async () => {
    const s = setup();
    await run(s, []);
    expect(s.limits.assertWithin).toHaveBeenCalledWith(
      s.tx,
      'a1',
      'STORAGE_BYTES',
      0,
    );
    expect(s.tx.vendorDocumentRequest.create).not.toHaveBeenCalled();
  });

  it('creates no request row when the storage limit refuses', async () => {
    const s = setup();
    s.limits.assertWithin.mockRejectedValue(new Error('over the limit'));
    await expect(run(s, [entry(0, 10)])).rejects.toThrow('over the limit');
    expect(s.tx.vendorDocumentRequest.create).not.toHaveBeenCalled();
    expect(s.tx.vendorDocumentRequestEvent.create).not.toHaveBeenCalled();
  });

  it('writes a SUBMITTED request with REQUESTED then SUBMITTED events per file', async () => {
    const s = setup();
    await run(s, [entry(1, 2500)]);
    expect(s.tx.vendorDocumentRequest.create).toHaveBeenCalledWith({
      data: {
        vendorId: 'v1',
        kind: 'PAN_CARD',
        label: 'PAN card',
        status: 'SUBMITTED',
        fileCount: 1,
        createdById: 'staff-1',
        files: {
          create: {
            version: 1,
            key: 'k1.pdf',
            fileName: 'f1.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 2500,
          },
        },
      },
      select: { id: true },
    });
    expect(s.tx.vendorDocumentRequestEvent.create.mock.calls).toEqual([
      [
        {
          data: {
            requestId: 'req-2',
            vendorId: 'v1',
            kind: 'REQUESTED',
            comment: 'Asked for at registration.',
            actorId: 'staff-1',
          },
        },
      ],
      [
        {
          data: {
            requestId: 'req-2',
            vendorId: 'v1',
            kind: 'SUBMITTED',
            fileVersion: 1,
            actorId: null,
          },
        },
      ],
    ]);
    expect(s.order).toEqual([
      'limit',
      'request:PAN_CARD',
      'event:REQUESTED',
      'event:SUBMITTED',
    ]);
  });

  it('writes one request per file', async () => {
    const s = setup();
    await run(s, [entry(0, 1), entry(1, 1), entry(5, 1)]);
    expect(s.tx.vendorDocumentRequest.create).toHaveBeenCalledTimes(3);
    expect(s.tx.vendorDocumentRequestEvent.create).toHaveBeenCalledTimes(6);
  });
});
