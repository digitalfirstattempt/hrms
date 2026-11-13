import { ConflictException, NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';
import {
  candidateScope,
  candidateWriteScope,
} from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { assertCandidateVisible, NO_CANDIDATE } from './candidate-visible.js';
import { CreateCandidateContactDto } from './dto/create-candidate-contact.dto.js';
import {
  ALREADY_REVERSED,
  blockReason,
  NO_CONTACT,
  ReengagementService,
} from './reengagement.service.js';
import { cappedCandidateIds, contactBlock, reengagementWhere } from './reengagement.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const recruiter = { agencyId: AGENCY, id: 'rec1', role: 'RECRUITER' as const, reportsToId: 'tl1' };
const owner = { agencyId: AGENCY, id: 'owner1', role: 'BOSS' as const, reportsToId: null };
const NOW = new Date('2026-11-03T06:00:00Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

function contactRow(over: Record<string, unknown> = {}) {
  return {
    id: 'ct1',
    channel: 'PHONE',
    outcome: 'INTERESTED',
    note: null,
    createdAt: new Date('2026-10-20T05:00:00Z'),
    contactedBy: { id: 'rec1', name: 'Deepa' },
    reversal: null as { createdAt: Date } | null,
    ...over,
  };
}

function build() {
  const db = {
    candidate: {
      findFirst: vi.fn().mockResolvedValue({ id: 'c1' }),
      findUnique: vi.fn().mockResolvedValue({ archivedAt: null, vendorId: null }),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    candidateContact: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue(contactRow()),
      findUniqueOrThrow: vi.fn().mockResolvedValue(contactRow()),
    },
    candidateContactReversal: { create: vi.fn().mockResolvedValue({}) },
    submission: { findFirst: vi.fn().mockResolvedValue(null) },
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'c1' }]),
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof db) => unknown)(db)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  return { db, svc: new ReengagementService(db as unknown as PrismaService) };
}

describe('assertCandidateVisible', () => {
  it('reads under the read scope for a read and answers 404 outside it', async () => {
    const { db } = build();
    db.candidate.findFirst.mockResolvedValue(null);
    await expect(
      assertCandidateVisible(db as unknown as PrismaService, recruiter, 'c1', false),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.candidate.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 'c1' }, candidateScope(recruiter), {}] },
      select: { id: true },
    });
  });

  it('holds a write to the write scope and to an unarchived candidate', async () => {
    const { db } = build();
    await assertCandidateVisible(db as unknown as PrismaService, recruiter, 'c1', true);
    expect(db.candidate.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: 'c1' }, candidateWriteScope(recruiter), { archivedAt: null }],
      },
      select: { id: true },
    });
  });
});

describe('cappedCandidateIds and the list filters', () => {
  it('asks for candidates with three retry-outcome contacts in the last 90 days, narrowed to some when given', async () => {
    const { db } = build();
    db.candidateContact.groupBy.mockResolvedValue([{ candidateId: 'c9' }]);
    await expect(cappedCandidateIds(db as never, NOW, ['c9', 'c8'])).resolves.toEqual(['c9']);
    expect(db.candidateContact.groupBy).toHaveBeenCalledWith({
      by: ['candidateId'],
      where: {
        candidateId: { in: ['c9', 'c8'] },
        outcome: { in: ['CALL_BACK_LATER', 'NO_RESPONSE'] },
        createdAt: { gte: new Date('2026-08-05T06:00:00Z') },
      },
      _count: { _all: true },
      having: { candidateId: { _count: { gte: 3 } } },
    });
    await cappedCandidateIds(db as never, NOW);
    const where = (db.candidateContact.groupBy.mock.calls[1]![0] as { where: object }).where;
    expect(where).not.toHaveProperty('candidateId');
  });

  it('builds every filter the list takes: idle days, never/recent contact, search, location, experience and notice', () => {
    const where = reengagementWhere(
      recruiter,
      {
        idleDays: 0,
        contact: 'never',
        q: 'java',
        location: 'Pune',
        minExperienceMonths: 12,
        maxExperienceMonths: 60,
        maxNoticePeriodDays: 30,
      } as never,
      NOW,
    );
    const and = (where as { AND: object[] }).AND;
    expect(and).toContainEqual({ contacts: { none: {} } });
    expect(and).toContainEqual({ currentLocation: { contains: 'Pune', mode: 'insensitive' } });
    expect(and).toContainEqual({ experienceMonths: { gte: 12 } });
    expect(and).toContainEqual({ experienceMonths: { lte: 60 } });
    expect(and).toContainEqual({ noticePeriodDays: { lte: 30 } });
    // idleDays 0 adds no idle cut-off
    expect(and.some((f) => 'createdAt' in f)).toBe(false);
    expect(and.some((f) => 'OR' in f)).toBe(true);
    const recent = reengagementWhere(recruiter, { contact: 'recent' } as never, NOW);
    expect((recent as { AND: object[] }).AND).toContainEqual({
      contacts: { some: { createdAt: { gte: new Date('2026-08-05T06:00:00Z') } } },
    });
  });

  it('uses the default 30 idle days, drops capped candidates from the ready list', () => {
    const where = reengagementWhere(recruiter, {} as never, NOW, ['c9']);
    const and = (where as { AND: object[] }).AND;
    expect(and).toContainEqual({ createdAt: { lte: new Date('2026-10-04T06:00:00Z') } });
    expect(and).toContainEqual({ contacts: { none: contactBlock(NOW) } });
    expect(and).toContainEqual({ id: { notIn: ['c9'] } });
  });
});

describe('blockReason', () => {
  it('says not found for a missing or archived candidate', async () => {
    const { db } = build();
    db.candidate.findUnique.mockResolvedValue(null);
    await expect(blockReason(db as never, 'c1', NOW)).resolves.toBe(NO_CANDIDATE);
    db.candidate.findUnique.mockResolvedValue({ archivedAt: new Date(), vendorId: null });
    await expect(blockReason(db as never, 'c1', NOW)).resolves.toBe(NO_CANDIDATE);
  });

  it("sends a partner agency's candidate to the vendor", async () => {
    const { db } = build();
    db.candidate.findUnique.mockResolvedValue({ archivedAt: null, vendorId: 'v1' });
    await expect(blockReason(db as never, 'c1', NOW)).resolves.toMatch(/partner agency/);
  });

  it('refuses a candidate in a live pipeline outside Dropped', async () => {
    const { db } = build();
    db.submission.findFirst.mockResolvedValue({ id: 's1' });
    await expect(blockReason(db as never, 'c1', NOW)).resolves.toMatch(/live pipeline/);
    expect(db.submission.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          candidateId: 'c1',
          AND: [expect.anything(), { stage: { not: 'DROPPED' } }],
        }),
      }),
    );
  });

  it('names who marked do not contact, and the India day, and says only the Owner can reverse it', async () => {
    const { db } = build();
    db.candidateContact.findFirst.mockResolvedValue({
      outcome: 'DO_NOT_CONTACT',
      createdAt: new Date('2026-10-20T20:00:00Z'),
      contactedBy: { name: 'Deepa' },
    });
    const reason = await blockReason(db as never, 'c1', NOW);
    // 20:00 UTC on 20 Oct is already 21 Oct in India
    expect(reason).toBe(
      'This candidate was marked do not contact by Deepa on 21 Oct 2026. Only the Owner can reverse it.',
    );
  });

  it('tells a recruiter to wait after a recent interested or not interested contact', async () => {
    const { db } = build();
    db.candidateContact.findFirst.mockResolvedValue({
      outcome: 'INTERESTED',
      createdAt: new Date('2026-10-20T05:00:00Z'),
      contactedBy: { name: 'Meera' },
    });
    await expect(blockReason(db as never, 'c1', NOW)).resolves.toBe(
      'Meera contacted this candidate on 20 Oct 2026. Wait 90 days after an interested or not interested contact.',
    );
  });

  it('refuses after three unanswered attempts in the cool-down, and allows one with none', async () => {
    const { db } = build();
    db.candidateContact.groupBy.mockResolvedValue([{ candidateId: 'c1' }]);
    await expect(blockReason(db as never, 'c1', NOW)).resolves.toBe(
      'This candidate was tried 3 times in 90 days without an answer. Wait before trying again.',
    );
    db.candidateContact.groupBy.mockResolvedValue([]);
    await expect(blockReason(db as never, 'c1', NOW)).resolves.toBeNull();
  });
});

describe('ReengagementService.list', () => {
  const q = { page: 1, pageSize: 20 };
  const row = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    code: 1,
    name: 'Deepa',
    phone: '9876543210',
    email: null,
    currentCompany: 'Acme',
    currentLocation: 'Pune',
    experienceMonths: 36,
    noticePeriodDays: 30,
    owner: { id: 'rec1', name: 'Rec' },
    submissions: [] as object[],
    contacts: [] as object[],
    _count: { contacts: 0 },
    ...over,
  });

  it('is empty without reading blocks when nobody matches', async () => {
    const { svc, db } = build();
    const page = await svc.list(recruiter, q as never);
    expect(page.items).toEqual([]);
    expect(db.candidateContact.findMany).not.toHaveBeenCalled();
  });

  it('shows the last submission and contact, the number of contacts, and who cannot be contacted now', async () => {
    const { svc, db } = build();
    db.candidate.findMany.mockResolvedValue([
      row('c1', {
        submissions: [
          {
            stage: 'DROPPED',
            updatedAt: new Date('2026-08-01T00:00:00Z'),
            rejectionReason: { label: 'Salary' },
            requirement: { title: 'Java Dev', client: { name: 'Acme' } },
          },
        ],
        contacts: [contactRow()],
        _count: { contacts: 4 },
      }),
      row('c2', {
        submissions: [
          {
            stage: 'DROPPED',
            updatedAt: new Date('2026-08-01T00:00:00Z'),
            rejectionReason: null,
            requirement: { title: 'QA', client: { name: 'Beta' } },
          },
        ],
      }),
      row('c3'),
      row('c4'),
    ]);
    db.candidate.count.mockResolvedValue(4);
    db.candidateContact.findMany.mockResolvedValue([{ candidateId: 'c1' }]);
    db.candidateContact.groupBy.mockResolvedValueOnce([]).mockResolvedValueOnce([{ candidateId: 'c3' }]);
    const page = await svc.list(recruiter, q as never);
    expect(page.total).toBe(4);
    expect(page.items[0]).toMatchObject({
      contactCount: 4,
      canContact: false,
      lastSubmission: {
        requirementTitle: 'Java Dev',
        clientName: 'Acme',
        stage: 'DROPPED',
        rejectionReason: 'Salary',
        updatedAt: '2026-08-01T00:00:00.000Z',
      },
      lastContact: {
        channel: 'PHONE',
        outcome: 'INTERESTED',
        contactedBy: { id: 'rec1', name: 'Deepa' },
        createdAt: '2026-10-20T05:00:00.000Z',
      },
    });
    expect(page.items[1]?.lastSubmission?.rejectionReason).toBeNull();
    expect(page.items[1]?.lastContact).toBeNull();
    expect(page.items[1]?.canContact).toBe(true);
    expect(page.items[2]?.canContact).toBe(false);
    expect(page.items[3]?.lastSubmission).toBeNull();
    expect(db.candidateContact.findMany).toHaveBeenCalledWith({
      where: { candidateId: { in: ['c1', 'c2', 'c3', 'c4'] }, ...contactBlock(NOW) },
      select: { candidateId: true },
      distinct: ['candidateId'],
    });
  });
});

describe('ReengagementService.contacts', () => {
  const q = { page: 1, pageSize: 20 };

  it('answers 404 outside the scope', async () => {
    const { svc, db } = build();
    db.candidate.findFirst.mockResolvedValue(null);
    await expect(svc.contacts(recruiter, 'c1', q)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lists the log newest first with the reversal time, and says whether a new contact is allowed', async () => {
    const { svc, db } = build();
    db.candidateContact.findMany.mockResolvedValue([
      contactRow({ outcome: 'DO_NOT_CONTACT', reversal: { createdAt: new Date('2026-10-25T00:00:00Z') } }),
      contactRow({ id: 'ct2' }),
    ]);
    db.candidateContact.count.mockResolvedValue(2);
    const page = await svc.contacts(recruiter, 'c1', q);
    expect(page.items.map((i) => i.reversedAt)).toEqual(['2026-10-25T00:00:00.000Z', null]);
    expect(page.canContact).toBe(true);
    expect(page.blockedReason).toBeNull();
    db.submission.findFirst.mockResolvedValue({ id: 's1' });
    const blocked = await svc.contacts(recruiter, 'c1', q);
    expect(blocked.canContact).toBe(false);
    expect(blocked.blockedReason).toMatch(/live pipeline/);
  });
});

describe('ReengagementService.log', () => {
  const dto = Object.assign(new CreateCandidateContactDto(), {
    channel: 'PHONE' as const,
    outcome: 'NO_RESPONSE' as const,
    note: 'Rang twice',
  });

  it('answers 404 when the candidate is gone under the lock', async () => {
    const { svc, db } = build();
    db.$queryRaw.mockResolvedValue([]);
    await expect(svc.log(recruiter, 'c1', dto)).rejects.toBeInstanceOf(NotFoundException);
    expect(db.candidateContact.create).not.toHaveBeenCalled();
  });

  it('answers 409 with the reason a contact is not allowed now', async () => {
    const { svc, db } = build();
    db.submission.findFirst.mockResolvedValue({ id: 's1' });
    await expect(svc.log(recruiter, 'c1', dto)).rejects.toBeInstanceOf(ConflictException);
    expect(db.candidateContact.create).not.toHaveBeenCalled();
  });

  it('writes the contact as the caller with the note, null when none', async () => {
    const { svc, db } = build();
    await svc.log(recruiter, 'c1', dto);
    expect(db.candidateContact.create).toHaveBeenCalledWith({
      data: {
        candidateId: 'c1',
        contactedById: 'rec1',
        channel: 'PHONE',
        outcome: 'NO_RESPONSE',
        note: 'Rang twice',
      },
      select: expect.anything(),
    });
    await svc.log(
      recruiter,
      'c1',
      Object.assign(new CreateCandidateContactDto(), { channel: 'EMAIL' as const, outcome: 'INTERESTED' as const }),
    );
    expect(db.candidateContact.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ note: null }),
      }),
    );
  });
});

describe('ReengagementService.reverse', () => {
  const dto = { reason: 'They asked to be called' };

  it('answers 404 for a contact that is not a do-not-contact of this candidate', async () => {
    const { svc, db } = build();
    db.candidateContact.findFirst.mockResolvedValue(null);
    await expect(svc.reverse(owner, 'c1', 'ct1', dto)).rejects.toThrow(NO_CONTACT);
    expect(db.candidateContact.findFirst).toHaveBeenCalledWith({
      where: { id: 'ct1', candidateId: 'c1', outcome: 'DO_NOT_CONTACT' },
      select: { id: true, reversal: { select: { id: true } } },
    });
  });

  it('refuses a contact already reversed', async () => {
    const { svc, db } = build();
    db.candidateContact.findFirst.mockResolvedValue({ id: 'ct1', reversal: { id: 'r1' } });
    await expect(svc.reverse(owner, 'c1', 'ct1', dto)).rejects.toThrow(ALREADY_REVERSED);
  });

  it('writes a reversal row with who and why and leaves the contact untouched', async () => {
    const { svc, db } = build();
    db.candidateContact.findFirst.mockResolvedValue({ id: 'ct1', reversal: null });
    await svc.reverse(owner, 'c1', 'ct1', dto);
    expect(db.candidateContactReversal.create).toHaveBeenCalledWith({
      data: { contactId: 'ct1', reversedById: 'owner1', reason: 'They asked to be called' },
    });
  });

  it('turns two reversals at once into the same 409 and rethrows other errors', async () => {
    const { svc, db } = build();
    db.candidateContact.findFirst.mockResolvedValue({ id: 'ct1', reversal: null });
    db.candidateContactReversal.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }),
    );
    await expect(svc.reverse(owner, 'c1', 'ct1', dto)).rejects.toThrow(ALREADY_REVERSED);
    db.candidateContactReversal.create.mockRejectedValueOnce(new Error('boom'));
    await expect(svc.reverse(owner, 'c1', 'ct1', dto)).rejects.toThrow('boom');
  });
});
