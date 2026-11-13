import {
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { vi } from 'vitest';
import {
  candidateScope,
  candidateWriteScope,
} from '../common/data-scope.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { movedRowChange, repointMovedRows } from './candidate-merge-undo.js';
import type { MovedIds } from './candidate-merge.js';
import {
  CandidateNotesService,
  NO_NOTE,
  NOT_YOUR_NOTE,
} from './candidate-notes.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const recruiter = { agencyId: AGENCY, id: 'rec1', role: 'RECRUITER' as const, reportsToId: 'tl1' };
const tl = { agencyId: AGENCY, id: 'tl1', role: 'TL' as const, reportsToId: null };

function build() {
  const prisma = {
    candidate: { findFirst: vi.fn().mockResolvedValue({ id: 'c1' }) },
    candidateNote: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: vi.fn((arg: unknown) => Promise.all(arg as Promise<unknown>[])),
  };
  return { prisma, svc: new CandidateNotesService(prisma as unknown as PrismaService) };
}

const noteRow = (authorId = 'rec1') => ({
  id: 'n1',
  body: 'Called, will think',
  createdAt: new Date('2026-10-20T05:00:00Z'),
  author: { id: authorId, name: 'Deepa' },
});

describe('CandidateNotesService', () => {
  it('answers 404 for a candidate outside the scope', async () => {
    const { svc, prisma } = build();
    prisma.candidate.findFirst.mockResolvedValue(null);
    await expect(
      svc.list(tl, 'c1', { page: 1, pageSize: 20 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.candidate.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 'c1' }, candidateScope(tl), {}] },
      select: { id: true },
    });
  });

  it('lists visible notes newest first, hiding archived ones, with ISO times', async () => {
    const { svc, prisma } = build();
    prisma.candidateNote.findMany.mockResolvedValue([noteRow()]);
    prisma.candidateNote.count.mockResolvedValue(1);
    const page = await svc.list(tl, 'c1', { page: 2, pageSize: 5 });
    expect(prisma.candidateNote.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { candidateId: 'c1', archivedAt: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 5,
        take: 5,
      }),
    );
    expect(page).toMatchObject({ total: 1, page: 2, pageSize: 5 });
    expect(page.items[0]?.createdAt).toBe('2026-10-20T05:00:00.000Z');
  });

  it('adds a note as the caller on an unarchived candidate in the write scope', async () => {
    const { svc, prisma } = build();
    prisma.candidateNote.create.mockResolvedValue(noteRow());
    await svc.add(recruiter, 'c1', { body: 'Called' });
    expect(prisma.candidate.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: 'c1' }, candidateWriteScope(recruiter), { archivedAt: null }],
      },
      select: { id: true },
    });
    expect(prisma.candidateNote.create).toHaveBeenCalledWith({
      data: { candidateId: 'c1', authorId: 'rec1', body: 'Called' },
      select: expect.anything(),
    });
  });

  it('refuses to add a note when the candidate is not writable (archived)', async () => {
    const { svc, prisma } = build();
    prisma.candidate.findFirst.mockResolvedValue(null);
    await expect(svc.add(recruiter, 'c1', { body: 'x' })).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.candidateNote.create).not.toHaveBeenCalled();
  });

  it('answers 404 for a missing or already archived note', async () => {
    const { svc, prisma } = build();
    prisma.candidateNote.findFirst.mockResolvedValue(null);
    await expect(svc.archive(recruiter, 'c1', 'n1')).rejects.toThrow(NO_NOTE);
    expect(prisma.candidateNote.findFirst).toHaveBeenCalledWith({
      where: { id: 'n1', candidateId: 'c1', archivedAt: null },
      select: expect.anything(),
    });
  });

  it("refuses to archive someone else's note with 403, even for a Team Lead", async () => {
    const { svc, prisma } = build();
    prisma.candidateNote.findFirst.mockResolvedValue(noteRow('rec1'));
    await expect(svc.archive(tl, 'c1', 'n1')).rejects.toThrow(NOT_YOUR_NOTE);
    expect(prisma.candidateNote.updateMany).not.toHaveBeenCalled();
    await expect(svc.archive(tl, 'c1', 'n1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('archives the author own note, recording who, and returns the note', async () => {
    const { svc, prisma } = build();
    prisma.candidateNote.findFirst.mockResolvedValue(noteRow());
    const out = await svc.archive(recruiter, 'c1', 'n1');
    expect(prisma.candidateNote.updateMany).toHaveBeenCalledWith({
      where: { id: 'n1', archivedAt: null },
      data: { archivedAt: expect.any(Date), archivedById: 'rec1' },
    });
    expect(out.id).toBe('n1');
  });

  it('answers 404 when a second archive races the first', async () => {
    const { svc, prisma } = build();
    prisma.candidateNote.findFirst.mockResolvedValue(noteRow());
    prisma.candidateNote.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.archive(recruiter, 'c1', 'n1')).rejects.toThrow(NO_NOTE);
  });
});

describe('merge undo helpers across every kind of moved row', () => {
  const settledAt = new Date('2026-11-06T10:00:00.000Z');
  const before = new Date('2026-11-06T09:00:00.000Z');
  const after = new Date('2026-11-06T11:00:00.000Z');
  const NONE: MovedIds = {
    submissions: [],
    notes: [],
    contacts: [],
    consentEvents: [],
    privacyRequests: [],
    tasks: [],
    vendorTickets: [],
    leads: [],
  };
  const MODELS = {
    submissions: 'submission',
    notes: 'candidateNote',
    contacts: 'candidateContact',
    consentEvents: 'candidateConsentEvent',
    privacyRequests: 'candidatePrivacyRequest',
    tasks: 'task',
    vendorTickets: 'vendorTicket',
    leads: 'lead',
  } as const;
  const LABEL = {
    submissions: 'Submissions',
    notes: 'Notes',
    contacts: 'Re-engagement contacts',
    consentEvents: 'Consent records',
    privacyRequests: 'Privacy requests',
    tasks: 'Follow-ups',
    vendorTickets: 'Vendor tickets',
    leads: 'Converted lead',
  } as const;

  function fakeDb(rowsOf: Partial<Record<string, object[]>> = {}, counts: Partial<Record<string, number>> = {}) {
    const db: Record<string, { findMany: ReturnType<typeof vi.fn>; updateMany: ReturnType<typeof vi.fn> }> = {};
    for (const model of Object.values(MODELS)) {
      db[model] = {
        findMany: vi.fn().mockResolvedValue(rowsOf[model] ?? [{ id: 'x1', candidateId: 'S', updatedAt: before }]),
        updateMany: vi.fn().mockResolvedValue({ count: counts[model] ?? 1 }),
      };
    }
    return db as unknown as Prisma.TransactionClient & typeof db;
  }

  type Mocks = Record<string, { findMany: ReturnType<typeof vi.fn>; updateMany: ReturnType<typeof vi.fn> }>;
  const kinds = Object.keys(MODELS) as (keyof typeof MODELS)[];

  it.each(kinds)('says nothing changed when the %s rows are on the survivor and untouched', async (kind) => {
    const db = fakeDb();
    await expect(
      movedRowChange(db, { ...NONE, [kind]: ['x1'] }, 'S', settledAt),
    ).resolves.toBeNull();
  });

  it.each(kinds)('names %s when a row was written after the merge', async (kind) => {
    const model = MODELS[kind];
    const db = fakeDb({
      [model]: [{ id: 'x1', candidateId: 'S', updatedAt: kind === 'contacts' ? undefined : after }],
    });
    const out = await movedRowChange(db, { ...NONE, [kind]: ['x1'] }, 'S', settledAt);
    // a contact has no updatedAt, so a late write cannot show; every other kind does
    expect(out).toBe(kind === 'contacts' ? null : `${LABEL[kind]} moved by the merge changed afterwards.`);
  });

  it.each(kinds)('names %s when a row is gone or no longer on the survivor', async (kind) => {
    const model = MODELS[kind];
    const gone = fakeDb({ [model]: [] });
    await expect(movedRowChange(gone, { ...NONE, [kind]: ['x1'] }, 'S', settledAt)).resolves.toBe(
      `${LABEL[kind]} moved by the merge changed afterwards.`,
    );
    const elsewhere = fakeDb({ [model]: [{ id: 'x1', candidateId: 'OTHER', updatedAt: before }] });
    await expect(movedRowChange(elsewhere, { ...NONE, [kind]: ['x1'] }, 'S', settledAt)).resolves.toBe(
      `${LABEL[kind]} moved by the merge changed afterwards.`,
    );
  });

  it('accepts a row stamped exactly at the settle instant', async () => {
    const db = fakeDb({ submission: [{ id: 'x1', candidateId: 'S', updatedAt: settledAt }] });
    await expect(
      movedRowChange(db, { ...NONE, submissions: ['x1'] }, 'S', settledAt),
    ).resolves.toBeNull();
  });

  it('reads nothing for kinds that moved no rows', async () => {
    const db = fakeDb();
    await movedRowChange(db, NONE, 'S', settledAt);
    for (const model of Object.values(MODELS)) {
      expect((db as unknown as Mocks)[model]?.findMany).not.toHaveBeenCalled();
    }
  });

  it.each(kinds)('points %s back at the duplicate guarded on the survivor, and fails on a short count', async (kind) => {
    const model = MODELS[kind];
    const db = fakeDb();
    await expect(
      repointMovedRows(db, { ...NONE, [kind]: ['x1'] }, 'S', 'L', settledAt),
    ).resolves.toBe(true);
    const args = (db as unknown as Mocks)[model]?.updateMany.mock.calls[0]![0] as { where: Record<string, unknown>; data: unknown };
    expect(args.data).toEqual({ candidateId: 'L' });
    expect(args.where).toMatchObject({ id: { in: ['x1'] }, candidateId: 'S' });
    if (kind === 'contacts') expect(args.where).not.toHaveProperty('updatedAt');
    else expect(args.where).toHaveProperty('updatedAt', { lte: settledAt });
    const short = fakeDb({}, { [model]: 0 });
    await expect(
      repointMovedRows(short, { ...NONE, [kind]: ['x1'] }, 'S', 'L', settledAt),
    ).resolves.toBe(false);
  });
});
