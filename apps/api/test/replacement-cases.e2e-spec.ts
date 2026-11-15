import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  deleteHelperInvoices,
} from './helpers.js';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

type CaseBody = {
  id: string;
  status: string;
  deadlineOn: string;
  daysLeft: number | null;
  overdue: boolean;
  replacementEndsOn: string | null;
  note: string | null;
};

// T-1650 (FLOW-041 to FLOW-044, D-1181): replacement cases, window reset and 3 / 1 / 0 day reminders.
const TODAY = indiaDay(new Date());

describe('Replacement cases (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  let vendorId: string;
  let clientId: string;
  let requirementId: string;
  let boss: TestUser;
  let manager: TestUser;
  let recruiter: TestUser;
  let accounts: TestUser;
  const c: Record<string, string> = {};

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  /** A candidate placed and Joined; returns the submission and joining ids. */
  async function placed(
    joiningDate: string,
    withVendor: boolean,
  ): Promise<{ submissionId: string; joiningId: string }> {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${randomUUID().slice(0, 6)}`,
        phone: randomPhone(),
        ownerId: manager.id,
        ...(withVendor ? { vendorId, vendorConsentAt: new Date() } : {}),
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: manager.id,
        stage: 'SELECTED',
      },
      select: { id: true },
    });
    const joining = await post(c.manager, '/joinings', {
      submissionId: submission.id,
      joiningDate,
    }).expect(201);
    await post(c.boss, `/submissions/${submission.id}/move`, {
      stage: 'JOINED',
    }).expect(200);
    return { submissionId: submission.id, joiningId: joining.body.id };
  }

  const drop = (submissionId: string) =>
    post(c.boss, `/submissions/${submissionId}/move`, {
      stage: 'DROPPED',
    }).expect(200);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    recruiter = await createDeepa('RECRUITER', manager.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.recruiter = await sessionFor(recruiter);
    c.accounts = await sessionFor(accounts);
    clientId = (
      await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} Textiles`,
          managerId: manager.id,
          createdById: boss.id,
          replacementDeadlineDays: 5,
        },
        select: { id: true },
      })
    ).id;
    requirementId = (
      await prisma.requirement.create({
        data: { clientId, title: `Telecaller ${run}`, createdById: manager.id },
        select: { id: true },
      })
    ).id;
    vendorId = (
      await prisma.vendor.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} agency`,
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: randomPhone(),
          ownerId: manager.id,
          createdById: boss.id,
          payoutKind: 'FLAT',
          payoutFlatPaise: 5_000_000,
          payoutDays: 0,
          replacementDays: 90,
        },
        select: { id: true },
      })
    ).id;
  });

  afterAll(async () => {
    const joinings = await prisma.joining.findMany({
      where: { submission: { candidateId: { in: candidateIds } } },
      select: { id: true },
    });
    const joiningIds = joinings.map((j) => j.id);
    await prisma.notification.deleteMany({
      where: {
        documentKey: { startsWith: 'replacement:' },
        userId: { in: userIds },
      },
    });
    await prisma.replacementCase.deleteMany({
      where: { originalJoiningId: { in: joiningIds } },
    });
    const where = { payout: { vendorId } };
    await prisma.vendorPayoutLiability.deleteMany({ where });
    await prisma.vendorPayoutPayment.deleteMany({ where });
    await prisma.vendorPayoutAdjustment.deleteMany({ where });
    await prisma.vendorPayoutEvent.deleteMany({ where });
    await prisma.vendorPayout.deleteMany({ where: { vendorId } });
    await prisma.joiningChange.deleteMany({
      where: { joiningId: { in: joiningIds } },
    });
    await deleteHelperInvoices(prisma);
    await prisma.joining.deleteMany({ where: { id: { in: joiningIds } } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: { candidateId: { in: candidateIds } } },
    });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.requirement.deleteMany({ where: { clientId } });
    await prisma.vendor.deleteMany({ where: { id: vendorId } });
    await prisma.client.deleteMany({ where: { id: clientId } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('opens a case with the client deadline, links a replacement and restarts the period from its joining date', async () => {
    const original = await placed('2026-11-03', true);
    // A placement that has not dropped needs no replacement.
    await post(c.manager, '/replacement-cases', {
      joiningId: original.joiningId,
    }).expect(400);
    await drop(original.submissionId);

    const opened = await post(c.manager, '/replacement-cases', {
      joiningId: original.joiningId,
    }).expect(201);
    const body = opened.body as CaseBody;
    expect(body.status).toBe('OPEN');
    expect(body.deadlineOn).toBe(addDays(TODAY, 5));
    expect(body.daysLeft).toBe(5);
    expect(body.overdue).toBe(false);
    // One live case per joining.
    await post(c.manager, '/replacement-cases', {
      joiningId: original.joiningId,
    }).expect(409);

    // A replacement that is the dropped joining, or has not joined, is refused.
    await post(c.manager, `/replacement-cases/${body.id}/link`, {
      replacementJoiningId: original.joiningId,
    }).expect(400);

    const replacement = await placed('2026-12-01', false);
    const linked = await post(c.manager, `/replacement-cases/${body.id}/link`, {
      replacementJoiningId: replacement.joiningId,
    }).expect(200);
    const done = linked.body as CaseBody;
    expect(done.status).toBe('FULFILLED');
    expect(done.daysLeft).toBeNull();
    // The original period (90 days from 2026-11-03) restarts from the replacement's joining date.
    const originalPayout = await prisma.vendorPayout.findFirstOrThrow({
      where: { joining: { id: original.joiningId } },
      select: { replacementEndsOn: true },
    });
    expect(originalPayout.replacementEndsOn).not.toBeNull();
    expect(done.replacementEndsOn).toBe(addDays('2026-12-01', 90));
    // Closed: a second link or a cancel is a 409.
    await post(c.manager, `/replacement-cases/${body.id}/link`, {
      replacementJoiningId: replacement.joiningId,
    }).expect(409);
    await post(c.manager, `/replacement-cases/${body.id}/cancel`, {
      reason: 'No longer needed.',
    }).expect(409);

    // The same joining cannot replace two candidates.
    const other = await placed('2026-11-04', false);
    await drop(other.submissionId);
    const second = await post(c.manager, '/replacement-cases', {
      joiningId: other.joiningId,
    }).expect(201);
    await post(c.manager, `/replacement-cases/${second.body.id}/link`, {
      replacementJoiningId: replacement.joiningId,
    }).expect(409);
  });

  it('a drop holds the vendor payout, a manual hold is kept, and the replacement joining releases it (T-1720)', async () => {
    const held = async (joiningId: string) =>
      prisma.vendorPayout.findFirstOrThrow({
        where: { joiningId },
        select: {
          status: true,
          heldAt: true,
          holdReason: true,
          events: { select: { kind: true }, orderBy: { createdAt: 'asc' } },
        },
      });
    const original = await placed('2026-11-05', true);
    await drop(original.submissionId);
    const afterDrop = await held(original.joiningId);
    expect(afterDrop.status).toBe('DUE');
    expect(afterDrop.heldAt).not.toBeNull();
    expect(afterDrop.events.map((e) => e.kind)).toEqual(['CREATED', 'HELD']);

    const opened = await post(c.manager, '/replacement-cases', {
      joiningId: original.joiningId,
    }).expect(201);
    const replacement = await placed('2026-12-02', false);
    await post(c.manager, `/replacement-cases/${opened.body.id}/link`, {
      replacementJoiningId: replacement.joiningId,
    }).expect(200);
    const released = await held(original.joiningId);
    expect(released.status).toBe('DUE');
    expect(released.heldAt).toBeNull();
    // Released is not approved: it still needs approval (and client receipt) before it can be paid.
    const releasedRow = await prisma.vendorPayout.findFirstOrThrow({
      where: { joiningId: original.joiningId },
      select: { id: true, approvedAt: true },
    });
    expect(releasedRow.approvedAt).toBeNull();
    const refused = await post(
      c.boss,
      `/vendor-payouts/${releasedRow.id}/pay`,
      { paidOn: TODAY, method: 'BANK_TRANSFER' },
    ).expect(409);
    expect(JSON.stringify(refused.body)).toContain('not approved');
    expect(released.events.map((e) => e.kind)).toEqual([
      'CREATED',
      'HELD',
      'RELEASED',
    ]);

    // A manager's own hold has another reason, so a replacement does not lift it.
    const manual = await placed('2026-11-06', true);
    const payout = await prisma.vendorPayout.findFirstOrThrow({
      where: { joiningId: manual.joiningId },
      select: { id: true },
    });
    await post(c.manager, `/vendor-payouts/${payout.id}/hold`, {
      reason: 'Checking documents.',
    }).expect(200);
    await drop(manual.submissionId);
    const second = await post(c.manager, '/replacement-cases', {
      joiningId: manual.joiningId,
    }).expect(201);
    const replacement2 = await placed('2026-12-03', false);
    await post(c.manager, `/replacement-cases/${second.body.id}/link`, {
      replacementJoiningId: replacement2.joiningId,
    }).expect(200);
    expect((await held(manual.joiningId)).heldAt).not.toBeNull();
  });

  it('cancels with a reason, which a new case may follow', async () => {
    const original = await placed('2026-11-05', false);
    await drop(original.submissionId);
    const opened = await post(c.manager, '/replacement-cases', {
      joiningId: original.joiningId,
    }).expect(201);
    await post(c.manager, `/replacement-cases/${opened.body.id}/cancel`, {
      reason: '  ',
    }).expect(400);
    const cancelled = await post(
      c.manager,
      `/replacement-cases/${opened.body.id}/cancel`,
      { reason: 'The client withdrew the opening.' },
    ).expect(200);
    expect((cancelled.body as CaseBody).status).toBe('CANCELLED');
    expect((cancelled.body as CaseBody).note).toBe(
      'The client withdrew the opening.',
    );
    await post(c.manager, '/replacement-cases', {
      joiningId: original.joiningId,
    }).expect(201);
  });

  it('needs the client to have replacement deadline days', async () => {
    await prisma.client.update({
      where: { id: clientId },
      data: { replacementDeadlineDays: null },
    });
    try {
      const original = await placed('2026-11-06', false);
      await drop(original.submissionId);
      await post(c.manager, '/replacement-cases', {
        joiningId: original.joiningId,
      }).expect(400);
    } finally {
      await prisma.client.update({
        where: { id: clientId },
        data: { replacementDeadlineDays: 5 },
      });
    }
  });

  it('scopes by role: Accounts 403, a Recruiter reads only own placements and cannot write', async () => {
    await get(c.accounts, '/replacement-cases').expect(403);
    await post(c.recruiter, '/replacement-cases', {
      joiningId: randomUUID(),
    }).expect(403);
    // The cases above belong to the Manager's candidates, which the Recruiter does not own.
    const res = await get(
      c.recruiter,
      '/replacement-cases?pageSize=100',
    ).expect(200);
    expect(res.body.total).toBe(0);
    const mine = await get(c.manager, '/replacement-cases?pageSize=100').expect(
      200,
    );
    expect(mine.body.total).toBeGreaterThanOrEqual(3);
    const open = await get(
      c.manager,
      '/replacement-cases?status=OPEN&pageSize=100',
    ).expect(200);
    for (const item of open.body.items as CaseBody[]) {
      expect(item.status).toBe('OPEN');
    }
  });

  it('reminds at 3 days, 1 day and the due day, once each', async () => {
    const original = await placed('2026-11-07', false);
    await drop(original.submissionId);
    const opened = await post(c.manager, '/replacement-cases', {
      joiningId: original.joiningId,
    }).expect(201);
    const id = opened.body.id as string;
    const keys = async () =>
      (
        await prisma.notification.findMany({
          where: {
            userId: boss.id,
            documentKey: { startsWith: `replacement:${id}:` },
          },
          select: { documentKey: true },
        })
      )
        .map((n) => n.documentKey)
        .sort();
    const bell = async () => {
      // A person's bell is checked at most once a minute, so each step uses the Owner after a fresh boot of the check.
      await get(c.boss, '/notifications/unread-count').expect(200);
    };
    const setDeadline = (days: number) =>
      prisma.replacementCase.update({
        where: { id },
        data: { deadlineOn: toDbDate(addDays(TODAY, days)) },
      });

    await setDeadline(10);
    await bell();
    expect(await keys()).toEqual([]);

    // The check is throttled per person for a minute, so the later levels are exercised on the service directly.
    const { ReplacementNoticesService } =
      await import('./../src/notifications/replacement-notices.service.js');
    const service = new ReplacementNoticesService(prisma);
    const caller = {
      id: boss.id,
      agencyId: BOOTSTRAP_AGENCY_ID,
      role: 'BOSS' as const,
    };
    const at = (offsetMinutes: number) =>
      new Date(Date.now() + offsetMinutes * 60_000);

    await setDeadline(3);
    await service.raiseFor(caller, at(2));
    expect(await keys()).toEqual([`replacement:${id}:3`]);
    await service.raiseFor(caller, at(4));
    expect(await keys()).toEqual([`replacement:${id}:3`]);

    await setDeadline(1);
    await service.raiseFor(caller, at(6));
    await setDeadline(0);
    await service.raiseFor(caller, at(8));
    await setDeadline(-2);
    await service.raiseFor(caller, at(10));
    expect(await keys()).toEqual([
      `replacement:${id}:0`,
      `replacement:${id}:1`,
      `replacement:${id}:3`,
    ]);

    const list = await get(
      c.manager,
      '/replacement-cases?status=OPEN&pageSize=100',
    );
    const row = (list.body.items as CaseBody[]).find((x) => x.id === id)!;
    expect(row.overdue).toBe(true);
    expect(row.daysLeft).toBe(-2);

    // Closed cases are not reminded about.
    await post(c.manager, `/replacement-cases/${id}/cancel`, {
      reason: 'Closed.',
    }).expect(200);
    await prisma.notification.deleteMany({
      where: { documentKey: { startsWith: `replacement:${id}:` } },
    });
    await service.raiseFor(caller, at(12));
    expect(await keys()).toEqual([]);
  });
});
