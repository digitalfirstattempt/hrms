import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { candidateScope, candidateWriteScope } from '../common/data-scope.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { planMerge, type MergePlan } from './candidate-merge.js';
import { movedRowChange, repointMovedRows } from './candidate-merge-undo.js';
import {
  ALREADY_UNDONE,
  CandidateMergeService,
  MERGE_NOT_UNDOABLE,
  NO_MERGE,
  SAME_CANDIDATE,
  UNDO_CLASH,
} from './candidate-merge.service.js';
import { NO_CANDIDATE } from './candidate-visible.js';

vi.mock('./candidate-merge.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./candidate-merge.js')>()),
  planMerge: vi.fn(),
}));
vi.mock('./candidate-merge-undo.js', () => ({
  movedRowChange: vi.fn(),
  repointMovedRows: vi.fn(),
}));
vi.mock('../custom-fields/custom-fields.service.js', () => ({
  hiddenFieldIds: vi.fn().mockResolvedValue(new Set(['hidden-1'])),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const OWNER = {
  id: 'boss',
  role: 'BOSS' as const,
  reportsToId: null,
  agencyId: AGENCY,
};
const MANAGER = {
  id: 'mgr',
  role: 'MANAGER' as const,
  reportsToId: 'boss',
  agencyId: AGENCY,
};

const EMPTY_MOVED = {
  submissions: [] as string[],
  notes: [] as string[],
  contacts: [] as string[],
  consentEvents: [] as string[],
  privacyRequests: [] as string[],
  tasks: [] as string[],
  vendorTickets: [] as string[],
  leads: [] as string[],
  jobApplications: [] as string[],
};

const plan = (over: Partial<MergePlan> = {}): MergePlan => ({
  survivor: { id: 'S', code: 7, name: 'Deepa' },
  loser: { id: 'L', code: 12, name: 'Deepa K' },
  moved: { ...EMPTY_MOVED },
  vendor: null,
  customFields: {},
  blockers: [],
  ...over,
});

const MERGED_AT = '2026-12-01T10:00:00.000Z';
const mergeRow = (over: Record<string, unknown> = {}) => ({
  id: 'm1',
  reason: 'Same person',
  moved: { ...EMPTY_MOVED, submissions: ['s1'] },
  adoptedVendorId: null,
  createdAt: new Date(MERGED_AT),
  undoneAt: null,
  undoneReason: null,
  survivor: { id: 'S', code: 7, name: 'Deepa' },
  loser: { id: 'L', code: 12, name: 'Deepa K' },
  mergedBy: { id: 'boss', name: 'Deepa' },
  undoneBy: null,
  ...over,
});

/** The tables `$queryRaw` locked, in call order, each with the ids it was given. */
const locks = (queryRaw: ReturnType<typeof vi.fn>) =>
  queryRaw.mock.calls.map(([sql, ...values]) => {
    const text = (sql as TemplateStringsArray).join('?');
    expect(text).toMatch(/ORDER BY "id" FOR UPDATE\s*$/);
    return [/FROM "(\w+)"/.exec(text)?.[1], ...(values as string[])];
  });
const LOCK_ORDER = [
  ['job_applications', 'S', 'L'],
  ['submissions', 'S', 'L'],
  ['candidates', 'S', 'L'],
];

const ok = (count = 1) => vi.fn().mockResolvedValue({ count });

function fakeTx() {
  return {
    $queryRaw: vi.fn().mockResolvedValue([]),
    candidate: {
      count: vi.fn().mockResolvedValue(2),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        customFields: { a: 'keep' },
        vendorConsentAt: new Date('2026-10-01T00:00:00.000Z'),
        vendorRemark: 'Old remark',
        submittedByVendorUserId: 'vu-0',
      }),
      findMany: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
      updateMany: ok(),
    },
    submission: { updateMany: ok(0) },
    candidateNote: { updateMany: ok(0), create: vi.fn().mockResolvedValue({}) },
    candidateContact: { updateMany: ok(0) },
    candidateConsentEvent: { updateMany: ok(0) },
    candidatePrivacyRequest: { updateMany: ok(0) },
    task: { updateMany: ok(0) },
    vendorTicket: { updateMany: ok(0) },
    lead: { updateMany: ok(0) },
    jobApplication: { updateMany: ok(0) },
    candidateMerge: {
      findFirst: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
      updateMany: ok(),
    },
  };
}

describe('CandidateMergeService', () => {
  let tx: ReturnType<typeof fakeTx>;
  let prisma: {
    $transaction: ReturnType<typeof vi.fn>;
    candidate: { findFirst: ReturnType<typeof vi.fn> };
    candidateMerge: {
      findMany: ReturnType<typeof vi.fn>;
      count: ReturnType<typeof vi.fn>;
    };
  };
  let service: CandidateMergeService;

  beforeEach(() => {
    vi.mocked(planMerge).mockReset();
    vi.mocked(movedRowChange).mockReset().mockResolvedValue(null);
    vi.mocked(repointMovedRows).mockReset().mockResolvedValue(true);
    tx = fakeTx();
    prisma = {
      $transaction: vi.fn((arg: unknown) =>
        Array.isArray(arg)
          ? Promise.all(arg)
          : (arg as (t: unknown) => unknown)(tx),
      ),
      candidate: { findFirst: vi.fn().mockResolvedValue({ id: 'S' }) },
      candidateMerge: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
    };
    service = new CandidateMergeService(prisma as unknown as PrismaService);
  });

  describe('preview', () => {
    it('refuses the same record twice before any database read', async () => {
      await expect(service.preview(OWNER, 'S', 'S')).rejects.toThrow(
        new BadRequestException(SAME_CANDIDATE),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('is a 404 unless both records are in the write scope, checked with the write scope in the where', async () => {
      tx.candidate.count.mockResolvedValue(1);
      await expect(service.preview(MANAGER, 'S', 'L')).rejects.toThrow(
        new NotFoundException(NO_CANDIDATE),
      );
      expect(tx.candidate.count).toHaveBeenCalledWith({
        where: {
          AND: [{ id: { in: ['S', 'L'] } }, candidateWriteScope(MANAGER)],
        },
      });
      expect(planMerge).not.toHaveBeenCalled();
    });

    it('returns counts, adoption flags and blockers from the plan and writes nothing', async () => {
      vi.mocked(planMerge).mockResolvedValue(
        plan({
          moved: { ...EMPTY_MOVED, submissions: ['s1', 's2'], notes: ['n1'] },
          vendor: {
            vendorId: 'v1',
            vendorConsentAt: null,
            vendorRemark: null,
            submittedByVendorUserId: null,
          },
          customFields: { a: 1, b: 2 },
          blockers: ['An open privacy request blocks this.'],
        }),
      );
      const res = await service.preview(MANAGER, 'S', 'L');
      expect(res).toEqual({
        survivor: { id: 'S', code: 7, name: 'Deepa' },
        loser: { id: 'L', code: 12, name: 'Deepa K' },
        counts: expect.objectContaining({ submissions: 2, notes: 1, tasks: 0 }),
        adoptsVendor: true,
        adoptsCustomFields: 2,
        blockers: ['An open privacy request blocks this.'],
      });
      expect(planMerge).toHaveBeenCalledWith(
        tx,
        'S',
        'L',
        new Set(['hidden-1']),
      );
      expect(prisma.$transaction).toHaveBeenCalledWith(
        expect.any(Function),
        READ_TRANSACTION,
      );
      expect(tx.candidate.update).not.toHaveBeenCalled();
      expect(tx.candidateMerge.create).not.toHaveBeenCalled();
    });

    it('adoptsVendor is false and adoptsCustomFields is 0 when the plan adopts nothing', async () => {
      vi.mocked(planMerge).mockResolvedValue(plan());
      const res = await service.preview(OWNER, 'S', 'L');
      expect(res.adoptsVendor).toBe(false);
      expect(res.adoptsCustomFields).toBe(0);
      expect(res.blockers).toEqual([]);
    });
  });

  describe('merge', () => {
    const dto = { loserId: 'L', reason: 'Same person' };

    beforeEach(() => {
      vi.mocked(planMerge).mockResolvedValue(plan());
      tx.candidateMerge.create.mockResolvedValue(mergeRow());
    });

    it('refuses the same record twice before any database read', async () => {
      await expect(
        service.merge(OWNER, 'S', { ...dto, loserId: 'S' }),
      ).rejects.toThrow(new BadRequestException(SAME_CANDIDATE));
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('locks the applications, the submissions, then both records, then checks the write scope: out of scope is a 404 and nothing is written (T-2542a, T-2542aa)', async () => {
      tx.candidate.count.mockResolvedValue(1);
      await expect(service.merge(MANAGER, 'S', dto)).rejects.toThrow(
        new NotFoundException(NO_CANDIDATE),
      );
      expect(locks(tx.$queryRaw)).toEqual(LOCK_ORDER);
      expect(tx.$queryRaw.mock.invocationCallOrder[2]).toBeLessThan(
        tx.candidate.count.mock.invocationCallOrder[0] ?? 0,
      );
      expect(tx.candidate.count).toHaveBeenCalledWith({
        where: {
          AND: [{ id: { in: ['S', 'L'] } }, candidateWriteScope(MANAGER)],
        },
      });
      expect(tx.submission.updateMany).not.toHaveBeenCalled();
      expect(tx.candidateMerge.create).not.toHaveBeenCalled();
    });

    it('is a 409 with the first blocker only, writing nothing', async () => {
      vi.mocked(planMerge).mockResolvedValue(
        plan({ blockers: ['First blocker.', 'Second blocker.'] }),
      );
      await expect(service.merge(OWNER, 'S', dto)).rejects.toThrow(
        new ConflictException('First blocker.'),
      );
      expect(tx.submission.updateMany).not.toHaveBeenCalled();
      expect(tx.candidate.updateMany).not.toHaveBeenCalled();
      expect(tx.candidateMerge.create).not.toHaveBeenCalled();
    });

    it('is a 409 try-again, writing nothing, when an application to move was not locked before the records (T-2542a)', async () => {
      tx.$queryRaw.mockResolvedValueOnce([{ id: 'ja1' }]);
      vi.mocked(planMerge).mockResolvedValue(
        plan({ moved: { ...EMPTY_MOVED, jobApplications: ['ja1', 'ja2'] } }),
      );
      await expect(service.merge(OWNER, 'S', dto)).rejects.toThrow(
        new ConflictException('The records changed while merging. Try again.'),
      );
      expect(tx.jobApplication.updateMany).not.toHaveBeenCalled();
      expect(tx.candidate.updateMany).not.toHaveBeenCalled();
      expect(tx.candidateMerge.create).not.toHaveBeenCalled();
    });

    it('is a 409 try-again, writing nothing, when a submission to move was not locked before the records (T-2542aa)', async () => {
      tx.$queryRaw
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 's1' }]);
      vi.mocked(planMerge).mockResolvedValue(
        plan({ moved: { ...EMPTY_MOVED, submissions: ['s1', 's2'] } }),
      );
      await expect(service.merge(OWNER, 'S', dto)).rejects.toThrow(
        new ConflictException('The records changed while merging. Try again.'),
      );
      expect(tx.submission.updateMany).not.toHaveBeenCalled();
      expect(tx.candidate.updateMany).not.toHaveBeenCalled();
      expect(tx.candidateMerge.create).not.toHaveBeenCalled();
    });

    it('re-points every kind of moved row to the survivor by its ids', async () => {
      const moved = {
        submissions: ['s1'],
        notes: ['n1', 'n2'],
        contacts: ['c1'],
        consentEvents: ['ce1'],
        privacyRequests: ['pr1'],
        tasks: ['t1'],
        vendorTickets: ['vt1'],
        leads: ['l1'],
        jobApplications: ['ja1'],
      };
      vi.mocked(planMerge).mockResolvedValue(plan({ moved }));
      tx.$queryRaw
        .mockResolvedValueOnce([{ id: 'ja0' }, { id: 'ja1' }])
        .mockResolvedValueOnce([{ id: 's0' }, { id: 's1' }]);
      tx.submission.updateMany = ok(1);
      tx.candidateNote.updateMany = ok(2);
      tx.candidateContact.updateMany = ok(1);
      tx.candidateConsentEvent.updateMany = ok(1);
      tx.candidatePrivacyRequest.updateMany = ok(1);
      tx.task.updateMany = ok(1);
      tx.vendorTicket.updateMany = ok(1);
      tx.lead.updateMany = ok(1);
      tx.jobApplication.updateMany = ok(1);
      const res = await service.merge(OWNER, 'S', dto);
      const data = { candidateId: 'S' };
      expect(tx.submission.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['s1'] } },
        data,
      });
      expect(tx.candidateNote.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['n1', 'n2'] } },
        data,
      });
      expect(tx.candidateContact.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['c1'] } },
        data,
      });
      expect(tx.candidateConsentEvent.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['ce1'] } },
        data,
      });
      expect(tx.candidatePrivacyRequest.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['pr1'] } },
        data,
      });
      expect(tx.task.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['t1'] } },
        data,
      });
      expect(tx.vendorTicket.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['vt1'] } },
        data,
      });
      expect(tx.lead.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['l1'] } },
        data,
      });
      expect(tx.jobApplication.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['ja1'] } },
        data,
      });
      expect(res).toMatchObject({
        id: 'm1',
        undoneAt: null,
        adoptedVendor: false,
        adoptedCustomFields: 0,
        createdAt: MERGED_AT,
        counts: expect.objectContaining({ submissions: 1 }),
      });
    });

    it('is a 409 when any re-point matches fewer rows than planned, before the survivor or the duplicate is touched', async () => {
      vi.mocked(planMerge).mockResolvedValue(
        plan({ moved: { ...EMPTY_MOVED, submissions: ['s1'] } }),
      );
      tx.submission.updateMany = ok(0);
      await expect(service.merge(OWNER, 'S', dto)).rejects.toThrow(
        new ConflictException('The records changed while merging. Try again.'),
      );
      expect(tx.candidate.update).not.toHaveBeenCalled();
      expect(tx.candidate.updateMany).not.toHaveBeenCalled();
      expect(tx.candidateMerge.create).not.toHaveBeenCalled();
    });

    it('does not update the survivor when no vendor or custom value is adopted, and the undo record has no survivorBefore', async () => {
      await service.merge(OWNER, 'S', dto);
      expect(tx.candidate.update).not.toHaveBeenCalled();
      const created = tx.candidateMerge.create.mock.calls[0]?.[0].data;
      expect(created.moved.undo.survivorBefore).toBeNull();
      expect(created.adoptedVendorId).toBeNull();
    });

    it('adopts the duplicates vendor: the survivor takes the vendor columns and the undo record keeps its old ones', async () => {
      const vendor = {
        vendorId: 'v1',
        vendorConsentAt: new Date('2026-11-01T00:00:00.000Z'),
        vendorRemark: 'New remark',
        submittedByVendorUserId: 'vu-1',
      };
      vi.mocked(planMerge).mockResolvedValue(plan({ vendor }));
      tx.candidateMerge.create.mockResolvedValue(
        mergeRow({ adoptedVendorId: 'v1' }),
      );
      const res = await service.merge(OWNER, 'S', dto);
      expect(tx.candidate.update).toHaveBeenCalledWith({
        where: { id: 'S' },
        data: vendor,
      });
      const created = tx.candidateMerge.create.mock.calls[0]?.[0].data;
      expect(created.adoptedVendorId).toBe('v1');
      expect(created.moved.undo.survivorBefore).toEqual({
        vendorConsentAt: '2026-10-01T00:00:00.000Z',
        vendorRemark: 'Old remark',
        submittedByVendorUserId: 'vu-0',
      });
      expect(res.adoptedVendor).toBe(true);
    });

    it('a survivor with no consent date before the merge has a null vendorConsentAt in the undo record', async () => {
      tx.candidate.findUniqueOrThrow.mockResolvedValue({
        customFields: {},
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
        }),
      );
      await service.merge(OWNER, 'S', dto);
      expect(
        tx.candidateMerge.create.mock.calls[0]?.[0].data.moved.undo
          .survivorBefore,
      ).toEqual({
        vendorConsentAt: null,
        vendorRemark: null,
        submittedByVendorUserId: null,
      });
    });

    it('adopted custom values are merged over the survivors own values, with no vendor columns written', async () => {
      vi.mocked(planMerge).mockResolvedValue(
        plan({ customFields: { b: 'new' } }),
      );
      await service.merge(OWNER, 'S', dto);
      expect(tx.candidate.update).toHaveBeenCalledWith({
        where: { id: 'S' },
        data: { customFields: { a: 'keep', b: 'new' } },
      });
      // Only the custom values were adopted: the undo record holds no vendor columns.
      expect(
        tx.candidateMerge.create.mock.calls[0]?.[0].data.moved,
      ).toMatchObject({ customFields: { b: 'new' } });
      expect(
        tx.candidateMerge.create.mock.calls[0]?.[0].data.moved.undo
          .survivorBefore,
      ).toBeNull();
    });

    it('archives only a duplicate that is not archived yet; an archived one is a 409 and no merge row is written', async () => {
      await service.merge(OWNER, 'S', dto);
      const call = tx.candidate.updateMany.mock.calls[0]?.[0];
      expect(call.where).toEqual({ id: 'L', archivedAt: null });
      expect(call.data.archivedAt).toBeInstanceOf(Date);

      tx = fakeTx();
      tx.candidate.updateMany = ok(0);
      await expect(service.merge(OWNER, 'S', dto)).rejects.toThrow(
        new ConflictException('The records changed while merging. Try again.'),
      );
      expect(tx.candidateMerge.create).not.toHaveBeenCalled();
      expect(tx.candidateNote.create).not.toHaveBeenCalled();
    });

    it('writes the merge row with who, why, the moved ids, the undo record and the vendor, selecting the response fields', async () => {
      tx.$queryRaw.mockResolvedValue([{ id: 's1' }]);
      vi.mocked(planMerge).mockResolvedValue(
        plan({ moved: { ...EMPTY_MOVED, submissions: ['s1'] } }),
      );
      tx.submission.updateMany = ok(1);
      await service.merge(OWNER, 'S', dto);
      const arg = tx.candidateMerge.create.mock.calls[0]?.[0];
      expect(arg.data).toMatchObject({
        survivorId: 'S',
        loserId: 'L',
        mergedById: 'boss',
        reason: 'Same person',
        adoptedVendorId: null,
        moved: expect.objectContaining({
          submissions: ['s1'],
          customFields: {},
          undo: { settledAt: expect.any(String), survivorBefore: null },
        }),
      });
      expect(Number.isNaN(Date.parse(arg.data.moved.undo.settledAt))).toBe(
        false,
      );
      expect(arg.select).toMatchObject({
        id: true,
        survivor: expect.anything(),
        loser: expect.anything(),
      });
    });

    it('writes the survivor note with the padded duplicate code, name and reason, after the merge row', async () => {
      await service.merge(OWNER, 'S', dto);
      expect(tx.candidateNote.create).toHaveBeenCalledWith({
        data: {
          candidateId: 'S',
          authorId: 'boss',
          body: 'Merged CAND-0012 (Deepa K) into this record. Same person',
        },
      });
      expect(tx.candidateMerge.create.mock.invocationCallOrder[0]).toBeLessThan(
        tx.candidateNote.create.mock.invocationCallOrder[0] ?? 0,
      );
    });

    it('maps a unique violation to the try-again 409 and rethrows anything else', async () => {
      prisma.$transaction.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      await expect(service.merge(OWNER, 'S', dto)).rejects.toThrow(
        new ConflictException('The records changed while merging. Try again.'),
      );
      const boom = new Error('db down');
      prisma.$transaction.mockRejectedValueOnce(boom);
      await expect(service.merge(OWNER, 'S', dto)).rejects.toBe(boom);
    });
  });

  describe('undo', () => {
    const dto = { reason: 'Not the same person' };
    const SETTLED = '2026-12-01T10:00:00.000Z';
    const undoRecord = (survivorBefore: object | null = null) => ({
      settledAt: SETTLED,
      survivorBefore,
    });
    const record = (over: Record<string, unknown> = {}) => ({
      id: 'S',
      code: 7,
      name: 'Deepa',
      archivedAt: null,
      erasedAt: null,
      updatedAt: new Date('2026-12-01T09:00:00.000Z'),
      ...over,
    });
    const loser = (over: Record<string, unknown> = {}) =>
      record({
        id: 'L',
        code: 12,
        name: 'Deepa K',
        archivedAt: new Date('2026-12-01T09:59:00.000Z'),
        ...over,
      });

    beforeEach(() => {
      tx.candidateMerge.findFirst.mockResolvedValue({
        survivorId: 'S',
        loserId: 'L',
      });
      tx.candidateMerge.findUniqueOrThrow
        .mockResolvedValueOnce({
          moved: {
            ...EMPTY_MOVED,
            submissions: ['s1'],
            undo: undoRecord(),
          },
          adoptedVendorId: null,
          undoneAt: null,
        })
        .mockResolvedValue(
          mergeRow({
            undoneAt: new Date('2026-12-02T00:00:00.000Z'),
            undoneReason: dto.reason,
          }),
        );
      tx.candidate.findMany.mockResolvedValue([record(), loser()]);
    });

    it('is a 404 when the merge is not linked to this candidate, before any lock', async () => {
      tx.candidateMerge.findFirst.mockResolvedValue(null);
      await expect(service.undo(OWNER, 'X', 'm1', dto)).rejects.toThrow(
        new NotFoundException(NO_MERGE),
      );
      expect(tx.candidateMerge.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'm1',
          OR: [{ survivorId: 'X' }, { loserId: 'X' }],
        },
        select: { survivorId: true, loserId: true },
      });
      expect(tx.$queryRaw).not.toHaveBeenCalled();
    });

    it('locks the applications, the submissions, then both records, then checks the write scope: out of scope is a 404 (T-2542a, T-2542aa)', async () => {
      tx.candidate.count.mockResolvedValue(1);
      await expect(service.undo(MANAGER, 'S', 'm1', dto)).rejects.toThrow(
        new NotFoundException(NO_CANDIDATE),
      );
      expect(locks(tx.$queryRaw)).toEqual(LOCK_ORDER);
      expect(tx.candidate.count).toHaveBeenCalledWith({
        where: {
          AND: [{ id: { in: ['S', 'L'] } }, candidateWriteScope(MANAGER)],
        },
      });
      expect(tx.candidateMerge.updateMany).not.toHaveBeenCalled();
    });

    it('is a 409 for a merge already undone', async () => {
      tx.candidateMerge.findUniqueOrThrow.mockReset().mockResolvedValue({
        moved: {},
        adoptedVendorId: null,
        undoneAt: new Date(),
      });
      await expect(service.undo(OWNER, 'S', 'm1', dto)).rejects.toThrow(
        new ConflictException(ALREADY_UNDONE),
      );
    });

    it('is a 404 when one of the two records no longer exists', async () => {
      tx.candidate.findMany.mockResolvedValue([record()]);
      await expect(service.undo(OWNER, 'S', 'm1', dto)).rejects.toThrow(
        new NotFoundException(NO_CANDIDATE),
      );
    });

    it('is a 409 when either record was erased', async () => {
      const msg = 'A candidate whose data was erased cannot be restored.';
      tx.candidate.findMany.mockResolvedValue([
        record({ erasedAt: new Date() }),
        loser(),
      ]);
      await expect(service.undo(OWNER, 'S', 'm1', dto)).rejects.toThrow(
        new ConflictException(msg),
      );
      tx.candidateMerge.findUniqueOrThrow.mockReset().mockResolvedValue({
        moved: { undo: undoRecord() },
        adoptedVendorId: null,
        undoneAt: null,
      });
      tx.candidate.findMany.mockResolvedValue([
        record(),
        loser({ erasedAt: new Date() }),
      ]);
      await expect(service.undo(OWNER, 'S', 'm1', dto)).rejects.toThrow(
        new ConflictException(msg),
      );
    });

    it('is a 409 for a merge made before undo existed, and for an adopted vendor with no survivorBefore', async () => {
      tx.candidateMerge.findUniqueOrThrow.mockReset().mockResolvedValue({
        moved: { submissions: ['s1'] },
        adoptedVendorId: null,
        undoneAt: null,
      });
      await expect(service.undo(OWNER, 'S', 'm1', dto)).rejects.toThrow(
        new ConflictException(MERGE_NOT_UNDOABLE),
      );
      tx.candidateMerge.findUniqueOrThrow.mockReset().mockResolvedValue({
        moved: { undo: undoRecord(null) },
        adoptedVendorId: 'v1',
        undoneAt: null,
      });
      await expect(service.undo(OWNER, 'S', 'm1', dto)).rejects.toThrow(
        new ConflictException(MERGE_NOT_UNDOABLE),
      );
    });

    it('names the record changed after the merge settled; the settle instant itself is allowed', async () => {
      const later = new Date('2026-12-01T10:00:00.001Z');
      tx.candidate.findMany.mockResolvedValue([
        record({ updatedAt: later }),
        loser(),
      ]);
      await expect(service.undo(OWNER, 'S', 'm1', dto)).rejects.toThrow(
        new ConflictException(
          'CAND-0007 was changed after the merge, so it cannot be undone.',
        ),
      );
      tx.candidateMerge.findUniqueOrThrow.mockReset().mockResolvedValue({
        moved: { undo: undoRecord() },
        adoptedVendorId: null,
        undoneAt: null,
      });
      tx.candidate.findMany.mockResolvedValue([
        record(),
        loser({ updatedAt: later }),
      ]);
      await expect(service.undo(OWNER, 'S', 'm1', dto)).rejects.toThrow(
        new ConflictException(
          'CAND-0012 was changed after the merge, so it cannot be undone.',
        ),
      );
      tx.candidateMerge.findUniqueOrThrow.mockReset().mockResolvedValue({
        moved: { undo: undoRecord() },
        adoptedVendorId: null,
        undoneAt: null,
      });
      const atSettle = new Date(SETTLED);
      tx.candidate.findMany.mockResolvedValue([
        record({ updatedAt: atSettle }),
        loser({ updatedAt: atSettle }),
      ]);
      tx.candidateMerge.findUniqueOrThrow
        .mockReset()
        .mockResolvedValueOnce({
          moved: { undo: undoRecord() },
          adoptedVendorId: null,
          undoneAt: null,
        })
        .mockResolvedValue(mergeRow());
      await expect(service.undo(OWNER, 'S', 'm1', dto)).resolves.toBeDefined();
    });

    it('is a 409 when the duplicate is no longer archived', async () => {
      tx.candidate.findMany.mockResolvedValue([
        record(),
        loser({ archivedAt: null }),
      ]);
      await expect(service.undo(OWNER, 'S', 'm1', dto)).rejects.toThrow(
        new ConflictException(
          'CAND-0012 is no longer archived, so the merge cannot be undone.',
        ),
      );
    });

    it('is a 409 with the change message when a moved row was edited after the merge, re-pointing nothing', async () => {
      vi.mocked(movedRowChange).mockResolvedValue('A submission was edited.');
      await expect(service.undo(OWNER, 'S', 'm1', dto)).rejects.toThrow(
        new ConflictException('A submission was edited.'),
      );
      expect(movedRowChange).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ submissions: ['s1'] }),
        'S',
        new Date(SETTLED),
      );
      expect(repointMovedRows).not.toHaveBeenCalled();
    });

    it('is a 409 try-again when a re-point does not match every moved row, restoring nothing', async () => {
      vi.mocked(repointMovedRows).mockResolvedValue(false);
      await expect(service.undo(OWNER, 'S', 'm1', dto)).rejects.toThrow(
        new ConflictException('The records changed while undoing. Try again.'),
      );
      expect(tx.candidate.updateMany).not.toHaveBeenCalled();
      expect(tx.candidateMerge.updateMany).not.toHaveBeenCalled();
    });

    it('gives the vendor back and removes the adopted custom keys from the survivor', async () => {
      tx.candidateMerge.findUniqueOrThrow.mockReset();
      tx.candidateMerge.findUniqueOrThrow
        .mockResolvedValueOnce({
          moved: {
            ...EMPTY_MOVED,
            customFields: { b: 'new' },
            undo: undoRecord({
              vendorConsentAt: '2026-10-01T00:00:00.000Z',
              vendorRemark: 'Old remark',
              submittedByVendorUserId: 'vu-0',
            }),
          },
          adoptedVendorId: 'v1',
          undoneAt: null,
        })
        .mockResolvedValue(mergeRow());
      tx.candidate.findUniqueOrThrow.mockResolvedValue({
        customFields: { a: 'keep', b: 'new' },
      });
      await service.undo(OWNER, 'S', 'm1', dto);
      expect(tx.candidate.update).toHaveBeenCalledWith({
        where: { id: 'S' },
        data: {
          vendorId: null,
          vendorConsentAt: new Date('2026-10-01T00:00:00.000Z'),
          vendorRemark: 'Old remark',
          submittedByVendorUserId: 'vu-0',
          customFields: { a: 'keep' },
        },
      });
    });

    it('with only custom keys adopted, leaves the vendor columns alone; with nothing adopted it does not touch the survivor', async () => {
      tx.candidateMerge.findUniqueOrThrow.mockReset();
      tx.candidateMerge.findUniqueOrThrow
        .mockResolvedValueOnce({
          moved: { ...EMPTY_MOVED, customFields: { b: 1 }, undo: undoRecord() },
          adoptedVendorId: null,
          undoneAt: null,
        })
        .mockResolvedValue(mergeRow());
      tx.candidate.findUniqueOrThrow.mockResolvedValue({
        customFields: { a: 'keep', b: 1 },
      });
      await service.undo(OWNER, 'S', 'm1', dto);
      expect(tx.candidate.update).toHaveBeenCalledWith({
        where: { id: 'S' },
        data: { customFields: { a: 'keep' } },
      });

      tx = fakeTx();
      tx.candidateMerge.findFirst.mockResolvedValue({
        survivorId: 'S',
        loserId: 'L',
      });
      tx.candidateMerge.findUniqueOrThrow
        .mockResolvedValueOnce({
          moved: { ...EMPTY_MOVED, undo: undoRecord() },
          adoptedVendorId: null,
          undoneAt: null,
        })
        .mockResolvedValue(mergeRow());
      tx.candidate.findMany.mockResolvedValue([record(), loser()]);
      await service.undo(OWNER, 'S', 'm1', dto);
      expect(tx.candidate.update).not.toHaveBeenCalled();
    });

    it('is a 409 try-again when the duplicate cannot be restored (restore only matches an archived row)', async () => {
      tx.candidate.updateMany = ok(0);
      await expect(service.undo(OWNER, 'S', 'm1', dto)).rejects.toThrow(
        new ConflictException('The records changed while undoing. Try again.'),
      );
      expect(tx.candidate.updateMany).toHaveBeenCalledWith({
        where: { id: 'L', archivedAt: { not: null } },
        data: { archivedAt: null },
      });
    });

    it('is a 409 already-undone when the mark matches nothing, and writes no note', async () => {
      tx.candidateMerge.updateMany = ok(0);
      await expect(service.undo(OWNER, 'S', 'm1', dto)).rejects.toThrow(
        new ConflictException(ALREADY_UNDONE),
      );
      expect(tx.candidateNote.create).not.toHaveBeenCalled();
    });

    it('marks the merge undone with who and why, notes the survivor and returns the merge', async () => {
      const res = await service.undo(OWNER, 'L', 'm1', dto);
      expect(tx.candidate.updateMany).toHaveBeenCalledWith({
        where: { id: 'L', archivedAt: { not: null } },
        data: { archivedAt: null },
      });
      const marked = tx.candidateMerge.updateMany.mock.calls[0]?.[0];
      expect(marked.where).toEqual({ id: 'm1', undoneAt: null });
      expect(marked.data).toMatchObject({
        undoneById: 'boss',
        undoneReason: 'Not the same person',
      });
      expect(marked.data.undoneAt).toBeInstanceOf(Date);
      expect(tx.candidateNote.create).toHaveBeenCalledWith({
        data: {
          candidateId: 'S',
          authorId: 'boss',
          body: 'Undid the merge of CAND-0012 (Deepa K) into this record. Not the same person',
        },
      });
      expect(res.undoneAt).toBe('2026-12-02T00:00:00.000Z');
      expect(res.id).toBe('m1');
    });

    it('maps a unique violation to the clash 409 and rethrows anything else', async () => {
      prisma.$transaction.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      await expect(service.undo(OWNER, 'S', 'm1', dto)).rejects.toThrow(
        new ConflictException(UNDO_CLASH),
      );
      const boom = new Error('db down');
      prisma.$transaction.mockRejectedValueOnce(boom);
      await expect(service.undo(OWNER, 'S', 'm1', dto)).rejects.toBe(boom);
    });
  });

  describe('list', () => {
    const query = { page: 2, pageSize: 20 };

    it('is a 404 outside the read scope, reading with the read scope, and runs no merge query', async () => {
      prisma.candidate.findFirst.mockResolvedValue(null);
      await expect(service.list(MANAGER, 'S', query)).rejects.toThrow(
        new NotFoundException(NO_CANDIDATE),
      );
      expect(prisma.candidate.findFirst).toHaveBeenCalledWith({
        where: { AND: [{ id: 'S' }, candidateScope(MANAGER)] },
        select: { id: true },
      });
      expect(prisma.candidateMerge.findMany).not.toHaveBeenCalled();
      expect(prisma.candidateMerge.count).not.toHaveBeenCalled();
    });

    it('lists merges as survivor or duplicate, newest first, paged, with the same where for rows and count', async () => {
      prisma.candidateMerge.findMany.mockResolvedValue([
        mergeRow(),
        mergeRow({
          id: 'm2',
          adoptedVendorId: 'v1',
          undoneAt: new Date('2026-12-02T00:00:00.000Z'),
        }),
      ]);
      prisma.candidateMerge.count.mockResolvedValue(22);
      const res = await service.list(OWNER, 'S', query);
      const where = {
        OR: [{ survivorId: 'S' }, { loserId: 'S' }],
      };
      expect(prisma.candidateMerge.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: 20,
          take: 20,
        }),
      );
      expect(prisma.candidateMerge.count).toHaveBeenCalledWith({ where });
      expect(res.total).toBe(22);
      expect(res.page).toBe(2);
      expect(res.pageSize).toBe(20);
      expect(res.items.map((i) => i.id)).toEqual(['m1', 'm2']);
      expect(res.items[0]).toMatchObject({
        undoneAt: null,
        adoptedVendor: false,
        createdAt: MERGED_AT,
      });
      expect(res.items[1]).toMatchObject({
        undoneAt: '2026-12-02T00:00:00.000Z',
        adoptedVendor: true,
      });
    });

    it('a page past the end is an empty list with the real total', async () => {
      prisma.candidateMerge.count.mockResolvedValue(3);
      const res = await service.list(OWNER, 'S', { page: 9, pageSize: 20 });
      expect(res.items).toEqual([]);
      expect(res.total).toBe(3);
      expect(prisma.candidateMerge.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 160, take: 20 }),
      );
    });
  });
});
