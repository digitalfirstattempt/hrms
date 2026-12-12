import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  RETENTION_CLASSES,
  RETENTION_CLASS_LABEL,
  RETENTION_DEFAULT_DAYS,
  RETENTION_MAX_DAYS,
  RETENTION_MIN_DAYS,
} from '@fa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { RetentionService } from './retention.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const OWNER = { id: 'owner-1', agencyId: AGENCY };

describe('RetentionService', () => {
  let policyFindMany: ReturnType<typeof vi.fn>;
  let policyFindUnique: ReturnType<typeof vi.fn>;
  let policyUpsert: ReturnType<typeof vi.fn>;
  let changeCreate: ReturnType<typeof vi.fn>;
  let runCreate: ReturnType<typeof vi.fn>;
  let executeRaw: ReturnType<typeof vi.fn>;
  let transaction: ReturnType<typeof vi.fn>;
  let agencyFindMany: ReturnType<typeof vi.fn>;
  let runFindFirst: ReturnType<typeof vi.fn>;
  let runFindMany: ReturnType<typeof vi.fn>;
  let runCount: ReturnType<typeof vi.fn>;
  let queryRaw: ReturnType<typeof vi.fn>;
  let service: RetentionService;

  beforeEach(() => {
    policyFindMany = vi.fn().mockResolvedValue([]);
    policyFindUnique = vi.fn().mockResolvedValue(null);
    policyUpsert = vi.fn().mockResolvedValue({});
    changeCreate = vi.fn().mockResolvedValue({});
    runCreate = vi.fn().mockResolvedValue({});
    executeRaw = vi.fn().mockResolvedValue(0);
    const tx = {
      $executeRaw: executeRaw,
      retentionPolicy: { findUnique: policyFindUnique, upsert: policyUpsert },
      retentionPolicyChange: { create: changeCreate },
    };
    transaction = vi.fn(
      (arg: ((t: typeof tx) => unknown) | Promise<unknown>[]) =>
        typeof arg === 'function' ? arg(tx) : Promise.all(arg),
    );
    agencyFindMany = vi.fn().mockResolvedValue([{ id: AGENCY }]);
    runFindFirst = vi.fn().mockResolvedValue(null);
    runFindMany = vi.fn().mockResolvedValue([]);
    runCount = vi.fn().mockResolvedValue(0);
    queryRaw = vi.fn().mockResolvedValue([{ n: 0n }]);
    const prisma = {
      agency: { findMany: agencyFindMany },
      retentionPolicy: { findMany: policyFindMany },
      retentionRun: {
        findFirst: runFindFirst,
        findMany: runFindMany,
        count: runCount,
        create: runCreate,
      },
      $queryRaw: queryRaw,
      $transaction: transaction,
    };
    service = new RetentionService(prisma as unknown as PrismaService);
  });

  describe('setPolicy', () => {
    it('404 for a class that is not retention data', async () => {
      await expect(service.setPolicy(OWNER, 'CANDIDATES', 90)).rejects.toThrow(
        NotFoundException,
      );
    });

    it.each([29, 3651, 45.5, '90', null, undefined])(
      '400 for %s days',
      async (days) => {
        await expect(
          service.setPolicy(OWNER, 'LOGIN_RECORDS', days),
        ).rejects.toThrow(BadRequestException);
        expect(policyUpsert).not.toHaveBeenCalled();
      },
    );

    it('writes the policy and one change row from the default', async () => {
      await service.setPolicy(OWNER, 'LOGIN_RECORDS', 120);
      expect(policyUpsert).toHaveBeenCalledOnce();
      expect(changeCreate).toHaveBeenCalledWith({
        data: {
          dataClass: 'LOGIN_RECORDS',
          fromDays: RETENTION_DEFAULT_DAYS.LOGIN_RECORDS,
          toDays: 120,
          agencyId: OWNER.agencyId,
          changedById: OWNER.id,
        },
      });
    });

    it('writes nothing when the value is unchanged', async () => {
      policyFindUnique.mockResolvedValue({ days: 120 });
      await service.setPolicy(OWNER, 'LOGIN_RECORDS', 120);
      expect(policyUpsert).not.toHaveBeenCalled();
      expect(changeCreate).not.toHaveBeenCalled();
    });
  });

  describe('purge', () => {
    it('deletes a backlog in one short transaction per batch and writes one run row with the total', async () => {
      // Per batch: the lock, then the delete. 5000, 5000, 0 is three batches for the first class.
      executeRaw
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(5000)
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(5000)
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(0)
        .mockResolvedValue(0);
      const out = await service.purge('AUTO');
      expect(out[0]).toEqual({
        dataClass: RETENTION_CLASSES[0],
        deleted: 10000,
      });
      // Three transactions for the first class, one each for the others.
      expect(transaction).toHaveBeenCalledTimes(
        3 + RETENTION_CLASSES.length - 1,
      );
      expect(runCreate).toHaveBeenCalledOnce();
      expect(runCreate.mock.calls[0][0]).toMatchObject({
        data: { dataClass: RETENTION_CLASSES[0], deleted: 10000 },
      });
    });

    it('AUTO writes a run row only for a class that deleted something', async () => {
      // First call is the class's lock, second its delete.
      executeRaw
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(4)
        .mockResolvedValue(0);
      const out = await service.purge('AUTO');
      expect(out).toEqual(
        RETENTION_CLASSES.map((dataClass, i) => ({
          dataClass,
          deleted: i === 0 ? 4 : 0,
        })),
      );
      expect(runCreate).toHaveBeenCalledOnce();
      expect(runCreate.mock.calls[0][0]).toMatchObject({
        data: { trigger: 'AUTO', ranById: null, deleted: 4 },
      });
    });

    it('MANUAL writes a run row per class with the Owner, even for zero', async () => {
      await service.purge('MANUAL', OWNER);
      expect(runCreate).toHaveBeenCalledTimes(RETENTION_CLASSES.length);
      expect(runCreate.mock.calls[0][0]).toMatchObject({
        data: { trigger: 'MANUAL', ranById: OWNER.id, deleted: 0 },
      });
    });

    it('uses the Owner’s keep time over the default', async () => {
      policyFindUnique.mockImplementation(
        ({ where }: { where: { agencyId_dataClass: { dataClass: string } } }) =>
          Promise.resolve(
            where.agencyId_dataClass.dataClass === 'LOGIN_RECORDS'
              ? { days: 365 }
              : null,
          ),
      );
      await service.purge('MANUAL', OWNER);
      expect(runCreate.mock.calls[0][0]).toMatchObject({
        data: { dataClass: 'LOGIN_RECORDS', days: 365 },
      });
    });

    it('reads the keep time after taking the per-class lock', async () => {
      const order: string[] = [];
      executeRaw.mockImplementation(() => {
        order.push('exec');
        return Promise.resolve(0);
      });
      policyFindUnique.mockImplementation(() => {
        order.push('read');
        return Promise.resolve(null);
      });
      await service.purge('AUTO');
      expect(order.slice(0, 3)).toEqual(['exec', 'read', 'exec']);
    });

    it('AUTO logs a failed class and still runs the others; MANUAL throws', async () => {
      executeRaw.mockRejectedValueOnce(new Error('locked'));
      const out = await service.purge('AUTO');
      expect(out).toHaveLength(RETENTION_CLASSES.length - 1);
      executeRaw.mockRejectedValueOnce(new Error('locked'));
      await expect(service.purge('MANUAL', OWNER)).rejects.toThrow('locked');
    });
  });

  describe('purge (failure after committed batches)', () => {
    const failAfterOneBatch = () =>
      executeRaw
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(5000)
        .mockResolvedValueOnce(0)
        .mockRejectedValueOnce(new Error('crash'));

    it('records the rows already deleted when a later batch throws (AUTO), then runs the other classes', async () => {
      failAfterOneBatch();
      const out = await service.purge('AUTO');
      expect(out).toHaveLength(RETENTION_CLASSES.length - 1);
      expect(runCreate).toHaveBeenCalledOnce();
      expect(runCreate.mock.calls[0][0]).toMatchObject({
        data: {
          dataClass: RETENTION_CLASSES[0],
          trigger: 'AUTO',
          deleted: 5000,
        },
      });
    });

    it('MANUAL records the partial run, keeps earlier classes recorded and rethrows the original error', async () => {
      failAfterOneBatch();
      await expect(service.purge('MANUAL', OWNER)).rejects.toThrow('crash');
      expect(runCreate).toHaveBeenCalledOnce();
      expect(runCreate.mock.calls[0][0]).toMatchObject({
        data: { trigger: 'MANUAL', ranById: OWNER.id, deleted: 5000 },
      });
    });

    it('writes no run row when the first batch fails with nothing deleted', async () => {
      executeRaw.mockRejectedValueOnce(new Error('locked'));
      await service.purge('AUTO');
      expect(runCreate).not.toHaveBeenCalled();
    });

    it('keeps the original error when saving the partial run row also fails', async () => {
      failAfterOneBatch();
      runCreate.mockRejectedValueOnce(new Error('db down'));
      await expect(service.purge('MANUAL', OWNER)).rejects.toThrow('crash');
    });
  });

  describe('list', () => {
    it('shows the shipped default for a class never set', async () => {
      queryRaw.mockResolvedValue([{ n: 3n }]);
      const out = await service.list(OWNER);
      expect(out).toHaveLength(RETENTION_CLASSES.length);
      out.forEach((entry, i) => {
        const c = RETENTION_CLASSES[i]!;
        expect(entry).toEqual({
          dataClass: c,
          days: RETENTION_DEFAULT_DAYS[c],
          defaultDays: RETENTION_DEFAULT_DAYS[c],
          minDays: RETENTION_MIN_DAYS[c],
          maxDays: RETENTION_MAX_DAYS,
          expired: 3,
          updatedAt: null,
          updatedByName: null,
          lastRun: null,
        });
      });
    });

    it('reads the stored days, who set them and the last run', async () => {
      const t = new Date('2026-12-01T10:00:00Z');
      const t2 = new Date('2026-12-02T11:00:00Z');
      policyFindMany.mockResolvedValue([
        {
          dataClass: 'LOGIN_RECORDS',
          days: 120,
          updatedAt: t,
          updatedBy: { name: 'Deepa' },
        },
      ]);
      runFindFirst.mockImplementation(
        ({ where }: { where: { dataClass: string } }) =>
          Promise.resolve(
            where.dataClass === 'LOGIN_RECORDS'
              ? { createdAt: t2, trigger: 'MANUAL', deleted: 4 }
              : null,
          ),
      );
      const out = await service.list(OWNER);
      const login = out.find((p) => p.dataClass === 'LOGIN_RECORDS');
      expect(login).toMatchObject({
        days: 120,
        defaultDays: RETENTION_DEFAULT_DAYS.LOGIN_RECORDS,
        updatedAt: t.toISOString(),
        updatedByName: 'Deepa',
        lastRun: { at: t2.toISOString(), trigger: 'MANUAL', deleted: 4 },
      });
      const other = out.find((p) => p.dataClass === 'ENDED_SESSIONS');
      expect(other).toMatchObject({
        days: RETENTION_DEFAULT_DAYS.ENDED_SESSIONS,
        updatedAt: null,
        updatedByName: null,
        lastRun: null,
      });
    });

    it('scopes policies, runs and expired counts to the caller agency', async () => {
      await service.list(OWNER);
      expect(policyFindMany.mock.calls[0][0]).toMatchObject({
        where: { agencyId: AGENCY },
      });
      expect(runFindFirst).toHaveBeenCalledTimes(RETENTION_CLASSES.length);
      expect(runFindFirst.mock.calls[0][0]).toEqual({
        where: { agencyId: AGENCY, dataClass: RETENTION_CLASSES[0] },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        select: { createdAt: true, trigger: true, deleted: true },
      });
      expect(queryRaw).toHaveBeenCalledTimes(RETENTION_CLASSES.length);
      // The agency id is a bound parameter of every count.
      for (const call of queryRaw.mock.calls) {
        expect((call[0] as { values: unknown[] }).values).toContain(AGENCY);
      }
    });

    it('turns a bigint count into a number and an empty result into 0', async () => {
      queryRaw.mockResolvedValueOnce([{ n: 0n }]).mockResolvedValueOnce([]);
      const out = await service.list(OWNER);
      expect(out[0]?.expired).toBe(0);
      expect(typeof out[0]?.expired).toBe('number');
      expect(out[1]?.expired).toBe(0);
    });
  });

  describe('runs', () => {
    it('pages newest first and scopes to the agency', async () => {
      const at = new Date('2026-12-03T00:00:00Z');
      runFindMany.mockResolvedValue([
        {
          id: 'r1',
          dataClass: 'LOGIN_RECORDS',
          trigger: 'MANUAL',
          days: 90,
          deleted: 7,
          createdAt: at,
          ranBy: { name: 'Deepa' },
        },
      ]);
      runCount.mockResolvedValue(51);
      const out = await service.runs(OWNER, { page: 3, pageSize: 25 });
      expect(runFindMany.mock.calls[0][0]).toMatchObject({
        where: { agencyId: AGENCY },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 50,
        take: 25,
      });
      expect(runCount).toHaveBeenCalledWith({ where: { agencyId: AGENCY } });
      expect(out).toEqual({
        items: [
          {
            id: 'r1',
            dataClass: 'LOGIN_RECORDS',
            trigger: 'MANUAL',
            ranByName: 'Deepa',
            days: 90,
            deleted: 7,
            createdAt: at.toISOString(),
          },
        ],
        total: 51,
        page: 3,
        pageSize: 25,
      });
    });

    it('a job run has ranByName null and an empty page is items []', async () => {
      const at = new Date('2026-12-03T00:00:00Z');
      runFindMany.mockResolvedValueOnce([
        {
          id: 'r2',
          dataClass: 'ENDED_SESSIONS',
          trigger: 'AUTO',
          days: 30,
          deleted: 1,
          createdAt: at,
          ranBy: null,
        },
      ]);
      const one = await service.runs(OWNER, { page: 1, pageSize: 10 });
      expect(one.items[0]?.ranByName).toBeNull();
      const none = await service.runs(OWNER, { page: 1, pageSize: 10 });
      expect(none).toEqual({ items: [], total: 0, page: 1, pageSize: 10 });
    });
  });

  describe('setPolicy (more)', () => {
    it.each(
      RETENTION_CLASSES.flatMap((c) => [
        [c, RETENTION_MIN_DAYS[c]] as const,
        [c, RETENTION_MAX_DAYS] as const,
      ]),
    )('accepts the exact boundary of %s: %s days', async (c, days) => {
      // A boundary that equals the shipped default writes nothing, so give the row a different current value.
      policyFindUnique.mockResolvedValue({ days: days === 400 ? 401 : 400 });
      await service.setPolicy(OWNER, c, days);
      expect(policyUpsert).toHaveBeenCalledOnce();
      expect(policyUpsert.mock.calls[0][0]).toMatchObject({
        update: { days },
      });
    });

    it('updates an existing policy, records from-to and takes the lock first', async () => {
      policyFindUnique.mockResolvedValue({ days: 120 });
      await service.setPolicy(OWNER, 'LOGIN_RECORDS', 365);
      expect(policyFindUnique).toHaveBeenCalledWith({
        where: {
          agencyId_dataClass: { agencyId: AGENCY, dataClass: 'LOGIN_RECORDS' },
        },
        select: { days: true },
      });
      expect(policyUpsert).toHaveBeenCalledWith({
        where: {
          agencyId_dataClass: { agencyId: AGENCY, dataClass: 'LOGIN_RECORDS' },
        },
        create: {
          agencyId: AGENCY,
          dataClass: 'LOGIN_RECORDS',
          days: 365,
          updatedById: OWNER.id,
        },
        update: { days: 365, updatedById: OWNER.id },
      });
      expect(changeCreate).toHaveBeenCalledWith({
        data: {
          dataClass: 'LOGIN_RECORDS',
          fromDays: 120,
          toDays: 365,
          agencyId: AGENCY,
          changedById: OWNER.id,
        },
      });
      // The lock key carries the agency and the class.
      const lock = executeRaw.mock.calls[0] as [unknown, string];
      expect(lock[1]).toBe(`retention:${AGENCY}:LOGIN_RECORDS`);
    });

    it('returns the saved entry with the new days', async () => {
      policyFindMany.mockResolvedValue([
        {
          dataClass: 'LOGIN_RECORDS',
          days: 365,
          updatedAt: new Date('2026-12-05T00:00:00Z'),
          updatedBy: { name: 'Deepa' },
        },
      ]);
      const out = await service.setPolicy(OWNER, 'LOGIN_RECORDS', 365);
      expect(out).toMatchObject({
        dataClass: 'LOGIN_RECORDS',
        days: 365,
        updatedByName: 'Deepa',
      });
    });

    it('is a 404 when the class is gone from the re-read list', async () => {
      vi.spyOn(service, 'list').mockResolvedValue([]);
      await expect(
        service.setPolicy(OWNER, 'LOGIN_RECORDS', 120),
      ).rejects.toThrow('There is no such kind of data.');
    });
  });

  describe('purge (more)', () => {
    it('AUTO without a caller runs every agency in id order', async () => {
      agencyFindMany.mockResolvedValue([{ id: 'A' }, { id: 'B' }]);
      executeRaw.mockImplementation(() => Promise.resolve(2));
      const out = await service.purge('AUTO');
      expect(agencyFindMany).toHaveBeenCalledWith({
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      // Delete returns 2 (< batch) for every class and agency: one run row each.
      expect(runCreate).toHaveBeenCalledTimes(RETENTION_CLASSES.length * 2);
      const agencies = runCreate.mock.calls.map(
        (c) => (c[0] as { data: { agencyId: string } }).data.agencyId,
      );
      expect(agencies.slice(0, RETENTION_CLASSES.length)).toEqual(
        RETENTION_CLASSES.map(() => 'A'),
      );
      expect(agencies.slice(RETENTION_CLASSES.length)).toEqual(
        RETENTION_CLASSES.map(() => 'B'),
      );
      // Same class in two agencies is one output entry with the sum.
      expect(out).toEqual(
        RETENTION_CLASSES.map((dataClass) => ({ dataClass, deleted: 4 })),
      );
    });

    it('MANUAL with a caller purges only the caller agency', async () => {
      await service.purge('MANUAL', OWNER);
      expect(agencyFindMany).not.toHaveBeenCalled();
      for (const call of runCreate.mock.calls) {
        expect((call[0] as { data: object }).data).toMatchObject({
          agencyId: AGENCY,
          ranById: OWNER.id,
        });
      }
    });

    it('a full batch continues and a short one stops', async () => {
      // Class 1: lock, delete(full), lock, delete(short). The rest return 0.
      executeRaw
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(5000)
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(4999);
      const out = await service.purge('AUTO');
      expect(out[0]).toEqual({
        dataClass: RETENTION_CLASSES[0],
        deleted: 9999,
      });
      expect(transaction).toHaveBeenCalledTimes(
        2 + RETENTION_CLASSES.length - 1,
      );
    });

    it('sets the audit bypass only for an append-only class', async () => {
      await service.purge('AUTO');
      const bypassCalls = executeRaw.mock.calls.filter(
        (c) =>
          Array.isArray(c[0]) &&
          (c[0] as string[]).join('').includes('fa.audit_log_bypass'),
      );
      expect(bypassCalls).toHaveLength(1);
      // Per class: lock + delete, plus one bypass for SENSITIVE_READS.
      expect(executeRaw).toHaveBeenCalledTimes(
        RETENTION_CLASSES.length * 2 + 1,
      );
    });

    it('re-reads the keep time every batch and records the last one', async () => {
      policyFindUnique
        .mockResolvedValueOnce({ days: 30 })
        .mockResolvedValueOnce({ days: 60 });
      executeRaw
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(5000)
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(1)
        .mockResolvedValue(0);
      await service.purge('AUTO');
      expect(runCreate).toHaveBeenCalledOnce();
      expect(runCreate.mock.calls[0][0]).toMatchObject({
        data: { days: 60, deleted: 5001 },
      });
    });

    it('AUTO logs the error name, and says unknown error for a non-Error throw', async () => {
      const logger = (service as unknown as { logger: { error: () => void } })
        .logger;
      const spy = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
      const err = new Error('locked');
      err.name = 'LockError';
      executeRaw.mockRejectedValueOnce(err);
      const out = await service.purge('AUTO');
      expect(spy).toHaveBeenCalledWith(
        `Purge of ${RETENTION_CLASSES[0]} failed: LockError`,
      );
      expect(out.map((e) => e.dataClass)).not.toContain(RETENTION_CLASSES[0]);
      executeRaw.mockRejectedValueOnce('nope');
      await service.purge('AUTO');
      expect(spy).toHaveBeenLastCalledWith(
        `Purge of ${RETENTION_CLASSES[0]} failed: unknown error`,
      );
    });

    it('MANUAL stops at the first failing class', async () => {
      // Class 0 passes (lock, delete); class 1's lock fails.
      executeRaw
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(0)
        .mockRejectedValueOnce(new Error('locked'));
      await expect(service.purge('MANUAL', OWNER)).rejects.toThrow('locked');
      expect(transaction).toHaveBeenCalledTimes(2);
      expect(runCreate).toHaveBeenCalledOnce();
    });
  });

  describe('setPolicy (range and message)', () => {
    it.each([
      RETENTION_MIN_DAYS.LOGIN_RECORDS - 1,
      RETENTION_MAX_DAYS + 1,
      0,
      0.5,
      '30',
      null,
    ])(
      '400 with the range sentence for %s days and no transaction opens',
      async (days) => {
        const min = RETENTION_MIN_DAYS.LOGIN_RECORDS;
        await expect(
          service.setPolicy(OWNER, 'LOGIN_RECORDS', days),
        ).rejects.toMatchObject({
          message: `Keep ${RETENTION_CLASS_LABEL.LOGIN_RECORDS.toLowerCase()} for a whole number of days from ${min} to ${RETENTION_MAX_DAYS}.`,
        });
        expect(transaction).not.toHaveBeenCalled();
        expect(policyUpsert).not.toHaveBeenCalled();
        expect(changeCreate).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['minimum', RETENTION_MIN_DAYS.LOGIN_RECORDS],
      ['maximum', RETENTION_MAX_DAYS],
    ])(
      'with no stored row the %s writes one change row from the default',
      async (_name, days) => {
        const out = await service.setPolicy(OWNER, 'LOGIN_RECORDS', days);
        expect(policyUpsert.mock.calls[0][0]).toMatchObject({
          create: { agencyId: AGENCY, days, updatedById: OWNER.id },
          update: { days, updatedById: OWNER.id },
        });
        expect(changeCreate).toHaveBeenCalledOnce();
        expect(changeCreate).toHaveBeenCalledWith({
          data: {
            dataClass: 'LOGIN_RECORDS',
            fromDays: RETENTION_DEFAULT_DAYS.LOGIN_RECORDS,
            toDays: days,
            agencyId: AGENCY,
            changedById: OWNER.id,
          },
        });
        expect(out.dataClass).toBe('LOGIN_RECORDS');
      },
    );
  });

  describe('purge (no agencies) and runs (past the end)', () => {
    it('AUTO with no agencies returns [] and writes nothing', async () => {
      agencyFindMany.mockResolvedValue([]);
      const out = await service.purge('AUTO');
      expect(out).toEqual([]);
      expect(agencyFindMany).toHaveBeenCalledWith({
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      expect(transaction).not.toHaveBeenCalled();
      expect(executeRaw).not.toHaveBeenCalled();
      expect(runCreate).not.toHaveBeenCalled();
    });

    it('a page past the last one is empty with the real total and one shared where', async () => {
      runCount.mockResolvedValue(3);
      const out = await service.runs(OWNER, { page: 5, pageSize: 20 });
      expect(out).toEqual({ items: [], total: 3, page: 5, pageSize: 20 });
      const findArgs = runFindMany.mock.calls[0][0] as {
        where: unknown;
        skip: number;
        take: number;
      };
      expect(findArgs.where).toEqual({ agencyId: AGENCY });
      expect(findArgs.skip).toBe(80);
      expect(findArgs.take).toBe(20);
      expect(runCount).toHaveBeenCalledWith({ where: findArgs.where });
    });
  });

  describe('list (mixed rows)', () => {
    it('a class without a stored row has null updatedAt and updatedByName next to one that has', async () => {
      const t = new Date('2026-12-01T10:00:00Z');
      policyFindMany.mockResolvedValue([
        {
          dataClass: 'LOGIN_RECORDS',
          days: 200,
          updatedAt: t,
          updatedBy: { name: 'Deepa' },
        },
      ]);
      queryRaw.mockResolvedValue([{ n: 9n }]);
      const out = await service.list(OWNER);
      const stored = out.find((p) => p.dataClass === 'LOGIN_RECORDS');
      const unset = out.find((p) => p.dataClass === 'ENDED_SESSIONS');
      expect(stored).toMatchObject({
        updatedAt: t.toISOString(),
        updatedByName: 'Deepa',
        expired: 9,
      });
      expect(unset).toMatchObject({
        days: RETENTION_DEFAULT_DAYS.ENDED_SESSIONS,
        updatedAt: null,
        updatedByName: null,
        lastRun: null,
        expired: 9,
      });
    });
  });
});
