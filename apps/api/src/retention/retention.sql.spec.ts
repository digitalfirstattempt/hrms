import { Logger } from '@nestjs/common';
import { PLATFORM_AGENCY_ID, RETENTION_CLASSES } from '@fa/shared';
import { RETENTION_BATCH, expiredWhere, purgeBatch } from './retention.sql.js';
import { RETENTION_TICK_MS, RetentionRunner } from './retention-runner.js';
import type { RetentionService } from './retention.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';

describe('expiredWhere', () => {
  it.each([...RETENTION_CLASSES])('%s is bound to the agency and to the keep time as parameters, never text', (dataClass) => {
    const { table, where } = expiredWhere(dataClass, 45, AGENCY);
    expect(where.values).toContain(AGENCY);
    expect(where.values).toContain(45);
    expect(where.sql).not.toContain(AGENCY);
    expect(table.sql).toMatch(/^"[a-z_]+"$/);
  });

  it('only the platform agency also purges login records of unknown emails (no user)', () => {
    const own = expiredWhere('LOGIN_RECORDS', 30, AGENCY).where;
    expect(own.sql).toContain('"userId" IS NULL AND');
    expect(own.values).toContain(AGENCY);
    expect(own.values.filter((v) => v === AGENCY).length).toBeGreaterThanOrEqual(2);
    const platform = expiredWhere('LOGIN_RECORDS', 30, PLATFORM_AGENCY_ID).where;
    expect(platform.values).toContain(PLATFORM_AGENCY_ID);
  });

  it('automation runs are kept while an approval is pending or recent', () => {
    expect(expiredWhere('AUTOMATION_RUNS', 30, AGENCY).where.sql).toContain("PENDING");
  });
});

describe('purgeBatch', () => {
  it('deletes at most one batch by ctid, and an automation run takes its approvals with it', () => {
    const plain = purgeBatch('LOGIN_RECORDS', 30, AGENCY);
    expect(plain.sql).toContain('DELETE FROM');
    expect(plain.values).toContain(RETENTION_BATCH);
    const runs = purgeBatch('AUTOMATION_RUNS', 30, AGENCY);
    expect(runs.sql).toContain('DELETE FROM "automation_approvals"');
  });

  it('the migration outcomes class clears a column and keeps the row', () => {
    const sql = purgeBatch('MIGRATION_OUTCOMES', 30, AGENCY);
    expect(sql.sql).toContain('UPDATE');
    expect(sql.sql).not.toContain('DELETE');
    expect(sql.values).toContain(AGENCY);
  });
});

describe('RetentionRunner', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('purges at start and every hour, starts once and stops on destroy', async () => {
    const purge = vi.fn().mockResolvedValue([]);
    const runner = new RetentionRunner({ purge } as unknown as RetentionService);
    runner.start();
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(purge).toHaveBeenCalledWith('AUTO');
    await vi.advanceTimersByTimeAsync(RETENTION_TICK_MS);
    expect(purge).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(RETENTION_TICK_MS * 2);
    expect(purge).toHaveBeenCalledTimes(2);
    runner.onModuleDestroy();
  });

  it('logs a failed tick by error name only and keeps ticking', async () => {
    const purge = vi.fn().mockRejectedValueOnce(new RangeError('private')).mockRejectedValueOnce('x').mockResolvedValue([]);
    const runner = new RetentionRunner({ purge } as unknown as RetentionService);
    runner.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(String(vi.mocked(Logger.prototype.error).mock.calls[0][0])).toContain('RangeError');
    expect(String(vi.mocked(Logger.prototype.error).mock.calls[0][0])).not.toContain('private');
    await vi.advanceTimersByTimeAsync(RETENTION_TICK_MS);
    expect(String(vi.mocked(Logger.prototype.error).mock.calls[1][0])).toContain('unknown error');
    runner.onModuleDestroy();
  });
});
