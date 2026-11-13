import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ScheduledReportsService } from './scheduled-reports.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const boss = { id: 'boss', role: 'BOSS' as const, reportsToId: null, agencyId: AGENCY };
const manager = { id: 'mgr', role: 'MANAGER' as const, reportsToId: 'boss', agencyId: AGENCY };
const tl = { id: 'tl', role: 'TL' as const, reportsToId: 'mgr', agencyId: AGENCY };
const accounts = { id: 'acc', role: 'ACCOUNTS' as const, reportsToId: 'boss', agencyId: AGENCY };
// Friday 13 Nov 2026, 11:30 India time.
const NOW = new Date('2026-11-13T06:00:00Z');
const PAGE = { page: 2, pageSize: 10 } as never;

const schedule = (over: Record<string, unknown> = {}) => ({
  id: 'sc1', kind: 'RECRUITER', statusFilter: null, frequency: 'WEEKLY', weekday: 5, dayOfMonth: null, sendMinute: 9 * 60, paused: false,
  createdAt: NOW, owner: { id: 'boss', name: 'Owner' }, recipients: [{ user: { id: 'u1', name: 'Deepa' } }], runs: [], ...over,
});

function setup() {
  const db = {
    $transaction: vi.fn(async (arg: unknown) => Promise.all(arg as Promise<unknown>[])),
    scheduledReport: {
      findMany: vi.fn().mockResolvedValue([schedule()]), count: vi.fn().mockResolvedValue(1), create: vi.fn().mockResolvedValue(schedule()),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }), findFirst: vi.fn().mockResolvedValue(schedule()),
    },
    user: { findMany: vi.fn().mockResolvedValue([{ id: 'u1', name: 'Deepa' }]), count: vi.fn().mockResolvedValue(1) },
  };
  return { service: new ScheduledReportsService(db as unknown as PrismaService), db };
}

describe('list', () => {
  it('shows the Owner the agency schedules, a Manager only their own, and hides archived ones', async () => {
    const { service, db } = setup();
    await service.list(boss, PAGE, NOW);
    expect(db.scheduledReport.findMany.mock.calls[0][0].where).toEqual({ AND: [{ agencyId: AGENCY }, { archivedAt: null }] });
    await service.list(manager, PAGE, NOW);
    expect(db.scheduledReport.findMany.mock.calls[1][0].where.AND[0]).toEqual({ ownerId: 'mgr' });
  });

  it('shows a TL nothing', async () => {
    const { service, db } = setup();
    await service.list(tl, PAGE, NOW);
    expect(JSON.stringify(db.scheduledReport.findMany.mock.calls[0][0].where.AND[0])).toContain('in":[]');
  });

  it('gives the time of day, the next due time for a live schedule and none for a paused one, and the last run', async () => {
    const { service, db } = setup();
    db.scheduledReport.findMany.mockResolvedValue([
      schedule({ runs: [{ dueAt: NOW, status: 'FAILED', error: 'x', rowCount: null, recipientCount: null }] }),
      schedule({ id: 'sc2', paused: true }),
    ]);
    const out = await service.list(boss, PAGE, NOW);
    expect(out.items[0].time).toBe('09:00');
    // next Friday 09:00 India = 03:30 UTC
    expect(out.items[0].nextDueAt).toBe('2026-11-20T03:30:00.000Z');
    expect(out.items[0].lastRun).toMatchObject({ status: 'FAILED', error: 'x' });
    expect(out.items[1].nextDueAt).toBeNull();
    expect(out.items[1].lastRun).toBeNull();
  });
});

describe('recipientOptions', () => {
  it('offers the Owner anyone live in the agency and a Manager only their team, filtered by name', async () => {
    const { service, db } = setup();
    await service.recipientOptions(boss, { ...(PAGE as object), q: 'dee' } as never);
    const and = db.user.findMany.mock.calls[0][0].where.AND;
    expect(and[0]).toEqual({ agencyId: AGENCY });
    expect(and[1]).toEqual({ archivedAt: null });
    expect(and[2]).toEqual({ name: { contains: 'dee', mode: 'insensitive' } });
    await service.recipientOptions(manager, PAGE);
    const second = db.user.findMany.mock.calls[1][0].where.AND;
    expect(second).toHaveLength(2);
    expect(second[0]).not.toEqual({ agencyId: AGENCY });
  });
});

describe('create', () => {
  const dto = { kind: 'RECRUITER', frequency: 'WEEKLY', weekday: 5, dayOfMonth: 9, time: '09:00', recipientIds: ['u1'] } as never;

  it('refuses a report the caller role may not open', async () => {
    const { service, db } = setup();
    await expect(service.create(accounts, dto, NOW)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.create(manager, { ...(dto as object), kind: 'CLIENT_BILLING' } as never, NOW)).resolves.toBeDefined();
    expect(db.scheduledReport.create).toHaveBeenCalledOnce();
  });

  it('refuses a status filter on a report that has none or a value it does not know', async () => {
    const { service, db } = setup();
    await expect(service.create(boss, { ...(dto as object), statusFilter: 'ACTIVE' } as never, NOW)).rejects.toThrow('This report has no status filter.');
    await expect(service.create(boss, { ...(dto as object), kind: 'CLIENT', statusFilter: 'BOGUS' } as never, NOW)).rejects.toThrow('Choose a valid status.');
    expect(db.scheduledReport.create).not.toHaveBeenCalled();
    await expect(service.create(boss, { ...(dto as object), kind: 'CLIENT', statusFilter: 'ACTIVE' } as never, NOW)).resolves.toBeDefined();
    expect(db.scheduledReport.create.mock.calls[0][0].data.statusFilter).toBe('ACTIVE');
  });

  it('refuses recipients that are archived, outside the caller reach or unknown, with one sentence that leaks nobody', async () => {
    const { service, db } = setup();
    db.user.count.mockResolvedValue(0);
    await expect(service.create(boss, dto, NOW)).rejects.toBeInstanceOf(BadRequestException);
    const and = db.user.count.mock.calls[0][0].where.AND;
    expect(and[0]).toEqual({ id: { in: ['u1'] } });
    expect(and[1]).toEqual({ archivedAt: null });
    expect(and[2]).toEqual({ agencyId: AGENCY });
    expect(db.scheduledReport.create).not.toHaveBeenCalled();
  });

  it('saves a weekly schedule for the caller agency and person, with no day of month, starting from now', async () => {
    const { service, db } = setup();
    await service.create(boss, dto, NOW);
    expect(db.scheduledReport.create.mock.calls[0][0].data).toEqual({
      agencyId: AGENCY, ownerId: 'boss', kind: 'RECRUITER', statusFilter: null, frequency: 'WEEKLY', weekday: 5, dayOfMonth: null,
      sendMinute: 540, activeFrom: NOW, recipients: { create: [{ userId: 'u1' }] },
    });
  });

  it('saves a monthly schedule with no weekday, and nulls when the day is left out', async () => {
    const { service, db } = setup();
    await service.create(boss, { ...(dto as object), frequency: 'MONTHLY', dayOfMonth: 5 } as never, NOW);
    expect(db.scheduledReport.create.mock.calls[0][0].data).toMatchObject({ weekday: null, dayOfMonth: 5 });
    await service.create(boss, { ...(dto as object), frequency: 'MONTHLY', dayOfMonth: undefined } as never, NOW);
    expect(db.scheduledReport.create.mock.calls[1][0].data.dayOfMonth).toBeNull();
    await service.create(boss, { ...(dto as object), weekday: undefined } as never, NOW);
    expect(db.scheduledReport.create.mock.calls[2][0].data.weekday).toBeNull();
  });
});

describe('pause, resume and remove', () => {
  it('pauses only a live, unarchived schedule of the caller scope', async () => {
    const { service, db } = setup();
    await service.pause(manager, 'sc1', NOW);
    const arg = db.scheduledReport.updateMany.mock.calls[0][0];
    expect(arg.where.AND).toEqual([{ id: 'sc1' }, { ownerId: 'mgr' }, { archivedAt: null }, { paused: false }]);
    expect(arg.data).toEqual({ paused: true });
  });

  it('resume starts sending from now, so due times that passed while paused never send', async () => {
    const { service, db } = setup();
    await service.resume(boss, 'sc1', NOW);
    expect(db.scheduledReport.updateMany.mock.calls[0][0].data).toEqual({ paused: false, activeFrom: NOW });
  });

  it('is 409 when it is already in that state and 404 when it is not the caller schedule', async () => {
    const a = setup();
    a.db.scheduledReport.updateMany.mockResolvedValue({ count: 0 });
    a.db.scheduledReport.count.mockResolvedValue(1);
    await expect(a.service.pause(boss, 'sc1', NOW)).rejects.toThrow('This schedule is already paused.');
    await expect(a.service.resume(boss, 'sc1', NOW)).rejects.toBeInstanceOf(ConflictException);
    const b = setup();
    b.db.scheduledReport.updateMany.mockResolvedValue({ count: 0 });
    b.db.scheduledReport.count.mockResolvedValue(0);
    await expect(b.service.pause(boss, 'sc1', NOW)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('archives instead of deleting, 404 when it is not in scope or already archived', async () => {
    const { service, db } = setup();
    await service.remove(boss, 'sc1', NOW);
    expect(db.scheduledReport.updateMany.mock.calls[0][0]).toMatchObject({ data: { archivedAt: NOW } });
    db.scheduledReport.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.remove(boss, 'sc1', NOW)).rejects.toThrow('This schedule was not found.');
  });

  it('is 404 when the schedule cannot be read back in scope', async () => {
    const { service, db } = setup();
    db.scheduledReport.findFirst.mockResolvedValue(null);
    await expect(service.pause(boss, 'sc1', NOW)).rejects.toBeInstanceOf(NotFoundException);
  });
});
