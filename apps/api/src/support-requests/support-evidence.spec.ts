import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  SUPPORT_REQUEST_EVIDENCE_MAX,
} from '@fa/shared';
import type { FileStorageService } from '../common/file-storage.service.js';
import { DOCUMENT_TOO_LARGE } from '../employees/document-upload.interceptor.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  addSupportEvidence,
  openSupportEvidence,
  SUPPORT_EVIDENCE_NOT_FOUND,
} from './support-evidence.js';

const REQ = '4b1c2d3e-0000-4000-8000-000000000001';
const USER = '4b1c2d3e-0000-4000-8000-000000000002';
const AGENCY = '4b1c2d3e-0000-4000-8000-000000000003';
const KEY = '11111111-2222-4333-8444-555555555555.pdf';
const PDF = Buffer.from('%PDF-1.4 hello');

const pdf = (size = PDF.length, name = 'scan.pdf') => ({
  originalname: name,
  size,
  buffer: PDF,
});

function setup() {
  const tx = {
    $queryRaw: vi
      .fn()
      .mockResolvedValue([{ status: 'OPEN', assignedToId: null }]),
    supportRequestEvidence: {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({}),
      findFirst: vi.fn(),
    },
    supportRequest: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ agencyId: AGENCY }),
    },
  };
  const prisma = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
    supportRequestEvidence: { findFirst: vi.fn() },
  };
  const storage = {
    newKey: vi.fn().mockReturnValue(KEY),
    write: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
    read: vi.fn(),
  };
  const limits = { assertWithin: vi.fn().mockResolvedValue(undefined) };
  const add = (
    file: Parameters<typeof addSupportEvidence>[4],
    by = { id: USER, byAgency: true },
  ) =>
    addSupportEvidence(
      prisma as unknown as PrismaService,
      storage as unknown as FileStorageService,
      limits as unknown as LimitsService,
      REQ,
      file,
      by,
    );
  return { tx, prisma, storage, limits, add };
}

describe('addSupportEvidence checks before storing', () => {
  it('refuses a missing file', async () => {
    const { add, storage, prisma } = setup();
    await expect(add(undefined)).rejects.toThrow(
      new BadRequestException('Choose a file to upload.'),
    );
    expect(storage.newKey).not.toHaveBeenCalled();
    expect(storage.write).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a zero-byte file', async () => {
    const { add, storage } = setup();
    await expect(add(pdf(0))).rejects.toThrow('The file is empty.');
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('takes a file of exactly the cap and refuses one byte more', async () => {
    const ok = setup();
    await ok.add(pdf(EMPLOYEE_DOCUMENT_MAX_BYTES));
    expect(ok.storage.write).toHaveBeenCalledTimes(1);

    const big = setup();
    await expect(add2(big, EMPLOYEE_DOCUMENT_MAX_BYTES + 1)).rejects.toThrow(
      new BadRequestException(DOCUMENT_TOO_LARGE),
    );
    expect(big.storage.write).not.toHaveBeenCalled();
  });

  it('refuses bytes that are not a PDF, JPG or PNG', async () => {
    const { add, storage } = setup();
    await expect(
      add({
        originalname: 'a.pdf',
        size: 5,
        buffer: Buffer.from('plain'),
      }),
    ).rejects.toThrow('The file must be a PDF, JPG or PNG.');
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('refuses an extension that is not allowed even with PDF bytes', async () => {
    const { add, storage } = setup();
    await expect(add(pdf(PDF.length, 'a.exe'))).rejects.toThrow(
      BadRequestException,
    );
    expect(storage.write).not.toHaveBeenCalled();
  });
});

function add2(s: ReturnType<typeof setup>, size: number) {
  return s.add(pdf(size));
}

describe('addSupportEvidence stores the file and the row', () => {
  it('an agency upload writes the file, then the row, and checks the agency quota', async () => {
    const { add, storage, tx, limits } = setup();
    await add(pdf(PDF.length, 'My Scan.pdf'));

    expect(storage.newKey).toHaveBeenCalledWith('.pdf');
    expect(storage.write).toHaveBeenCalledWith(KEY, PDF);
    expect(tx.supportRequest.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: REQ },
      select: { agencyId: true },
    });
    expect(limits.assertWithin).toHaveBeenCalledWith(
      tx,
      AGENCY,
      'STORAGE_BYTES',
      PDF.length,
    );
    expect(tx.supportRequestEvidence.count).toHaveBeenCalledWith({
      where: { requestId: REQ },
    });
    expect(tx.supportRequestEvidence.create).toHaveBeenCalledWith({
      data: {
        requestId: REQ,
        key: KEY,
        fileName: 'My Scan.pdf',
        mimeType: 'application/pdf',
        sizeBytes: PDF.length,
        uploadedById: USER,
        byAgency: true,
      },
    });
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('a platform upload skips the agency quota', async () => {
    const { add, tx, limits } = setup();
    await add(pdf(), { id: USER, byAgency: false });
    expect(tx.supportRequest.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(limits.assertWithin).not.toHaveBeenCalled();
    expect(tx.supportRequestEvidence.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ byAgency: false, uploadedById: USER }),
    });
  });

  it('stores only the base name of the uploaded path', async () => {
    const { add, tx } = setup();
    await add(pdf(PDF.length, 'C:\\docs\\proof.PDF'));
    expect(tx.supportRequestEvidence.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ fileName: 'proof.PDF' }),
    });
  });

  it('an upload while the request is at status IN_PROGRESS is allowed', async () => {
    const { add, tx } = setup();
    tx.$queryRaw.mockResolvedValue([
      { status: 'IN_PROGRESS', assignedToId: 'p1' },
    ]);
    await add(pdf());
    expect(tx.supportRequestEvidence.create).toHaveBeenCalledTimes(1);
  });
});

describe('addSupportEvidence refusals remove the stored copy', () => {
  it.each(['RESOLVED', 'CLOSED'])(
    'a %s request takes no more files',
    async (status) => {
      const { add, storage, tx } = setup();
      tx.$queryRaw.mockResolvedValue([{ status, assignedToId: null }]);
      await expect(add(pdf())).rejects.toThrow(
        new ConflictException(
          'This request is closed; it takes no more files.',
        ),
      );
      expect(storage.remove).toHaveBeenCalledTimes(1);
      expect(storage.remove).toHaveBeenCalledWith(KEY);
      expect(tx.supportRequestEvidence.create).not.toHaveBeenCalled();
    },
  );

  it('the request at the file cap refuses with the cap in the message; one below is accepted', async () => {
    const full = setup();
    full.tx.supportRequestEvidence.count.mockResolvedValue(
      SUPPORT_REQUEST_EVIDENCE_MAX,
    );
    await expect(full.add(pdf())).rejects.toThrow(
      new ConflictException(
        `A request holds at most ${SUPPORT_REQUEST_EVIDENCE_MAX} files.`,
      ),
    );
    expect(full.storage.remove).toHaveBeenCalledWith(KEY);
    expect(full.tx.supportRequestEvidence.create).not.toHaveBeenCalled();

    const room = setup();
    room.tx.supportRequestEvidence.count.mockResolvedValue(
      SUPPORT_REQUEST_EVIDENCE_MAX - 1,
    );
    await room.add(pdf());
    expect(room.tx.supportRequestEvidence.create).toHaveBeenCalledTimes(1);
    expect(room.storage.remove).not.toHaveBeenCalled();
  });

  it('a quota refusal removes the file and rethrows the same error', async () => {
    const { add, storage, limits, tx } = setup();
    const quota = new Error('quota');
    limits.assertWithin.mockRejectedValue(quota);
    await expect(add(pdf())).rejects.toBe(quota);
    expect(storage.remove).toHaveBeenCalledWith(KEY);
    expect(tx.supportRequestEvidence.create).not.toHaveBeenCalled();
  });

  it('a missing request (404 from the lock) removes the file and rethrows', async () => {
    const { add, storage, tx } = setup();
    tx.$queryRaw.mockResolvedValue([]);
    await expect(add(pdf())).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.remove).toHaveBeenCalledWith(KEY);
  });

  it('a failing cleanup does not hide the real error', async () => {
    const { add, storage, tx } = setup();
    tx.$queryRaw.mockResolvedValue([{ status: 'CLOSED', assignedToId: null }]);
    storage.remove.mockRejectedValue(new Error('disk'));
    await expect(add(pdf())).rejects.toBeInstanceOf(ConflictException);
  });

  it('a failing storage write stops before any database work and removes nothing', async () => {
    const { add, storage, prisma } = setup();
    const disk = new Error('disk full');
    storage.write.mockRejectedValue(disk);
    await expect(add(pdf())).rejects.toBe(disk);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
  });
});

describe('openSupportEvidence', () => {
  const open = (s: ReturnType<typeof setup>) =>
    openSupportEvidence(
      s.prisma as unknown as PrismaService,
      s.storage as unknown as FileStorageService,
      REQ,
      'ev-1',
    );

  it('returns the stream and the metadata of a file of that request', async () => {
    const s = setup();
    const stream = {} as never;
    s.prisma.supportRequestEvidence.findFirst.mockResolvedValue({
      id: 'ev-1',
      key: KEY,
      fileName: 'scan.pdf',
      mimeType: 'application/pdf',
    });
    s.storage.read.mockResolvedValue({ stream, size: 123 });
    await expect(open(s)).resolves.toEqual({
      stream,
      fileName: 'scan.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 123,
    });
    expect(s.prisma.supportRequestEvidence.findFirst).toHaveBeenCalledWith({
      where: { id: 'ev-1', requestId: REQ },
      select: { id: true, key: true, fileName: true, mimeType: true },
    });
    expect(s.storage.read).toHaveBeenCalledWith(KEY);
  });

  it('404s for a file of another request without reading storage', async () => {
    const s = setup();
    s.prisma.supportRequestEvidence.findFirst.mockResolvedValue(null);
    await expect(open(s)).rejects.toThrow(
      new NotFoundException(SUPPORT_EVIDENCE_NOT_FOUND),
    );
    expect(s.storage.read).not.toHaveBeenCalled();
  });

  it('404s when the stored bytes are gone', async () => {
    const s = setup();
    s.prisma.supportRequestEvidence.findFirst.mockResolvedValue({
      id: 'ev-1',
      key: KEY,
      fileName: 'scan.pdf',
      mimeType: 'application/pdf',
    });
    s.storage.read.mockResolvedValue(null);
    await expect(open(s)).rejects.toThrow(
      new NotFoundException(SUPPORT_EVIDENCE_NOT_FOUND),
    );
  });
});
