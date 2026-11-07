import { BadRequestException, NotFoundException } from '@nestjs/common';
import { RETENTION_CLASSES, RETENTION_DEFAULT_DAYS } from '@fa/shared';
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
    transaction = vi.fn((fn: (t: typeof tx) => unknown) => fn(tx));
    const prisma = {
      agency: { findMany: vi.fn().mockResolvedValue([{ id: AGENCY }]) },
      retentionPolicy: { findMany: policyFindMany },
      retentionRun: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: runCreate,
      },
      $queryRaw: vi.fn().mockResolvedValue([{ n: 0n }]),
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
      expect(runCreate.mock.calls[0]?.[0]).toMatchObject({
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
      expect(runCreate.mock.calls[0]?.[0]).toMatchObject({
        data: { trigger: 'AUTO', ranById: null, deleted: 4 },
      });
    });

    it('MANUAL writes a run row per class with the Owner, even for zero', async () => {
      await service.purge('MANUAL', OWNER);
      expect(runCreate).toHaveBeenCalledTimes(RETENTION_CLASSES.length);
      expect(runCreate.mock.calls[0]?.[0]).toMatchObject({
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
      expect(runCreate.mock.calls[0]?.[0]).toMatchObject({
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
});
