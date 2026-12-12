import { describe, expect, it, vi } from 'vitest';
import { AttendanceImportService } from './attendance-import.service.js';

describe('AttendanceImportService duplicate days', () => {
  it('rejects a row for a day the person already has, matched by the date-only day', async () => {
    const dayFindMany = vi
      .fn()
      .mockResolvedValue([
        { userId: 'u1', day: new Date('2026-11-10T00:00:00.000Z') },
      ]);
    const createMany = vi.fn().mockResolvedValue({ count: 1 });
    const tx = {
      attendanceDay: { findMany: dayFindMany, createMany },
    };
    const prisma = {
      user: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: 'u1', email: 'deepa@example.test' }]),
      },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    const attendance = { creditImportedCompOff: vi.fn() };
    const service = new AttendanceImportService(
      prisma as never,
      attendance as never,
    );
    const csv = Buffer.from(
      'email,date,check in,check out\ndeepa@example.test,2026-11-10,09:00,18:00\ndeepa@example.test,2026-11-11,09:00,18:00\n',
    );
    const result = await service.run(
      { id: 'o1', role: 'BOSS', agencyId: 'a1', reportsToId: null } as never,
      { originalname: 'a.csv', size: csv.length, buffer: csv },
      false,
      new Date('2026-11-20T00:00:00.000Z'),
    );
    expect(result.created).toBe(1);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]?.message).toBe(
      'This person already has attendance for that day.',
    );
    const data = createMany.mock.calls[0]?.[0].data;
    expect(data).toHaveLength(1);
    expect(data[0].day).toEqual(new Date('2026-11-11T00:00:00.000Z'));
  });
});
