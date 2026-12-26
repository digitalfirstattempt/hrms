import {
  recruiterCandidates,
  recruiterRows,
} from '../common/vendor-scope-spec.js';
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
  ageFilters,
  candidateSearch,
  CandidatesService,
  createdFilters,
  CANDIDATE_DUPLICATE,
  EMAIL_TAKEN,
  fieldsFor,
  IN_PIPELINE_SUBMISSION,
  editableIdsFor,
  inPipelineIdsFor,
  inPipelineWhere,
  PHONE_TAKEN,
} from './candidates.service.js';
import {
  candidateScope,
  candidateWriteScope,
  submissionScope,
} from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { ListCandidatesQuery } from './dto/list-candidates.query.js';
import { resumeText } from './resume-text.js';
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
    customField: { findMany: ReturnType<typeof vi.fn> };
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
      customField: { findMany: vi.fn().mockResolvedValue([]) },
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
    customField: { findMany: ReturnType<typeof vi.fn> };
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
      customField: { findMany: vi.fn().mockResolvedValue([]) },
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

  it('answers P2002 on create with the generic 409 if the re-check finds nothing', async () => {
    prisma.candidate.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    prisma.candidate.create.mockRejectedValue(uniqueViolation());
    await expect(
      service.create(caller, { name: 'Deepa', phone }),
    ).rejects.toThrow(new ConflictException(CANDIDATE_DUPLICATE));
  });

  it('answers P2002 on update with the generic 409 if the re-check finds nothing', async () => {
    prisma.candidate.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    prisma.candidate.updateMany.mockRejectedValue(uniqueViolation());
    await expect(service.update(caller, id, { email })).rejects.toThrow(
      new ConflictException(CANDIDATE_DUPLICATE),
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
    customField: { findMany: ReturnType<typeof vi.fn> };
    candidate: {
      findFirst: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
    };
  };
  let service: CandidatesService;

  beforeEach(() => {
    prisma = {
      customField: { findMany: vi.fn().mockResolvedValue([]) },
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
    customField: { findMany: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
    $queryRaw: ReturnType<typeof vi.fn>;
    candidate: {
      findMany: ReturnType<typeof vi.fn>;
      count: ReturnType<typeof vi.fn>;
    };
    candidateContact: { findMany: ReturnType<typeof vi.fn> };
    submission: {
      findMany: ReturnType<typeof vi.fn>;
      groupBy: ReturnType<typeof vi.fn>;
    };
  };
  let service: CandidatesService;

  beforeEach(() => {
    prisma = {
      customField: { findMany: vi.fn().mockResolvedValue([]) },
      $queryRaw: vi.fn().mockResolvedValue([]),
      candidateContact: { findMany: vi.fn().mockResolvedValue([]) },
      submission: {
        findMany: vi.fn().mockResolvedValue([]),
        groupBy: vi.fn().mockResolvedValue([]),
      },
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

  describe('canContact on each row (T-2548, D-22548)', () => {
    const IDS = ['c-free', 'c-job', 'c-dnc', 'c-other', 'c-mine', 'c-never'];
    const setUp = (rows: Record<string, unknown>[]) => {
      prisma.candidate.findMany
        .mockResolvedValueOnce(rows.map((r) => ({ ...candidateRow, ...r })))
        // The write scope read (`canEdit`).
        .mockResolvedValueOnce(
          rows.filter((r) => r.id !== 'c-read').map((r) => ({ id: r.id })),
        );
    };
    const contactables = async () =>
      (await service.list(caller, { page: 1, pageSize: 20 })).items
        .filter((c) => c.canContact)
        .map((c) => c.id);

    it('is false where every new contact would be refused, and true for a candidate on a job nobody called', async () => {
      setUp(IDS.map((id) => ({ id })));
      const at = new Date('2026-12-20T05:00:00Z');
      prisma.candidateContact.findMany
        .mockResolvedValueOnce([
          { candidateId: 'c-free', outcome: 'NOT_CONNECTED', createdAt: at },
          { candidateId: 'c-job', outcome: 'INTERESTED', createdAt: at },
          { candidateId: 'c-dnc', outcome: 'DO_NOT_CONTACT', createdAt: at },
          { candidateId: 'c-other', outcome: 'NOT_INTERESTED', createdAt: at },
          { candidateId: 'c-mine', outcome: 'NOT_INTERESTED', createdAt: at },
        ])
        .mockResolvedValueOnce([{ candidateId: 'c-dnc' }])
        .mockResolvedValueOnce([
          { candidateId: 'c-job', contactedById: caller.id },
          { candidateId: 'c-other', contactedById: 'someone-else' },
          { candidateId: 'c-mine', contactedById: caller.id },
        ]);
      prisma.submission.findMany.mockImplementation(
        async (args: { where: { candidateId?: { in: string[] } } }) =>
          args.where.candidateId?.in.map((candidateId) => ({ candidateId })) ??
          [],
      );
      expect(await contactables()).toEqual(['c-free', 'c-mine', 'c-never']);
    });

    it("is false for a partner agency's candidate and one the caller only reads, with no contact read for them", async () => {
      setUp([
        { id: 'c-vendor', vendorId: 'v1', vendor: { id: 'v1', name: 'V' } },
        { id: 'c-read' },
      ]);
      prisma.candidateContact.findMany.mockResolvedValueOnce([
        {
          candidateId: 'c-vendor',
          outcome: 'CONTACTED',
          createdAt: new Date(),
        },
        { candidateId: 'c-read', outcome: 'CONTACTED', createdAt: new Date() },
      ]);
      expect(await contactables()).toEqual([]);
      expect(prisma.candidateContact.findMany).toHaveBeenCalledTimes(1);
    });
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
            recruiterCandidates(caller.id, caller.agencyId, {
              ownerId: caller.id,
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

  describe('qualification and industry filters (T-2467)', () => {
    it('filters by education and sector, contains and ignoring case, in the same where as the count', async () => {
      await service.list(caller, {
        page: 1,
        pageSize: 20,
        education: 'B.Com',
        sector: 'Banking',
      });
      const args = prisma.candidate.findMany.mock.calls[0][0] as {
        where: { AND: unknown[] };
      };
      expect(args.where.AND[0]).toEqual(
        recruiterCandidates(caller.id, caller.agencyId, { ownerId: caller.id }),
      );
      expect(args.where.AND).toEqual(
        expect.arrayContaining([
          { archivedAt: null },
          { education: { contains: 'B.Com', mode: 'insensitive' } },
          { sector: { contains: 'Banking', mode: 'insensitive' } },
        ]),
      );
      expect(prisma.candidate.count).toHaveBeenCalledWith({
        where: args.where,
      });
    });

    it('adds no filter for an empty or null value', async () => {
      await service.list(caller, {
        page: 1,
        pageSize: 20,
        education: null,
        sector: '',
      });
      const args = prisma.candidate.findMany.mock.calls[0][0] as {
        where: { AND: Record<string, unknown>[] };
      };
      expect(
        args.where.AND.some((f) => 'education' in f || 'sector' in f),
      ).toBe(false);
    });
  });

  describe('the latest submission (T-2467, D-22467)', () => {
    const where = {
      AND: [
        submissionScope(caller),
        LIVE_SUBMISSION,
        { candidateId: { in: [id] } },
      ],
    };

    it('reads the newest live submission and the count once for the page ids, inside the submission scope', async () => {
      prisma.submission.findMany.mockResolvedValue([
        {
          id: 's-1',
          candidateId: id,
          stage: 'INTERVIEW',
          status: 'FIRST_ROUND',
          requirement: {
            title: 'Sales executive',
            client: { name: 'Deepa Foods' },
          },
        },
      ]);
      prisma.submission.groupBy.mockResolvedValue([
        { candidateId: id, _count: { _all: 3 } },
      ]);
      const res = await service.list(caller, { page: 1, pageSize: 20 });
      expect(res.items[0].latestSubmission).toEqual({
        id: 's-1',
        requirementTitle: 'Sales executive',
        clientName: 'Deepa Foods',
        stage: 'INTERVIEW',
        status: 'FIRST_ROUND',
        count: 3,
      });
      // One read for the latest submission, one for the In pipeline badge (T-2476).
      expect(prisma.submission.findMany).toHaveBeenCalledTimes(2);
      expect(prisma.submission.findMany).toHaveBeenCalledWith({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        distinct: ['candidateId'],
        select: {
          id: true,
          candidateId: true,
          stage: true,
          status: true,
          requirement: {
            select: { title: true, client: { select: { name: true } } },
          },
        },
      });
      expect(prisma.submission.groupBy).toHaveBeenCalledWith({
        by: ['candidateId'],
        where,
        orderBy: { candidateId: 'asc' },
        _count: { _all: true },
      });
      expect(where.AND[0]).toEqual(recruiterRows(caller.id, caller.agencyId));
    });

    it('uses the scope of a wider role (the Owner sees every submission in the agency)', async () => {
      const owner = { ...caller, role: 'BOSS' as const };
      await service.list(owner, { page: 1, pageSize: 20 });
      const args = prisma.submission.findMany.mock.calls[0][0] as {
        where: { AND: unknown[] };
      };
      expect(args.where.AND[0]).toEqual(submissionScope(owner));
      expect(args.where.AND[1]).toBe(LIVE_SUBMISSION);
    });

    it('sets null for a candidate with no submission the caller can see', async () => {
      const res = await service.list(caller, { page: 1, pageSize: 20 });
      expect(res.items[0].latestSubmission).toBeNull();
    });

    it('counts one when the count read missed the row (a submission added between the two reads)', async () => {
      prisma.submission.findMany.mockResolvedValue([
        {
          candidateId: id,
          stage: 'INTERESTED',
          requirement: { title: 'Teller', client: { name: 'Deepa Bank' } },
        },
      ]);
      const res = await service.list(caller, { page: 1, pageSize: 20 });
      expect(res.items[0].latestSubmission?.count).toBe(1);
    });

    it('shows the job that matches the stage, status and client filter, and still counts every job (T-2508)', async () => {
      await service.list(caller, {
        page: 1,
        pageSize: 20,
        stage: 'JOINED',
        clientId: 'c-1',
      });
      expect(prisma.submission.findMany.mock.calls[0][0].where).toEqual({
        AND: [where, { stage: 'JOINED' }, { requirement: { clientId: 'c-1' } }],
      });
      expect(prisma.submission.groupBy.mock.calls[0][0].where).toEqual(where);
    });

    it('shows a job still in the pipeline under In pipeline, unless a stage filter names it (T-2508)', async () => {
      await service.list(caller, { page: 1, pageSize: 20, inPipeline: true });
      expect(prisma.submission.findMany.mock.calls[0][0].where).toEqual({
        AND: [where, IN_PIPELINE_SUBMISSION],
      });
      prisma.submission.findMany.mockClear();
      await service.list(caller, { page: 1, pageSize: 20, inPipeline: false });
      expect(prisma.submission.findMany.mock.calls[0][0].where).toEqual(where);
    });

    it('does not read submissions for an empty page', async () => {
      prisma.candidate.findMany.mockResolvedValue([]);
      prisma.candidate.count.mockResolvedValue(0);
      await service.list(caller, { page: 9, pageSize: 20 });
      expect(prisma.submission.findMany).not.toHaveBeenCalled();
      expect(prisma.submission.groupBy).not.toHaveBeenCalled();
    });
  });

  describe('In pipeline (T-2476, D-22475)', () => {
    const OTHER = '00000000-0000-4000-8000-000000000077';
    const pipelineRead = (
      who: Parameters<typeof submissionScope>[0],
      ids: string[],
    ) => ({
      where: {
        AND: [
          submissionScope(who),
          IN_PIPELINE_SUBMISSION,
          { candidateId: { in: ids } },
        ],
      },
      distinct: ['candidateId'],
      select: { candidateId: true },
      take: ids.length,
    });

    it('counts a live submission not Dropped or Joined, and nothing else', () => {
      expect(IN_PIPELINE_SUBMISSION).toEqual({
        AND: [LIVE_SUBMISSION, { stage: { notIn: ['DROPPED', 'JOINED'] } }],
      });
    });

    it('marks the page rows with one bounded read inside the submission scope', async () => {
      prisma.candidate.findMany.mockResolvedValue([
        candidateRow,
        { ...candidateRow, id: OTHER, code: 102 },
      ]);
      prisma.submission.findMany.mockImplementation(
        (args: { select: Record<string, unknown> }) =>
          Promise.resolve(
            'stage' in args.select ? [] : [{ candidateId: OTHER }],
          ),
      );
      const res = await service.list(caller, { page: 1, pageSize: 20 });
      expect(res.items.map((c) => [c.id, c.inPipeline])).toEqual([
        [id, false],
        [OTHER, true],
      ]);
      expect(prisma.submission.findMany).toHaveBeenCalledWith(
        pipelineRead(caller, [id, OTHER]),
      );
      expect(
        prisma.submission.findMany.mock.calls.filter(
          (call) => !('stage' in (call[0] as { select: object }).select),
        ),
      ).toHaveLength(1);
    });

    it.each([
      ['BOSS' as const],
      ['MANAGER' as const],
      ['TL' as const],
      ['RECRUITER' as const],
      ['ACCOUNTS' as const],
    ])('reads the badge in the %s submission scope', async (role) => {
      const who = { ...caller, role };
      await service.list(who, { page: 1, pageSize: 20 });
      expect(prisma.submission.findMany).toHaveBeenCalledWith(
        pipelineRead(who, [id]),
      );
    });

    it('shows no badge and reads nothing for an empty page', async () => {
      prisma.candidate.findMany.mockResolvedValue([]);
      prisma.candidate.count.mockResolvedValue(0);
      const res = await service.list(caller, {
        page: 9,
        pageSize: 20,
        inPipeline: true,
      });
      expect(res.items).toEqual([]);
      expect(prisma.submission.findMany).not.toHaveBeenCalled();
    });

    it('marks the rows the caller may change with one bounded read of the write scope (T-2529)', async () => {
      prisma.candidate.findMany
        .mockResolvedValueOnce([
          candidateRow,
          { ...candidateRow, id: OTHER, code: 102 },
        ])
        .mockResolvedValueOnce([{ id }]);
      const res = await service.list(caller, { page: 1, pageSize: 20 });
      expect(res.items.map((c) => [c.id, c.canEdit])).toEqual([
        [id, true],
        [OTHER, false],
      ]);
      expect(prisma.candidate.findMany).toHaveBeenCalledTimes(2);
      expect(prisma.candidate.findMany).toHaveBeenLastCalledWith({
        where: {
          AND: [
            { id: { in: [id, OTHER] } },
            candidateWriteScope(caller),
            { archivedAt: null },
          ],
        },
        select: { id: true },
        take: 2,
      });
    });

    it('editableIdsFor returns an empty set without a read for no ids (T-2529)', async () => {
      const findMany = vi.fn();
      await expect(
        editableIdsFor({ candidate: { findMany } } as never, caller, []),
      ).resolves.toEqual(new Set());
      expect(findMany).not.toHaveBeenCalled();
    });

    it.each([
      [true, 'some'],
      [false, 'none'],
    ] as const)(
      'inPipeline=%s keeps candidates with %s such submission in scope, in the count too',
      async (inPipeline, key) => {
        await service.list(caller, { page: 1, pageSize: 20, inPipeline });
        const args = prisma.candidate.findMany.mock.calls[0][0] as {
          where: { AND: unknown[] };
        };
        expect(args.where.AND).toContainEqual({
          submissions: {
            [key]: {
              AND: [submissionScope(caller), IN_PIPELINE_SUBMISSION],
            },
          },
        });
        expect(prisma.candidate.count).toHaveBeenCalledWith({
          where: args.where,
        });
      },
    );

    it('adds no pipeline filter when inPipeline is left out', async () => {
      await service.list(caller, { page: 1, pageSize: 20 });
      const args = prisma.candidate.findMany.mock.calls[0][0] as {
        where: { AND: Record<string, unknown>[] };
      };
      expect(args.where.AND.some((f) => 'submissions' in f)).toBe(false);
    });

    it('scopes the filter to the role: a Recruiter own submissions, the Owner the agency', async () => {
      expect(inPipelineWhere(caller, true)).toEqual({
        submissions: {
          some: {
            AND: [
              recruiterRows(caller.id, caller.agencyId),
              IN_PIPELINE_SUBMISSION,
            ],
          },
        },
      });
      const owner = { ...caller, role: 'BOSS' as const };
      expect(inPipelineWhere(owner, false)).toEqual({
        submissions: {
          none: { AND: [submissionScope(owner), IN_PIPELINE_SUBMISSION] },
        },
      });
    });

    it('inPipelineIdsFor returns an empty set without a read for no ids', async () => {
      const findMany = vi.fn();
      await expect(
        inPipelineIdsFor({ submission: { findMany } } as never, caller, []),
      ).resolves.toEqual(new Set());
      expect(findMany).not.toHaveBeenCalled();
    });
  });

  describe('the last outcome (T-2458, D-22458)', () => {
    const OTHER = '00000000-0000-4000-8000-000000000078';

    it('adds the newest contact of each row, read once for the page ids', async () => {
      prisma.candidateContact.findMany.mockResolvedValue([
        {
          candidateId: id,
          outcome: 'CALL_BACK_LATER',
          createdAt: new Date('2026-11-26T20:00:00Z'),
        },
      ]);
      const res = await service.list(caller, { page: 1, pageSize: 20 });
      expect(res.items[0].lastContact).toEqual({
        outcome: 'CALL_BACK_LATER',
        createdAt: '2026-11-26T20:00:00.000Z',
      });
      // One read for the outcome, two for `canContact` (do not contact and cool-down, T-2548), whatever the page holds.
      expect(prisma.candidateContact.findMany).toHaveBeenCalledTimes(3);
      expect(prisma.candidateContact.findMany).toHaveBeenNthCalledWith(1, {
        where: { candidateId: { in: [id] } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        distinct: ['candidateId'],
        select: {
          candidateId: true,
          outcome: true,
          note: true,
          createdAt: true,
        },
      });
    });

    it('carries the newest contact note as the reason of the status (T-2467)', async () => {
      prisma.candidateContact.findMany.mockResolvedValue([
        {
          candidateId: id,
          outcome: 'NOT_INTERESTED',
          note: 'Wants a day shift only',
          createdAt: new Date('2026-11-26T20:00:00Z'),
        },
      ]);
      const res = await service.list(caller, { page: 1, pageSize: 20 });
      expect(res.items[0].lastContact).toEqual({
        outcome: 'NOT_INTERESTED',
        note: 'Wants a day shift only',
        createdAt: '2026-11-26T20:00:00.000Z',
      });
    });

    it('keeps the note null when the contact has none', async () => {
      prisma.candidateContact.findMany.mockResolvedValue([
        {
          candidateId: id,
          outcome: 'CONTACTED',
          note: null,
          createdAt: new Date('2026-11-26T20:00:00Z'),
        },
      ]);
      const res = await service.list(caller, { page: 1, pageSize: 20 });
      expect(res.items[0].lastContact?.note).toBeNull();
    });

    it('still shows a reversed do-not-contact row and its note: a reversal never changes the contact row', async () => {
      prisma.candidateContact.findMany.mockResolvedValue([
        {
          candidateId: id,
          outcome: 'DO_NOT_CONTACT',
          note: 'Asked not to be called',
          createdAt: new Date('2026-11-26T20:00:00Z'),
        },
      ]);
      const res = await service.list(caller, { page: 1, pageSize: 20 });
      expect(res.items[0].lastContact).toMatchObject({
        outcome: 'DO_NOT_CONTACT',
        note: 'Asked not to be called',
      });
      const args = prisma.candidateContact.findMany.mock.calls[0][0] as {
        where: unknown;
      };
      expect(args.where).toEqual({ candidateId: { in: [id] } });
    });

    it('sets null for a candidate never contacted', async () => {
      const res = await service.list(caller, { page: 1, pageSize: 20 });
      expect(res.items[0].lastContact).toBeNull();
    });

    it('does not read contacts for an empty page', async () => {
      prisma.candidate.findMany.mockResolvedValue([]);
      prisma.candidate.count.mockResolvedValue(0);
      const res = await service.list(caller, { page: 9, pageSize: 20 });
      expect(res).toEqual({ items: [], total: 0, page: 9, pageSize: 20 });
      expect(prisma.candidateContact.findMany).not.toHaveBeenCalled();
    });

    it("filters by the agency's newest outcome, inside the candidate scope, in the same where as the count", async () => {
      prisma.$queryRaw.mockResolvedValue([
        { candidateId: OTHER, createdAt: new Date('2026-11-20T10:00:00Z') },
      ]);
      await service.list(caller, {
        page: 1,
        pageSize: 20,
        lastOutcome: 'NO_RESPONSE',
      });
      const values = prisma.$queryRaw.mock.calls[0].slice(1);
      expect(values[0]).toBe(caller.agencyId);
      expect(values[1]).toBe('NO_RESPONSE');
      const args = prisma.candidate.findMany.mock.calls[0][0] as {
        where: { AND: unknown[] };
      };
      expect(args.where.AND[0]).toEqual(
        recruiterCandidates(caller.id, caller.agencyId, { ownerId: caller.id }),
      );
      expect(args.where.AND).toEqual(
        expect.arrayContaining([{ archivedAt: null }, { id: { in: [OTHER] } }]),
      );
      expect(prisma.candidate.count).toHaveBeenCalledWith({
        where: args.where,
      });
    });

    it('matches nobody when no candidate has that newest outcome', async () => {
      await service.list(caller, {
        page: 1,
        pageSize: 20,
        lastOutcome: 'DO_NOT_CONTACT',
      });
      const args = prisma.candidate.findMany.mock.calls[0][0] as {
        where: { AND: unknown[] };
      };
      expect(args.where.AND).toContainEqual({ id: { in: [] } });
    });

    it('does not run the outcome query without the filter', async () => {
      await service.list(caller, { page: 1, pageSize: 20 });
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('answers 400 past the cap and reads no candidates', async () => {
      prisma.$queryRaw.mockResolvedValue(
        Array.from({ length: 10_001 }, (_, i) => ({ candidateId: String(i) })),
      );
      await expect(
        service.list(caller, {
          page: 1,
          pageSize: 20,
          lastOutcome: 'NOT_CONNECTED',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.candidate.findMany).not.toHaveBeenCalled();
    });

    it('matches nothing for Accounts even with the filter', async () => {
      await service.list(
        { ...caller, role: 'ACCOUNTS' as never },
        { page: 1, pageSize: 20, lastOutcome: 'INTERESTED' },
      );
      const args = prisma.candidate.findMany.mock.calls[0][0] as {
        where: { AND: unknown[] };
      };
      expect(args.where.AND[0]).toEqual({ id: { in: [] } });
    });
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
      // The first contact read is the last outcome column (T-2458); the others are `canContact` (T-2548), not the drops.
      expect(extra.candidateContact.findMany).toHaveBeenCalledTimes(3);
      // The submission reads are the Client / position column (T-2467) and the In pipeline badge (T-2476), not the drops.
      expect(extra.submission.findMany).toHaveBeenCalledTimes(2);
      expect(extra.submission.findMany.mock.calls[1][0]).toMatchObject({
        select: { candidateId: true },
      });
      expect(extra.submission.groupBy).toHaveBeenCalledTimes(1);
      expect(extra.submission.findMany.mock.calls[0][0]).toMatchObject({
        distinct: ['candidateId'],
      });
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
      expect(active.where.AND[0]).toEqual(
        recruiterRows(caller.id, caller.agencyId),
      );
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
                      recruiterRows(caller.id, caller.agencyId),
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
        recruiterCandidates(caller.id, caller.agencyId, { ownerId: caller.id }),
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
    customField: { findMany: ReturnType<typeof vi.fn> };
    $executeRaw: ReturnType<typeof vi.fn>;
  };
  let service: CandidatesService;

  beforeEach(() => {
    prisma = {
      candidate: { findFirst: vi.fn() },
      customField: { findMany: vi.fn().mockResolvedValue([]) },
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

  it('says whether the caller may change the record, by the write scope (T-2507)', async () => {
    prisma.candidate.findFirst
      .mockResolvedValueOnce(row)
      .mockResolvedValueOnce({ id });
    expect((await service.findOne(caller, id)).canEdit).toBe(true);
    expect(prisma.candidate.findFirst).toHaveBeenLastCalledWith({
      where: { AND: [{ id }, candidateWriteScope(caller)] },
      select: { id: true },
    });

    prisma.candidate.findFirst
      .mockResolvedValueOnce(row)
      .mockResolvedValueOnce(null);
    expect((await service.findOne(caller, id)).canEdit).toBe(false);
  });

  it('never offers an archived record for editing (T-2507)', async () => {
    prisma.candidate.findFirst
      .mockResolvedValueOnce({ ...row, archivedAt: new Date() })
      .mockResolvedValue({ id });
    expect((await service.findOne(caller, id)).canEdit).toBe(false);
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

vi.mock('./resume-text.js', () => ({ resumeText: vi.fn() }));

describe('CandidatesService more rules (T-302, T-986, T-2056)', () => {
  const PHONE = '9876543210';
  const baseRow = {
    id,
    code: 101,
    name: 'Deepa',
    phone: PHONE,
    email: null,
    customFields: {},
    createdAt: new Date('2026-10-10T10:00:00Z'),
    archivedAt: null,
    resumeFileName: null,
    resumeMimeType: null,
    resumeSizeBytes: null,
    resumeUploadedAt: null,
    dateOfBirth: null,
  };

  function build() {
    const tx = {
      $queryRaw: vi.fn(async () => [{ customFields: {} }] as unknown[]),
      candidate: { update: vi.fn(async () => ({})) },
      candidateCustomValueChange: { create: vi.fn(async () => ({})) },
    };
    const storage = {
      newKey: vi.fn(() => 'new.pdf'),
      write: vi.fn(async () => undefined),
      remove: vi.fn(async () => undefined),
      read: vi.fn(),
    };
    const limits = { assertWithin: vi.fn(async () => undefined) };
    const prisma = {
      customField: {
        findMany: vi.fn(
          async (_args: { where: Record<string, unknown> }) => [] as unknown[],
        ),
      },
      candidate: {
        findFirst: vi.fn(async () => ({ resumeKey: null }) as unknown),
        findMany: vi.fn(async (_args?: unknown) => [] as unknown[]),
        count: vi.fn(async () => 0),
        create: vi.fn(async () => baseRow as unknown),
        updateMany: vi.fn(async () => ({ count: 1 })),
        findUniqueOrThrow: vi.fn(async () => baseRow as unknown),
      },
      submission: {
        findMany: vi.fn(async () => [] as unknown[]),
        groupBy: vi.fn(async () => [] as unknown[]),
      },
      candidateContact: { findMany: vi.fn(async () => [] as unknown[]) },
      $transaction: vi.fn(async (arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (t: typeof tx) => unknown)(tx)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    const service = new CandidatesService(
      prisma as unknown as PrismaService,
      storage as unknown as FileStorageService,
      limits as never,
    );
    return { prisma, tx, storage, limits, service };
  }

  const listQuery = (extra: Record<string, unknown> = {}) =>
    ({ page: 1, pageSize: 20, ...extra }) as ListCandidatesQuery;
  const firstFilters = (
    prisma: ReturnType<typeof build>['prisma'],
  ): object[] => {
    const call = prisma.candidate.findMany.mock.calls[0] as unknown as [
      { where: { AND: object[] } },
    ];
    return call[0].where.AND;
  };

  describe('birth date', () => {
    afterEach(() => vi.useRealTimers());

    it('refuses a date in the future on create and on update, before any write', async () => {
      const { prisma, service } = build();
      await expect(
        service.create(caller, {
          name: 'Deepa',
          phone: PHONE,
          dateOfBirth: '2099-01-01',
        }),
      ).rejects.toThrow('The date of birth cannot be in the future.');
      await expect(
        service.update(caller, id, { dateOfBirth: '2099-01-01' }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.candidate.create).not.toHaveBeenCalled();
      expect(prisma.candidate.updateMany).not.toHaveBeenCalled();
    });

    it('accepts today in India (a day ahead of UTC) and tomorrow is refused', async () => {
      vi.useFakeTimers();
      // 19:00 UTC on 6 Dec is 00:30 on 7 Dec in India.
      vi.setSystemTime(new Date('2026-12-06T19:00:00.000Z'));
      const { prisma, service } = build();
      await service.create(caller, {
        name: 'Deepa',
        phone: PHONE,
        dateOfBirth: '2026-12-07',
      });
      expect(prisma.candidate.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            dateOfBirth: new Date('2026-12-07T00:00:00.000Z'),
          }),
        }),
      );
      await expect(
        service.create(caller, {
          name: 'Deepa',
          phone: '9876543211',
          dateOfBirth: '2026-12-08',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('clears the column with null and leaves it alone when omitted', async () => {
      const { prisma, service } = build();
      await service.update(caller, id, { dateOfBirth: null });
      expect(prisma.candidate.updateMany).toHaveBeenLastCalledWith({
        where: { id, archivedAt: null },
        data: { dateOfBirth: null },
      });
      await service.update(caller, id, { name: 'Deepa K' });
      expect(prisma.candidate.updateMany).toHaveBeenLastCalledWith({
        where: { id, archivedAt: null },
        data: { name: 'Deepa K' },
      });
    });
  });

  describe('ageFilters', () => {
    const now = new Date('2026-12-06T19:00:00.000Z'); // 7 Dec in India

    it('adds no clause without an age', () => {
      expect(ageFilters(undefined, undefined, now)).toEqual([]);
    });

    it('is 400 on maxAge when the lowest age is above the highest, and accepts equal ages', () => {
      let thrown: unknown;
      try {
        ageFilters(30, 20, now);
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toBeInstanceOf(BadRequestException);
      expect((thrown as BadRequestException).getResponse()).toEqual({
        statusCode: 400,
        message: ['The lowest age cannot be above the highest age.'],
        error: 'Bad Request',
        fields: { maxAge: ['The lowest age cannot be above the highest age.'] },
      });
      expect(() => ageFilters(30, 30, now)).not.toThrow();
    });

    it('bounds the birth date from the India day', () => {
      expect(ageFilters(25, undefined, now)).toEqual([
        { dateOfBirth: { lte: new Date('2001-12-07T00:00:00.000Z') } },
      ]);
      expect(ageFilters(undefined, 30, now)).toEqual([
        { dateOfBirth: { gt: new Date('1995-12-07T00:00:00.000Z') } },
      ]);
      expect(ageFilters(25, 30, now)).toEqual([
        {
          dateOfBirth: {
            lte: new Date('2001-12-07T00:00:00.000Z'),
            gt: new Date('1995-12-07T00:00:00.000Z'),
          },
        },
      ]);
    });

    it('treats 0 as a real bound', () => {
      expect(ageFilters(0, 0, now)).toEqual([
        {
          dateOfBirth: {
            lte: new Date('2026-12-07T00:00:00.000Z'),
            gt: new Date('2025-12-07T00:00:00.000Z'),
          },
        },
      ]);
    });
  });

  describe('list filters', () => {
    it('starts with the caller scope and the archived filter, and adds nothing else by default', async () => {
      const { prisma, service } = build();
      await service.list(caller, listQuery());
      expect(firstFilters(prisma)).toEqual([
        candidateScope(caller),
        { archivedAt: null },
      ]);
      expect(prisma.candidate.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: 0,
          take: 20,
        }),
      );
    });

    it('adds each simple filter only when given, and keeps a notice ceiling of 0', async () => {
      const { prisma, service } = build();
      await service.list(
        caller,
        listQuery({
          maxNoticePeriodDays: 0,
          ownerId: 'o1',
          vendorId: 'v1',
          source: 'REFERRAL',
          gender: 'FEMALE',
        }),
      );
      expect(firstFilters(prisma)).toEqual([
        candidateScope(caller),
        { archivedAt: null },
        { noticePeriodDays: { lte: 0 } },
        { ownerId: 'o1' },
        { vendorId: 'v1' },
        { source: 'REFERRAL' },
        { gender: 'FEMALE' },
      ]);
    });

    it('puts stage, status and client in one live submission the caller can see', async () => {
      const { prisma, service } = build();
      await service.list(
        caller,
        listQuery({ stage: 'INTERVIEW', status: 'ACTIVE', clientId: 'c1' }),
      );
      expect(firstFilters(prisma)).toContainEqual({
        submissions: {
          some: {
            AND: [
              submissionScope(caller),
              LIVE_SUBMISSION,
              { stage: 'INTERVIEW' },
              { status: 'ACTIVE' },
              { requirement: { clientId: 'c1' } },
            ],
          },
        },
      });
    });

    it('adds the age and added-between bounds', async () => {
      const { prisma, service } = build();
      await service.list(
        caller,
        listQuery({ minAge: 20, createdFrom: '2026-03-10' }),
      );
      const filters = firstFilters(prisma);
      expect(filters).toContainEqual({
        dateOfBirth: { lte: expect.any(Date) },
      });
      expect(filters).toContainEqual({
        createdAt: { gte: new Date('2026-03-09T18:30:00.000Z') },
      });
    });

    it('is 400 on customField when a custom value comes without a field, and reads nothing', async () => {
      const { prisma, service } = build();
      let thrown: unknown;
      try {
        await service.list(caller, listQuery({ customValue: 'x' }));
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toBeInstanceOf(BadRequestException);
      expect((thrown as BadRequestException).getResponse()).toMatchObject({
        fields: { customField: ['Choose the field to filter by.'] },
      });
      expect(prisma.candidate.findMany).not.toHaveBeenCalled();
      expect(prisma.candidate.count).not.toHaveBeenCalled();
    });

    it('filters by a live custom field the role may see', async () => {
      const { prisma, service } = build();
      prisma.customField.findMany.mockResolvedValue([
        { id: 'f1', label: 'Languages', type: 'TEXT', options: [] },
      ]);
      await service.list(
        caller,
        listQuery({ customField: 'f1', customValue: 'Hindi' }),
      );
      expect(prisma.customField.findMany).toHaveBeenCalledWith({
        where: fieldsFor(caller.agencyId, caller.role),
        select: { id: true, label: true, type: true, options: true },
      });
      expect(firstFilters(prisma)).toContainEqual({
        customFields: { path: ['f1'], string_contains: 'Hindi' },
      });
    });

    it('is 400 for a custom field that is hidden, archived or unknown', async () => {
      const { prisma, service } = build();
      await expect(
        service.list(
          caller,
          listQuery({ customField: 'gone', customValue: 'x' }),
        ),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.candidate.findMany).not.toHaveBeenCalled();
    });

    it('reads no field definitions without a custom field or sort', async () => {
      const { prisma, service } = build();
      await service.list(caller, listQuery());
      expect(prisma.customField.findMany).not.toHaveBeenCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({ label: true }),
        }),
      );
    });
  });

  describe('list sorted by a custom field', () => {
    const def = { id: 'f-num', label: 'Score', type: 'NUMBER', options: [] };
    const found = (...values: (number | null)[]) =>
      values.map((v, i) => ({
        id: `c${i}`,
        customFields: v === null ? {} : { 'f-num': v },
      }));

    function withFound(
      ctx: ReturnType<typeof build>,
      values: (number | null)[],
    ) {
      ctx.prisma.customField.findMany.mockImplementation(
        async (args: { where: Record<string, unknown> }) =>
          'hiddenFromRoles' in args.where ? [] : [def],
      );
      ctx.prisma.candidate.findMany
        .mockResolvedValueOnce(found(...values))
        .mockImplementationOnce(async (args: unknown) =>
          (
            args as { where: { AND: [unknown, { id: { in: string[] } }] } }
          ).where.AND[1].id.in.map((i) => ({ ...baseRow, id: i })),
        );
    }

    it.each([
      ['asc', ['c2', 'c0', 'c1']], // 2, 5, blank
      ['desc', ['c0', 'c2', 'c1']], // 5, 2, blank
    ] as const)('puts blanks last when sorting %s', async (dir, expected) => {
      const ctx = build();
      withFound(ctx, [5, null, 2]);
      const out = await ctx.service.list(
        caller,
        listQuery({ sortField: 'f-num', sortDir: dir }),
      );
      expect(out.items.map((i) => i.id)).toEqual(expected);
      expect(out.total).toBe(3);
    });

    it('keeps the newest first among equal values', async () => {
      const ctx = build();
      withFound(ctx, [3, 3, 3]);
      const out = await ctx.service.list(
        caller,
        listQuery({ sortField: 'f-num' }),
      );
      expect(out.items.map((i) => i.id)).toEqual(['c0', 'c1', 'c2']);
    });

    it('reads the ids and values bounded by CUSTOM_SORT_MAX + 1 in the list order', async () => {
      const ctx = build();
      withFound(ctx, [1]);
      await ctx.service.list(caller, listQuery({ sortField: 'f-num' }));
      expect(ctx.prisma.candidate.findMany).toHaveBeenNthCalledWith(1, {
        where: { AND: [candidateScope(caller), { archivedAt: null }] },
        select: { id: true, customFields: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: 5001,
      });
    });

    it('refuses more than 5000 matches with 400 and accepts exactly 5000', async () => {
      const over = build();
      withFound(
        over,
        Array.from({ length: 5001 }, () => 1),
      );
      await expect(
        over.service.list(caller, listQuery({ sortField: 'f-num' })),
      ).rejects.toThrow(/more than 5000/);
      const exact = build();
      withFound(
        exact,
        Array.from({ length: 5000 }, () => 1),
      );
      const out = await exact.service.list(
        caller,
        listQuery({ sortField: 'f-num' }),
      );
      expect(out.total).toBe(5000);
      expect(out.items).toHaveLength(20);
    });

    it('returns empty items with the real total for a page past the end, without a second read', async () => {
      const ctx = build();
      withFound(ctx, [1, 2, 3, 4]);
      const out = await ctx.service.list(
        caller,
        listQuery({ sortField: 'f-num', page: 3, pageSize: 2 }),
      );
      expect(out).toEqual({ items: [], total: 4, page: 3, pageSize: 2 });
      expect(ctx.prisma.candidate.findMany).toHaveBeenCalledTimes(1);
    });

    it('cuts the page after ordering and reads only those ids under the same where', async () => {
      const ctx = build();
      withFound(ctx, [4, 3, 2, 1]);
      const out = await ctx.service.list(
        caller,
        listQuery({ sortField: 'f-num', page: 2, pageSize: 2 }),
      );
      expect(out.items.map((i) => i.id)).toEqual(['c1', 'c0']);
      expect(ctx.prisma.candidate.findMany).toHaveBeenNthCalledWith(2, {
        where: {
          AND: [
            { AND: [candidateScope(caller), { archivedAt: null }] },
            { id: { in: ['c1', 'c0'] } },
          ],
        },
        select: expect.any(Object),
      });
    });

    it('is 400 for a sort field that is not a live field', async () => {
      const ctx = build();
      await expect(
        ctx.service.list(caller, listQuery({ sortField: 'gone' })),
      ).rejects.toThrow(BadRequestException);
      expect(ctx.prisma.candidate.findMany).not.toHaveBeenCalled();
    });
  });

  describe('hiding custom values by role', () => {
    const rowWith = {
      ...baseRow,
      customFields: { fA: 'a', fB: 'b' },
    };

    it('drops the values hidden from the caller role and keeps the rest', async () => {
      const { prisma, service } = build();
      prisma.candidate.findMany.mockResolvedValue([rowWith]);
      prisma.customField.findMany.mockResolvedValue([{ id: 'fB' }]);
      const out = await service.list({ ...caller, role: 'TL' }, listQuery());
      expect(prisma.customField.findMany).toHaveBeenCalledWith({
        where: {
          agencyId: caller.agencyId,
          entity: 'CANDIDATE',
          hiddenFromRoles: { has: 'TL' },
        },
        select: { id: true },
      });
      expect(out.items[0]?.customFields).toEqual({ fA: 'a' });
    });

    it('returns every value to the Owner without reading the hidden list', async () => {
      const { prisma, service } = build();
      prisma.candidate.findMany.mockResolvedValue([rowWith]);
      const out = await service.list({ ...caller, role: 'BOSS' }, listQuery());
      expect(out.items[0]?.customFields).toEqual({ fA: 'a', fB: 'b' });
      expect(prisma.customField.findMany).not.toHaveBeenCalled();
    });

    it('returns every value when nothing is hidden', async () => {
      const { prisma, service } = build();
      prisma.candidate.findMany.mockResolvedValue([rowWith]);
      const out = await service.list(caller, listQuery());
      expect(out.items[0]?.customFields).toEqual({ fA: 'a', fB: 'b' });
    });
  });

  describe('checkDuplicates', () => {
    it('lists only the matches inside the scope but flags both fields', async () => {
      const { prisma, service } = build();
      prisma.candidate.findMany
        .mockResolvedValueOnce([
          { id: 'in-scope', phone: PHONE, email: null },
          { id: 'out-of-scope', phone: '9000000000', email: 'd@e.test' },
        ])
        .mockResolvedValueOnce([
          {
            id: 'in-scope',
            code: 5,
            name: 'Deepa',
            phone: PHONE,
            email: null,
            archivedAt: new Date('2026-11-01T00:00:00.000Z'),
          },
        ]);
      const out = await service.checkDuplicates(caller, {
        phone: PHONE,
        email: 'd@e.test',
      });
      expect(prisma.candidate.findMany).toHaveBeenNthCalledWith(2, {
        where: {
          AND: [
            { id: { in: ['in-scope', 'out-of-scope'] } },
            candidateScope(caller),
          ],
        },
        select: expect.any(Object),
        orderBy: { code: 'asc' },
      });
      expect(out.phoneTaken).toBe(true);
      expect(out.emailTaken).toBe(true);
      expect(out.matches).toEqual([
        expect.objectContaining({
          id: 'in-scope',
          archivedAt: '2026-11-01T00:00:00.000Z',
        }),
      ]);
    });

    it('sets archivedAt to null for an active match', async () => {
      const { prisma, service } = build();
      prisma.candidate.findMany
        .mockResolvedValueOnce([{ id: 'x', phone: PHONE, email: null }])
        .mockResolvedValueOnce([
          {
            id: 'x',
            code: 1,
            name: 'D',
            phone: PHONE,
            email: null,
            archivedAt: null,
          },
        ]);
      const out = await service.checkDuplicates(caller, { phone: PHONE });
      expect(out.matches[0]?.archivedAt).toBeNull();
      expect(out.emailTaken).toBe(false);
    });

    it('queries nothing and flags nothing with no phone or email', async () => {
      const { prisma, service } = build();
      const out = await service.checkDuplicates(caller, {});
      expect(prisma.candidate.findMany).not.toHaveBeenCalled();
      expect(out).toEqual({
        phoneTaken: false,
        emailTaken: false,
        matches: [],
      });
    });
  });

  describe('linkableDuplicate (T-2478, D-22475 line 10)', () => {
    const SCOPE = candidateScope(caller);
    const match = (over: Record<string, unknown> = {}) => ({
      id: 'existing',
      code: 7,
      name: 'Deepa',
      phone: PHONE,
      email: 'deepa@example.test',
      archivedAt: null,
      ...over,
    });

    it('returns null and looks no further when no candidate has the phone or email', async () => {
      const { prisma, service } = build();
      prisma.candidate.findMany.mockResolvedValueOnce([]);
      await expect(
        service.linkableDuplicate(
          caller.agencyId,
          PHONE,
          'deepa@example.test',
          SCOPE,
        ),
      ).resolves.toBeNull();
      expect(prisma.candidate.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.candidate.findMany).toHaveBeenCalledWith({
        where: {
          AND: [
            { OR: [{ phone: PHONE }, { email: 'deepa@example.test' }] },
            { agencyId: caller.agencyId },
          ],
        },
        select: { id: true, phone: true, email: true },
        take: 2,
      });
    });

    it('returns null and queries nothing with neither phone nor email', async () => {
      const { prisma, service } = build();
      await expect(
        service.linkableDuplicate(caller.agencyId, undefined, null, SCOPE),
      ).resolves.toBeNull();
      expect(prisma.candidate.findMany).not.toHaveBeenCalled();
    });

    it('returns the one active match inside the scope, read with the scope ANDed to the id', async () => {
      const { prisma, service } = build();
      prisma.candidate.findMany
        .mockResolvedValueOnce([
          { id: 'existing', phone: PHONE, email: 'deepa@example.test' },
        ])
        .mockResolvedValueOnce([match()]);
      await expect(
        service.linkableDuplicate(
          caller.agencyId,
          PHONE,
          'deepa@example.test',
          SCOPE,
        ),
      ).resolves.toBe('existing');
      expect(prisma.candidate.findMany).toHaveBeenNthCalledWith(2, {
        where: { AND: [{ id: { in: ['existing'] } }, SCOPE] },
        select: expect.objectContaining({ id: true, archivedAt: true }),
        orderBy: { code: 'asc' },
      });
    });

    it('matches on the email alone when only the email is sent', async () => {
      const { prisma, service } = build();
      prisma.candidate.findMany
        .mockResolvedValueOnce([
          { id: 'existing', phone: PHONE, email: 'deepa@example.test' },
        ])
        .mockResolvedValueOnce([match()]);
      await expect(
        service.linkableDuplicate(
          caller.agencyId,
          undefined,
          'deepa@example.test',
          SCOPE,
        ),
      ).resolves.toBe('existing');
      expect(prisma.candidate.findMany.mock.calls[0]?.[0]).toMatchObject({
        where: {
          AND: [
            { OR: [{ email: 'deepa@example.test' }] },
            { agencyId: caller.agencyId },
          ],
        },
      });
    });

    it('is 409 CANDIDATE_DUPLICATE when the match is outside the scope', async () => {
      const { prisma, service } = build();
      prisma.candidate.findMany
        .mockResolvedValueOnce([{ id: 'theirs', phone: PHONE, email: null }])
        .mockResolvedValueOnce([]);
      const out = service.linkableDuplicate(
        caller.agencyId,
        PHONE,
        null,
        SCOPE,
      );
      await expect(out).rejects.toThrow(ConflictException);
      await expect(out).rejects.toThrow(CANDIDATE_DUPLICATE);
    });

    it('is 409 CANDIDATE_DUPLICATE when the match in scope is archived', async () => {
      const { prisma, service } = build();
      prisma.candidate.findMany
        .mockResolvedValueOnce([{ id: 'existing', phone: PHONE, email: null }])
        .mockResolvedValueOnce([
          match({ archivedAt: new Date('2026-11-01T00:00:00Z') }),
        ]);
      await expect(
        service.linkableDuplicate(caller.agencyId, PHONE, null, SCOPE),
      ).rejects.toThrow(CANDIDATE_DUPLICATE);
    });

    it('is 409 CANDIDATE_DUPLICATE when the phone and the email belong to two candidates, without a scope read', async () => {
      const { prisma, service } = build();
      prisma.candidate.findMany.mockResolvedValueOnce([
        { id: 'a', phone: PHONE, email: null },
        { id: 'b', phone: '9000000000', email: 'deepa@example.test' },
      ]);
      await expect(
        service.linkableDuplicate(
          caller.agencyId,
          PHONE,
          'deepa@example.test',
          SCOPE,
        ),
      ).rejects.toThrow(CANDIDATE_DUPLICATE);
      expect(prisma.candidate.findMany).toHaveBeenCalledTimes(1);
    });

    it('reads on the transaction client it is given', async () => {
      const { prisma, service } = build();
      const db = {
        candidate: {
          findMany: vi
            .fn()
            .mockResolvedValueOnce([
              { id: 'existing', phone: PHONE, email: null },
            ])
            .mockResolvedValueOnce([match()]),
        },
      };
      await expect(
        service.linkableDuplicate(
          caller.agencyId,
          PHONE,
          null,
          SCOPE,
          db as never,
        ),
      ).resolves.toBe('existing');
      expect(db.candidate.findMany).toHaveBeenCalledTimes(2);
      expect(prisma.candidate.findMany).not.toHaveBeenCalled();
    });
  });

  describe('update rules', () => {
    it('refuses a vendor remark on a candidate with no vendor, and writes nothing', async () => {
      const { prisma, service } = build();
      prisma.candidate.findFirst
        .mockResolvedValueOnce({ resumeKey: null })
        .mockResolvedValueOnce({ vendorId: null });
      await expect(
        service.update(caller, id, { vendorRemark: 'x' }),
      ).rejects.toThrow(
        'This candidate was not submitted by a vendor, so there is no vendor to leave a remark for.',
      );
      expect(prisma.candidate.updateMany).not.toHaveBeenCalled();
    });

    it('allows clearing a vendor remark (null) on a candidate with no vendor without a second lookup', async () => {
      const { prisma, service } = build();
      await service.update(caller, id, { vendorRemark: null });
      expect(prisma.candidate.findFirst).toHaveBeenCalledTimes(1);
      expect(prisma.candidate.updateMany).toHaveBeenCalled();
    });

    it('refuses to change the source of a vendor candidate, and accepts VENDOR', async () => {
      const { prisma, service } = build();
      prisma.candidate.findFirst
        .mockResolvedValueOnce({ resumeKey: null })
        .mockResolvedValueOnce({ vendorId: 'v1' });
      await expect(
        service.update(caller, id, { source: 'REFERRAL' }),
      ).rejects.toThrow(
        'A candidate a vendor sent keeps Vendor as the source.',
      );
      expect(prisma.candidate.updateMany).not.toHaveBeenCalled();
      prisma.candidate.findFirst
        .mockResolvedValueOnce({ resumeKey: null })
        .mockResolvedValueOnce({ vendorId: 'v1' });
      await service.update(caller, id, { source: 'VENDOR' });
      expect(prisma.candidate.updateMany).toHaveBeenCalledWith({
        where: { id, archivedAt: null },
        data: { source: 'VENDOR' },
      });
    });

    it('allows any source on a candidate without a vendor', async () => {
      const { prisma, service } = build();
      prisma.candidate.findFirst
        .mockResolvedValueOnce({ resumeKey: null })
        .mockResolvedValueOnce({ vendorId: null });
      await service.update(caller, id, { source: 'REFERRAL' });
      expect(prisma.candidate.updateMany).toHaveBeenCalled();
    });

    it('is 404 before any check when the candidate is outside the write scope', async () => {
      const { prisma, service } = build();
      prisma.candidate.findFirst.mockResolvedValueOnce(null);
      await expect(service.update(caller, id, { name: 'x' })).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.candidate.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [{ id }, candidateWriteScope(caller), { archivedAt: null }],
        },
        select: { resumeKey: true, resumeFileName: true, resumeMimeType: true },
      });
      expect(prisma.candidate.updateMany).not.toHaveBeenCalled();
    });

    it('is 409 on a phone held by another candidate, and the check names the agency and skips the edited row', async () => {
      const { prisma, service } = build();
      prisma.candidate.findMany.mockResolvedValue([
        { id: 'other', phone: PHONE, email: null },
      ]);
      await expect(
        service.update(caller, id, { phone: PHONE }),
      ).rejects.toThrow(new ConflictException(PHONE_TAKEN));
      expect(prisma.candidate.findMany).toHaveBeenCalledWith({
        where: {
          AND: [
            { OR: [{ phone: PHONE }] },
            { agencyId: caller.agencyId },
            { id: { not: id } },
          ],
        },
        select: { id: true, phone: true, email: true },
        take: 2,
      });
      expect(prisma.candidate.updateMany).not.toHaveBeenCalled();
    });

    it('re-reads the row with the caller columns and hides values hidden from the role', async () => {
      const { prisma, service } = build();
      prisma.candidate.findUniqueOrThrow.mockResolvedValue({
        ...baseRow,
        customFields: { fA: 'a', fB: 'b' },
      });
      prisma.customField.findMany.mockResolvedValue([{ id: 'fB' }]);
      const out = await service.update(caller, id, { name: 'Deepa K' });
      expect(out.customFields).toEqual({ fA: 'a' });
    });
  });

  describe('create', () => {
    it('forces the VENDOR source and stores the vendor fields for a vendor submission', async () => {
      const { prisma, service } = build();
      const consent = new Date('2026-10-15T09:00:00Z');
      await service.create(
        caller,
        { name: 'Deepa', phone: PHONE, source: 'REFERRAL' },
        undefined,
        {
          vendorId: 'v1',
          vendorConsentAt: consent,
          submittedByVendorUserId: 'login-1',
          vendorRecruiterId: 'rec-1',
        },
      );
      expect(prisma.candidate.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            name: 'Deepa',
            phone: PHONE,
            source: 'VENDOR',
            ownerId: caller.id,
            agencyId: caller.agencyId,
            vendorId: 'v1',
            vendorConsentAt: consent,
            submittedByVendorUserId: 'login-1',
            vendorRecruiterId: 'rec-1',
          },
        }),
      );
    });

    it('leaves an undefined vendor recruiter out of the data', async () => {
      const { prisma, service } = build();
      await service.create(caller, { name: 'Deepa', phone: PHONE }, undefined, {
        vendorId: 'v1',
        vendorConsentAt: new Date(),
        submittedByVendorUserId: null,
      });
      const data = (
        prisma.candidate.create.mock.calls[0] as unknown as [
          { data: Record<string, unknown> },
        ]
      )[0].data;
      expect(data.vendorRecruiterId).toBeUndefined();
      expect(data.source).toBe('VENDOR');
    });

    it('answers a P2002 that matches no phone or email with the generic 409', async () => {
      const { prisma, service } = build();
      const raw = new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'test',
      });
      prisma.candidate.create.mockRejectedValue(raw);
      await expect(
        service.create(caller, { name: 'Deepa', phone: PHONE }),
      ).rejects.toThrow(new ConflictException(CANDIDATE_DUPLICATE));
    });

    it('writes no custom value trail when no custom value was sent', async () => {
      const { tx, prisma, service } = build();
      await service.create(caller, { name: 'Deepa', phone: PHONE });
      expect(tx.candidateCustomValueChange.create).not.toHaveBeenCalled();
      expect(prisma.customField.findMany).not.toHaveBeenCalled();
    });
  });

  describe('archive', () => {
    it('is 404 for a candidate archived between the check and the write, and does not re-read', async () => {
      const { prisma, service } = build();
      prisma.candidate.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.archive(caller, id)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.candidate.findUniqueOrThrow).not.toHaveBeenCalled();
    });
  });

  describe('parseResume', () => {
    afterEach(() => vi.useRealTimers());

    it('refuses a missing, an empty and a wrong-type file', async () => {
      const { service } = build();
      await expect(service.parseResume(undefined)).rejects.toThrow(
        'Choose a resume file to upload.',
      );
      await expect(
        service.parseResume({ ...pdf, size: 0, buffer: Buffer.alloc(0) }),
      ).rejects.toThrow('The resume file is empty.');
      await expect(
        service.parseResume({
          originalname: 'Deepa.exe',
          buffer: Buffer.from('MZ'),
          size: 2,
        }),
      ).rejects.toThrow('The resume must be a PDF, DOC or DOCX file.');
      expect(resumeText).not.toHaveBeenCalled();
    });

    it('answers textFound false with every field null for a blank text, and parses nothing', async () => {
      const { service } = build();
      vi.mocked(resumeText).mockResolvedValueOnce('   ');
      expect(await service.parseResume(pdf)).toEqual({
        textFound: false,
        name: null,
        phone: null,
        email: null,
        dateOfBirth: null,
        gender: null,
        skills: null,
        education: null,
        experienceMonths: null,
      });
      vi.mocked(resumeText).mockResolvedValueOnce(null);
      expect((await service.parseResume(pdf)).textFound).toBe(false);
    });

    it('reads the text with the India day as today', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-06T19:00:00.000Z')); // 7 Dec in India
      const { service } = build();
      vi.mocked(resumeText).mockResolvedValueOnce(
        'Deepa Sharma\nDOB: 07/12/2012',
      );
      const out = await service.parseResume(pdf);
      expect(out).toMatchObject({
        textFound: true,
        name: 'Deepa Sharma',
        // Born 14 years before the India day: accepted. With a UTC "today" the year would be the same, so
        // check the boundary year itself.
        dateOfBirth: '2012-12-07',
      });
    });

    it('stores nothing: no storage write and no database call', async () => {
      const { storage, prisma, service } = build();
      vi.mocked(resumeText).mockResolvedValueOnce('Deepa');
      await service.parseResume(pdf);
      expect(storage.write).not.toHaveBeenCalled();
      expect(prisma.candidate.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('storeResume', () => {
    it('accepts a file of exactly RESUME_MAX_BYTES', async () => {
      const { tx, storage, service } = build();
      tx.$queryRaw.mockResolvedValue([
        { resumeKey: null, resumeSizeBytes: null, agencyId: caller.agencyId },
      ]);
      const out = await service.storeResume(id, {
        ...pdf,
        size: RESUME_MAX_BYTES,
      });
      expect(out.sizeBytes).toBe(RESUME_MAX_BYTES);
      expect(storage.write).toHaveBeenCalledTimes(1);
    });

    it('counts only the growth over the replaced resume against the storage limit', async () => {
      const { tx, limits, service } = build();
      tx.$queryRaw.mockResolvedValue([
        {
          resumeKey: 'old.pdf',
          resumeSizeBytes: 1_000_000,
          agencyId: caller.agencyId,
        },
      ]);
      await service.storeResume(id, { ...pdf, size: 1_500_000 });
      expect(limits.assertWithin).toHaveBeenCalledWith(
        tx,
        caller.agencyId,
        'STORAGE_BYTES',
        500_000,
      );
    });

    it('counts the whole size for a first upload', async () => {
      const { tx, limits, service } = build();
      tx.$queryRaw.mockResolvedValue([
        { resumeKey: null, resumeSizeBytes: null, agencyId: caller.agencyId },
      ]);
      await service.storeResume(id, { ...pdf, size: 1_500_000 });
      expect(limits.assertWithin).toHaveBeenCalledWith(
        tx,
        caller.agencyId,
        'STORAGE_BYTES',
        1_500_000,
      );
    });

    it('passes a negative growth when the new file is smaller', async () => {
      const { tx, limits, service } = build();
      tx.$queryRaw.mockResolvedValue([
        {
          resumeKey: 'old.pdf',
          resumeSizeBytes: 2_000_000,
          agencyId: caller.agencyId,
        },
      ]);
      await service.storeResume(id, { ...pdf, size: 1_000_000 });
      expect(limits.assertWithin).toHaveBeenCalledWith(
        tx,
        caller.agencyId,
        'STORAGE_BYTES',
        -1_000_000,
      );
    });

    it('deletes the new file, keeps the old one and writes no row when the storage limit is exceeded', async () => {
      const { tx, storage, limits, service } = build();
      tx.$queryRaw.mockResolvedValue([
        {
          resumeKey: 'old.pdf',
          resumeSizeBytes: 1000,
          agencyId: caller.agencyId,
        },
      ]);
      const over = new BadRequestException('Storage is full.');
      limits.assertWithin.mockRejectedValue(over);
      await expect(service.storeResume(id, pdf)).rejects.toBe(over);
      expect(storage.remove).toHaveBeenCalledTimes(1);
      expect(storage.remove).toHaveBeenCalledWith('new.pdf');
      expect(tx.candidate.update).not.toHaveBeenCalled();
    });

    it('is 404 and removes the new file when the candidate was archived before the lock', async () => {
      const { tx, storage, service } = build();
      tx.$queryRaw.mockResolvedValue([]);
      await expect(service.storeResume(id, pdf)).rejects.toThrow(
        NotFoundException,
      );
      expect(storage.remove).toHaveBeenCalledWith('new.pdf');
    });
  });

  describe('downloadResume', () => {
    it.each([
      [
        'no key',
        {
          resumeKey: null,
          resumeFileName: 'a.pdf',
          resumeMimeType: 'application/pdf',
        },
      ],
      [
        'no file name',
        {
          resumeKey: 'k',
          resumeFileName: null,
          resumeMimeType: 'application/pdf',
        },
      ],
      [
        'no mime type',
        { resumeKey: 'k', resumeFileName: 'a.pdf', resumeMimeType: null },
      ],
    ])(
      'is 404 for an incomplete resume row (%s) and reads no file',
      async (_n, row) => {
        const { prisma, storage, service } = build();
        prisma.candidate.findFirst.mockResolvedValue(row);
        await expect(service.downloadResume(caller, id)).rejects.toThrow(
          'This candidate has no resume yet.',
        );
        expect(storage.read).not.toHaveBeenCalled();
      },
    );

    it('reads the candidate under the read scope and the archived filter', async () => {
      const { prisma, service } = build();
      prisma.candidate.findFirst.mockResolvedValue(null);
      await expect(service.downloadResume(caller, id)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.candidate.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [{ id }, candidateScope(caller), { archivedAt: null }],
        },
        select: { resumeKey: true, resumeFileName: true, resumeMimeType: true },
      });
    });
  });

  describe('candidateSearch', () => {
    it('skips the phone and code clauses for plain text', () => {
      const out = candidateSearch('Deepa');
      expect(out.OR).toHaveLength(4);
    });
  });
});
