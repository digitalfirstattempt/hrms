import {
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  VENDOR_TICKET_EVIDENCE_MAX,
  VENDOR_TICKET_STATUSES,
  isVendorTicketLive,
  type VendorTicketStatus,
} from '@fa/shared';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { UploadedDocument } from '../employees/document-file.js';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  EVIDENCE_NOT_FOUND,
  TICKET_NOT_FOUND,
  addEvidence,
  lockTicket,
  openEvidence,
  portalTicketResponse,
  staffTicketResponse,
  type TicketRow,
} from './ticket-data.js';

const TICKET = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const EVIDENCE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const KEY = '11111111-1111-4111-8111-111111111111.pdf';

const pdf = (over: Partial<UploadedDocument> = {}): UploadedDocument => ({
  originalname: 'proof.pdf',
  size: 1000,
  buffer: Buffer.from('%PDF-1.4 body'),
  ...over,
});

function setup(
  opts: {
    status?: VendorTicketStatus | null;
    held?: number;
    createError?: unknown;
    assertError?: unknown;
    removeError?: unknown;
  } = {},
) {
  const { status = 'OPEN', held = 0 } = opts;
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue(status ? [{ status }] : []),
    vendorTicketEvidence: {
      count: vi.fn().mockResolvedValue(held),
      create: opts.createError
        ? vi.fn().mockRejectedValue(opts.createError)
        : vi.fn().mockResolvedValue({}),
    },
    vendorTicket: {
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue({ vendor: { agencyId: AGENCY } }),
    },
  };
  const prisma = {
    $transaction: vi.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const storage = {
    newKey: vi.fn().mockReturnValue(KEY),
    write: vi.fn().mockResolvedValue(undefined),
    read: vi.fn(),
    remove: opts.removeError
      ? vi.fn().mockRejectedValue(opts.removeError)
      : vi.fn().mockResolvedValue(undefined),
  };
  const limits = {
    assertWithin: opts.assertError
      ? vi.fn().mockRejectedValue(opts.assertError)
      : vi.fn().mockResolvedValue(undefined),
  };
  const run = (file: UploadedDocument | undefined, by: string | null = ME) =>
    addEvidence(
      prisma as unknown as PrismaService,
      storage as unknown as FileStorageService,
      limits as unknown as LimitsService,
      TICKET,
      file,
      by,
    );
  return { tx, prisma, storage, limits, run };
}

describe('addEvidence (T-884)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('refuses a missing file (400) before any write', async () => {
    const { run, storage, prisma } = setup();
    const error = await run(undefined).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(
      'Choose a file to upload.',
    );
    expect(storage.write).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('refuses an empty file (400)', async () => {
    const { run, storage, prisma } = setup();
    await expect(run(pdf({ size: 0 }))).rejects.toThrow('The file is empty.');
    expect(storage.write).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('takes a file of exactly the size limit and refuses one byte more', async () => {
    const ok = setup();
    await ok.run(pdf({ size: EMPLOYEE_DOCUMENT_MAX_BYTES }));
    expect(ok.storage.write).toHaveBeenCalledTimes(1);

    const big = setup();
    const error = await big
      .run(pdf({ size: EMPLOYEE_DOCUMENT_MAX_BYTES + 1 }))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(DOCUMENT_TOO_LARGE);
    expect(big.storage.write).not.toHaveBeenCalled();
  });

  it('refuses a type that is not a PDF, JPG or PNG, or whose bytes do not match', async () => {
    const wrongExt = setup();
    await expect(
      wrongExt.run(pdf({ originalname: 'proof.exe' })),
    ).rejects.toThrow('The file must be a PDF, JPG or PNG.');
    expect(wrongExt.storage.write).not.toHaveBeenCalled();

    const wrongBytes = setup();
    await expect(
      wrongBytes.run(pdf({ buffer: Buffer.from('not a pdf') })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(wrongBytes.storage.write).not.toHaveBeenCalled();
  });

  it('writes the file, then the row with the staff member as uploader', async () => {
    const { run, storage, tx, limits, prisma } = setup();
    await run(pdf({ originalname: 'C:\\docs\\proof.PDF' }));
    expect(storage.newKey).toHaveBeenCalledWith('.pdf');
    expect(storage.write).toHaveBeenCalledWith(KEY, expect.any(Buffer));
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.vendorTicketEvidence.count).toHaveBeenCalledWith({
      where: { ticketId: TICKET },
    });
    expect(limits.assertWithin).toHaveBeenCalledWith(
      tx,
      AGENCY,
      'STORAGE_BYTES',
      1000,
    );
    expect(tx.vendorTicketEvidence.create).toHaveBeenCalledWith({
      data: {
        ticketId: TICKET,
        key: KEY,
        fileName: 'proof.PDF',
        mimeType: 'application/pdf',
        sizeBytes: 1000,
        uploadedById: ME,
      },
    });
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('records a null uploader for the vendor', async () => {
    const { run, tx } = setup();
    await run(pdf(), null);
    expect(tx.vendorTicketEvidence.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        uploadedById: null,
        fileName: 'proof.pdf',
      }),
    });
  });

  it('stores a .jpeg as .jpg with the image type', async () => {
    const { run, storage, tx } = setup();
    await run(
      pdf({
        originalname: 'photo.jpeg',
        buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      }),
    );
    expect(storage.newKey).toHaveBeenCalledWith('.jpg');
    expect(tx.vendorTicketEvidence.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ mimeType: 'image/jpeg' }),
    });
  });

  it.each(VENDOR_TICKET_STATUSES.filter((s) => !isVendorTicketLive(s)))(
    'refuses a %s ticket (409) and removes the stored file',
    async (status) => {
      const { run, storage, tx } = setup({ status });
      const error = await run(pdf()).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).message).toBe(
        'This ticket is closed; it takes no more evidence.',
      );
      expect(storage.remove).toHaveBeenCalledTimes(1);
      expect(storage.remove).toHaveBeenCalledWith(KEY);
      expect(tx.vendorTicketEvidence.create).not.toHaveBeenCalled();
    },
  );

  it('takes evidence while the ticket is in review', async () => {
    const { run, tx } = setup({ status: 'IN_REVIEW' });
    await run(pdf());
    expect(tx.vendorTicketEvidence.create).toHaveBeenCalledTimes(1);
  });

  it('allows the last slot and refuses the next (409), removing the file', async () => {
    const last = setup({ held: VENDOR_TICKET_EVIDENCE_MAX - 1 });
    await last.run(pdf());
    expect(last.tx.vendorTicketEvidence.create).toHaveBeenCalledTimes(1);

    const full = setup({ held: VENDOR_TICKET_EVIDENCE_MAX });
    await expect(full.run(pdf())).rejects.toThrow(
      `A ticket holds at most ${VENDOR_TICKET_EVIDENCE_MAX} files.`,
    );
    expect(full.storage.remove).toHaveBeenCalledWith(KEY);
    expect(full.tx.vendorTicketEvidence.create).not.toHaveBeenCalled();
  });

  it('rethrows a storage quota refusal unchanged and removes the file', async () => {
    const quota = new ConflictException('Storage is full.');
    const { run, storage, tx } = setup({ assertError: quota });
    await expect(run(pdf())).rejects.toBe(quota);
    expect(storage.remove).toHaveBeenCalledWith(KEY);
    expect(tx.vendorTicketEvidence.create).not.toHaveBeenCalled();
  });

  it('removes the file and rethrows when the row insert fails', async () => {
    const conflict = Object.assign(new Error('conflict'), { code: 'P2034' });
    const { run, storage } = setup({ createError: conflict });
    await expect(run(pdf())).rejects.toBe(conflict);
    expect(storage.remove).toHaveBeenCalledWith(KEY);
  });

  it('still surfaces the original refusal when removing the file also fails (T-884)', async () => {
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const { run, storage } = setup({
      status: 'RESOLVED',
      removeError: new Error('disk gone'),
    });
    const error = await run(pdf()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect(storage.remove).toHaveBeenCalledWith(KEY);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0]?.[0])).not.toContain(KEY);
  });

  it('logs only the error name of a failed removal, never its message', async () => {
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const { run } = setup({
      status: 'RESOLVED',
      removeError: new TypeError(`cannot unlink ${KEY}`),
    });
    await expect(run(pdf())).rejects.toBeInstanceOf(ConflictException);
    const line = String(log.mock.calls[0]?.[0]);
    expect(line).toContain('TypeError');
    expect(line).not.toContain('unlink');
    expect(line).not.toContain(KEY);
  });

  it('logs an unknown error for a removal that rejects with a non-error', async () => {
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const { run } = setup({ status: 'RESOLVED', removeError: 'disk gone' });
    await expect(run(pdf())).rejects.toBeInstanceOf(ConflictException);
    expect(String(log.mock.calls[0]?.[0])).toContain('unknown error');
  });
});

describe('lockTicket', () => {
  it('returns the locked status', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ status: 'IN_REVIEW' }]),
    };
    await expect(lockTicket(tx as never, TICKET)).resolves.toBe('IN_REVIEW');
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('is a 404 when the row is gone', async () => {
    const tx = { $queryRaw: vi.fn().mockResolvedValue([]) };
    const error = await lockTicket(tx as never, TICKET).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(TICKET_NOT_FOUND);
  });
});

describe('openEvidence', () => {
  const stream = { pipe: vi.fn() };
  function open(row: unknown, file: unknown) {
    const prisma = {
      vendorTicketEvidence: { findFirst: vi.fn().mockResolvedValue(row) },
    };
    const storage = { read: vi.fn().mockResolvedValue(file) };
    return {
      prisma,
      storage,
      run: () =>
        openEvidence(
          prisma as unknown as PrismaService,
          storage as unknown as FileStorageService,
          TICKET,
          EVIDENCE,
        ),
    };
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is a 404 for a file that is not on this ticket, and reads no storage', async () => {
    const { run, prisma, storage } = open(null, null);
    const error = await run().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe(EVIDENCE_NOT_FOUND);
    expect(prisma.vendorTicketEvidence.findFirst).toHaveBeenCalledWith({
      where: { id: EVIDENCE, ticketId: TICKET },
      select: { id: true, key: true, fileName: true, mimeType: true },
    });
    expect(storage.read).not.toHaveBeenCalled();
  });

  it('is a 404 when the stored file is missing, logging the row id and never the key', async () => {
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const { run } = open(
      {
        id: EVIDENCE,
        key: KEY,
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
      },
      null,
    );
    await expect(run()).rejects.toThrow(EVIDENCE_NOT_FOUND);
    expect(log).toHaveBeenCalledTimes(1);
    const line = String(log.mock.calls[0]?.[0]);
    expect(line).toContain(EVIDENCE);
    expect(line).not.toContain(KEY);
  });

  it('returns the stream, name, type and size, never the key', async () => {
    const { run, storage } = open(
      {
        id: EVIDENCE,
        key: KEY,
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
      },
      { stream, size: 321 },
    );
    const out = await run();
    expect(storage.read).toHaveBeenCalledWith(KEY);
    expect(out).toEqual({
      stream,
      fileName: 'a.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 321,
    });
    expect(out).not.toHaveProperty('key');
  });
});

describe('ticket responses', () => {
  const AT = new Date('2026-11-20T04:30:00.000Z');
  const row = (over: Partial<TicketRow> = {}): TicketRow => ({
    id: TICKET,
    code: 1,
    kind: 'PAYOUT',
    status: 'OPEN',
    subject: 'Short paid',
    description: 'Amount is lower',
    createdAt: AT,
    resolutionNote: null,
    resolvedAt: null,
    vendor: { id: 'v1', code: 1, name: 'Deepa Agency' },
    candidate: { id: 'c1', code: 1, name: 'Deepa' },
    payout: { id: 'p1', code: 1, amountPaise: 150000 },
    resolvedBy: null,
    evidence: [
      {
        id: 'e1',
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 10,
        createdAt: AT,
        uploadedById: null,
      },
      {
        id: 'e2',
        fileName: 'b.png',
        mimeType: 'image/png',
        sizeBytes: 20,
        createdAt: AT,
        uploadedById: ME,
      },
    ],
    changes: [
      {
        id: 's1',
        fromStatus: 'OPEN',
        toStatus: 'OPEN',
        note: null,
        createdAt: AT,
        changedBy: null,
      },
      {
        id: 's2',
        fromStatus: 'OPEN',
        toStatus: 'IN_REVIEW',
        note: 'Looking',
        createdAt: AT,
        changedBy: { id: ME, name: 'Deepa' },
      },
    ],
    ...over,
  });

  it.each(VENDOR_TICKET_STATUSES)(
    'canAct is the role flag and a live status (%s)',
    (status) => {
      const live = isVendorTicketLive(status);
      expect(staffTicketResponse(row({ status }), true).canAct).toBe(live);
      expect(staffTicketResponse(row({ status }), false).canAct).toBe(false);
    },
  );

  it('maps evidence and steps with who acted, never the storage key', () => {
    const out = staffTicketResponse(row(), true);
    expect(out.createdAt).toBe(AT.toISOString());
    expect(out.resolvedAt).toBeNull();
    expect(out.resolvedBy).toBeNull();
    expect(out.payout).toEqual({
      id: 'p1',
      code: 1,
      amountPaise: 150000,
    });
    expect(out.evidence.map((e) => e.byVendor)).toEqual([true, false]);
    expect(out.evidence[0]).toEqual({
      id: 'e1',
      fileName: 'a.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 10,
      uploadedAt: AT.toISOString(),
      byVendor: true,
    });
    expect(JSON.stringify(out)).not.toContain('"key"');
    expect(out.steps[0]).toMatchObject({ by: null, byVendor: true });
    expect(out.steps[1]).toMatchObject({
      by: { id: ME, name: 'Deepa' },
      byVendor: false,
      note: 'Looking',
      at: AT.toISOString(),
    });
  });

  it('formats a decision time and passes a null payout through', () => {
    const decided = new Date('2026-11-21T10:00:00.000Z');
    const out = staffTicketResponse(
      row({
        status: 'RESOLVED',
        resolvedAt: decided,
        resolvedBy: { id: ME, name: 'Deepa' },
        resolutionNote: 'Paid',
        payout: null,
      }),
      true,
    );
    expect(out.resolvedAt).toBe(decided.toISOString());
    expect(out.resolvedBy).toEqual({ id: ME, name: 'Deepa' });
    expect(out.payout).toBeNull();
    expect(out.canAct).toBe(false);
  });

  it('hides staff names, the resolver and canAct from the vendor (D-221)', () => {
    const out = portalTicketResponse(row());
    expect(out).not.toHaveProperty('vendor');
    expect(out).not.toHaveProperty('resolvedBy');
    expect(out).not.toHaveProperty('canAct');
    for (const step of out.steps) expect(step).not.toHaveProperty('by');
    expect(out.steps.map((s) => s.byVendor)).toEqual([true, false]);
    expect(JSON.stringify(out)).not.toContain('"key"');
    expect(out.candidate).toEqual({
      id: 'c1',
      code: 1,
      name: 'Deepa',
    });
    expect(out.payout).toEqual({
      id: 'p1',
      code: 1,
      amountPaise: 150000,
    });
    expect(out.resolvedAt).toBeNull();
  });
});
