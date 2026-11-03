import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { candidateScope } from '../common/data-scope.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  candidateSearch,
  CandidatesService,
  EMAIL_TAKEN,
  PHONE_TAKEN,
} from './candidates.service.js';
import { RESUME_MAX_BYTES } from './resume-file.js';

const id = '00000000-0000-4000-8000-000000000020';
const caller = {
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
});

describe('candidateSearch', () => {
  const textFields = (q: string) => [
    { name: { contains: q, mode: 'insensitive' } },
    { email: { contains: q, mode: 'insensitive' } },
    { currentCompany: { contains: q, mode: 'insensitive' } },
  ];

  it('matches name, email and company for text', () => {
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
        data: { name: 'Deepa', phone, ownerId: caller.id },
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
        where: { AND: [{ OR: [{ phone }] }, { id: { not: id } }] },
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
    candidate: {
      findFirst: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
    };
  };
  let service: CandidatesService;

  beforeEach(() => {
    prisma = {
      candidate: {
        findFirst: vi.fn().mockResolvedValue({ resumeKey: null }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue(archived),
      },
    };
    service = new CandidatesService(
      prisma as unknown as PrismaService,
      {} as FileStorageService,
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

const otherId = '00000000-0000-4000-8000-000000000021';
const vendorId = '00000000-0000-4000-8000-000000000030';
const createdAt = new Date('2026-10-10T10:00:00.000Z');

/** A full `candidates` row as the service's select returns it. */
const candidateRow = (overrides: Record<string, unknown> = {}) => ({
  id,
  code: 12,
  name: 'Deepa',
  phone: '9876543210',
  email: null,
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
  owner: { id: caller.id, name: 'Deepa' },
  createdAt,
  archivedAt: null,
  ...overrides,
});

const p2002 = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '7.10.0',
  });

describe('CandidatesService.list and findOne', () => {
  let prisma: {
    candidate: {
      findMany: ReturnType<typeof vi.fn>;
      count: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
    };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: CandidatesService;

  beforeEach(() => {
    prisma = {
      candidate: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    };
    service = new CandidatesService(
      prisma as unknown as PrismaService,
      {} as FileStorageService,
    );
  });

  it('lists the caller scope and active candidates, newest first, one page at a time', async () => {
    await service.list(caller, { page: 3, pageSize: 20 });
    const where = { AND: [candidateScope(caller), { archivedAt: null }] };
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.candidate.findMany).toHaveBeenCalledWith({
      where,
      select: expect.any(Object),
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 40,
      take: 20,
    });
    expect(prisma.candidate.count).toHaveBeenCalledWith({ where });
  });

  it('adds each filter the query sets, with the search rule', async () => {
    await service.list(caller, {
      page: 1,
      pageSize: 20,
      location: 'Pune',
      maxNoticePeriodDays: 30,
      ownerId: otherId,
      q: 'Deepa',
    });
    const where = prisma.candidate.count.mock.calls[0]?.[0].where;
    expect(where.AND).toEqual([
      candidateScope(caller),
      { archivedAt: null },
      { currentLocation: { contains: 'Pune', mode: 'insensitive' } },
      { noticePeriodDays: { lte: 30 } },
      { ownerId: otherId },
      candidateSearch('Deepa'),
    ]);
  });

  it('keeps a notice period of 0 as a filter, not as "no filter"', async () => {
    await service.list(caller, {
      page: 1,
      pageSize: 20,
      maxNoticePeriodDays: 0,
    });
    const where = prisma.candidate.count.mock.calls[0]?.[0].where;
    expect(where.AND).toContainEqual({ noticePeriodDays: { lte: 0 } });
  });

  it('maps rows to the response: resume only when all its columns are set, dates as ISO text', async () => {
    prisma.candidate.findMany.mockResolvedValue([
      candidateRow({
        resumeFileName: 'Deepa.pdf',
        resumeMimeType: 'application/pdf',
        resumeSizeBytes: 8,
        resumeUploadedAt: new Date('2026-10-11T10:00:00.000Z'),
      }),
      candidateRow({
        id: otherId,
        archivedAt: new Date('2026-10-12T10:00:00.000Z'),
        resumeFileName: 'Half.pdf', // size and upload time missing: no resume shown
        resumeMimeType: 'application/pdf',
      }),
    ]);
    prisma.candidate.count.mockResolvedValue(2);
    const page = await service.list(caller, { page: 1, pageSize: 20 });
    expect(page).toEqual({
      items: [
        expect.objectContaining({
          id,
          resume: {
            fileName: 'Deepa.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 8,
            uploadedAt: '2026-10-11T10:00:00.000Z',
          },
          createdAt: '2026-10-10T10:00:00.000Z',
          archivedAt: null,
        }),
        expect.objectContaining({
          id: otherId,
          resume: null,
          archivedAt: '2026-10-12T10:00:00.000Z',
        }),
      ],
      total: 2,
      page: 1,
      pageSize: 20,
    });
    expect(page.items[0]).not.toHaveProperty('resumeFileName');
    expect(page.items[0]).not.toHaveProperty('resumeKey');
  });

  it('refuses to return a row whose stored resume type is unknown', async () => {
    prisma.candidate.findMany.mockResolvedValue([
      candidateRow({
        resumeFileName: 'Deepa.png',
        resumeMimeType: 'image/png',
        resumeSizeBytes: 8,
        resumeUploadedAt: createdAt,
      }),
    ]);
    await expect(
      service.list(caller, { page: 1, pageSize: 20 }),
    ).rejects.toThrow('unknown resume type');
  });

  it('reads one candidate inside the caller scope, archived or not', async () => {
    prisma.candidate.findFirst.mockResolvedValue(
      candidateRow({ archivedAt: createdAt }),
    );
    const res = await service.findOne(caller, id);
    expect(prisma.candidate.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id }, candidateScope(caller)] },
      select: expect.any(Object),
    });
    expect(res).toMatchObject({
      id,
      resume: null,
      archivedAt: '2026-10-10T10:00:00.000Z',
    });
  });

  it('a candidate outside the caller scope is a 404 that names nothing', async () => {
    await expect(service.findOne(caller, id)).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('CandidatesService.checkDuplicates', () => {
  let prisma: { candidate: { findMany: ReturnType<typeof vi.fn> } };
  let service: CandidatesService;

  beforeEach(() => {
    prisma = { candidate: { findMany: vi.fn().mockResolvedValue([]) } };
    service = new CandidatesService(
      prisma as unknown as PrismaService,
      {} as FileStorageService,
    );
  });

  it('asks nothing more when neither value is taken', async () => {
    const res = await service.checkDuplicates(caller, {
      phone: '9876543210',
      email: 'deepa@example.test',
    });
    expect(res).toEqual({ phoneTaken: false, emailTaken: false, matches: [] });
    expect(prisma.candidate.findMany).toHaveBeenCalledTimes(1);
  });

  it('flags only the email when only the email is taken, and lists the match with its archive time', async () => {
    prisma.candidate.findMany
      .mockResolvedValueOnce([
        { id, phone: '9000000000', email: 'deepa@example.test' },
      ])
      .mockResolvedValueOnce([
        {
          id,
          code: 12,
          name: 'Deepa',
          phone: '9000000000',
          email: 'deepa@example.test',
          archivedAt: createdAt,
        },
      ]);
    const res = await service.checkDuplicates(caller, {
      phone: '9876543210',
      email: 'deepa@example.test',
    });
    expect(prisma.candidate.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: { in: [id] } }, candidateScope(caller)] },
      }),
    );
    expect(res).toEqual({
      phoneTaken: false,
      emailTaken: true,
      matches: [
        {
          id,
          code: 12,
          name: 'Deepa',
          phone: '9000000000',
          email: 'deepa@example.test',
          archivedAt: '2026-10-10T10:00:00.000Z',
        },
      ],
    });
  });

  it('flags both fields when two different candidates hold them', async () => {
    prisma.candidate.findMany
      .mockResolvedValueOnce([
        { id, phone: '9876543210', email: null },
        { id: otherId, phone: '9000000000', email: 'deepa@example.test' },
      ])
      .mockResolvedValueOnce([]);
    const res = await service.checkDuplicates(caller, {
      phone: '9876543210',
      email: 'deepa@example.test',
    });
    expect(res).toEqual({ phoneTaken: true, emailTaken: true, matches: [] });
  });
});

describe('CandidatesService create with a vendor origin and update rules', () => {
  const vendorConsentAt = new Date('2026-10-09T09:00:00.000Z');
  let prisma: {
    candidate: {
      findFirst: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
    };
  };
  let service: CandidatesService;

  beforeEach(() => {
    prisma = {
      candidate: {
        findFirst: vi.fn().mockResolvedValue({
          resumeKey: null,
          resumeFileName: null,
          resumeMimeType: null,
        }),
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockResolvedValue(candidateRow({ vendor: null })),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi
          .fn()
          .mockResolvedValue(candidateRow({ notes: 'Deepa' })),
      },
    };
    service = new CandidatesService(
      prisma as unknown as PrismaService,
      {} as FileStorageService,
    );
  });

  it('records the vendor and its consent time on a vendor submission', async () => {
    await service.create(
      caller,
      { name: 'Deepa', phone: '9876543210' },
      undefined,
      { vendorId, vendorConsentAt },
    );
    expect(prisma.candidate.create).toHaveBeenCalledWith({
      data: {
        name: 'Deepa',
        phone: '9876543210',
        ownerId: caller.id,
        vendorId,
        vendorConsentAt,
      },
      select: expect.any(Object),
    });
  });

  it('refuses a vendor remark on a candidate no vendor submitted, and writes nothing', async () => {
    prisma.candidate.findFirst
      .mockResolvedValueOnce({
        resumeKey: null,
        resumeFileName: null,
        resumeMimeType: null,
      })
      .mockResolvedValueOnce({ vendorId: null });
    await expect(
      service.update(caller, id, { vendorRemark: 'Deepa is ready' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.update(caller, id, { vendorRemark: 'Deepa is ready' }),
    ).rejects.toThrow(/not submitted by a vendor/);
    expect(prisma.candidate.updateMany).not.toHaveBeenCalled();
  });

  it('accepts a vendor remark on a candidate a vendor submitted', async () => {
    prisma.candidate.findFirst
      .mockResolvedValueOnce({
        resumeKey: null,
        resumeFileName: null,
        resumeMimeType: null,
      })
      .mockResolvedValueOnce({ vendorId });
    await service.update(caller, id, { vendorRemark: 'Deepa is ready' });
    expect(prisma.candidate.updateMany).toHaveBeenCalledWith({
      where: { id, archivedAt: null },
      data: { vendorRemark: 'Deepa is ready' },
    });
  });

  it('clearing a vendor remark with null needs no vendor check', async () => {
    await service.update(caller, id, { vendorRemark: null });
    expect(prisma.candidate.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.candidate.updateMany).toHaveBeenCalledWith({
      where: { id, archivedAt: null },
      data: { vendorRemark: null },
    });
  });

  it('refuses an email another candidate holds before writing', async () => {
    prisma.candidate.findMany.mockResolvedValueOnce([
      { id: otherId, phone: '9000000000', email: 'deepa@example.test' },
    ]);
    await expect(
      service.update(caller, id, { email: 'deepa@example.test' }),
    ).rejects.toThrow(new ConflictException(EMAIL_TAKEN));
    expect(prisma.candidate.updateMany).not.toHaveBeenCalled();
  });

  it('loses a race for the same email on an edit with the same clear 409', async () => {
    prisma.candidate.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: otherId, phone: '9000000000', email: 'deepa@example.test' },
      ]);
    prisma.candidate.updateMany.mockRejectedValue(p2002());
    await expect(
      service.update(caller, id, { email: 'deepa@example.test' }),
    ).rejects.toThrow(new ConflictException(EMAIL_TAKEN));
  });

  it('rethrows a write error that is not a unique violation, untouched', async () => {
    prisma.candidate.updateMany.mockRejectedValue(new Error('db down'));
    await expect(
      service.update(caller, id, { notes: 'Deepa' }),
    ).rejects.toThrow('db down');
    expect(prisma.candidate.findUniqueOrThrow).not.toHaveBeenCalled();
  });
});

describe('CandidatesService resume upload errors and download', () => {
  let prisma: {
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
    read: ReturnType<typeof vi.fn>;
  };
  let service: CandidatesService;
  const pdf = {
    originalname: 'Deepa.pdf',
    buffer: Buffer.from('%PDF-1.7'),
    size: 8,
  };

  beforeEach(() => {
    tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ resumeKey: 'old.pdf' }]),
      candidate: { update: vi.fn().mockResolvedValue({}) },
    };
    prisma = {
      candidate: {
        findFirst: vi.fn().mockResolvedValue({
          resumeKey: null,
          resumeFileName: null,
          resumeMimeType: null,
        }),
      },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    storage = {
      newKey: vi.fn().mockReturnValue('new.pdf'),
      write: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
      read: vi.fn(),
    };
    service = new CandidatesService(
      prisma as unknown as PrismaService,
      storage as unknown as FileStorageService,
    );
  });

  it('asks for a file when none is sent, before writing anything', async () => {
    await expect(service.uploadResume(caller, id, undefined)).rejects.toThrow(
      'Choose a resume file to upload.',
    );
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('refuses an empty file', async () => {
    await expect(
      service.uploadResume(caller, id, {
        ...pdf,
        size: 0,
        buffer: Buffer.alloc(0),
      }),
    ).rejects.toThrow('The resume file is empty.');
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('refuses a file over the size limit', async () => {
    await expect(
      service.uploadResume(caller, id, { ...pdf, size: RESUME_MAX_BYTES + 1 }),
    ).rejects.toThrow('The resume must be 2 MB or smaller.');
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('stores a Word document with its own MIME type from the signature check', async () => {
    const docx = {
      originalname: 'Deepa.docx',
      buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]),
      size: 6,
    };
    const res = await service.uploadResume(caller, id, docx);
    expect(tx.candidate.update).toHaveBeenCalledWith({
      where: { id },
      data: expect.objectContaining({
        resumeMimeType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
    });
    expect(res.mimeType).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
  });

  it('removes nothing when the candidate had no resume before', async () => {
    tx.$queryRaw.mockResolvedValue([{ resumeKey: null }]);
    await service.uploadResume(caller, id, pdf);
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('deletes the new file and rethrows when the database fails during the switch', async () => {
    prisma.$transaction.mockRejectedValueOnce(new Error('db down'));
    await expect(service.uploadResume(caller, id, pdf)).rejects.toThrow(
      'db down',
    );
    expect(storage.remove).toHaveBeenCalledWith('new.pdf');
    expect(tx.candidate.update).not.toHaveBeenCalled();
  });

  it('writes nothing to the row when the new file cannot be written', async () => {
    storage.write.mockRejectedValueOnce(new Error('disk full'));
    await expect(service.uploadResume(caller, id, pdf)).rejects.toThrow(
      'disk full',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('streams the current resume with its stored name, type and size', async () => {
    const stream = { pipe: vi.fn() };
    prisma.candidate.findFirst.mockResolvedValue({
      resumeKey: 'cur.pdf',
      resumeFileName: 'Deepa.pdf',
      resumeMimeType: 'application/pdf',
    });
    storage.read.mockResolvedValue({ stream, size: 8 });
    const res = await service.downloadResume(caller, id);
    expect(storage.read).toHaveBeenCalledWith('cur.pdf');
    expect(res).toEqual({
      stream,
      fileName: 'Deepa.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 8,
    });
  });

  it('a candidate with no resume is a 404 with a plain sentence', async () => {
    await expect(service.downloadResume(caller, id)).rejects.toThrow(
      'This candidate has no resume yet.',
    );
    expect(storage.read).not.toHaveBeenCalled();
  });

  it('a row whose stored resume type is unknown is refused, not served', async () => {
    prisma.candidate.findFirst.mockResolvedValue({
      resumeKey: 'cur.png',
      resumeFileName: 'Deepa.png',
      resumeMimeType: 'image/png',
    });
    await expect(service.downloadResume(caller, id)).rejects.toThrow(
      'unknown resume type',
    );
    expect(storage.read).not.toHaveBeenCalled();
  });

  it('a row whose file is gone is a 404, not a server error', async () => {
    prisma.candidate.findFirst.mockResolvedValue({
      resumeKey: 'gone.pdf',
      resumeFileName: 'Deepa.pdf',
      resumeMimeType: 'application/pdf',
    });
    storage.read.mockResolvedValue(null);
    await expect(service.downloadResume(caller, id)).rejects.toThrow(
      'This candidate has no resume yet.',
    );
  });
});

describe('candidateSearch edge cases', () => {
  const textFields = (q: string) => [
    { name: { contains: q, mode: 'insensitive' } },
    { email: { contains: q, mode: 'insensitive' } },
    { currentCompany: { contains: q, mode: 'insensitive' } },
  ];

  it('does not look up a phone when the text has letters among the digits', () => {
    expect(candidateSearch('Ravi 4455')).toEqual({
      OR: textFields('Ravi 4455'),
    });
  });

  it('does not look up a phone for fewer than 3 digits', () => {
    expect(candidateSearch('a 12')).toEqual({ OR: textFields('a 12') });
  });

  it('matches the code up to the largest Int and not beyond it', () => {
    expect(candidateSearch('2147483647')).toEqual({
      OR: [
        ...textFields('2147483647'),
        { phone: { contains: '2147483647' } },
        { code: 2147483647 },
      ],
    });
    expect(candidateSearch('2147483648')).toEqual({
      OR: [...textFields('2147483648'), { phone: { contains: '2147483648' } }],
    });
  });
});
