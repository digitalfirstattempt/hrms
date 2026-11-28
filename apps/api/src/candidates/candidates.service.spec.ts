import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Readable } from 'node:stream';
import type { FileStorageService } from '../common/file-storage.service.js';
import { PROFILE_READ_WINDOW_MINUTES } from '../common/sensitive-read.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  candidateSearch,
  CandidatesService,
  createdFilters,
  EMAIL_TAKEN,
  PHONE_TAKEN,
} from './candidates.service.js';
import { RESUME_MAX_BYTES } from './resume-file.js';
import { RESUME_TOO_LARGE } from './resume-upload.interceptor.js';

const id = '00000000-0000-4000-8000-000000000020';
const caller = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '00000000-0000-4000-8000-000000000001',
  role: 'RECRUITER' as const,
  reportsToId: null,
};
const pdf = {
  originalname: 'Deepa.pdf',
  buffer: Buffer.from('%PDF-1.7'),
  size: 8,
};

describe('CandidatesService.uploadResume', () => {
  let prisma: {
    candidateField: { findMany: ReturnType<typeof vi.fn> };
    candidate: { findFirst: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let tx: {
    $queryRaw: ReturnType<typeof vi.fn>;
    candidate: { update: ReturnType<typeof vi.fn> };
  };
  let storage: {
    newKey: ReturnType<typeof vi.fn>;
    write: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };
  let service: CandidatesService;

  beforeEach(() => {
    tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ resumeKey: 'old.pdf' }]),
      candidate: { update: vi.fn().mockResolvedValue({}) },
    };
    prisma = {
      candidateField: { findMany: vi.fn().mockResolvedValue([]) },
      candidate: { findFirst: vi.fn().mockResolvedValue({ resumeKey: null }) },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    storage = {
      newKey: vi.fn().mockReturnValue('new.pdf'),
      write: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
    };
    service = new CandidatesService(
      prisma as unknown as PrismaService,
      storage as unknown as FileStorageService,
      { assertWithin: vi.fn().mockResolvedValue(undefined) } as never,
    );
  });

  it('checks the scope before looking at the file, so outside it is always 404', async () => {
    prisma.candidate.findFirst.mockResolvedValue(null);
    await expect(service.uploadResume(caller, id, undefined)).rejects.toThrow(
      NotFoundException,
    );
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('refuses a wrong type without writing anything', async () => {
    await expect(
      service.uploadResume(caller, id, { ...pdf, originalname: 'Deepa.txt' }),
    ).rejects.toThrow(BadRequestException);
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('writes the new file, switches the row, then deletes the old file', async () => {
    const res = await service.uploadResume(caller, id, pdf);
    expect(storage.write).toHaveBeenCalledWith('new.pdf', pdf.buffer);
    expect(tx.candidate.update).toHaveBeenCalledWith({
      where: { id },
      data: expect.objectContaining({
        resumeKey: 'new.pdf',
        resumeMimeType: 'application/pdf',
        resumeSizeBytes: 8,
      }),
    });
    expect(storage.remove).toHaveBeenCalledWith('old.pdf');
    expect(res).toMatchObject({ fileName: 'Deepa.pdf', sizeBytes: 8 });
  });

  it('deletes the new file and keeps the old one when the row switch fails', async () => {
    tx.$queryRaw.mockResolvedValue([]); // archived meanwhile
    await expect(service.uploadResume(caller, id, pdf)).rejects.toThrow(
      NotFoundException,
    );
    expect(storage.remove).toHaveBeenCalledTimes(1);
    expect(storage.remove).toHaveBeenCalledWith('new.pdf');
  });

  it('still succeeds when the replaced file cannot be deleted', async () => {
    storage.remove.mockRejectedValue(new Error('EACCES'));
    await expect(service.uploadResume(caller, id, pdf)).resolves.toMatchObject({
      fileName: 'Deepa.pdf',
    });
  });

  it('refuses when no file is chosen', async () => {
    await expect(service.uploadResume(caller, id, undefined)).rejects.toThrow(
      new BadRequestException('Choose a resume file to upload.'),
    );
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('refuses when the file is empty', async () => {
    await expect(
      service.uploadResume(caller, id, {
        ...pdf,
        size: 0,
        buffer: Buffer.alloc(0),
      }),
    ).rejects.toThrow(new BadRequestException('The resume file is empty.'));
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('refuses when the file exceeds RESUME_MAX_BYTES', async () => {
    await expect(
      service.uploadResume(caller, id, { ...pdf, size: RESUME_MAX_BYTES + 1 }),
    ).rejects.toThrow(new BadRequestException(RESUME_TOO_LARGE));
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('cleans up newly uploaded file and rethrows when db transaction throws an unexpected error', async () => {
    const dbErr = new Error('database connection failed');
    tx.candidate.update.mockRejectedValue(dbErr);
    await expect(service.uploadResume(caller, id, pdf)).rejects.toThrow(dbErr);
    expect(storage.remove).toHaveBeenCalledWith('new.pdf');
  });

  it('does not attempt to remove replaced file when candidate had no previous resume', async () => {
    tx.$queryRaw.mockResolvedValue([{ resumeKey: null }]);
    await expect(service.uploadResume(caller, id, pdf)).resolves.toMatchObject({
      fileName: 'Deepa.pdf',
    });
    expect(storage.remove).not.toHaveBeenCalled();
  });
});

describe('candidateSearch', () => {
  const textFields = (q: string) => [
    { name: { contains: q, mode: 'insensitive' } },
    { email: { contains: q, mode: 'insensitive' } },
    { currentCompany: { contains: q, mode: 'insensitive' } },
    { skills: { contains: q, mode: 'insensitive' } },
  ];

  it('matches name, email, company and skills for text', () => {
    expect(candidateSearch('Deepa')).toEqual({ OR: textFields('Deepa') });
  });

  it('matches phones by their digits for a number with separators', () => {
    expect(candidateSearch('98765 432')).toEqual({
      OR: [...textFields('98765 432'), { phone: { contains: '98765432' } }],
    });
  });

  it('matches the code for CAND-0012 and for a plain number', () => {
    expect(candidateSearch('cand-0012')).toEqual({
      OR: [...textFields('cand-0012'), { code: 12 }],
    });
    expect(candidateSearch('12')).toEqual({
      OR: [...textFields('12'), { code: 12 }],
    });
    expect(candidateSearch('987')).toEqual({
      OR: [...textFields('987'), { phone: { contains: '987' } }, { code: 987 }],
    });
  });

  it('looks up a whole number typed with +91 in its stored form', () => {
    expect(candidateSearch('+91 98765-43210')).toEqual({
      OR: [
        ...textFields('+91 98765-43210'),
        { phone: { contains: '9876543210' } },
      ],
    });
  });

  it('skips a code too large for the column', () => {
    expect(candidateSearch('9876543210')).toEqual({
      OR: [...textFields('9876543210'), { phone: { contains: '9876543210' } }],
    });
  });
});

describe('CandidatesService duplicates', () => {
  const phone = '9876543210';
  const email = 'deepa@example.test';
  let prisma: {
    candidateField: { findMany: ReturnType<typeof vi.fn> };
    candidate: {
      findFirst: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
    };
  };
  let service: CandidatesService;

  const uniqueViolation = () =>
    new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: '7.10.0',
    });

  beforeEach(() => {
    prisma = {
      candidateField: { findMany: vi.fn().mockResolvedValue([]) },
      candidate: {
        findFirst: vi.fn().mockResolvedValue({ resumeKey: null }),
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockRejectedValue(new Error('stop')),
        updateMany: vi.fn().mockRejectedValue(new Error('stop')),
        findUniqueOrThrow: vi.fn(),
      },
    };
    service = new CandidatesService(
      prisma as unknown as PrismaService,
      {} as FileStorageService,
      { assertWithin: vi.fn().mockResolvedValue(undefined) } as never,
    );
  });

  it('refuses a taken phone with a clear 409 before writing', async () => {
    prisma.candidate.findMany.mockResolvedValue([{ id, phone, email: null }]);
    await expect(
      service.create(caller, { name: 'Deepa', phone, email }),
    ).rejects.toThrow(new ConflictException(PHONE_TAKEN));
    expect(prisma.candidate.create).not.toHaveBeenCalled();
  });

  it('names the email when only the email is taken', async () => {
    prisma.candidate.findMany.mockResolvedValue([
      { id, phone: '9000000000', email },
    ]);
    await expect(
      service.create(caller, { name: 'Deepa', phone, email }),
    ).rejects.toThrow(new ConflictException(EMAIL_TAKEN));
  });

  it('makes the caller the owner of a new candidate', async () => {
    await expect(
      service.create(caller, { name: 'Deepa', phone }),
    ).rejects.toThrow('stop');
    expect(prisma.candidate.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          name: 'Deepa',
          phone,
          ownerId: caller.id,
          agencyId: caller.agencyId,
        },
      }),
    );
  });

  it('loses a race for the same phone with the same clear 409', async () => {
    prisma.candidate.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id, phone, email: null }]);
    prisma.candidate.create.mockRejectedValue(uniqueViolation());
    await expect(
      service.create(caller, { name: 'Deepa', phone }),
    ).rejects.toThrow(new ConflictException(PHONE_TAKEN));
  });

  describe('inside a caller transaction (lead conversion)', () => {
    const txClient = () => ({
      candidate: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockResolvedValue({
          id,
          createdAt: new Date('2026-10-10T10:00:00.000Z'),
          archivedAt: null,
          resumeFileName: null,
          resumeMimeType: null,
          resumeSizeBytes: null,
          resumeUploadedAt: null,
        }),
      },
    });
    const asTx = (t: ReturnType<typeof txClient>) =>
      t as unknown as Prisma.TransactionClient;

    it('runs the duplicate check on the transaction client, never on the pool', async () => {
      const tx = txClient();
      await service.create(caller, { name: 'Deepa', phone, email }, asTx(tx));
      expect(tx.candidate.findMany).toHaveBeenCalledTimes(1);
      expect(tx.candidate.create).toHaveBeenCalledTimes(1);
      expect(prisma.candidate.findMany).not.toHaveBeenCalled();
    });

    it('refuses a taken phone from the transaction check without writing', async () => {
      const tx = txClient();
      tx.candidate.findMany.mockResolvedValue([{ id, phone, email: null }]);
      await expect(
        service.create(caller, { name: 'Deepa', phone }, asTx(tx)),
      ).rejects.toThrow(new ConflictException(PHONE_TAKEN));
      expect(tx.candidate.create).not.toHaveBeenCalled();
      expect(prisma.candidate.findMany).not.toHaveBeenCalled();
    });

    it('explains a lost race on the pool, because the aborted transaction can run nothing', async () => {
      const tx = txClient();
      tx.candidate.create.mockRejectedValue(uniqueViolation());
      prisma.candidate.findMany.mockResolvedValue([{ id, phone, email: null }]);
      await expect(
        service.create(caller, { name: 'Deepa', phone }, asTx(tx)),
      ).rejects.toThrow(new ConflictException(PHONE_TAKEN));
      expect(tx.candidate.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.candidate.findMany).toHaveBeenCalledTimes(1);
    });
  });

  it('does not count the candidate being edited as a duplicate', async () => {
    await expect(service.update(caller, id, { phone })).rejects.toThrow('stop');
    expect(prisma.candidate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { OR: [{ phone }] },
            { agencyId: caller.agencyId },
            { id: { not: id } },
          ],
        },
      }),
    );
  });

  it('writes an edit only while the candidate is active and returns the re-read row', async () => {
    prisma.candidate.updateMany.mockResolvedValue({ count: 1 });
    prisma.candidate.findUniqueOrThrow.mockResolvedValue({
      id,
      createdAt: new Date('2026-10-10T10:00:00.000Z'),
      archivedAt: null,
      resumeFileName: null,
      resumeMimeType: null,
      resumeSizeBytes: null,
      resumeUploadedAt: null,
      notes: 'Deepa',
    });
    const res = await service.update(caller, id, { notes: 'Deepa' });
    expect(prisma.candidate.updateMany).toHaveBeenCalledWith({
      where: { id, archivedAt: null },
      data: { notes: 'Deepa' },
    });
    expect(prisma.candidate.findUniqueOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id } }),
    );
    expect(res).toMatchObject({ id, notes: 'Deepa' });
  });

  it('a candidate archived after the scope check is a 404 and is not re-read', async () => {
    prisma.candidate.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.update(caller, id, { notes: 'Deepa' }),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.candidate.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('loses a race for the same phone on an edit with the same clear 409', async () => {
    prisma.candidate.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'other', phone, email: null }]);
    prisma.candidate.updateMany.mockRejectedValue(uniqueViolation());
    await expect(service.update(caller, id, { phone })).rejects.toThrow(
      new ConflictException(PHONE_TAKEN),
    );
    expect(prisma.candidate.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('flags a match outside the scope without listing it', async () => {
    prisma.candidate.findMany
      .mockResolvedValueOnce([{ id, phone, email: null }])
      .mockResolvedValueOnce([]);
    await expect(
      service.checkDuplicates(caller, { phone, email }),
    ).resolves.toEqual({ phoneTaken: true, emailTaken: false, matches: [] });
  });

  it('creates a candidate tagged with vendor origin and consent date', async () => {
    const consentDate = new Date('2026-10-15T09:00:00Z');
    prisma.candidate.create.mockResolvedValueOnce({
      id,
      createdAt: new Date('2026-10-15T09:00:00Z'),
      archivedAt: null,
      resumeFileName: null,
      resumeMimeType: null,
      resumeSizeBytes: null,
      resumeUploadedAt: null,
    });
    await service.create(caller, { name: 'Deepa', phone }, undefined, {
      vendorId: 'vendor-123',
      vendorConsentAt: consentDate,
      submittedByVendorUserId: 'login-1',
    });
    expect(prisma.candidate.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          ownerId: caller.id,
          vendorId: 'vendor-123',
          vendorConsentAt: consentDate,
        }),
      }),
    );
  });

  it('loses a race on create for the same email with the clear 409', async () => {
    prisma.candidate.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id, phone: '9111111111', email }]);
    prisma.candidate.create.mockRejectedValue(uniqueViolation());
    await expect(
      service.create(caller, { name: 'Deepa', email, phone: '9222222222' }),
    ).rejects.toThrow(new ConflictException(EMAIL_TAKEN));
  });

  it('rethrows P2002 on create if neither phone nor email is taken on re-check', async () => {
    prisma.candidate.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const p2002 = uniqueViolation();
    prisma.candidate.create.mockRejectedValue(p2002);
    await expect(service.create(caller, { name: 'Deepa', phone })).rejects.toBe(
      p2002,
    );
  });

  it('rethrows non-unique error on create unchanged without duplicate check', async () => {
    const dbError = new Error('deadlock detected');
    prisma.candidate.create.mockRejectedValue(dbError);
    await expect(service.create(caller, { name: 'Deepa', phone })).rejects.toBe(
      dbError,
    );
    expect(prisma.candidate.findMany).toHaveBeenCalledTimes(1);
  });

  it('loses a race for the same email on an edit with 409', async () => {
    prisma.candidate.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'other', phone: '9111111111', email }]);
    prisma.candidate.updateMany.mockRejectedValue(uniqueViolation());
    await expect(service.update(caller, id, { email })).rejects.toThrow(
      new ConflictException(EMAIL_TAKEN),
    );
  });

  it('rethrows non-unique error on update unchanged', async () => {
    const error = new Error('timeout');
    prisma.candidate.updateMany.mockRejectedValue(error);
    await expect(service.update(caller, id, { notes: 'Note' })).rejects.toBe(
      error,
    );
  });

  it('refuses vendorRemark when candidate has no vendor (400)', async () => {
    prisma.candidate.findFirst
      .mockResolvedValueOnce({ resumeKey: null })
      .mockResolvedValueOnce({ vendorId: null });
    await expect(
      service.update(caller, id, { vendorRemark: 'Good candidate' }),
    ).rejects.toThrow(
      new BadRequestException(
        'This candidate was not submitted by a vendor, so there is no vendor to leave a remark for.',
      ),
    );
    expect(prisma.candidate.updateMany).not.toHaveBeenCalled();
  });

  it('allows vendorRemark when candidate has a vendor', async () => {
    prisma.candidate.findFirst
      .mockResolvedValueOnce({ resumeKey: null })
      .mockResolvedValueOnce({ vendorId: 'vendor-123' });
    prisma.candidate.updateMany.mockResolvedValueOnce({ count: 1 });
    prisma.candidate.findUniqueOrThrow.mockResolvedValueOnce({
      id,
      createdAt: new Date('2026-10-10T10:00:00.000Z'),
      archivedAt: null,
      resumeFileName: null,
      resumeMimeType: null,
      resumeSizeBytes: null,
      resumeUploadedAt: null,
      vendorRemark: 'Good candidate',
    });
    const res = await service.update(caller, id, {
      vendorRemark: 'Good candidate',
    });
    expect(res).toMatchObject({ vendorRemark: 'Good candidate' });
  });

  it('checkDuplicates flags both phoneTaken and emailTaken when both match', async () => {
    prisma.candidate.findMany
      .mockResolvedValueOnce([
        { id: 'c1', phone, email: null },
        { id: 'c2', phone: '9111111111', email },
      ])
      .mockResolvedValueOnce([
        {
          id: 'c1',
          code: 1,
          name: 'First',
          phone,
          email: null,
          archivedAt: null,
        },
        {
          id: 'c2',
          code: 2,
          name: 'Second',
          phone: '9111111111',
          email,
          archivedAt: new Date('2026-10-01T00:00:00Z'),
        },
      ]);
    const res = await service.checkDuplicates(caller, { phone, email });
    expect(res).toEqual({
      phoneTaken: true,
      emailTaken: true,
      matches: [
        {
          id: 'c1',
          code: 1,
          name: 'First',
          phone,
          email: null,
          archivedAt: null,
        },
        {
          id: 'c2',
          code: 2,
          name: 'Second',
          phone: '9111111111',
          email,
          archivedAt: '2026-10-01T00:00:00.000Z',
        },
      ],
    });
  });

  it('checkDuplicates returns empty flags when neither phone nor email provided', async () => {
    const res = await service.checkDuplicates(caller, {});
    expect(res).toEqual({ phoneTaken: false, emailTaken: false, matches: [] });
    expect(prisma.candidate.findMany).not.toHaveBeenCalled();
  });
});

describe('CandidatesService.archive', () => {
  const archived = {
    id,
    createdAt: new Date('2026-10-10T10:00:00.000Z'),
    archivedAt: new Date('2026-10-11T10:00:00.000Z'),
    resumeFileName: null,
    resumeMimeType: null,
    resumeSizeBytes: null,
    resumeUploadedAt: null,
  };
  let prisma: {
    candidateField: { findMany: ReturnType<typeof vi.fn> };
    candidate: {
      findFirst: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
    };
  };
  let service: CandidatesService;

  beforeEach(() => {
    prisma = {
      candidateField: { findMany: vi.fn().mockResolvedValue([]) },
      candidate: {
        findFirst: vi.fn().mockResolvedValue({ resumeKey: null }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue(archived),
      },
    };
    service = new CandidatesService(
      prisma as unknown as PrismaService,
      {} as FileStorageService,
      { assertWithin: vi.fn().mockResolvedValue(undefined) } as never,
    );
  });

  it('archives only a candidate still active and returns the re-read row', async () => {
    const res = await service.archive(caller, id);
    expect(prisma.candidate.updateMany).toHaveBeenCalledWith({
      where: { id, archivedAt: null },
      data: { archivedAt: expect.any(Date) },
    });
    expect(res).toMatchObject({ id, archivedAt: '2026-10-11T10:00:00.000Z' });
  });

  it('a candidate archived in between (a second archive at once) is a 404 and is not re-read', async () => {
    prisma.candidate.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.archive(caller, id)).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.candidate.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('a candidate outside the scope is a 404 before any write', async () => {
    prisma.candidate.findFirst.mockResolvedValue(null);
    await expect(service.archive(caller, id)).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.candidate.updateMany).not.toHaveBeenCalled();
  });
});

describe('CandidatesService.list', () => {
  const candidateRow = {
    id,
    code: 101,
    name: 'Deepa',
    phone: '9876543210',
    email: 'deepa@example.test',
    currentCompany: 'Acme',
    experienceMonths: 24,
    currentCtcPaise: 120000000,
    expectedCtcPaise: 150000000,
    noticePeriodDays: 15,
    currentLocation: 'Pune',
    education: 'B.Tech',
    ownsTwoWheeler: true,
    notes: 'Good',
    vendor: null,
    vendorRemark: null,
    resumeFileName: 'resume.pdf',
    resumeMimeType: 'application/pdf',
    resumeSizeBytes: 1024,
    resumeUploadedAt: new Date('2026-10-12T10:00:00Z'),
    owner: { id: caller.id, name: 'Recruiter 1' },
    createdAt: new Date('2026-10-10T10:00:00Z'),
    archivedAt: null,
  };

  let prisma: {
    candidateField: { findMany: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
    candidate: {
      findMany: ReturnType<typeof vi.fn>;
      count: ReturnType<typeof vi.fn>;
    };
  };
  let service: CandidatesService;

  beforeEach(() => {
    prisma = {
      candidateField: { findMany: vi.fn().mockResolvedValue([]) },
      candidate: {
        findMany: vi.fn().mockResolvedValue([candidateRow]),
        count: vi.fn().mockResolvedValue(1),
      },
      $transaction: vi.fn(
        ([findMany, count]: [Promise<unknown>, Promise<unknown>]) =>
          Promise.all([findMany, count]),
      ),
    };
    service = new CandidatesService(
      prisma as unknown as PrismaService,
      {} as FileStorageService,
      { assertWithin: vi.fn().mockResolvedValue(undefined) } as never,
    );
  });

  it('lists candidates in scope, unarchived, newest first', async () => {
    const res = await service.list(caller, { page: 1, pageSize: 20 });
    expect(res.total).toBe(1);
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({
      id,
      name: 'Deepa',
      noticePeriodDays: 15,
      createdAt: '2026-10-10T10:00:00.000Z',
      resume: {
        fileName: 'resume.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1024,
        uploadedAt: '2026-10-12T10:00:00.000Z',
      },
    });
    expect(prisma.candidate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            expect.objectContaining({
              OR: expect.arrayContaining([{ ownerId: caller.id }]),
            }),
            { archivedAt: null },
          ]),
        }),
      }),
    );
  });

  it.each([
    [0, 'IMMEDIATE'],
    [15, '15_DAYS'],
    [30, '30_DAYS'],
    [60, '60_DAYS'],
    [90, '90_DAYS'],
  ])('filters notice period for %i days (%s)', async (days) => {
    await service.list(caller, {
      page: 1,
      pageSize: 20,
      maxNoticePeriodDays: days,
    });
    expect(prisma.candidate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([{ noticePeriodDays: { lte: days } }]),
        }),
      }),
    );
  });

  it('filters by location', async () => {
    await service.list(caller, { page: 1, pageSize: 20, location: 'Pune' });
    expect(prisma.candidate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            { currentLocation: { contains: 'Pune', mode: 'insensitive' } },
          ]),
        }),
      }),
    );
  });

  it('filters by ownerId', async () => {
    const ownerId = '00000000-0000-4000-8000-000000000099';
    await service.list(caller, { page: 1, pageSize: 20, ownerId });
    expect(prisma.candidate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([{ ownerId }]),
        }),
      }),
    );
  });

  it('filters by search query q', async () => {
    await service.list(caller, { page: 1, pageSize: 20, q: 'Deepa' });
    expect(prisma.candidate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            expect.objectContaining({ OR: expect.any(Array) }),
          ]),
        }),
      }),
    );
  });

  describe('the Not interested view (T-2358, D-22358)', () => {
    const CALL_ID = '00000000-0000-4000-8000-000000000077';
    let extra: {
      $queryRaw: ReturnType<typeof vi.fn>;
      candidateContact: { findMany: ReturnType<typeof vi.fn> };
      submission: {
        findMany: ReturnType<typeof vi.fn>;
        groupBy: ReturnType<typeof vi.fn>;
      };
    };

    beforeEach(() => {
      extra = {
        $queryRaw: vi.fn().mockResolvedValue([
          {
            candidateId: CALL_ID,
            createdAt: new Date('2026-11-20T10:00:00Z'),
          },
        ]),
        candidateContact: {
          findMany: vi.fn().mockResolvedValue([
            {
              candidateId: id,
              outcome: 'NOT_INTERESTED',
              note: null,
              createdAt: new Date('2026-11-26T20:00:00Z'),
            },
          ]),
        },
        submission: {
          findMany: vi.fn().mockResolvedValue([]),
          groupBy: vi.fn().mockResolvedValue([]),
        },
      };
      Object.assign(prisma, extra);
    });

    it('does not read calls or drops without the flag', async () => {
      const res = await service.list(caller, { page: 1, pageSize: 20 });
      expect(extra.$queryRaw).not.toHaveBeenCalled();
      expect(extra.candidateContact.findMany).not.toHaveBeenCalled();
      expect(extra.submission.groupBy).not.toHaveBeenCalled();
      expect(res.items[0]).not.toHaveProperty('drop');
    });

    it('leaves out a candidate back in a pipeline since the drop, in the same where as the count (T-2358a)', async () => {
      extra.submission.groupBy
        .mockResolvedValueOnce([
          {
            candidateId: CALL_ID,
            _max: { updatedAt: new Date('2026-11-21T10:00:00Z') },
          },
        ])
        .mockResolvedValueOnce([]);
      await service.list(caller, {
        page: 1,
        pageSize: 20,
        notInterested: true,
      });
      const active = extra.submission.groupBy.mock.calls[0][0] as {
        where: { AND: unknown[] };
      };
      // The active-submission read stays in the caller's submission scope.
      expect(active.where.AND[0]).toEqual({ ownerId: caller.id });
      const args = prisma.candidate.findMany.mock.calls[0][0] as {
        where: { AND: { AND?: unknown[] }[] };
      };
      const view = args.where.AND.find((t) => Array.isArray(t.AND));
      expect(view?.AND?.[1]).toEqual({ id: { notIn: [CALL_ID] } });
      expect(prisma.candidate.count).toHaveBeenCalledWith({
        where: args.where,
      });
    });

    it('keeps a call candidate whose live submission is older than the call (T-2358a)', async () => {
      extra.submission.groupBy
        .mockResolvedValueOnce([
          {
            candidateId: CALL_ID,
            _max: { updatedAt: new Date('2026-11-19T10:00:00Z') },
          },
        ])
        .mockResolvedValueOnce([]);
      await service.list(caller, {
        page: 1,
        pageSize: 20,
        notInterested: true,
      });
      const args = prisma.candidate.findMany.mock.calls[0][0] as {
        where: { AND: { AND?: unknown[] }[] };
      };
      expect(args.where.AND.some((t) => Array.isArray(t.AND))).toBe(false);
    });

    it("filters by the agency's Not interested calls or a scoped dropped submission, inside the candidate scope", async () => {
      await service.list(caller, {
        page: 1,
        pageSize: 20,
        notInterested: true,
      });
      const sqlValues = extra.$queryRaw.mock.calls[0].slice(1);
      expect(sqlValues[0]).toBe(caller.agencyId);
      const args = prisma.candidate.findMany.mock.calls[0][0] as {
        where: { AND: unknown[] };
      };
      expect(args.where.AND).toEqual(
        expect.arrayContaining([
          { archivedAt: null },
          {
            OR: [
              { id: { in: [CALL_ID] } },
              {
                submissions: {
                  some: {
                    AND: [
                      { ownerId: caller.id },
                      { archivedAt: null, requirement: { archivedAt: null } },
                      {
                        stage: 'DROPPED',
                        status: {
                          in: ['NOT_INTERESTED', 'REJECTED', 'NO_SHOW'],
                        },
                      },
                    ],
                  },
                },
              },
            ],
          },
        ]),
      );
      // The candidate scope stays the first term, so the view never widens it.
      expect(args.where.AND[0]).toEqual(
        expect.objectContaining({ OR: expect.any(Array) }),
      );
      expect(prisma.candidate.count).toHaveBeenCalledWith({
        where: args.where,
      });
    });

    it('adds the newest drop with its re-process day (India) to each row', async () => {
      const res = await service.list(caller, {
        page: 1,
        pageSize: 20,
        notInterested: true,
      });
      expect(res.items[0].drop).toEqual({
        source: 'CALL',
        status: 'NOT_INTERESTED',
        detail: null,
        droppedAt: '2026-11-26T20:00:00.000Z',
        // A Not interested call waits the 90-day contact cool-down, from the India day 27 Nov (T-2409).
        reprocessFrom: '2027-02-25',
        contactBlockedUntil: '2027-02-25',
        job: null,
      });
    });

    it('sets drop to null for a row whose drop is no longer found', async () => {
      extra.candidateContact.findMany.mockResolvedValue([]);
      const res = await service.list(caller, {
        page: 1,
        pageSize: 20,
        notInterested: true,
      });
      expect(res.items[0].drop).toBeNull();
    });

    it('returns an empty page without reading drops', async () => {
      prisma.candidate.findMany.mockResolvedValue([]);
      prisma.candidate.count.mockResolvedValue(0);
      const res = await service.list(caller, {
        page: 3,
        pageSize: 20,
        notInterested: true,
      });
      expect(res).toEqual({ items: [], total: 0, page: 3, pageSize: 20 });
      expect(extra.candidateContact.findMany).not.toHaveBeenCalled();
      expect(extra.submission.findMany).not.toHaveBeenCalled();
    });

    it('leaves the call term out when no newest call was Not interested', async () => {
      extra.$queryRaw.mockResolvedValue([]);
      await service.list(caller, {
        page: 1,
        pageSize: 20,
        notInterested: true,
      });
      const args = prisma.candidate.findMany.mock.calls[0][0] as {
        where: { AND: { OR?: unknown[] }[] };
      };
      const view = args.where.AND.find(
        (t) => Array.isArray(t.OR) && t.OR.length === 1,
      );
      expect(view?.OR?.[0]).toHaveProperty('submissions');
    });

    it('answers 400 when the agency has too many Not interested calls', async () => {
      extra.$queryRaw.mockResolvedValue(
        Array.from({ length: 10_001 }, (_, i) => ({ candidateId: String(i) })),
      );
      await expect(
        service.list(caller, { page: 1, pageSize: 20, notInterested: true }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.candidate.findMany).not.toHaveBeenCalled();
    });

    it('matches nothing for Accounts', async () => {
      await service.list(
        { ...caller, role: 'ACCOUNTS' as never },
        { page: 1, pageSize: 20, notInterested: true },
      );
      const args = prisma.candidate.findMany.mock.calls[0][0] as {
        where: { AND: unknown[] };
      };
      expect(args.where.AND[0]).toEqual({ id: { in: [] } });
    });
  });
});

describe('CandidatesService.findOne', () => {
  const row = {
    id,
    code: 101,
    name: 'Deepa',
    phone: '9876543210',
    email: 'deepa@example.test',
    currentCompany: null,
    experienceMonths: null,
    currentCtcPaise: null,
    expectedCtcPaise: null,
    noticePeriodDays: null,
    currentLocation: null,
    education: null,
    ownsTwoWheeler: null,
    notes: null,
    vendor: null,
    vendorRemark: null,
    resumeFileName: null,
    resumeMimeType: null,
    resumeSizeBytes: null,
    resumeUploadedAt: null,
    owner: { id: caller.id, name: 'Recruiter 1' },
    createdAt: new Date('2026-10-10T10:00:00Z'),
    archivedAt: null,
  };

  let prisma: {
    candidate: { findFirst: ReturnType<typeof vi.fn> };
    candidateField: { findMany: ReturnType<typeof vi.fn> };
    $executeRaw: ReturnType<typeof vi.fn>;
  };
  let service: CandidatesService;

  beforeEach(() => {
    prisma = {
      candidate: { findFirst: vi.fn() },
      candidateField: { findMany: vi.fn().mockResolvedValue([]) },
      $executeRaw: vi.fn().mockResolvedValue(1),
    };
    service = new CandidatesService(
      prisma as unknown as PrismaService,
      {} as FileStorageService,
      { assertWithin: vi.fn().mockResolvedValue(undefined) } as never,
    );
  });

  it('returns candidate in scope and records the read (T-2154)', async () => {
    prisma.candidate.findFirst.mockResolvedValueOnce(row);
    const res = await service.findOne(caller, id);
    expect(res).toMatchObject({ id, name: 'Deepa', resume: null });
    // One insert, skipped by the database when the same person read the same candidate a few minutes ago.
    expect(prisma.$executeRaw).toHaveBeenCalledOnce();
    const [sql, ...values] = prisma.$executeRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(sql.join('?')).toMatch(
      /INSERT INTO "sensitive_reads"[\s\S]*NOT EXISTS/,
    );
    expect(values).toEqual(
      expect.arrayContaining([caller.id, id, PROFILE_READ_WINDOW_MINUTES]),
    );
  });

  it('throws NotFoundException when candidate not in scope or not found, and records nothing', async () => {
    prisma.candidate.findFirst.mockResolvedValueOnce(null);
    await expect(service.findOne(caller, id)).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('throws Error if resume has unknown mime type in row', async () => {
    prisma.candidate.findFirst.mockResolvedValueOnce({
      ...row,
      resumeFileName: 'resume.xyz',
      resumeMimeType: 'application/unknown-format',
      resumeSizeBytes: 100,
      resumeUploadedAt: new Date(),
    });
    await expect(service.findOne(caller, id)).rejects.toThrow(
      `Candidate ${id} has an unknown resume type.`,
    );
  });
});

describe('CandidatesService.downloadResume', () => {
  let prisma: {
    candidate: { findFirst: ReturnType<typeof vi.fn> };
    sensitiveRead: { create: ReturnType<typeof vi.fn> };
  };
  let storage: { read: ReturnType<typeof vi.fn> };
  let service: CandidatesService;

  beforeEach(() => {
    prisma = {
      candidate: { findFirst: vi.fn() },
      sensitiveRead: { create: vi.fn().mockResolvedValue({}) },
    };
    storage = { read: vi.fn() };
    service = new CandidatesService(
      prisma as unknown as PrismaService,
      storage as unknown as FileStorageService,
      { assertWithin: vi.fn().mockResolvedValue(undefined) } as never,
    );
  });

  it('throws NotFoundException if candidate not in scope', async () => {
    prisma.candidate.findFirst.mockResolvedValueOnce(null);
    await expect(service.downloadResume(caller, id)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('throws NotFoundException if candidate has no resume', async () => {
    prisma.candidate.findFirst.mockResolvedValueOnce({
      resumeKey: null,
      resumeFileName: null,
      resumeMimeType: null,
    });
    await expect(service.downloadResume(caller, id)).rejects.toThrow(
      new NotFoundException('This candidate has no resume yet.'),
    );
  });

  it('throws Error if resume has unknown mime type', async () => {
    prisma.candidate.findFirst.mockResolvedValueOnce({
      resumeKey: 'resume-key',
      resumeFileName: 'resume.xyz',
      resumeMimeType: 'application/unknown',
    });
    await expect(service.downloadResume(caller, id)).rejects.toThrow(
      `Candidate ${id} has an unknown resume type.`,
    );
  });

  it('throws NotFoundException if resume file is missing from storage', async () => {
    prisma.candidate.findFirst.mockResolvedValueOnce({
      resumeKey: 'resume-key',
      resumeFileName: 'resume.pdf',
      resumeMimeType: 'application/pdf',
    });
    storage.read.mockResolvedValueOnce(null);
    await expect(service.downloadResume(caller, id)).rejects.toThrow(
      new NotFoundException('This candidate has no resume yet.'),
    );
    expect(prisma.sensitiveRead.create).not.toHaveBeenCalled();
  });

  it('streams file when resume exists', async () => {
    const stream = new Readable({
      read() {
        this.push(null);
      },
    });
    prisma.candidate.findFirst.mockResolvedValueOnce({
      resumeKey: 'resume-key',
      resumeFileName: 'Deepa.pdf',
      resumeMimeType: 'application/pdf',
    });
    storage.read.mockResolvedValueOnce({ stream, size: 1024 });

    const res = await service.downloadResume(caller, id);
    expect(res).toEqual({
      stream,
      fileName: 'Deepa.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1024,
    });
    expect(prisma.sensitiveRead.create).toHaveBeenCalledWith({
      data: {
        kind: 'CANDIDATE_RESUME',
        actorId: caller.id,
        recordId: null,
        candidateId: id,
      },
    });
  });
});

describe('createdFilters (T-2335, ORG-028)', () => {
  it('adds no clause without dates', () => {
    expect(createdFilters(undefined, undefined)).toEqual([]);
  });

  it('starts the from day at 00:00 IST and ends the to day where the next India day starts', () => {
    expect(createdFilters('2026-03-10', '2026-03-10')).toEqual([
      {
        createdAt: {
          gte: new Date('2026-03-09T18:30:00.000Z'),
          lt: new Date('2026-03-10T18:30:00.000Z'),
        },
      },
    ]);
    expect(createdFilters('2026-03-10', undefined)).toEqual([
      { createdAt: { gte: new Date('2026-03-09T18:30:00.000Z') } },
    ]);
    expect(createdFilters(undefined, '2026-03-10')).toEqual([
      { createdAt: { lt: new Date('2026-03-10T18:30:00.000Z') } },
    ]);
  });

  it('refuses from after to with 400', () => {
    expect(() => createdFilters('2026-03-11', '2026-03-10')).toThrow(
      BadRequestException,
    );
  });
});
