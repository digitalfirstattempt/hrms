import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DAILY_COUNT_GRACE_DAYS, DAILY_COUNT_ROLES } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DailyCountsService } from './daily-counts.service.js';
import { editableUntil, isMonthLocked, monthDays, monthTotals, sumCounts } from './daily-counts.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const rec = { id: 'rec', role: 'RECRUITER' as const, reportsToId: 'tl', agencyId: AGENCY };
const boss = { id: 'boss', role: 'BOSS' as const, reportsToId: null, agencyId: AGENCY };
// 13 Nov 2026, 11:30 in India.
const NOW = new Date('2026-11-13T06:00:00Z');
const counts = { calls: 10, lineups: 4, interviews: 2, selections: 1 };
const stored = (day = '2026-11-12') => ({ id: 'd1', day: new Date(`${day}T00:00:00Z`), ...counts });

function setup() {
  const tx = {
    dailyCount: { findUnique: vi.fn().mockResolvedValue(null), upsert: vi.fn().mockResolvedValue(stored()) },
    dailyCountChange: { create: vi.fn() },
  };
  const db = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    dailyCount: { findMany: vi.fn().mockResolvedValue([stored()]) },
    user: { findFirst: vi.fn().mockResolvedValue({ id: 'u1', name: 'Asha' }) },
  };
  return { service: new DailyCountsService(db as unknown as PrismaService), db, tx };
}

describe('month rules', () => {
  it('a month stays editable for the grace days after it ends and is locked from the next day', () => {
    const until = editableUntil('2026-10');
    expect(until).toBe(`2026-11-${String(DAILY_COUNT_GRACE_DAYS).padStart(2, '0')}`);
    expect(isMonthLocked('2026-10', until)).toBe(false);
    expect(isMonthLocked('2026-10', `2026-11-${String(DAILY_COUNT_GRACE_DAYS + 1).padStart(2, '0')}`)).toBe(true);
  });

  it('sums four counts across days, and zero for none', () => {
    expect(sumCounts([counts, counts])).toEqual({ calls: 20, lineups: 8, interviews: 4, selections: 2 });
    expect(sumCounts([])).toEqual({ calls: 0, lineups: 0, interviews: 0, selections: 0 });
    expect(monthDays('2026-12')).toEqual({ gte: new Date('2026-12-01T00:00:00Z'), lt: new Date('2027-01-01T00:00:00Z') });
  });

  it('reads a page of people in one grouped query, treating a missing sum as zero', async () => {
    const db = { dailyCount: { groupBy: vi.fn().mockResolvedValue([{ userId: 'u1', _sum: { calls: 5, lineups: null, interviews: 1, selections: null } }]) } };
    const out = await monthTotals(db as never, ['u1', 'u2'], '2026-11');
    expect(out.get('u1')).toEqual({ calls: 5, lineups: 0, interviews: 1, selections: 0 });
    expect(out.has('u2')).toBe(false);
    expect(db.dailyCount.groupBy.mock.calls[0][0].where.userId).toEqual({ in: ['u1', 'u2'] });
  });
});

describe('mine and ofPerson', () => {
  it('reads the caller own current month by default, with totals, the edit deadline and whether it is locked', async () => {
    const { service, db } = setup();
    const out = await service.mine(rec, {} as never, NOW);
    expect(db.dailyCount.findMany.mock.calls[0][0].where.userId).toBe('rec');
    expect(out).toMatchObject({ month: '2026-11', locked: false, totals: counts });
    expect(out.days[0].day).toBe('2026-11-12');
    const old = await service.mine(rec, { month: '2026-08' } as never, NOW);
    expect(old.locked).toBe(true);
  });

  it('reads a person the caller sees, among those who keep counts and are not archived, and 404 for anyone else', async () => {
    const { service, db } = setup();
    const out = await service.ofPerson(boss, 'u1', { month: '2026-10' } as never, NOW);
    const and = db.user.findFirst.mock.calls[0][0].where.AND;
    expect(and[2]).toEqual({ role: { in: [...DAILY_COUNT_ROLES] } });
    expect(and[3]).toEqual({ archivedAt: null });
    expect(out.person).toEqual({ id: 'u1', name: 'Asha' });
    expect(out.month).toBe('2026-10');
    await service.ofPerson(boss, 'u1', {} as never, NOW);
    db.user.findFirst.mockResolvedValue(null);
    await expect(service.ofPerson(boss, 'u9', {} as never, NOW)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('saveMine', () => {
  const dto = (over: Record<string, unknown> = {}) => ({ day: '2026-11-12', ...counts, ...over }) as never;

  it('refuses a day that is not real, a day that has not come and a locked month', async () => {
    const { service, tx } = setup();
    await expect(service.saveMine(rec, dto({ day: '2026-02-31' }), NOW)).rejects.toThrow('real day');
    await expect(service.saveMine(rec, dto({ day: '2026-11-14' }), NOW)).rejects.toThrow('has not come');
    await expect(service.saveMine(rec, dto({ day: '2026-08-10' }), NOW)).rejects.toBeInstanceOf(ConflictException);
    await expect(service.saveMine(rec, dto({ day: '2026-08-10' }), NOW)).rejects.toThrow('Ask the Owner to correct a day');
    expect(tx.dailyCount.upsert).not.toHaveBeenCalled();
  });

  it('saves for the caller and leaves an audit row for the first save of a day, even all zeros', async () => {
    const { service, tx } = setup();
    await service.saveMine(rec, dto({ calls: 0, lineups: 0, interviews: 0, selections: 0 }), NOW);
    expect(tx.dailyCount.upsert.mock.calls[0][0].create).toMatchObject({ userId: 'rec', enteredById: 'rec', calls: 0 });
    const change = tx.dailyCountChange.create.mock.calls[0][0].data;
    expect(change).toMatchObject({ dailyCountId: 'd1', reason: null, changedById: 'rec' });
    expect(change.fromValue).toBeUndefined();
  });

  it('a save that changes nothing leaves no audit row, a changed value logs from and to', async () => {
    const same = setup();
    same.tx.dailyCount.findUnique.mockResolvedValue({ ...counts });
    await same.service.saveMine(rec, dto(), NOW);
    expect(same.tx.dailyCountChange.create).not.toHaveBeenCalled();
    const changed = setup();
    changed.tx.dailyCount.findUnique.mockResolvedValue({ ...counts, calls: 9 });
    await changed.service.saveMine(rec, dto(), NOW);
    expect(changed.tx.dailyCountChange.create.mock.calls[0][0].data).toMatchObject({ fromValue: { calls: 9 }, toValue: counts });
  });
});

describe('correct', () => {
  it('lets the Owner correct a person day in a locked month with a kept reason, saved for that person but by the Owner', async () => {
    const { service, tx } = setup();
    await service.correct(boss, { userId: 'u1', day: '2026-08-10', reason: 'Typo', ...counts } as never, NOW);
    expect(tx.dailyCount.upsert.mock.calls[0][0].create).toMatchObject({ userId: 'u1', enteredById: 'boss' });
    expect(tx.dailyCountChange.create.mock.calls[0][0].data).toMatchObject({ reason: 'Typo', changedById: 'boss' });
  });

  it('refuses a future day and a person outside the caller scope', async () => {
    const { service, db } = setup();
    await expect(service.correct(boss, { userId: 'u1', day: '2026-11-14', reason: 'x', ...counts } as never, NOW)).rejects.toBeInstanceOf(BadRequestException);
    db.user.findFirst.mockResolvedValue(null);
    await expect(service.correct(boss, { userId: 'u9', day: '2026-11-12', reason: 'x', ...counts } as never, NOW)).rejects.toBeInstanceOf(NotFoundException);
  });
});
