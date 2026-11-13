import { BadRequestException, NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';
import { candidateScope } from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ALREADY_UNDONE,
  CandidateMergeService,
  MERGE_NOT_UNDOABLE,
  NO_MERGE,
  SAME_CANDIDATE,
  UNDO_CLASH,
} from './candidate-merge.service.js';

vi.mock('./candidate-merge.js', async (importActual) => ({
  ...(await importActual<typeof import('./candidate-merge.js')>()),
  planMerge: vi.fn(),
}));
vi.mock('./candidate-merge-undo.js', () => ({
  movedRowChange: vi.fn(),
  repointMovedRows: vi.fn(),
}));
vi.mock('./candidate-fields.service.js', () => ({
  hiddenFieldIds: vi.fn().mockResolvedValue(new Set<string>()),
}));
import { planMerge } from './candidate-merge.js';
import { movedRowChange, repointMovedRows } from './candidate-merge-undo.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const caller = {
  agencyId: AGENCY,
  id: 'mgr1',
  role: 'MANAGER' as const,
  reportsToId: 'owner1',
};
const SURVIVOR = 'cand-s';
const LOSER = 'cand-l';
const SETTLED = new Date('2026-05-01T10:00:00Z');
const before = new Date('2026-05-01T09:00:00Z');
const after = new Date('2026-05-02T09:00:00Z');

const emptyMoved = {
  submissions: [] as string[],
  notes: [] as string[],
  contacts: [] as string[],
  consentEvents: [] as string[],
  privacyRequests: [] as string[],
  tasks: [] as string[],
  vendorTickets: [] as string[],
  leads: [] as string[],
};

function plan(over: Record<string, unknown> = {}) {
  return {
    survivor: { id: SURVIVOR, code: 1, name: 'Deepa' },
    loser: { id: LOSER, code: 2, name: 'Deepa K' },
    moved: { ...emptyMoved, submissions: ['s1'], notes: ['n1', 'n2'] },
    vendor: null,
    customFields: {},
    blockers: [],
    ...over,
  };
}

const mergeRow = {
  id: 'm1',
  reason: 'dup',
  moved: { ...emptyMoved, submissions: ['s1'], customFields: { f1: 'x' } },
  adoptedVendorId: 'v1',
  createdAt: new Date('2026-05-01T10:00:00Z'),
  undoneAt: null as Date | null,
  undoneReason: null,
  survivor: { id: SURVIVOR, code: 1, name: 'Deepa' },
  loser: { id: LOSER, code: 2, name: 'Deepa K' },
  mergedBy: { id: 'mgr1', name: 'M' },
  undoneBy: null,
};

function build() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    candidate: {
      count: vi.fn().mockResolvedValue(2),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        customFields: { a: 1 },
        vendorConsentAt: new Date('2026-01-01T00:00:00Z'),
        vendorRemark: 'r',
        submittedByVendorUserId: null,
      }),
      findMany: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    submission: { updateMany: vi.fn() },
    candidateNote: {
      updateMany: vi.fn(),
      create: vi.fn().mockResolvedValue({}),
    },
    candidateContact: { updateMany: vi.fn() },
    candidateConsentEvent: { updateMany: vi.fn() },
    candidatePrivacyRequest: { updateMany: vi.fn() },
    task: { updateMany: vi.fn() },
    vendorTicket: { updateMany: vi.fn() },
    lead: { updateMany: vi.fn() },
    candidateMerge: {
      create: vi.fn().mockResolvedValue(mergeRow),
      findFirst: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => unknown)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
    candidate: { findFirst: vi.fn() },
    candidateMerge: { findMany: vi.fn(), count: vi.fn() },
  };
  const svc = new CandidateMergeService(prisma as unknown as PrismaService);
  return { svc, tx, prisma };
}

/** Make every updateMany return the number of ids it was asked to move. */
function countMoves(tx: ReturnType<typeof build>['tx']) {
  const echo = ({ where }: { where: { id: { in: string[] } } }) =>
    Promise.resolve({ count: where.id.in.length });
  for (const t of [
    tx.submission,
    tx.candidateNote,
    tx.candidateContact,
    tx.candidateConsentEvent,
    tx.candidatePrivacyRequest,
    tx.task,
    tx.vendorTicket,
    tx.lead,
  ]) {
    t.updateMany.mockImplementation(echo);
  }
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('CandidateMergeService.preview', () => {
  it('refuses merging a record into itself with 400', async () => {
    const { svc } = build();
    await expect(svc.preview(caller, SURVIVOR, SURVIVOR)).rejects.toThrow(
      SAME_CANDIDATE,
    );
  });

  it('answers 404 when either record is outside the candidate scope', async () => {
    const { svc, tx } = build();
    tx.candidate.count.mockResolvedValue(1);
    await expect(
      svc.preview(caller, SURVIVOR, LOSER),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.candidate.count).toHaveBeenCalledWith({
      where: {
        AND: [{ id: { in: [SURVIVOR, LOSER] } }, candidateScope(caller)],
      },
    });
  });

  it('reports counts, vendor adoption, adopted custom fields and the blockers without writing', async () => {
    const { svc, tx } = build();
    vi.mocked(planMerge).mockResolvedValue(
      plan({
        vendor: {
          vendorId: 'v1',
          vendorConsentAt: null,
          vendorRemark: null,
          submittedByVendorUserId: null,
        },
        customFields: { f1: 'a', f2: 'b' },
        blockers: ['Both have a live submission for the same job.'],
      }) as never,
    );
    const out = await svc.preview(caller, SURVIVOR, LOSER);
    expect(out.counts).toMatchObject({ submissions: 1, notes: 2, tasks: 0 });
    expect(out.adoptsVendor).toBe(true);
    expect(out.adoptsCustomFields).toBe(2);
    expect(out.blockers).toEqual([
      'Both have a live submission for the same job.',
    ]);
    expect(tx.candidateMerge.create).not.toHaveBeenCalled();
  });

  it('says no vendor is adopted when the plan has none', async () => {
    const { svc } = build();
    vi.mocked(planMerge).mockResolvedValue(plan() as never);
    const out = await svc.preview(caller, SURVIVOR, LOSER);
    expect(out.adoptsVendor).toBe(false);
    expect(out.adoptsCustomFields).toBe(0);
  });
});

describe('CandidateMergeService.merge', () => {
  const dto = { loserId: LOSER, reason: 'Same person' };

  it('refuses merging a record into itself with 400 before any lock', async () => {
    const { svc, prisma } = build();
    await expect(
      svc.merge(caller, SURVIVOR, { ...dto, loserId: SURVIVOR }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('answers 404 when scope fails under the lock', async () => {
    const { svc, tx } = build();
    tx.candidate.count.mockResolvedValue(0);
    await expect(svc.merge(caller, SURVIVOR, dto)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
  });

  it('answers 409 with the first blocker and writes nothing', async () => {
    const { svc, tx } = build();
    vi.mocked(planMerge).mockResolvedValue(
      plan({ blockers: ['first blocker', 'second blocker'] }) as never,
    );
    await expect(svc.merge(caller, SURVIVOR, dto)).rejects.toThrow(
      'first blocker',
    );
    expect(tx.submission.updateMany).not.toHaveBeenCalled();
    expect(tx.candidate.updateMany).not.toHaveBeenCalled();
  });

  it('moves only the planned ids, archives the duplicate, records the merge and a note on the survivor', async () => {
    const { svc, tx } = build();
    countMoves(tx);
    vi.mocked(planMerge).mockResolvedValue(plan() as never);
    const out = await svc.merge(caller, SURVIVOR, dto);
    expect(tx.submission.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['s1'] } },
      data: { candidateId: SURVIVOR },
    });
    expect(tx.candidateNote.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['n1', 'n2'] } },
      data: { candidateId: SURVIVOR },
    });
    expect(tx.candidate.updateMany).toHaveBeenCalledWith({
      where: { id: LOSER, archivedAt: null },
      data: { archivedAt: expect.any(Date) },
    });
    // nothing to adopt, so the survivor row is not rewritten
    expect(tx.candidate.update).not.toHaveBeenCalled();
    const created = tx.candidateMerge.create.mock.calls[0]![0] as {
      data: Record<string, unknown> & {
        moved: { undo: { survivorBefore: unknown; settledAt: string } };
      };
    };
    expect(created.data).toMatchObject({
      survivorId: SURVIVOR,
      loserId: LOSER,
      mergedById: 'mgr1',
      reason: 'Same person',
      adoptedVendorId: null,
    });
    expect(created.data.moved.undo.survivorBefore).toBeNull();
    expect(typeof created.data.moved.undo.settledAt).toBe('string');
    expect(tx.candidateNote.create).toHaveBeenCalledWith({
      data: {
        candidateId: SURVIVOR,
        authorId: 'mgr1',
        body: 'Merged CAND-0002 (Deepa K) into this record. Same person',
      },
    });
    expect(out.undoneAt).toBeNull();
    expect(out.counts.submissions).toBe(1);
    expect(out.adoptedVendor).toBe(true);
    expect(out.adoptedCustomFields).toBe(1);
    expect(out.createdAt).toBe('2026-05-01T10:00:00.000Z');
  });

  it('adopts the duplicate vendor and custom values, keeping the survivor own custom values, and records what to give back', async () => {
    const { svc, tx } = build();
    countMoves(tx);
    vi.mocked(planMerge).mockResolvedValue(
      plan({
        vendor: {
          vendorId: 'v1',
          vendorConsentAt: new Date('2026-02-01T00:00:00Z'),
          vendorRemark: 'dup remark',
          submittedByVendorUserId: 'vu1',
        },
        customFields: { b: 2 },
      }) as never,
    );
    await svc.merge(caller, SURVIVOR, dto);
    expect(tx.candidate.update).toHaveBeenCalledWith({
      where: { id: SURVIVOR },
      data: {
        vendorId: 'v1',
        vendorConsentAt: new Date('2026-02-01T00:00:00Z'),
        vendorRemark: 'dup remark',
        submittedByVendorUserId: 'vu1',
        customFields: { a: 1, b: 2 },
      },
    });
    const created = tx.candidateMerge.create.mock.calls[0]![0] as {
      data: {
        adoptedVendorId: string;
        moved: {
          customFields: unknown;
          undo: { survivorBefore: unknown };
        };
      };
    };
    expect(created.data.adoptedVendorId).toBe('v1');
    expect(created.data.moved.customFields).toEqual({ b: 2 });
    expect(created.data.moved.undo.survivorBefore).toEqual({
      vendorConsentAt: '2026-01-01T00:00:00.000Z',
      vendorRemark: 'r',
      submittedByVendorUserId: null,
    });
  });

  it('records a null consent day when the survivor had none before adopting a vendor', async () => {
    const { svc, tx } = build();
    countMoves(tx);
    tx.candidate.findUniqueOrThrow.mockResolvedValue({
      customFields: null,
      vendorConsentAt: null,
      vendorRemark: null,
      submittedByVendorUserId: null,
    });
    vi.mocked(planMerge).mockResolvedValue(
      plan({
        vendor: {
          vendorId: 'v1',
          vendorConsentAt: null,
          vendorRemark: null,
          submittedByVendorUserId: null,
        },
      }) as never,
    );
    await svc.merge(caller, SURVIVOR, dto);
    const created = tx.candidateMerge.create.mock.calls[0]![0] as {
      data: { moved: { undo: { survivorBefore: { vendorConsentAt: null } } } };
    };
    expect(created.data.moved.undo.survivorBefore.vendorConsentAt).toBeNull();
  });

  it('adopts only custom values when the duplicate has no vendor to take', async () => {
    const { svc, tx } = build();
    countMoves(tx);
    vi.mocked(planMerge).mockResolvedValue(
      plan({ customFields: { b: 2 } }) as never,
    );
    await svc.merge(caller, SURVIVOR, dto);
    expect(tx.candidate.update).toHaveBeenCalledWith({
      where: { id: SURVIVOR },
      data: { customFields: { a: 1, b: 2 } },
    });
  });

  it('answers 409 "try again" when a moved row count differs from the plan', async () => {
    const { svc, tx } = build();
    countMoves(tx);
    tx.candidateNote.updateMany.mockResolvedValue({ count: 1 });
    vi.mocked(planMerge).mockResolvedValue(plan() as never);
    await expect(svc.merge(caller, SURVIVOR, dto)).rejects.toThrow(
      'changed while merging',
    );
    expect(tx.candidateMerge.create).not.toHaveBeenCalled();
  });

  it('answers 409 when the duplicate was archived by someone else meanwhile', async () => {
    const { svc, tx } = build();
    countMoves(tx);
    tx.candidate.updateMany.mockResolvedValue({ count: 0 });
    vi.mocked(planMerge).mockResolvedValue(plan() as never);
    await expect(svc.merge(caller, SURVIVOR, dto)).rejects.toThrow(
      'changed while merging',
    );
  });

  it('turns a unique violation on the duplicate into the same 409', async () => {
    const { svc, tx } = build();
    countMoves(tx);
    vi.mocked(planMerge).mockResolvedValue(plan() as never);
    tx.candidateMerge.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'x',
      }),
    );
    await expect(svc.merge(caller, SURVIVOR, dto)).rejects.toThrow(
      'changed while merging',
    );
  });

  it('rethrows any other error', async () => {
    const { svc, tx } = build();
    countMoves(tx);
    vi.mocked(planMerge).mockResolvedValue(plan() as never);
    tx.candidateNote.create.mockRejectedValue(new Error('boom'));
    await expect(svc.merge(caller, SURVIVOR, dto)).rejects.toThrow('boom');
  });
});

describe('CandidateMergeService.undo', () => {
  const dto = { reason: 'Not the same person' };
  const undoRecord = (survivorBefore: unknown = null) => ({
    settledAt: SETTLED.toISOString(),
    survivorBefore,
  });
  const merge = (moved: object, adoptedVendorId: string | null = null) => ({
    moved,
    adoptedVendorId,
    undoneAt: null as Date | null,
  });
  const rec = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    code: id === SURVIVOR ? 1 : 2,
    name: id === SURVIVOR ? 'Deepa' : 'Deepa K',
    archivedAt: id === LOSER ? before : null,
    erasedAt: null,
    updatedAt: before,
    ...over,
  });

  function ready(
    mergeOver: ReturnType<typeof merge> = merge({
      ...emptyMoved,
      submissions: ['s1'],
      undo: undoRecord(),
    }),
    records = [rec(SURVIVOR), rec(LOSER)],
  ) {
    const b = build();
    b.tx.candidateMerge.findFirst.mockResolvedValue({
      survivorId: SURVIVOR,
      loserId: LOSER,
    });
    b.tx.candidateMerge.findUniqueOrThrow
      .mockResolvedValueOnce(mergeOver)
      .mockResolvedValue({ ...mergeRow, undoneAt: after });
    b.tx.candidate.findMany.mockResolvedValue(records);
    vi.mocked(movedRowChange).mockResolvedValue(null);
    vi.mocked(repointMovedRows).mockResolvedValue(true);
    return b;
  }

  it('answers 404 for a merge that does not involve this candidate', async () => {
    const { svc, tx } = build();
    tx.candidateMerge.findFirst.mockResolvedValue(null);
    await expect(svc.undo(caller, SURVIVOR, 'm1', dto)).rejects.toThrow(
      NO_MERGE,
    );
    expect(tx.candidateMerge.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'm1',
        OR: [{ survivorId: SURVIVOR }, { loserId: SURVIVOR }],
      },
      select: { survivorId: true, loserId: true },
    });
  });

  it('answers 404 when a record is out of scope', async () => {
    const { svc, tx } = ready();
    tx.candidate.count.mockResolvedValue(1);
    await expect(
      svc.undo(caller, SURVIVOR, 'm1', dto),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses a merge already undone with 409', async () => {
    const { svc, tx } = ready();
    tx.candidateMerge.findUniqueOrThrow.mockReset();
    tx.candidateMerge.findUniqueOrThrow.mockResolvedValue({
      ...merge(emptyMoved),
      undoneAt: after,
    });
    await expect(svc.undo(caller, SURVIVOR, 'm1', dto)).rejects.toThrow(
      ALREADY_UNDONE,
    );
  });

  it('answers 404 when one of the two records is gone', async () => {
    const { svc } = ready(undefined, [rec(SURVIVOR)]);
    await expect(
      svc.undo(caller, SURVIVOR, 'm1', dto),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses to restore a record whose data was erased', async () => {
    const { svc } = ready(undefined, [
      rec(SURVIVOR),
      rec(LOSER, { erasedAt: before }),
    ]);
    await expect(svc.undo(caller, SURVIVOR, 'm1', dto)).rejects.toThrow(
      'erased cannot be restored',
    );
  });

  it('refuses a merge with no undo record (made before undo existed)', async () => {
    const { svc } = ready(merge({ ...emptyMoved }));
    await expect(svc.undo(caller, SURVIVOR, 'm1', dto)).rejects.toThrow(
      MERGE_NOT_UNDOABLE,
    );
  });

  it('refuses when a vendor was adopted but what the survivor had before was not kept', async () => {
    const { svc } = ready(
      merge({ ...emptyMoved, undo: undoRecord(null) }, 'v1'),
    );
    await expect(svc.undo(caller, SURVIVOR, 'm1', dto)).rejects.toThrow(
      MERGE_NOT_UNDOABLE,
    );
  });

  it.each([
    ['the survivor', [rec(SURVIVOR, { updatedAt: after }), rec(LOSER)], 'CAND-0001'],
    ['the duplicate', [rec(SURVIVOR), rec(LOSER, { updatedAt: after })], 'CAND-0002'],
  ])('refuses when %s was changed after the merge, naming it', async (_n, records, code) => {
    const { svc } = ready(undefined, records);
    await expect(svc.undo(caller, SURVIVOR, 'm1', dto)).rejects.toThrow(
      `${code} was changed after the merge`,
    );
  });

  it('refuses when the duplicate is no longer archived', async () => {
    const { svc } = ready(undefined, [
      rec(SURVIVOR),
      rec(LOSER, { archivedAt: null }),
    ]);
    await expect(svc.undo(caller, SURVIVOR, 'm1', dto)).rejects.toThrow(
      'no longer archived',
    );
  });

  it('refuses with the sentence of the first moved row that changed', async () => {
    const { svc } = ready();
    vi.mocked(movedRowChange).mockResolvedValue('A submission was edited.');
    await expect(svc.undo(caller, SURVIVOR, 'm1', dto)).rejects.toThrow(
      'A submission was edited.',
    );
    expect(movedRowChange).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ submissions: ['s1'] }),
      SURVIVOR,
      SETTLED,
    );
  });

  it('answers 409 "try again" when the re-point did not match every row', async () => {
    const { svc } = ready();
    vi.mocked(repointMovedRows).mockResolvedValue(false);
    await expect(svc.undo(caller, SURVIVOR, 'm1', dto)).rejects.toThrow(
      'changed while undoing',
    );
  });

  it('restores the duplicate, marks the merge undone and leaves a note, touching nothing adopted when nothing was', async () => {
    const { svc, tx } = ready();
    const out = await svc.undo(caller, LOSER, 'm1', dto);
    expect(repointMovedRows).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ submissions: ['s1'] }),
      SURVIVOR,
      LOSER,
      SETTLED,
    );
    expect(tx.candidate.update).not.toHaveBeenCalled();
    expect(tx.candidate.updateMany).toHaveBeenCalledWith({
      where: { id: LOSER, archivedAt: { not: null } },
      data: { archivedAt: null },
    });
    expect(tx.candidateMerge.updateMany).toHaveBeenCalledWith({
      where: { id: 'm1', undoneAt: null },
      data: {
        undoneAt: expect.any(Date),
        undoneById: 'mgr1',
        undoneReason: 'Not the same person',
      },
    });
    expect(tx.candidateNote.create).toHaveBeenCalledWith({
      data: {
        candidateId: SURVIVOR,
        authorId: 'mgr1',
        body: 'Undid the merge of CAND-0002 (Deepa K) into this record. Not the same person',
      },
    });
    expect(out.undoneAt).toBe(after.toISOString());
  });

  it('gives back the adopted vendor columns and removes only the adopted custom keys', async () => {
    const { svc, tx } = ready(
      merge(
        {
          ...emptyMoved,
          customFields: { b: 2 },
          undo: undoRecord({
            vendorConsentAt: '2026-01-01T00:00:00.000Z',
            vendorRemark: 'r',
            submittedByVendorUserId: null,
          }),
        },
        'v1',
      ),
    );
    tx.candidate.findUniqueOrThrow.mockResolvedValue({
      customFields: { a: 1, b: 2 },
    });
    await svc.undo(caller, SURVIVOR, 'm1', dto);
    expect(tx.candidate.update).toHaveBeenCalledWith({
      where: { id: SURVIVOR },
      data: {
        vendorId: null,
        vendorConsentAt: new Date('2026-01-01T00:00:00.000Z'),
        vendorRemark: 'r',
        submittedByVendorUserId: null,
        customFields: { a: 1 },
      },
    });
  });

  it('gives back only the vendor when no custom values were adopted', async () => {
    const { svc, tx } = ready(
      merge(
        {
          ...emptyMoved,
          undo: undoRecord({
            vendorConsentAt: null,
            vendorRemark: null,
            submittedByVendorUserId: null,
          }),
        },
        'v1',
      ),
    );
    tx.candidate.findUniqueOrThrow.mockResolvedValue({ customFields: null });
    await svc.undo(caller, SURVIVOR, 'm1', dto);
    const data = (
      tx.candidate.update.mock.calls[0]![0] as { data: object }
    ).data;
    expect(data).not.toHaveProperty('customFields');
    expect(data).toMatchObject({ vendorId: null });
  });

  it('removes only custom keys when no vendor was adopted', async () => {
    const { svc, tx } = ready(
      merge({ ...emptyMoved, customFields: { b: 2 }, undo: undoRecord() }),
    );
    tx.candidate.findUniqueOrThrow.mockResolvedValue({
      customFields: { b: 2 },
    });
    await svc.undo(caller, SURVIVOR, 'm1', dto);
    expect(tx.candidate.update).toHaveBeenCalledWith({
      where: { id: SURVIVOR },
      data: { customFields: {} },
    });
  });

  it('answers 409 when the duplicate was un-archived by someone else meanwhile', async () => {
    const { svc, tx } = ready();
    tx.candidate.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.undo(caller, SURVIVOR, 'm1', dto)).rejects.toThrow(
      'changed while undoing',
    );
  });

  it('answers 409 when a concurrent undo marked the merge first', async () => {
    const { svc, tx } = ready();
    tx.candidateMerge.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.undo(caller, SURVIVOR, 'm1', dto)).rejects.toThrow(
      ALREADY_UNDONE,
    );
  });

  it('explains a unique clash while restoring', async () => {
    const { svc } = ready();
    vi.mocked(repointMovedRows).mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'x',
      }),
    );
    await expect(svc.undo(caller, SURVIVOR, 'm1', dto)).rejects.toThrow(
      UNDO_CLASH,
    );
  });

  it('rethrows any other error', async () => {
    const { svc } = ready();
    vi.mocked(repointMovedRows).mockRejectedValue(new Error('boom'));
    await expect(svc.undo(caller, SURVIVOR, 'm1', dto)).rejects.toThrow('boom');
  });
});

describe('CandidateMergeService.list', () => {
  it('answers 404 when the candidate is outside the scope', async () => {
    const { svc, prisma } = build();
    prisma.candidate.findFirst.mockResolvedValue(null);
    await expect(
      svc.list(caller, SURVIVOR, { page: 1, pageSize: 10 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.candidate.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: SURVIVOR }, candidateScope(caller)] },
      select: { id: true },
    });
  });

  it('lists merges where the record is survivor or duplicate, newest first, with an ISO undo day', async () => {
    const { svc, prisma } = build();
    prisma.candidate.findFirst.mockResolvedValue({ id: SURVIVOR });
    prisma.candidateMerge.findMany.mockResolvedValue([
      { ...mergeRow, undoneAt: after },
    ]);
    prisma.candidateMerge.count.mockResolvedValue(1);
    const page = await svc.list(caller, LOSER, { page: 2, pageSize: 10 });
    expect(prisma.candidateMerge.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { OR: [{ survivorId: LOSER }, { loserId: LOSER }] },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 10,
        take: 10,
      }),
    );
    expect(page).toMatchObject({ total: 1, page: 2, pageSize: 10 });
    expect(page.items[0]?.undoneAt).toBe(after.toISOString());
  });
});
