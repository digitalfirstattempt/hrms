import { ConflictException, NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { MIGRATION_CONSENT_NOTE } from './data-migration.service.js';
import { DataMigrationUndoService } from './data-migration-undo.service.js';
import {
  UNDO_ALREADY_UNDONE,
  UNDO_NOTHING_TO_UNDO,
  UNDO_STILL_RUNNING,
} from './data-migration-undo.js';

vi.mock('../candidate-privacy/erase-candidate.js', () => ({
  eraseCandidate: vi.fn().mockResolvedValue(undefined),
}));
import { eraseCandidate } from '../candidate-privacy/erase-candidate.js';

const owner = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'owner1',
  role: 'BOSS',
} as SessionUser;

const settled = new Date('2026-05-01T10:00:00Z');
const before = new Date('2026-05-01T09:00:00Z');
const after = new Date('2026-05-02T09:00:00Z');

type Entity = 'CLIENT' | 'REQUIREMENT' | 'CANDIDATE';

const emptyList = () => vi.fn().mockResolvedValue([]);

function build(
  entity: Entity = 'CLIENT',
  run: { undoneAt?: Date | null; finishedAt?: Date | null } = {},
) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'run1' }]),
    migrationRun: {
      findFirst: vi.fn().mockResolvedValue({ id: 'run1' }),
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValueOnce({
          entity,
          undoneAt: run.undoneAt ?? null,
          finishedAt: 'finishedAt' in run ? run.finishedAt : settled,
        })
        .mockResolvedValue({
          id: 'run1',
          entity,
          fileName: 'clients.xlsx',
          sourceRows: 2,
          createdRows: 2,
          updatedRows: 0,
          skippedRows: 0,
          failedRows: 0,
          createdAt: settled,
          outcomesPurgedAt: null,
          createdBy: { name: 'Deepa' },
          undoneAt: after,
          undoneReason: 'wrong file',
          undoneRows: 2,
          undoneBy: { name: 'Deepa' },
        }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    migrationRecord: {
      findMany: vi.fn().mockResolvedValue([
        { externalId: 'OLD-1', recordId: 'r1', settledAt: settled },
        { externalId: 'OLD-2', recordId: 'r2', settledAt: settled },
      ]),
      updateMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
    client: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'r1',
          name: 'Acme',
          archivedAt: null,
          updatedAt: before,
          requirements: [],
        },
        {
          id: 'r2',
          name: 'Beta',
          archivedAt: null,
          updatedAt: before,
          requirements: [],
        },
      ]),
      updateMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
    requirement: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'r1',
          title: 'Java Dev',
          archivedAt: null,
          updatedAt: before,
          submissions: [],
        },
        {
          id: 'r2',
          title: 'QA',
          archivedAt: null,
          updatedAt: before,
          submissions: [],
        },
      ]),
      updateMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
    candidate: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'r1', code: 7, archivedAt: null, updatedAt: before },
        { id: 'r2', code: 8, archivedAt: null, updatedAt: before },
      ]),
    },
    submission: { findMany: emptyList() },
    candidateNote: { findMany: emptyList() },
    candidateContact: { findMany: emptyList() },
    task: { findMany: emptyList() },
    vendorTicket: { findMany: emptyList() },
    candidatePrivacyRequest: { findMany: emptyList() },
    lead: { findMany: emptyList() },
    candidateConsentEvent: { findMany: emptyList() },
  };
  const prisma = {
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  } as unknown as PrismaService;
  return { svc: new DataMigrationUndoService(prisma), tx, prisma };
}

const dto = { reason: 'wrong file' };

describe('DataMigrationUndoService', () => {
  beforeEach(() => vi.clearAllMocks());

  it('answers 404 for a run of another agency before it locks anything', async () => {
    const { svc, tx } = build();
    tx.migrationRun.findFirst.mockResolvedValue(null);
    await expect(svc.undo(owner, 'run1', dto)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(tx.migrationRun.findFirst).toHaveBeenCalledWith({
      where: { id: 'run1', createdBy: { agencyId: owner.agencyId } },
      select: { id: true },
    });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('answers 404 when the row lock finds no run', async () => {
    const { svc, tx } = build();
    tx.$queryRaw.mockResolvedValue([]);
    await expect(svc.undo(owner, 'run1', dto)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(tx.migrationRun.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('refuses a run that was already undone with 409', async () => {
    const { svc, tx } = build('CLIENT', { undoneAt: after });
    await expect(svc.undo(owner, 'run1', dto)).rejects.toThrow(
      UNDO_ALREADY_UNDONE,
    );
    expect(tx.migrationRecord.findMany).not.toHaveBeenCalled();
  });

  it('refuses a run that is still writing with 409', async () => {
    const { svc } = build('CLIENT', { finishedAt: null });
    await expect(svc.undo(owner, 'run1', dto)).rejects.toThrow(
      UNDO_STILL_RUNNING,
    );
  });

  it('refuses a run with no live links with 409', async () => {
    const { svc, tx } = build();
    tx.migrationRecord.findMany.mockResolvedValue([]);
    await expect(svc.undo(owner, 'run1', dto)).rejects.toThrow(
      UNDO_NOTHING_TO_UNDO,
    );
    expect(tx.migrationRecord.findMany).toHaveBeenCalledWith({
      where: { runId: 'run1', releasedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { externalId: true, recordId: true, settledAt: true },
    });
  });

  it('archives the clients, frees their old ids and marks the run undone', async () => {
    const { svc, tx } = build('CLIENT');
    const out = await svc.undo(owner, 'run1', dto);
    expect(tx.client.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['r1', 'r2'] }, archivedAt: null },
      data: { archivedAt: expect.any(Date), archivedById: 'owner1' },
    });
    expect(tx.migrationRecord.updateMany).toHaveBeenCalledWith({
      where: { runId: 'run1', releasedAt: null },
      data: { releasedAt: expect.any(Date) },
    });
    expect(tx.migrationRun.updateMany).toHaveBeenCalledWith({
      where: { id: 'run1', undoneAt: null },
      data: {
        undoneAt: expect.any(Date),
        undoneById: 'owner1',
        undoneReason: 'wrong file',
        undoneRows: 2,
      },
    });
    expect(out.undoneRows).toBe(2);
    expect(out.undoneBy).toBe('Deepa');
    expect(eraseCandidate).not.toHaveBeenCalled();
  });

  it('archives the jobs of a requirement run', async () => {
    const { svc, tx } = build('REQUIREMENT');
    await svc.undo(owner, 'run1', dto);
    expect(tx.requirement.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['r1', 'r2'] }, archivedAt: null },
      data: { archivedAt: expect.any(Date), archivedById: 'owner1' },
    });
    expect(tx.client.updateMany).not.toHaveBeenCalled();
  });

  it('erases every candidate of a candidate run and counts them', async () => {
    const { svc, tx } = build('CANDIDATE');
    await svc.undo(owner, 'run1', dto);
    expect(eraseCandidate).toHaveBeenCalledTimes(2);
    expect(eraseCandidate).toHaveBeenCalledWith(tx, 'r1', 'owner1');
    expect(eraseCandidate).toHaveBeenCalledWith(tx, 'r2', 'owner1');
    expect(tx.migrationRun.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ undoneRows: 2 }),
      }),
    );
    expect(tx.candidateConsentEvent.findMany).toHaveBeenCalledWith({
      where: {
        candidateId: { in: ['r1', 'r2'] },
        OR: [{ note: null }, { note: { not: MIGRATION_CONSENT_NOTE } }],
      },
      select: { candidateId: true },
    });
  });

  it('refuses a client that has a job which is not archived, naming the job', async () => {
    const { svc, tx } = build('CLIENT');
    tx.client.findMany.mockResolvedValue([
      {
        id: 'r1',
        name: 'Acme',
        archivedAt: null,
        updatedAt: before,
        requirements: [{ title: 'Java Dev' }],
      },
      {
        id: 'r2',
        name: 'Beta',
        archivedAt: null,
        updatedAt: before,
        requirements: [],
      },
    ]);
    await expect(svc.undo(owner, 'run1', dto)).rejects.toThrow(
      'has the job "Java Dev", which is not archived',
    );
    expect(tx.client.updateMany).not.toHaveBeenCalled();
    expect(tx.migrationRun.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a job that has candidates submitted to it', async () => {
    const { svc, tx } = build('REQUIREMENT');
    tx.requirement.findMany.mockResolvedValue([
      {
        id: 'r1',
        title: 'Java Dev',
        archivedAt: null,
        updatedAt: before,
        submissions: [{ id: 's1' }],
      },
      {
        id: 'r2',
        title: 'QA',
        archivedAt: null,
        updatedAt: before,
        submissions: [],
      },
    ]);
    await expect(svc.undo(owner, 'run1', dto)).rejects.toThrow(
      'has candidates submitted to it',
    );
  });

  it('refuses a job edited after the import wrote it', async () => {
    const { svc, tx } = build('REQUIREMENT');
    tx.requirement.findMany.mockResolvedValue([
      {
        id: 'r1',
        title: 'Java Dev',
        archivedAt: null,
        updatedAt: after,
        submissions: [],
      },
    ]);
    await expect(svc.undo(owner, 'run1', dto)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('names the first reason when a candidate has several kinds of added work', async () => {
    const { svc, tx } = build('CANDIDATE');
    tx.submission.findMany.mockResolvedValue([{ candidateId: 'r1' }]);
    tx.candidateNote.findMany.mockResolvedValue([
      { candidateId: 'r1' },
      { candidateId: 'r2' },
    ]);
    await expect(svc.undo(owner, 'run1', dto)).rejects.toThrow(
      'CAND-0007 (old id OLD-1) was submitted to a job, so it cannot be undone.',
    );
    expect(eraseCandidate).not.toHaveBeenCalled();
  });

  it.each([
    ['candidateNote', 'has a note'],
    ['candidateContact', 'has a contact record'],
    ['task', 'has a task'],
    ['vendorTicket', 'has a vendor ticket'],
    ['candidatePrivacyRequest', 'has a privacy request'],
    ['lead', 'was converted from a lead'],
    ['candidateConsentEvent', 'has a consent record added by a person'],
  ] as const)('refuses a candidate when %s rows exist', async (table, reason) => {
    const { svc, tx } = build('CANDIDATE');
    tx[table].findMany.mockResolvedValue([{ candidateId: 'r2' }]);
    await expect(svc.undo(owner, 'run1', dto)).rejects.toThrow(
      `CAND-0008 (old id OLD-2) ${reason}, so it cannot be undone.`,
    );
  });

  it('ignores owner-less rows when looking for work on a candidate', async () => {
    const { svc, tx } = build('CANDIDATE');
    tx.task.findMany.mockResolvedValue([{ candidateId: null }]);
    await expect(svc.undo(owner, 'run1', dto)).resolves.toBeDefined();
  });

  it('refuses when the run is marked undone by a concurrent undo', async () => {
    const { svc, tx } = build('CLIENT');
    tx.migrationRun.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.undo(owner, 'run1', dto)).rejects.toThrow(
      UNDO_ALREADY_UNDONE,
    );
  });

  it('runs the whole undo in one transaction with a long timeout', async () => {
    const { svc, prisma } = build('CLIENT');
    await svc.undo(owner, 'run1', dto);
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      timeout: 60_000,
      maxWait: 10_000,
    });
  });
});
