import { ConflictException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eraseCandidate } from '../candidate-privacy/erase-candidate.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  MIGRATION_CONSENT_NOTE,
  MIGRATION_NOT_FOUND,
} from './data-migration.service.js';
import { DataMigrationUndoService } from './data-migration-undo.service.js';
import {
  UNDO_ALREADY_UNDONE,
  UNDO_NOTHING_TO_UNDO,
  UNDO_STILL_RUNNING,
  firstUndoConflict,
  type UndoLink,
  type UndoRecord,
} from './data-migration-undo.js';

vi.mock('../candidate-privacy/erase-candidate.js', () => ({
  eraseCandidate: vi.fn().mockResolvedValue(null),
}));

const at = (ms: number) => new Date(1_700_000_000_000 + ms);
const links: UndoLink[] = [
  { externalId: 'C-1', recordId: 'a', settledAt: at(100) },
  { externalId: 'C-2', recordId: 'b', settledAt: at(200) },
];
const rec = (id: string, over: Partial<UndoRecord> = {}): UndoRecord => ({
  id,
  label: `"Deepa ${id}"`,
  archivedAt: null,
  updatedAt: at(50),
  inUse: null,
  ...over,
});
const map = (...records: UndoRecord[]) =>
  new Map(records.map((r) => [r.id, r]));

describe('firstUndoConflict', () => {
  it('is null when every record is untouched since the import', () => {
    expect(
      firstUndoConflict('CLIENT', links, map(rec('a'), rec('b'))),
    ).toBeNull();
  });

  it('allows a write at the very moment of the stamp', () => {
    expect(
      firstUndoConflict(
        'CLIENT',
        links,
        map(rec('a', { updatedAt: at(100) }), rec('b')),
      ),
    ).toBeNull();
  });

  it('names the first changed record in import order', () => {
    expect(
      firstUndoConflict(
        'CLIENT',
        links,
        map(rec('a', { updatedAt: at(101) }), rec('b', { updatedAt: at(500) })),
      ),
    ).toBe(
      'The client "Deepa a" (old id C-1) was changed after the import, so it cannot be undone.',
    );
  });

  it('names an archived, a missing and an in-use record', () => {
    expect(
      firstUndoConflict(
        'REQUIREMENT',
        links,
        map(rec('a', { archivedAt: at(300) }), rec('b')),
      ),
    ).toContain('was archived after the import');
    expect(firstUndoConflict('CANDIDATE', links, map(rec('a')))).toBe(
      'The candidate with old id C-2 no longer exists, so this import cannot be undone.',
    );
    expect(
      firstUndoConflict(
        'CLIENT',
        links,
        map(
          rec('a'),
          rec('b', { inUse: 'has the job "Cook", which is not archived' }),
        ),
      ),
    ).toBe(
      'The client "Deepa b" (old id C-2) has the job "Cook", which is not archived, so it cannot be undone.',
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// DataMigrationUndoService.undo against a mocked transaction.
// ---------------------------------------------------------------------------------------------------------------------

const AGENCY = '00000000-0000-4000-8000-000000000001';
const caller = { id: 'u1', agencyId: AGENCY };
const RUN = '11111111-1111-4111-8111-111111111111';
const DONE = new Date('2026-12-01T10:00:00Z');

type Entity = 'CLIENT' | 'REQUIREMENT' | 'CANDIDATE';

const runRow = (over: Record<string, unknown> = {}) => ({
  id: RUN,
  entity: 'CLIENT',
  fileName: 'x.csv',
  sourceRows: 2,
  createdRows: 2,
  updatedRows: 0,
  skippedRows: 0,
  failedRows: 0,
  createdAt: DONE,
  outcomesPurgedAt: null,
  createdBy: { name: 'Deepa' },
  undoneAt: DONE,
  undoneReason: 'Wrong file',
  undoneRows: 2,
  undoneBy: { name: 'Deepa' },
  ...over,
});

function undoHarness(
  entity: Entity = 'CLIENT',
  run: { undoneAt?: Date | null; finishedAt?: Date | null } = {},
) {
  const empty = () => vi.fn().mockResolvedValue([]);
  const tx = {
    migrationRun: {
      findFirst: vi.fn().mockResolvedValue({ id: RUN }),
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValueOnce({
          entity,
          undoneAt: run.undoneAt ?? null,
          finishedAt: 'finishedAt' in run ? run.finishedAt : DONE,
        })
        .mockResolvedValue(runRow({ entity })),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    migrationRecord: {
      findMany: vi.fn().mockResolvedValue([
        { externalId: 'C-1', recordId: 'a', settledAt: at(100) },
        { externalId: 'C-2', recordId: 'b', settledAt: at(100) },
      ]),
      updateMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
    $queryRaw: vi
      .fn()
      .mockResolvedValueOnce([{ id: RUN }])
      .mockResolvedValue([]),
    client: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'a',
          name: 'Acme',
          archivedAt: null,
          updatedAt: at(50),
          requirements: [],
        },
        {
          id: 'b',
          name: 'Beta',
          archivedAt: null,
          updatedAt: at(50),
          requirements: [],
        },
      ]),
      updateMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
    requirement: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'a',
          title: 'Cook',
          archivedAt: null,
          updatedAt: at(50),
          submissions: [],
        },
        {
          id: 'b',
          title: 'Driver',
          archivedAt: null,
          updatedAt: at(50),
          submissions: [],
        },
      ]),
      updateMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
    candidate: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'a', code: 7, archivedAt: null, updatedAt: at(50) },
        { id: 'b', code: 8, archivedAt: null, updatedAt: at(50) },
      ]),
    },
    submission: { findMany: empty() },
    candidateNote: { findMany: empty() },
    candidateContact: { findMany: empty() },
    task: { findMany: empty() },
    vendorTicket: { findMany: empty() },
    candidatePrivacyRequest: { findMany: empty() },
    lead: { findMany: empty() },
    candidateConsentEvent: { findMany: empty() },
  };
  const prisma = {
    $transaction: vi.fn((fn: (t: unknown) => unknown, _options?: unknown) =>
      fn(tx),
    ),
  };
  const service = new DataMigrationUndoService(
    prisma as unknown as PrismaService,
  );
  return { service, tx, prisma };
}

const dto = { reason: 'Wrong export' };

beforeEach(() => {
  vi.mocked(eraseCandidate).mockClear();
});

describe('DataMigrationUndoService.undo: guards', () => {
  it('is a 404 for a run of another agency before any lock or read, and the lookup carries the agency', async () => {
    const h = undoHarness();
    h.tx.migrationRun.findFirst.mockResolvedValue(null);
    await expect(h.service.undo(caller, RUN, dto)).rejects.toThrow(
      new NotFoundException(MIGRATION_NOT_FOUND),
    );
    expect(h.tx.migrationRun.findFirst).toHaveBeenCalledWith({
      where: { id: RUN, createdBy: { agencyId: AGENCY } },
      select: { id: true },
    });
    expect(h.tx.$queryRaw).not.toHaveBeenCalled();
    expect(h.tx.migrationRun.updateMany).not.toHaveBeenCalled();
    expect(h.tx.client.updateMany).not.toHaveBeenCalled();
  });

  it('is a 404 when the row lock finds nothing (the run vanished)', async () => {
    const h = undoHarness();
    h.tx.$queryRaw.mockReset();
    h.tx.$queryRaw.mockResolvedValue([]);
    await expect(h.service.undo(caller, RUN, dto)).rejects.toThrow(
      NotFoundException,
    );
    expect(h.tx.migrationRecord.findMany).not.toHaveBeenCalled();
  });

  it('refuses a run already undone with 409 and writes nothing', async () => {
    const h = undoHarness('CLIENT', { undoneAt: DONE });
    await expect(h.service.undo(caller, RUN, dto)).rejects.toThrow(
      new ConflictException(UNDO_ALREADY_UNDONE),
    );
    expect(h.tx.migrationRecord.findMany).not.toHaveBeenCalled();
    expect(h.tx.client.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a run that has not finished with 409 and reads no links', async () => {
    const h = undoHarness('CLIENT', { finishedAt: null });
    await expect(h.service.undo(caller, RUN, dto)).rejects.toThrow(
      new ConflictException(UNDO_STILL_RUNNING),
    );
    expect(h.tx.migrationRecord.findMany).not.toHaveBeenCalled();
  });

  it('refuses a run with no unreleased links with 409 and writes nothing', async () => {
    const h = undoHarness();
    h.tx.migrationRecord.findMany.mockResolvedValue([]);
    await expect(h.service.undo(caller, RUN, dto)).rejects.toThrow(
      new ConflictException(UNDO_NOTHING_TO_UNDO),
    );
    expect(h.tx.client.updateMany).not.toHaveBeenCalled();
    expect(h.tx.migrationRun.updateMany).not.toHaveBeenCalled();
  });

  it('reads only the unreleased links of this run, in creation order', async () => {
    const h = undoHarness();
    await h.service.undo(caller, RUN, dto);
    expect(h.tx.migrationRecord.findMany).toHaveBeenCalledWith({
      where: { runId: RUN, releasedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { externalId: true, recordId: true, settledAt: true },
    });
  });

  it('aborts with the conflict sentence and writes nothing when a record was archived', async () => {
    const h = undoHarness('CANDIDATE');
    h.tx.candidate.findMany.mockResolvedValue([
      { id: 'a', code: 7, archivedAt: at(300), updatedAt: at(50) },
      { id: 'b', code: 8, archivedAt: null, updatedAt: at(50) },
    ]);
    await expect(h.service.undo(caller, RUN, dto)).rejects.toThrow(
      new ConflictException(
        'The candidate CAND-0007 (old id C-1) was archived after the import, so it cannot be undone.',
      ),
    );
    expect(eraseCandidate).not.toHaveBeenCalled();
    expect(h.tx.migrationRecord.updateMany).not.toHaveBeenCalled();
    expect(h.tx.migrationRun.updateMany).not.toHaveBeenCalled();
  });

  it('aborts when a record was written after the import settled it', async () => {
    const h = undoHarness();
    h.tx.client.findMany.mockResolvedValue([
      {
        id: 'a',
        name: 'Acme',
        archivedAt: null,
        updatedAt: at(101),
        requirements: [],
      },
      {
        id: 'b',
        name: 'Beta',
        archivedAt: null,
        updatedAt: at(50),
        requirements: [],
      },
    ]);
    await expect(h.service.undo(caller, RUN, dto)).rejects.toThrow(
      'The client "Acme" (old id C-1) was changed after the import, so it cannot be undone.',
    );
    expect(h.tx.client.updateMany).not.toHaveBeenCalled();
  });

  it('aborts when a client still has an unarchived job, naming the job', async () => {
    const h = undoHarness();
    h.tx.client.findMany.mockResolvedValue([
      {
        id: 'a',
        name: 'Acme',
        archivedAt: null,
        updatedAt: at(50),
        requirements: [{ title: 'Cook' }],
      },
      {
        id: 'b',
        name: 'Beta',
        archivedAt: null,
        updatedAt: at(50),
        requirements: [],
      },
    ]);
    await expect(h.service.undo(caller, RUN, dto)).rejects.toThrow(
      'The client "Acme" (old id C-1) has the job "Cook", which is not archived, so it cannot be undone.',
    );
  });

  it('aborts when a job already has candidates submitted to it', async () => {
    const h = undoHarness('REQUIREMENT');
    h.tx.requirement.findMany.mockResolvedValue([
      {
        id: 'a',
        title: 'Cook',
        archivedAt: null,
        updatedAt: at(50),
        submissions: [{ id: 's' }],
      },
      {
        id: 'b',
        title: 'Driver',
        archivedAt: null,
        updatedAt: at(50),
        submissions: [],
      },
    ]);
    await expect(h.service.undo(caller, RUN, dto)).rejects.toThrow(
      'The job "Cook" (old id C-1) has candidates submitted to it, so it cannot be undone.',
    );
    expect(h.tx.requirement.updateMany).not.toHaveBeenCalled();
  });

  it('aborts when a linked record no longer exists', async () => {
    const h = undoHarness();
    h.tx.client.findMany.mockResolvedValue([]);
    await expect(h.service.undo(caller, RUN, dto)).rejects.toThrow(
      'The client with old id C-1 no longer exists, so this import cannot be undone.',
    );
  });
});

describe('DataMigrationUndoService.undo: writes', () => {
  it('archives only unarchived linked clients, releases the links and marks the run undone', async () => {
    const h = undoHarness('CLIENT');
    const out = await h.service.undo(caller, RUN, dto);
    expect(h.tx.client.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['a', 'b'] }, archivedAt: null },
      data: { archivedAt: expect.any(Date), archivedById: caller.id },
    });
    expect(h.tx.requirement.updateMany).not.toHaveBeenCalled();
    expect(eraseCandidate).not.toHaveBeenCalled();
    expect(h.tx.migrationRecord.updateMany).toHaveBeenCalledWith({
      where: { runId: RUN, releasedAt: null },
      data: { releasedAt: expect.any(Date) },
    });
    expect(h.tx.migrationRun.updateMany).toHaveBeenCalledWith({
      where: { id: RUN, undoneAt: null },
      data: {
        undoneAt: expect.any(Date),
        undoneById: caller.id,
        undoneReason: 'Wrong export',
        undoneRows: 2,
      },
    });
    expect(out).toMatchObject({ id: RUN, entity: 'CLIENT', undoneRows: 2 });
  });

  it('the archive time on records, links and the run is one instant', async () => {
    const h = undoHarness('CLIENT');
    await h.service.undo(caller, RUN, dto);
    const a = h.tx.client.updateMany.mock.calls[0][0].data.archivedAt;
    const b = h.tx.migrationRecord.updateMany.mock.calls[0][0].data.releasedAt;
    const c = h.tx.migrationRun.updateMany.mock.calls[0][0].data.undoneAt;
    expect(a).toBe(b);
    expect(b).toBe(c);
  });

  it('counts the rows the archive really changed, not the links', async () => {
    const h = undoHarness('CLIENT');
    h.tx.client.updateMany.mockResolvedValue({ count: 1 });
    await h.service.undo(caller, RUN, dto);
    expect(h.tx.migrationRun.updateMany.mock.calls[0][0].data.undoneRows).toBe(
      1,
    );
  });

  it('writes the requirement table for a job run and never the client table', async () => {
    const h = undoHarness('REQUIREMENT');
    await h.service.undo(caller, RUN, dto);
    expect(h.tx.requirement.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['a', 'b'] }, archivedAt: null },
      data: { archivedAt: expect.any(Date), archivedById: caller.id },
    });
    expect(h.tx.client.updateMany).not.toHaveBeenCalled();
  });

  it('locks the right table, in id order, FOR UPDATE', async () => {
    const h = undoHarness('REQUIREMENT');
    await h.service.undo(caller, RUN, dto);
    const lock = h.tx.$queryRaw.mock.calls[1][0];
    expect(lock.sql).toContain('FROM "requirements"');
    expect(lock.sql).toContain('ORDER BY "id" FOR UPDATE');
    expect(lock.values).toEqual(['a', 'b']);
  });

  it('erases each candidate in link order, counts them, and touches no other table', async () => {
    vi.mocked(eraseCandidate).mockClear();
    const h = undoHarness('CANDIDATE');
    await h.service.undo(caller, RUN, dto);
    expect(vi.mocked(eraseCandidate).mock.calls).toEqual([
      [h.tx, 'a', caller.id],
      [h.tx, 'b', caller.id],
    ]);
    expect(h.tx.client.updateMany).not.toHaveBeenCalled();
    expect(h.tx.requirement.updateMany).not.toHaveBeenCalled();
    expect(h.tx.migrationRun.updateMany.mock.calls[0][0].data.undoneRows).toBe(
      2,
    );
  });

  it('a lost race on the run row (count 0) throws 409 so the transaction rolls back', async () => {
    const h = undoHarness('CLIENT');
    h.tx.migrationRun.updateMany.mockResolvedValue({ count: 0 });
    await expect(h.service.undo(caller, RUN, dto)).rejects.toThrow(
      new ConflictException(UNDO_ALREADY_UNDONE),
    );
  });

  it('runs inside one transaction with a long timeout', async () => {
    const h = undoHarness('CLIENT');
    await h.service.undo(caller, RUN, dto);
    expect(h.prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(h.prisma.$transaction.mock.calls[0][1]).toEqual({
      timeout: 60_000,
      maxWait: 10_000,
    });
  });
});

describe('DataMigrationUndoService.undo: candidates in use', () => {
  const kinds: [
    string,
    (h: ReturnType<typeof undoHarness>) => ReturnType<typeof vi.fn>,
    string,
  ][] = [
    ['a submission', (h) => h.tx.submission.findMany, 'was submitted to a job'],
    ['a note', (h) => h.tx.candidateNote.findMany, 'has a note'],
    [
      'a contact record',
      (h) => h.tx.candidateContact.findMany,
      'has a contact record',
    ],
    ['a task', (h) => h.tx.task.findMany, 'has a task'],
    [
      'a vendor ticket',
      (h) => h.tx.vendorTicket.findMany,
      'has a vendor ticket',
    ],
    [
      'a privacy request',
      (h) => h.tx.candidatePrivacyRequest.findMany,
      'has a privacy request',
    ],
    ['a lead', (h) => h.tx.lead.findMany, 'was converted from a lead'],
    [
      'a person-added consent',
      (h) => h.tx.candidateConsentEvent.findMany,
      'has a consent record added by a person',
    ],
  ];

  it.each(kinds)(
    '%s blocks the undo with its own sentence',
    async (_n, pick, reason) => {
      const h = undoHarness('CANDIDATE');
      pick(h).mockResolvedValue([{ candidateId: 'a' }]);
      await expect(h.service.undo(caller, RUN, dto)).rejects.toThrow(
        `The candidate CAND-0007 (old id C-1) ${reason}, so it cannot be undone.`,
      );
      expect(eraseCandidate).not.toHaveBeenCalled();
    },
  );

  it('looks for each kind by the run candidate ids; notes ignore archived ones', async () => {
    const h = undoHarness('CANDIDATE');
    await h.service.undo(caller, RUN, dto);
    expect(h.tx.submission.findMany).toHaveBeenCalledWith({
      where: { candidateId: { in: ['a', 'b'] } },
      select: { candidateId: true },
    });
    expect(h.tx.candidateNote.findMany).toHaveBeenCalledWith({
      where: { candidateId: { in: ['a', 'b'] }, archivedAt: null },
      select: { candidateId: true },
    });
  });

  it('the import own consent row does not block; a row with another note or none does', async () => {
    const h = undoHarness('CANDIDATE');
    await h.service.undo(caller, RUN, dto);
    expect(h.tx.candidateConsentEvent.findMany).toHaveBeenCalledWith({
      where: {
        candidateId: { in: ['a', 'b'] },
        OR: [{ note: null }, { note: { not: MIGRATION_CONSENT_NOTE } }],
      },
      select: { candidateId: true },
    });
  });

  it('the first kind in order wins when a candidate has several kinds of work', async () => {
    const h = undoHarness('CANDIDATE');
    h.tx.candidateNote.findMany.mockResolvedValue([{ candidateId: 'a' }]);
    h.tx.task.findMany.mockResolvedValue([{ candidateId: 'a' }]);
    await expect(h.service.undo(caller, RUN, dto)).rejects.toThrow(
      'CAND-0007 (old id C-1) has a note,',
    );
  });

  it('a row with a null candidate id is ignored', async () => {
    const h = undoHarness('CANDIDATE');
    h.tx.task.findMany.mockResolvedValue([{ candidateId: null }]);
    await expect(h.service.undo(caller, RUN, dto)).resolves.toMatchObject({
      id: RUN,
    });
  });

  it('a client or job run never queries candidate work tables', async () => {
    const h = undoHarness('CLIENT');
    await h.service.undo(caller, RUN, dto);
    expect(h.tx.submission.findMany).not.toHaveBeenCalled();
    expect(h.tx.candidate.findMany).not.toHaveBeenCalled();
  });
});
