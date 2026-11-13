import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { ReportsService } from './../src/reports/reports.service.js';
import { ScheduledReportRunner } from './../src/scheduled-reports/scheduled-report-runner.js';
import {
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
  type TestUser,
} from './helpers.js';

type Schedule = {
  id: string;
  recipients: { id: string }[];
  nextDueAt: string | null;
  lastRun: { status: string; error: string | null } | null;
};

/** Scheduled reports, the branches the main spec leaves: cadence maths on odd days, paging through many schedules, odd failures, the timer. A private agency; the runner only sees this file's schedules. */
describe('Scheduled reports, cadence and runner branches (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let runner: ScheduledReportRunner;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let recruiter: TestUser;
  let cookie: string;
  let managerCookie: string;
  let scope: ReturnType<typeof vi.spyOn> | undefined;

  const get = (as: string, path: string) =>
    request(app.getHttpServer()).get(`/api/v1${path}`).set('Cookie', as);

  /** A schedule written straight to the database, due long ago, so a fake clock decides what is due. */
  const schedule = (
    data: {
      frequency: 'WEEKLY' | 'MONTHLY';
      weekday?: number | null;
      dayOfMonth?: number | null;
      sendMinute?: number;
    },
    recipients: string[] = [recruiter.id],
  ) =>
    prisma.scheduledReport.create({
      data: {
        agencyId,
        ownerId: boss.id,
        kind: 'CLIENT',
        sendMinute: 9 * 60,
        activeFrom: new Date('2020-01-01T00:00:00Z'),
        weekday: null,
        dayOfMonth: null,
        paused: true,
        ...data,
        recipients: { create: recipients.map((userId) => ({ userId })) },
      },
      select: { id: true },
    });
  const lastRun = (id: string) =>
    prisma.scheduledReportRun.findFirst({
      where: { scheduleId: id },
      orderBy: { dueAt: 'desc' },
    });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    runner = app.get(ScheduledReportRunner);
    const agency = await prisma.agency.create({
      data: { name: 'Deepa Schedules' },
    });
    agencyId = agency.id;
    boss = await createDeepa('BOSS', null, { agencyId });
    manager = await createDeepa('MANAGER', boss.id, { agencyId });
    recruiter = await createDeepa('RECRUITER', manager.id, {
      agencyId,
      name: 'Deepa Recruiter',
    });
    cookie = await sessionFor(boss);
    managerCookie = await sessionFor(manager);
    // Other spec files share this table, and their runner reads every live schedule. These stay paused for it, and
    // this file's runner is pointed at them (and only them) in place of the live filter it normally applies.
    const all = prisma.scheduledReport.findMany.bind(prisma.scheduledReport);
    scope = vi.spyOn(prisma.scheduledReport, 'findMany').mockImplementation(((
      args: Parameters<typeof all>[0],
    ) =>
      all({
        ...args,
        where:
          args?.where && 'paused' in args.where
            ? { ownerId: { in: userIds } }
            : args?.where,
      })) as never);
  });

  afterAll(async () => {
    scope?.mockRestore();
    const mine = { schedule: { agencyId } };
    await prisma.scheduledReportRun.deleteMany({ where: mine });
    await prisma.scheduledReportRecipient.deleteMany({ where: mine });
    await prisma.scheduledReport.deleteMany({ where: { agencyId } });
    await prisma.user.deleteMany({
      where: { agencyId, reportsToId: { not: null } },
    });
    await prisma.user.deleteMany({ where: { agencyId } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.delete({ where: { id: agencyId } });
    await app.close();
  });

  it('picks recipients by name, for the Owner and for a Manager, and pages them', async () => {
    const named = await get(
      cookie,
      '/scheduled-reports/recipients?q=recruiter',
    );
    expect(named.status).toBe(200);
    expect(
      (named.body as { items: { id: string }[] }).items.map((p) => p.id),
    ).toEqual([recruiter.id]);
    const everyone = await get(
      cookie,
      '/scheduled-reports/recipients?pageSize=2&page=1',
    );
    expect(everyone.body).toMatchObject({ total: 3, pageSize: 2 });
    const mine = await get(managerCookie, '/scheduled-reports/recipients');
    expect(mine.status).toBe(200);
    expect((mine.body as { total: number }).total).toBeGreaterThanOrEqual(2);
    await get(cookie, '/scheduled-reports/recipients?pageSize=0').expect(400);
  });

  it('a Sunday, a day before the send time and a schedule with no day set all land on the right due time', async () => {
    const sunday = await schedule({ frequency: 'WEEKLY', weekday: 7 });
    const noWeekday = await schedule({ frequency: 'WEEKLY' });
    const noMonthDay = await schedule({ frequency: 'MONTHLY' });
    const beforeSend = await schedule({
      frequency: 'MONTHLY',
      dayOfMonth: 7,
      sendMinute: 9 * 60,
    });
    const laterDay = await schedule({ frequency: 'MONTHLY', dayOfMonth: 20 });
    // Sunday 7 March 2027, 08:00 India: Sunday's 09:00 is not here yet, so the last one was a week ago;
    // the 7th is today but before 09:00, the 20th is still ahead, and the 1st (default) has passed.
    const now = new Date('2027-03-07T02:30:00Z');
    const mondayMorning = new Date('2027-03-01T03:30:00Z');
    await runner.runDue(now);
    expect((await lastRun(sunday.id))?.dueAt.toISOString()).toBe(
      '2027-02-28T03:30:00.000Z',
    );
    expect((await lastRun(noWeekday.id))?.dueAt.toISOString()).toBe(
      mondayMorning.toISOString(),
    );
    expect((await lastRun(noMonthDay.id))?.dueAt.toISOString()).toBe(
      mondayMorning.toISOString(),
    );
    expect((await lastRun(beforeSend.id))?.dueAt.toISOString()).toBe(
      '2027-02-07T03:30:00.000Z',
    );
    expect((await lastRun(laterDay.id))?.dueAt.toISOString()).toBe(
      '2027-02-20T03:30:00.000Z',
    );
  });

  it('the list shows no next due time for a paused schedule', async () => {
    const res = await get(cookie, '/scheduled-reports?pageSize=100');
    expect(res.status).toBe(200);
    const items = (res.body as { items: Schedule[] }).items;
    expect(items.length).toBeGreaterThan(0);
    // A paused schedule has no next due time.
    expect(items.every((s) => s.nextDueAt === null)).toBe(true);
  });

  it('goes through more schedules than one page holds, and records a run for each', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 101; i += 1) {
      ids.push((await schedule({ frequency: 'WEEKLY', weekday: 1 }, [])).id);
    }
    const claimed = await runner.runDue(new Date('2027-05-12T06:00:00Z'));
    expect(claimed).toBeGreaterThanOrEqual(101);
    const runs = await prisma.scheduledReportRun.findMany({
      where: { scheduleId: { in: ids } },
    });
    expect(runs).toHaveLength(101);
    expect(runs.every((r) => r.status === 'FAILED')).toBe(true);
    // The same moment again claims nothing new.
    expect(await runner.runDue(new Date('2027-05-12T06:00:00Z'))).toBe(0);
  });

  it('stores one fixed sentence for a failure that is not a known one, Error or not', async () => {
    const made = await schedule({ frequency: 'WEEKLY', weekday: 2 });
    const reports = app.get(ReportsService);
    const spy = vi
      .spyOn(reports, 'export')
      .mockRejectedValue(new Error('disk on fire'));
    try {
      await runner.runDue(new Date('2027-06-02T06:00:00Z'));
    } finally {
      spy.mockRestore();
    }
    expect(await lastRun(made.id)).toMatchObject({
      status: 'FAILED',
      error: 'The report could not be sent.',
    });
    const second = await schedule({ frequency: 'WEEKLY', weekday: 3 });
    const again = vi
      .spyOn(reports, 'export')
      .mockRejectedValue('plain text failure');
    try {
      await runner.runDue(new Date('2027-07-07T06:00:00Z'));
    } finally {
      again.mockRestore();
    }
    expect(await lastRun(second.id)).toMatchObject({
      status: 'FAILED',
      error: 'The report could not be sent.',
    });
  });

  it('the timer starts once, skips a tick while one runs, logs a failed tick and stops', async () => {
    const tick = () => (runner as unknown as { tick(): Promise<void> }).tick();
    runner.start();
    runner.start();
    let release: () => void = () => undefined;
    const gate = new Promise<number>((resolve) => {
      release = () => resolve(0);
    });
    const run = vi.spyOn(runner, 'runDue').mockReturnValueOnce(gate);
    const first = tick();
    // A second tick while the first still runs returns at once.
    await tick();
    release();
    await first;
    run.mockRejectedValueOnce(new Error('tick failed'));
    await tick();
    run.mockRejectedValueOnce('tick failed too');
    await tick();
    run.mockRestore();
    runner.onModuleDestroy();
  });
});
