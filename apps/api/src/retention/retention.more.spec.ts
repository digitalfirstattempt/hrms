import { BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { RETENTION_CLASSES, RETENTION_DEFAULT_DAYS } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const sql = vi.hoisted(() => ({ expiredWhere: vi.fn(), purgeBatch: vi.fn() }));
vi.mock('./retention.sql.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('./retention.sql.js')>()), ...sql }));

import { RetentionService } from './retention.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const OTHER = '00000000-0000-4000-8000-0000000000bb';
const boss = { id: 'boss', role: 'BOSS' as const, agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');
const CLASS = RETENTION_CLASSES[0];

beforeEach(() => {
  sql.expiredWhere.mockReset().mockReturnValue({ table: Prisma.raw('"t"'), where: Prisma.sql`TRUE` });
  sql.purgeBatch.mockReset().mockReturnValue(Prisma.sql`DELETE`);
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

function setup() {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(0),
    retentionPolicy: { findUnique: vi.fn().mockResolvedValue(null), upsert: vi.fn() },
    retentionPolicyChange: { create: vi.fn() },
  };
  const db = {
    $transaction: vi.fn(async (arg: unknown) => (typeof arg === 'function' ? (arg as (t: unknown) => unknown)(tx) : Promise.all(arg as Promise<unknown>[]))),
    $queryRaw: vi.fn().mockResolvedValue([{ n: BigInt(0) }]),
    retentionPolicy: { findMany: vi.fn().mockResolvedValue([]) },
    retentionRun: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0), create: vi.fn() },
    agency: { findMany: vi.fn().mockResolvedValue([{ id: AGENCY }, { id: OTHER }]) },
  };
  return { service: new RetentionService(db as unknown as PrismaService), db, tx };
}

describe('list', () => {
  it('answers every class with the default when no policy is set, the number due now and the last run', async () => {
    const { service, db } = setup();
    db.$queryRaw.mockResolvedValue([{ n: BigInt(4) }]);
    db.retentionRun.findFirst.mockResolvedValue({ createdAt: NOW, trigger: 'AUTO', deleted: 7 });
    const out = await service.list(boss);
    expect(out.map((p) => p.dataClass)).toEqual([...RETENTION_CLASSES]);
    expect(out[0]).toMatchObject({ days: RETENTION_DEFAULT_DAYS[CLASS], expired: 4, updatedAt: null, updatedByName: null, lastRun: { at: NOW.toISOString(), trigger: 'AUTO', deleted: 7 } });
    expect(db.retentionPolicy.findMany.mock.calls[0][0].where).toEqual({ agencyId: AGENCY });
    expect(sql.expiredWhere).toHaveBeenCalledWith(CLASS, RETENTION_DEFAULT_DAYS[CLASS], AGENCY);
  });

  it("uses the agency's own keep time and says who set it, and counts nothing due when the count row is missing", async () => {
    const { service, db } = setup();
    db.retentionPolicy.findMany.mockResolvedValue([{ dataClass: CLASS, days: 123, updatedAt: NOW, updatedBy: { name: 'Deepa' } }]);
    db.$queryRaw.mockResolvedValue([]);
    const out = await service.list(boss);
    expect(out[0]).toMatchObject({ days: 123, updatedAt: NOW.toISOString(), updatedByName: 'Deepa', expired: 0, lastRun: null });
    expect(sql.expiredWhere).toHaveBeenCalledWith(CLASS, 123, AGENCY);
  });
});

describe('runs', () => {
  it('lists only the caller agency runs, naming who ran them or null for the job', async () => {
    const { service, db } = setup();
    db.retentionRun.findMany.mockResolvedValue([
      { id: 'r1', dataClass: CLASS, trigger: 'MANUAL', days: 30, deleted: 2, createdAt: NOW, ranBy: { name: 'Deepa' } },
      { id: 'r2', dataClass: CLASS, trigger: 'AUTO', days: 30, deleted: 1, createdAt: NOW, ranBy: null },
    ]);
    const out = await service.runs(boss, { page: 1, pageSize: 10 } as never);
    expect(db.retentionRun.findMany.mock.calls[0][0].where).toEqual({ agencyId: AGENCY });
    expect(out.items.map((i) => i.ranByName)).toEqual(['Deepa', null]);
  });
});

describe('setPolicy', () => {
  it('is 404 for an unknown class and 400 for days outside the range or not a number, before any lock', async () => {
    const { service, db } = setup();
    await expect(service.setPolicy(boss, 'NOT_A_CLASS', 30)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.setPolicy(boss, CLASS, 1)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.setPolicy(boss, CLASS, 'abc')).rejects.toBeInstanceOf(BadRequestException);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('under the per-class lock writes the new days and one change row from the old to the new', async () => {
    const { service, tx } = setup();
    const out = await service.setPolicy(boss, CLASS, 400);
    expect(tx.$executeRaw).toHaveBeenCalledOnce();
    expect(tx.retentionPolicy.upsert.mock.calls[0][0]).toMatchObject({ create: { agencyId: AGENCY, dataClass: CLASS, days: 400, updatedById: 'boss' }, update: { days: 400, updatedById: 'boss' } });
    expect(tx.retentionPolicyChange.create.mock.calls[0][0].data).toEqual({ dataClass: CLASS, fromDays: RETENTION_DEFAULT_DAYS[CLASS], toDays: 400, agencyId: AGENCY, changedById: 'boss' });
    expect(out.dataClass).toBe(CLASS);
  });

  it('writes nothing when the value is already what it is, whether stored or the default', async () => {
    const { service, tx } = setup();
    tx.retentionPolicy.findUnique.mockResolvedValue({ days: 400 });
    await service.setPolicy(boss, CLASS, 400);
    const d = setup();
    await d.service.setPolicy(boss, CLASS, RETENTION_DEFAULT_DAYS[CLASS]);
    for (const t of [tx, d.tx]) {
      expect(t.retentionPolicy.upsert).not.toHaveBeenCalled();
      expect(t.retentionPolicyChange.create).not.toHaveBeenCalled();
    }
  });
});

describe('purge', () => {
  it('the hourly job goes through every agency and class, writes a run row only when it deleted something, and totals per class', async () => {
    const { service, db, tx } = setup();
    sql.purgeBatch.mockReturnValue(Prisma.sql`DELETE`);
    const out = await service.purge('AUTO');
    expect(db.agency.findMany).toHaveBeenCalled();
    expect(out.map((o) => o.dataClass)).toEqual([...RETENTION_CLASSES]);
    expect(sql.purgeBatch).toHaveBeenCalledWith(CLASS, RETENTION_DEFAULT_DAYS[CLASS], AGENCY);
    expect(sql.purgeBatch).toHaveBeenCalledWith(CLASS, RETENTION_DEFAULT_DAYS[CLASS], OTHER);
    expect(db.retentionRun.create).not.toHaveBeenCalled();
  });

  it("the Owner's press purges only their own agency and records every class, even with nothing deleted", async () => {
    const { service, db } = setup();
    await service.purge('MANUAL', boss);
    expect(db.agency.findMany).not.toHaveBeenCalled();
    expect(db.retentionRun.create).toHaveBeenCalledTimes(RETENTION_CLASSES.length);
    expect(db.retentionRun.create.mock.calls[0][0].data).toEqual({ agencyId: AGENCY, dataClass: CLASS, trigger: 'MANUAL', ranById: 'boss', days: RETENTION_DEFAULT_DAYS[CLASS], deleted: 0 });
  });

  it('loops in batches until a short batch, using the keep time read under the lock, and records the total', async () => {
    const { service, db, tx } = setup();
    tx.retentionPolicy.findUnique.mockResolvedValue({ days: 77 });
    const batches = [5000, 2];
    tx.$executeRaw.mockImplementation(async (arg: unknown) => (Array.isArray(arg) ? 0 : (batches.shift() ?? 0)));
    await service.purge('MANUAL', boss);
    expect(sql.purgeBatch.mock.calls.filter((c) => c[0] === CLASS).length).toBe(2);
    expect(db.retentionRun.create.mock.calls[0][0].data).toMatchObject({ days: 77, deleted: 5002 });
  });

  it('a class that fails is logged by error name only and skipped by the job, but stops a manual press', async () => {
    const auto = setup();
    auto.db.retentionRun.create.mockRejectedValue(new TypeError('secret'));
    auto.tx.$executeRaw.mockResolvedValue(1);
    await expect(auto.service.purge('AUTO')).resolves.toBeDefined();
    expect(String(vi.mocked(Logger.prototype.error).mock.calls[0][0])).toContain('TypeError');
    expect(String(vi.mocked(Logger.prototype.error).mock.calls[0][0])).not.toContain('secret');
    const manual = setup();
    manual.db.retentionRun.create.mockRejectedValue('plain');
    await expect(manual.service.purge('MANUAL', boss)).rejects.toBe('plain');
    expect(String(vi.mocked(Logger.prototype.error).mock.calls.at(-1)?.[0])).toContain('unknown error');
  });
});
