import { ConflictException, NotFoundException } from '@nestjs/common';
import type { CandidatesService } from '../candidates/candidates.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SubmissionsService } from '../submissions/submissions.service.js';
import {
  ALREADY_CONVERTED,
  ASSIGNED_FROM_LEAD,
  candidateFromLead,
  LEAD_PHONE_TAKEN,
  leadSearch,
  LeadsService,
} from './leads.service.js';

const id = '00000000-0000-4000-8000-000000000030';
const candidateId = '00000000-0000-4000-8000-000000000031';
const requirementId = '00000000-0000-4000-8000-000000000032';
const caller = {
  id: '00000000-0000-4000-8000-000000000001',
  role: 'TL' as const,
  reportsToId: null,
};
const lead = {
  name: 'Deepa',
  phone: '9876543210',
  email: 'deepa@example.test',
  skills: 'Field sales',
  experienceMonths: 30,
  location: 'Pune',
  notes: 'Prefers day shift.',
};

describe('leadSearch', () => {
  it('matches name, email, skills and location, and phone digits for a number', () => {
    expect(leadSearch('+91 98765')).toEqual({
      OR: [
        { name: { contains: '+91 98765', mode: 'insensitive' } },
        { email: { contains: '+91 98765', mode: 'insensitive' } },
        { skills: { contains: '+91 98765', mode: 'insensitive' } },
        { location: { contains: '+91 98765', mode: 'insensitive' } },
        { phone: { contains: '9198765' } },
      ],
    });
  });

  it('looks up a whole number in its stored form', () => {
    expect(leadSearch('+91 98765 43210').OR).toContainEqual({
      phone: { contains: '9876543210' },
    });
  });

  it('does not search phones for text', () => {
    expect(leadSearch('sales').OR).toHaveLength(4);
  });
});

describe('candidateFromLead', () => {
  it('copies the contact details and puts the skills before the notes', () => {
    expect(candidateFromLead(lead)).toEqual({
      name: 'Deepa',
      phone: '9876543210',
      email: 'deepa@example.test',
      experienceMonths: 30,
      currentLocation: 'Pune',
      notes: 'Skills: Field sales\n\nPrefers day shift.',
    });
  });

  it('leaves the notes empty when there is nothing to carry', () => {
    expect(
      candidateFromLead({ ...lead, skills: null, notes: null }).notes,
    ).toBeNull();
  });
});

describe('LeadsService', () => {
  let tx: {
    $queryRaw: ReturnType<typeof vi.fn>;
    lead: {
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
  };
  let prisma: {
    lead: {
      findFirst: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
    };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let candidates: { create: ReturnType<typeof vi.fn> };
  let submissions: { create: ReturnType<typeof vi.fn> };
  let service: LeadsService;

  const row = {
    id,
    ...lead,
    source: 'NAUKRI',
    owner: { id: caller.id, name: 'Deepa', role: 'TL' },
    candidate: { id: candidateId, code: 12 },
    convertedAt: new Date('2026-10-10T10:00:00Z'),
    convertedBy: { id: caller.id, name: 'Deepa', role: 'TL' },
    createdAt: new Date('2026-10-09T10:00:00Z'),
    archivedAt: null,
  };

  beforeEach(() => {
    tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ candidateId: null }]),
      lead: {
        findUniqueOrThrow: vi.fn().mockResolvedValue(lead),
        update: vi.fn().mockResolvedValue(row),
      },
    };
    prisma = {
      lead: {
        findFirst: vi.fn().mockResolvedValue({ candidateId: null }),
        create: vi.fn(),
        updateMany: vi.fn(),
        findUniqueOrThrow: vi.fn().mockResolvedValue(row),
      },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    candidates = { create: vi.fn().mockResolvedValue({ id: candidateId }) };
    submissions = { create: vi.fn().mockResolvedValue({ id: 'submission-1' }) };
    service = new LeadsService(
      prisma as unknown as PrismaService,
      candidates as unknown as CandidatesService,
      submissions as unknown as SubmissionsService,
    );
  });

  describe('convert', () => {
    it('creates the candidate inside the transaction and links it to the lead', async () => {
      tx.lead.findUniqueOrThrow
        .mockResolvedValueOnce(lead)
        .mockResolvedValueOnce(row);
      const res = await service.convert(caller, id);
      expect(candidates.create).toHaveBeenCalledWith(
        caller,
        candidateFromLead(lead),
        tx,
      );
      expect(tx.lead.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id },
          data: expect.objectContaining({
            candidateId,
            convertedById: caller.id,
          }),
        }),
      );
      expect(res.candidate).toEqual({ id: candidateId, code: 12 });
      expect(res.convertedAt).toBe('2026-10-10T10:00:00.000Z');
    });

    it('is 404 outside the scope, before any write', async () => {
      prisma.lead.findFirst.mockResolvedValue(null);
      await expect(service.convert(caller, id)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses a lead converted while it waited for the lock', async () => {
      tx.$queryRaw.mockResolvedValue([{ candidateId }]);
      await expect(service.convert(caller, id)).rejects.toThrow(
        new ConflictException(ALREADY_CONVERTED),
      );
      expect(candidates.create).not.toHaveBeenCalled();
    });

    it('writes nothing to the lead when the candidate is a duplicate', async () => {
      candidates.create.mockRejectedValue(new ConflictException('taken'));
      await expect(service.convert(caller, id)).rejects.toThrow('taken');
      expect(tx.lead.update).not.toHaveBeenCalled();
    });
  });

  describe('assign', () => {
    it('converts an open lead, then puts the candidate forward in the same transaction', async () => {
      tx.lead.findUniqueOrThrow
        .mockResolvedValueOnce(lead)
        .mockResolvedValueOnce(row);
      const res = await service.assign(caller, id, { requirementId });
      expect(candidates.create).toHaveBeenCalledWith(
        caller,
        candidateFromLead(lead),
        tx,
      );
      expect(submissions.create).toHaveBeenCalledWith(
        caller,
        { candidateId, requirementId },
        tx,
        ASSIGNED_FROM_LEAD,
      );
      expect(res.submission).toEqual({ id: 'submission-1' });
      expect(res.lead.candidate).toEqual({ id: candidateId, code: 12 });
    });

    it('uses the existing candidate of a lead converted earlier, without creating another', async () => {
      tx.$queryRaw.mockResolvedValue([{ candidateId }]);
      tx.lead.findUniqueOrThrow.mockResolvedValue(row);
      await service.assign(caller, id, { requirementId });
      expect(candidates.create).not.toHaveBeenCalled();
      expect(tx.lead.update).not.toHaveBeenCalled();
      expect(submissions.create).toHaveBeenCalledWith(
        caller,
        { candidateId, requirementId },
        tx,
        ASSIGNED_FROM_LEAD,
      );
    });

    it('is 404 outside the scope, before the transaction', async () => {
      prisma.lead.findFirst.mockResolvedValue(null);
      await expect(
        service.assign(caller, id, { requirementId }),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('does not put anyone forward when the candidate is a duplicate', async () => {
      candidates.create.mockRejectedValue(new ConflictException('taken'));
      await expect(
        service.assign(caller, id, { requirementId }),
      ).rejects.toThrow('taken');
      expect(submissions.create).not.toHaveBeenCalled();
    });

    it('passes a submission refusal up so the transaction rolls back', async () => {
      submissions.create.mockRejectedValue(
        new ConflictException('in pipeline'),
      );
      await expect(
        service.assign(caller, id, { requirementId }),
      ).rejects.toThrow('in pipeline');
    });
  });

  describe('update', () => {
    it('refuses a converted lead', async () => {
      prisma.lead.findFirst.mockResolvedValue({ candidateId });
      await expect(
        service.update(caller, id, { name: 'Deepa' }),
      ).rejects.toThrow(new ConflictException(ALREADY_CONVERTED));
      expect(prisma.lead.updateMany).not.toHaveBeenCalled();
    });

    it('refuses when a conversion won the race', async () => {
      prisma.lead.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.update(caller, id, { name: 'Deepa' }),
      ).rejects.toThrow(new ConflictException(ALREADY_CONVERTED));
    });
  });

  describe('archive', () => {
    it('archives only a lead still active and returns the re-read row', async () => {
      prisma.lead.updateMany.mockResolvedValue({ count: 1 });
      const res = await service.archive(caller, id);
      expect(prisma.lead.updateMany).toHaveBeenCalledWith({
        where: { id, archivedAt: null },
        data: { archivedAt: expect.any(Date) },
      });
      expect(res.id).toBe(id);
    });

    it('a lead archived in between (a second archive at once) is a 404 and is not re-read', async () => {
      prisma.lead.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.archive(caller, id)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.lead.findUniqueOrThrow).not.toHaveBeenCalled();
    });

    it('a lead outside the scope is a 404 before any write', async () => {
      prisma.lead.findFirst.mockResolvedValue(null);
      await expect(service.archive(caller, id)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.lead.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('create', () => {
    it('refuses a phone another lead has', async () => {
      prisma.lead.findFirst.mockResolvedValue({ id });
      await expect(
        service.create(caller, { ...lead, source: 'NAUKRI' }),
      ).rejects.toThrow(new ConflictException(LEAD_PHONE_TAKEN));
      expect(prisma.lead.create).not.toHaveBeenCalled();
    });

    it('gives the same sentence when a race hits the unique index', async () => {
      prisma.lead.findFirst.mockResolvedValue(null);
      prisma.lead.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      await expect(
        service.create(caller, { ...lead, source: 'NAUKRI' }),
      ).rejects.toThrow(new ConflictException(LEAD_PHONE_TAKEN));
    });
  });
});
