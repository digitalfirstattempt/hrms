import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { FileStorageService } from '../common/file-storage.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  candidateSearch,
  CandidatesService,
  EMAIL_TAKEN,
  PHONE_TAKEN,
} from './candidates.service.js';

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
