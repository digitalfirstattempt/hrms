import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import {
  createTransport,
  type SendMailOptions,
  type Transporter,
} from 'nodemailer';
import request from 'supertest';
import {
  MAIL_TRANSPORT_FACTORY,
  type MailTransportFactory,
} from './../src/mail/mail.service.js';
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

const MAIL_ENV = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'accounts@example.test',
  SMTP_PASSWORD: 'e2e-secret-password',
  MAIL_FROM: 'First Attempt <accounts@example.test>',
};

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
  const ruleIds: string[] = [];
  let vendorId: string;
  let clientId: string;
  let requirementId: string;
  let boss: TestUser;
  let manager: TestUser;
  let recruiter: TestUser;
  let accounts: TestUser;
  const c: Record<string, string> = {};
  let recruiter2: TestUser;
  const savedEnv = new Map<string, string | undefined>();
  const sentMail: Record<string, unknown>[] = [];
  let relayRefuses = false;
  const mailFactory: MailTransportFactory = (): Transporter => {
    if (relayRefuses) {
      return {
        sendMail: () => Promise.reject(new Error('535 refused')),
        close: () => undefined,
      } as unknown as Transporter;
    }
    const json = createTransport({ jsonTransport: true });
    return {
      sendMail: async (message: SendMailOptions) => {
        const info = (await json.sendMail(message)) as unknown as {
          message: string;
        };
        sentMail.push(JSON.parse(info.message) as Record<string, unknown>);
        return info;
      },
      close: () => undefined,
    } as unknown as Transporter;
  };

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const patch = (cookie: string, path: string, body: object) =>
    http()
      .patch(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  /** A candidate placed and Joined; returns the submission and joining ids. */
  /**
   * The hourly reminder sweep, over this file's own people (T-1931). `raiseDue` walks every person in the shared
   * database and inserts their notices, so another file's `afterAll` deleting one of its people mid-sweep broke the
   * insert (a foreign-key error). Each person is read the way `raiseDue` reads them and passed to `raiseFor`.
   */
  async function sweep() {
    const { ReplacementNoticesService } =
      await import('./../src/notifications/replacement-notices.service.js');
    const service = new ReplacementNoticesService(prisma);
    const people = await prisma.user.findMany({
      where: { id: { in: userIds }, archivedAt: null },
      select: { id: true, role: true, agencyId: true },
      orderBy: { id: 'asc' },
    });
    for (const person of people) await service.raiseFor(person);
  }

  async function placed(
    joiningDate: string,
    withVendor: boolean,
    ownerId: string = manager.id,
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
        ownerId,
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

  /**
   * The case a drop after joining inside the replacement period opened on its own (T-2365, D-22365), as the list shows
   * it. A second open by hand is refused (409, one live case per joining).
   */
  async function openedByDrop(joiningId: string): Promise<CaseBody> {
    const row = await prisma.replacementCase.findFirstOrThrow({
      where: { originalJoiningId: joiningId, status: 'OPEN' },
      select: { id: true },
    });
    const list = await get(
      c.manager,
      '/replacement-cases?status=OPEN&pageSize=100',
    ).expect(200);
    const found = (list.body.items as CaseBody[]).find((x) => x.id === row.id);
    expect(found).toBeDefined();
    await post(c.manager, '/replacement-cases', { joiningId }).expect(409);
    return found!;
  }

  beforeAll(async () => {
    for (const key of Object.keys(MAIL_ENV)) {
      savedEnv.set(key, process.env[key]);
    }
    Object.assign(process.env, MAIL_ENV);
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: MAIL_TRANSPORT_FACTORY, useValue: mailFactory }],
    }));
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    recruiter = await createDeepa('RECRUITER', manager.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    recruiter2 = await createDeepa('RECRUITER', manager.id);
    c.recruiter2 = await sessionFor(recruiter2);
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
        // An approved JD with a long replacement clause, so every drop here is inside it (T-2062).
        data: {
          clientId,
          title: `Telecaller ${run}`,
          createdById: manager.id,
          approvalStatus: 'APPROVED',
          replacementDays: 3650,
        },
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
          contactEmail: `deepa.vendor.${run}@example.test`,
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
        documentKey: { startsWith: 'replacement' },
        userId: { in: userIds },
      },
    });
    await prisma.replacementReminderEmail.deleteMany({
      where: { replacementCase: { originalJoiningId: { in: joiningIds } } },
    });
    await prisma.replacementCase.deleteMany({
      where: { originalJoiningId: { in: joiningIds } },
    });
    await prisma.incentiveEvent.deleteMany({
      where: { incentive: { ruleId: { in: ruleIds } } },
    });
    await prisma.incentive.deleteMany({ where: { ruleId: { in: ruleIds } } });
    await prisma.incentiveRule.deleteMany({ where: { id: { in: ruleIds } } });
    const where = { payout: { vendorId } };
    await prisma.vendorPayoutLiability.deleteMany({ where });
    await prisma.vendorPayoutPayment.deleteMany({ where });
    await prisma.vendorPayoutAdjustment.deleteMany({ where });
    await prisma.vendorPayoutEvent.deleteMany({ where });
    await prisma.vendorPayout.deleteMany({ where: { vendorId } });
    await prisma.joiningChange.deleteMany({
      where: { joiningId: { in: joiningIds } },
    });
    await prisma.joiningDropChange.deleteMany({
      where: { joiningId: { in: joiningIds } },
    });
    await deleteHelperInvoices(prisma);
    await prisma.joining.deleteMany({ where: { id: { in: joiningIds } } });
    await prisma.joiningEmail.deleteMany({
      where: { submission: { candidateId: { in: candidateIds } } },
    });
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
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await app.close();
  });

  it('opens a case with the client deadline, links a replacement and restarts the period from its joining date', async () => {
    const original = await placed('2026-11-03', true);
    // A placement that has not dropped needs no replacement.
    await post(c.manager, '/replacement-cases', {
      joiningId: original.joiningId,
    }).expect(400);

    // The JD's live days would override the client's deadline (T-1746); with none, the client's 5 apply. The clause
    // was copied onto the joining at Joined, so the drop is still inside it, and the drop opens the case (T-2365).
    await prisma.requirement.update({
      where: { id: requirementId },
      data: { replacementDays: null },
    });
    let body: CaseBody;
    try {
      await drop(original.submissionId);
      // One live case per joining: a second open by hand is a 409.
      body = await openedByDrop(original.joiningId);
    } finally {
      await prisma.requirement.update({
        where: { id: requirementId },
        data: { replacementDays: 3650 },
      });
    }
    expect(body.status).toBe('OPEN');
    expect(body.deadlineOn).toBe(addDays(TODAY, 5));
    expect(body.daysLeft).toBe(5);
    expect(body.overdue).toBe(false);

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
    // The period restarts from the replacement's joining date, on the JD's replacement days (3650 here), not the vendor's own 90 (T-2308, D-22308).
    const originalPayout = await prisma.vendorPayout.findFirstOrThrow({
      where: { joining: { id: original.joiningId } },
      select: { replacementEndsOn: true },
    });
    expect(originalPayout.replacementEndsOn).not.toBeNull();
    expect(done.replacementEndsOn).toBe(addDays('2026-12-01', 3650));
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
    const second = await openedByDrop(other.joiningId);
    await post(c.manager, `/replacement-cases/${second.id}/link`, {
      replacementJoiningId: replacement.joiningId,
    }).expect(409);
  });

  it('the Link picker lists only Joined placements of the client not already used as replacements (T-2102)', async () => {
    const original = await placed('2026-11-04', false);
    await drop(original.submissionId);
    const opened = await openedByDrop(original.joiningId);
    const used = await placed('2026-12-02', false);
    const free = await placed('2026-12-03', false);
    await post(c.manager, `/replacement-cases/${opened.id}/link`, {
      replacementJoiningId: used.joiningId,
    }).expect(200);
    const ids = async (query: string) =>
      (
        (await get(c.manager, `/joinings?${query}&pageSize=100`).expect(200))
          .body.items as { id: string }[]
      ).map((j) => j.id);
    const choices = await ids(`clientId=${clientId}&replacementChoice=true`);
    expect(choices).toContain(free.joiningId);
    expect(choices).not.toContain(used.joiningId);
    expect(choices).not.toContain(original.joiningId);
    // Another client's joinings are not choices.
    expect(
      await ids(`clientId=${randomUUID()}&replacementChoice=true`),
    ).toEqual([]);
    await get(c.manager, '/joinings?clientId=nope').expect(400);
  });

  it('a drop holds the vendor payout, a manual hold is kept, and the replacement joining releases it (T-1720)', async () => {
    const held = async (joiningId: string) =>
      prisma.vendorPayout.findFirstOrThrow({
        where: { joiningId },
        select: {
          status: true,
          heldAt: true,
          holdReason: true,
          // Rows of one transaction share `createdAt`; `seq` is the insertion order.
          events: { select: { kind: true }, orderBy: { seq: 'asc' } },
        },
      });
    // The client's drop payout rule is the default Pro rata (T-2367, D-22367): the drop also proposes a liability.
    const ruleLiabilities = (joiningId: string) =>
      prisma.vendorPayoutLiability.findMany({
        where: { payout: { joiningId } },
        select: { status: true, rule: true },
      });
    const original = await placed('2026-11-05', true);
    await drop(original.submissionId);
    const afterDrop = await held(original.joiningId);
    expect(afterDrop.status).toBe('DUE');
    expect(afterDrop.heldAt).not.toBeNull();
    expect(afterDrop.events.map((e) => e.kind)).toEqual([
      'CREATED',
      'HELD',
      'LIABILITY_RECORDED',
    ]);
    expect(await ruleLiabilities(original.joiningId)).toEqual([
      { status: 'PROPOSED', rule: 'PRO_RATA' },
    ]);

    const opened = await openedByDrop(original.joiningId);
    const replacement = await placed('2026-12-02', false);
    await post(c.manager, `/replacement-cases/${opened.id}/link`, {
      replacementJoiningId: replacement.joiningId,
    }).expect(200);
    const released = await held(original.joiningId);
    expect(released.status).toBe('DUE');
    expect(released.heldAt).toBeNull();
    // The replacement restores the original terms, so the rule's waiting liability is rejected.
    expect(await ruleLiabilities(original.joiningId)).toEqual([
      { status: 'REJECTED', rule: 'PRO_RATA' },
    ]);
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
      'LIABILITY_RECORDED',
      'RELEASED',
      'LIABILITY_REJECTED',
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
    const second = await openedByDrop(manual.joiningId);
    const replacement2 = await placed('2026-12-03', false);
    await post(c.manager, `/replacement-cases/${second.id}/link`, {
      replacementJoiningId: replacement2.joiningId,
    }).expect(200);
    expect((await held(manual.joiningId)).heldAt).not.toBeNull();
  });

  it('one seat, one payout and one incentive: a drop holds the incentive, the replacement joining restores the original and cancels its own (T-1747, T-1748)', async () => {
    const original = await placed('2026-11-07', true);
    const rule = await prisma.incentiveRule.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} rule`,
        roleScope: 'RECRUITER',
        kind: 'PER_JOINING',
        amountPaise: 100_000,
        activeFrom: toDbDate('2026-01-01'),
        active: false,
        createdById: boss.id,
      },
      select: { id: true },
    });
    ruleIds.push(rule.id);
    const incentiveOf = (joiningId: string, status: 'PENDING' | 'APPROVED') =>
      prisma.incentive.create({
        data: {
          ruleId: rule.id,
          recipientId: manager.id,
          joiningId,
          month: toDbDate('2026-11-01'),
          ruleName: 'Rule',
          kind: 'PER_JOINING',
          ratePaise: 100_000,
          amountPaise: 100_000,
          dueOn: toDbDate('2026-11-10'),
          status,
          ...(status === 'APPROVED'
            ? { approvedAt: new Date(), approvedById: boss.id }
            : {}),
        },
        select: { id: true },
      });
    const originalIncentive = await incentiveOf(original.joiningId, 'APPROVED');

    await drop(original.submissionId);
    // The drop sends the approved incentive back for approval; the client's default Pro rata rule (T-2367, D-22367)
    // then cuts it to the share of the period served, keeps the full amount for a restore and lifts the drop hold.
    const cut = await prisma.incentive.findUniqueOrThrow({
      where: { id: originalIncentive.id },
      select: {
        status: true,
        heldAt: true,
        approvedAt: true,
        amountPaise: true,
        amountBeforeDropPaise: true,
        events: { select: { kind: true } },
      },
    });
    expect(cut.status).toBe('PENDING');
    expect(cut.heldAt).toBeNull();
    expect(cut.approvedAt).toBeNull();
    expect(cut.amountBeforeDropPaise).toBe(100_000);
    expect(cut.amountPaise).toBeGreaterThan(0);
    expect(cut.amountPaise).toBeLessThan(100_000);
    expect(cut.events.map((e) => e.kind)).toContain('REDUCED');
    const listed = await request(app.getHttpServer())
      .get('/api/v1/incentives?pageSize=100')
      .set('Cookie', c.boss)
      .expect(200);
    expect(
      listed.body.items.find(
        (i: { id: string }) => i.id === originalIncentive.id,
      ).onHold,
    ).toBe(false);

    const opened = await openedByDrop(original.joiningId);
    // The replacement is a vendor candidate too, so it raised its own payout and has its own open incentive.
    const replacement = await placed('2026-12-04', true);
    const replacementIncentive = await incentiveOf(
      replacement.joiningId,
      'PENDING',
    );
    const ownPayout = await prisma.vendorPayout.findFirstOrThrow({
      where: { joiningId: replacement.joiningId },
      select: { status: true },
    });
    expect(ownPayout.status).toBe('DUE');

    await post(c.manager, `/replacement-cases/${opened.id}/link`, {
      replacementJoiningId: replacement.joiningId,
    }).expect(200);

    const payouts = await prisma.vendorPayout.findMany({
      where: { joiningId: { in: [original.joiningId, replacement.joiningId] } },
      select: { joiningId: true, status: true, heldAt: true },
    });
    const live = payouts.filter((p) => p.status !== 'CANCELLED');
    expect(live).toHaveLength(1);
    expect(live[0].joiningId).toBe(original.joiningId);
    expect(live[0].heldAt).toBeNull();

    const incentives = await prisma.incentive.findMany({
      where: { id: { in: [originalIncentive.id, replacementIncentive.id] } },
      select: { id: true, status: true, heldAt: true, amountPaise: true },
    });
    const byId = new Map(incentives.map((i) => [i.id, i]));
    // The cut is undone: the original amount is back (T-2367).
    expect(byId.get(originalIncentive.id)).toMatchObject({
      status: 'PENDING',
      heldAt: null,
      amountPaise: 100_000,
    });
    expect(byId.get(replacementIncentive.id)?.status).toBe('LAPSED');
    // Restored, so it can be approved again.
    await post(
      c.boss,
      `/incentives/${originalIncentive.id}/approve`,
      {},
    ).expect(200);
  });

  it('cancels with a reason, which a new case may follow', async () => {
    const original = await placed('2026-11-05', false);
    await drop(original.submissionId);
    const opened = await openedByDrop(original.joiningId);
    await post(c.manager, `/replacement-cases/${opened.id}/cancel`, {
      reason: '  ',
    }).expect(400);
    const cancelled = await post(
      c.manager,
      `/replacement-cases/${opened.id}/cancel`,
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

  // T-2062 (D-2192): the drop day must be inside the replacement days counted from the joining date.
  it('opens a case only for a drop inside the replacement days, with a written refusal outside', async () => {
    // The clause is copied onto the joining at Joined, so a short one is set before the placement.
    await prisma.requirement.update({
      where: { id: requirementId },
      data: { replacementDays: 5 },
    });
    let original: { submissionId: string; joiningId: string };
    try {
      original = await placed('2026-11-01', false);
    } finally {
      await prisma.requirement.update({
        where: { id: requirementId },
        data: { replacementDays: 3650 },
      });
    }
    await post(c.boss, `/submissions/${original.submissionId}/move`, {
      stage: 'DROPPED',
      droppedOn: '2026-11-07',
    }).expect(200);
    const late = await post(c.manager, '/replacement-cases', {
      joiningId: original.joiningId,
    }).expect(400);
    expect(late.body.message).toBe(
      'No replacement is owed: the candidate dropped on 7 Nov 2026, after the 5-day replacement period ended on 6 Nov 2026.',
    );
    const fix = (droppedOn: string) =>
      patch(c.manager, `/joinings/${original.joiningId}`, {
        joiningDate: '2026-11-01',
        droppedOn,
      }).expect(200);
    await fix('2026-10-31');
    const early = await post(c.manager, '/replacement-cases', {
      joiningId: original.joiningId,
    }).expect(400);
    expect(early.body.message).toMatch(/before the joining date 1 Nov 2026/);
    // Outside the period (late or early) the drop opened no case; a correction into it opens one (T-2365, D-22365).
    expect(
      await prisma.replacementCase.count({
        where: { originalJoiningId: original.joiningId },
      }),
    ).toBe(0);
    await fix('2026-11-06');
    expect((await openedByDrop(original.joiningId)).status).toBe('OPEN');
  });

  it('refuses a placement whose job has no approved replacement days', async () => {
    await prisma.requirement.update({
      where: { id: requirementId },
      data: { replacementDays: null },
    });
    let original: { submissionId: string; joiningId: string };
    try {
      original = await placed('2026-11-02', false);
    } finally {
      await prisma.requirement.update({
        where: { id: requirementId },
        data: { replacementDays: 3650 },
      });
    }
    await drop(original.submissionId);
    const res = await post(c.manager, '/replacement-cases', {
      joiningId: original.joiningId,
    }).expect(400);
    expect(res.body.message).toBe(
      'No replacement is owed: this job has no approved replacement days.',
    );
  });

  it('needs the client to have replacement deadline days when the JD has none', async () => {
    await prisma.client.update({
      where: { id: clientId },
      data: { replacementDeadlineDays: null },
    });
    try {
      const original = await placed('2026-11-06', false);
      await drop(original.submissionId);
      await prisma.requirement.update({
        where: { id: requirementId },
        data: { replacementDays: null },
      });
      await post(c.manager, '/replacement-cases', {
        joiningId: original.joiningId,
      }).expect(400);
    } finally {
      await prisma.client.update({
        where: { id: clientId },
        data: { replacementDeadlineDays: 5 },
      });
      await prisma.requirement.update({
        where: { id: requirementId },
        data: { replacementDays: 3650 },
      });
    }
  });

  // T-1746 (D-2360, FLOW-043): the JD's replacement days override the client's deadline.
  it("gives a new case the JD's replacement days as its deadline when the JD has them", async () => {
    await prisma.requirement.update({
      where: { id: requirementId },
      data: { replacementDays: 20 },
    });
    try {
      const original = await placed('2026-11-08', false);
      await drop(original.submissionId);
      const opened = await openedByDrop(original.joiningId);
      expect(opened.deadlineOn).toBe(addDays(TODAY, 20));
    } finally {
      await prisma.requirement.update({
        where: { id: requirementId },
        data: { replacementDays: 3650 },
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
    const { id } = await openedByDrop(original.joiningId);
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
    const setDeadline = (days: number) =>
      prisma.replacementCase.update({
        where: { id },
        data: { deadlineOn: toDbDate(addDays(TODAY, days)) },
      });

    // The hourly job (T-1719) writes the notices with nobody signed in: no request below touches the bell.

    await setDeadline(10);
    await sweep();
    expect(await keys()).toEqual([]);

    await setDeadline(3);
    await sweep();
    expect(await keys()).toEqual([`replacement:${id}:3`]);
    // Running the job again sends no second notice.
    await sweep();
    expect(await keys()).toEqual([`replacement:${id}:3`]);

    // The bell no longer writes notices: loading it adds nothing.
    await setDeadline(1);
    await get(c.boss, '/notifications/unread-count').expect(200);
    expect(await keys()).toEqual([`replacement:${id}:3`]);

    await sweep();
    await setDeadline(0);
    await sweep();
    await setDeadline(-2);
    await sweep();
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
    await sweep();
    expect(await keys()).toEqual([]);
  });

  it('a missed deadline alerts the Owner and Manager once and offers a liability on the dropped payout, held until approved (T-1700)', async () => {
    const original = await placed('2026-11-10', true, recruiter.id);
    await drop(original.submissionId);
    const { id } = await openedByDrop(original.joiningId);
    const overdueKey = `replacement-overdue:${id}`;
    const told = (userId: string) =>
      prisma.notification.count({
        where: { userId, kind: 'REPLACEMENT_OVERDUE', documentKey: overdueKey },
      });
    // On the due day nobody is told it was missed.
    await prisma.replacementCase.update({
      where: { id },
      data: { deadlineOn: toDbDate(TODAY) },
    });
    await sweep();
    expect(await told(manager.id)).toBe(0);
    await prisma.replacementCase.update({
      where: { id },
      data: { deadlineOn: toDbDate(addDays(TODAY, -1)) },
    });
    await sweep();
    await sweep();
    expect(await told(manager.id)).toBe(1);
    expect(await told(boss.id)).toBe(1);
    expect(await told(recruiter.id)).toBe(0);
    expect(await told(accounts.id)).toBe(0);

    // The dropped placement's payout, found by its joining in each caller's payout scope.
    const payouts = (cookie: string) =>
      get(cookie, `/vendor-payouts?joiningId=${original.joiningId}`);
    const mine = await payouts(c.manager).expect(200);
    expect(mine.body.items).toHaveLength(1);
    const payout = mine.body.items[0] as {
      id: string;
      adjustmentPaise: number;
    };
    expect((await payouts(c.recruiter)).status).toBe(403);
    await get(c.manager, '/vendor-payouts?joiningId=nope').expect(400);

    // The drop already proposed the client's Pro rata liability (T-2367, D-22367): it waits for a decision and deducts
    // nothing yet, and a second one by hand is refused.
    const recorded = await prisma.vendorPayoutLiability.findFirstOrThrow({
      where: { payoutId: payout.id },
      select: { id: true, status: true, rule: true },
    });
    expect(recorded).toMatchObject({ status: 'PROPOSED', rule: 'PRO_RATA' });
    await post(c.boss, `/vendor-payouts/${payout.id}/liabilities`, {
      reason: 'REPLACED',
      droppedOn: TODAY,
    }).expect(409);
    const before = await prisma.vendorPayoutAdjustment.count({
      where: { payoutId: payout.id },
    });
    expect(before).toBe(0);
    await post(
      c.manager,
      `/vendor-payouts/liabilities/${recorded.id}/approve`,
    ).expect(200);
    expect(
      await prisma.vendorPayoutAdjustment.count({
        where: { payoutId: payout.id },
      }),
    ).toBe(1);
  });

  it('tells the assigned Recruiter and the Manager, never another Recruiter or Accounts (T-1719)', async () => {
    const original = await placed('2026-11-08', false, recruiter.id);
    await drop(original.submissionId);
    const { id } = await openedByDrop(original.joiningId);
    await prisma.replacementCase.update({
      where: { id },
      data: { deadlineOn: toDbDate(addDays(TODAY, 3)) },
    });
    await sweep();
    const told = async (userId: string) =>
      prisma.notification.count({
        where: { userId, documentKey: `replacement:${id}:3` },
      });
    expect(await told(recruiter.id)).toBe(1);
    expect(await told(manager.id)).toBe(1);
    expect(await told(boss.id)).toBe(1);
    expect(await told(recruiter2.id)).toBe(0);
    expect(await told(accounts.id)).toBe(0);
    // Two runs at once (several API instances) still tell each person once.
    await Promise.all([sweep(), sweep()]);
    expect(await told(recruiter.id)).toBe(1);
    expect(await told(manager.id)).toBe(1);
  });

  it('emails the recruiter, vendor and Manager on request, only inside scope and only while open (T-1719)', async () => {
    const original = await placed('2026-11-09', true, recruiter.id);
    await drop(original.submissionId);
    const { id } = await openedByDrop(original.joiningId);
    const url = `/replacement-cases/${id}/email-reminder`;

    // Moves to Joined mail their own confirmation; start counting after them.
    sentMail.length = 0;
    await post(c.accounts, url).expect(403);
    await post(c.recruiter2, url).expect(404);
    expect(sentMail).toHaveLength(0);

    const res = await post(c.recruiter, url).expect(200);
    expect(res.body.recipients).toBe(3);
    const mail = sentMail[0]!;
    expect(JSON.stringify(mail.to)).toContain(recruiter.email);
    expect(JSON.stringify(mail.to)).toContain(
      `deepa.vendor.${run}@example.test`,
    );
    expect(JSON.stringify(mail.cc)).toContain(manager.email);
    expect(String(mail.subject)).toContain('Replacement due');

    // The log says who sent it and to whom; the list shows the last accepted one (round 2, D-1743).
    const logged = await prisma.replacementReminderEmail.findMany({
      where: { replacementCaseId: id },
    });
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ sentById: recruiter.id, status: 'SENT' });
    expect(logged[0]!.toEmails).toContain(recruiter.email);
    const listed = await get(c.manager, '/replacement-cases').expect(200);
    const mine = (
      listed.body.items as { id: string; lastReminder: unknown }[]
    ).find((i) => i.id === id);
    expect(mine?.lastReminder).toMatchObject({ by: { id: recruiter.id } });

    relayRefuses = true;
    await post(c.manager, url).expect(502);
    relayRefuses = false;
    expect(
      await prisma.replacementReminderEmail.count({
        where: { replacementCaseId: id, status: 'FAILED' },
      }),
    ).toBe(1);

    const saved = process.env.SMTP_HOST;
    process.env.SMTP_HOST = '';
    await post(c.manager, url).expect(409);
    process.env.SMTP_HOST = saved;

    // The full send history, newest first, the refused attempt with its reason (T-1804).
    const history = await get(
      c.manager,
      `/replacement-cases/${id}/emails`,
    ).expect(200);
    expect(history.body.total).toBe(2);
    const [failed, sent] = history.body.items as {
      status: string;
      error: string | null;
      by: { id: string };
      to: string;
      cc: string;
    }[];
    expect(failed).toMatchObject({ status: 'FAILED', by: { id: manager.id } });
    expect(failed!.error).toBeTruthy();
    expect(sent).toMatchObject({
      status: 'SENT',
      error: null,
      by: { id: recruiter.id },
    });
    expect(sent!.to).toContain(recruiter.email);
    expect(sent!.cc).toContain(manager.email);
    const paged = await get(
      c.manager,
      `/replacement-cases/${id}/emails?pageSize=1&page=2`,
    ).expect(200);
    expect(paged.body.items).toHaveLength(1);
    // The recruiter who placed the candidate reads it; another recruiter and Accounts do not.
    await get(c.recruiter, `/replacement-cases/${id}/emails`).expect(200);
    await get(c.recruiter2, `/replacement-cases/${id}/emails`).expect(404);
    await get(c.accounts, `/replacement-cases/${id}/emails`).expect(403);

    await post(c.manager, `/replacement-cases/${id}/cancel`, {
      reason: 'Closed.',
    }).expect(200);
    await post(c.manager, url).expect(409);
  });
});
