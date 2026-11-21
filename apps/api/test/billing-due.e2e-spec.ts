import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { ensureCompanySettings } from './company-settings-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

type Due = {
  joiningId: string;
  joiningDate: string;
  billingDays: number;
  maturesOn: string;
  status: 'DUE' | 'UPCOMING';
  daysToMaturity: number;
  candidate: { name: string };
  feePaise: number | null;
};

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-802 (F-020, D-137): billing days snapshotted on the joining, maturity date, the due list.
describe('Billing due (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clientIds: string[] = [];
  const TODAY = indiaDay(new Date());

  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let cookies: Record<
    'boss' | 'manager' | 'otherManager' | 'accounts' | 'tl' | 'recruiter',
    string
  >;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'post' | 'patch',
    cookie: string,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function makeClient(
    options: {
      billingDays?: number | null;
      feeModel?: 'PER_JOINING' | 'PER_SELECTION';
      managerId?: string;
    } = {},
  ) {
    const client = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        gstin: '27BBBBB1111B1Z5',
        address: '7 Sample Lane, Pune, Maharashtra 411002',
        feePaise: 3_600_000,
        billingDays:
          options.billingDays === undefined ? 30 : options.billingDays,
        feeModel: options.feeModel ?? 'PER_JOINING',
        managerId: options.managerId ?? manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    return client;
  }

  /** A candidate placed with `client` at SELECTED, ready for `POST /joinings`. */
  async function selected(client: { id: string }) {
    const name = `Deepa ${randomUUID().slice(0, 8)}`;
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name,
        phone: randomPhone(),
        ownerId: recruiter.id,
      },
      select: { id: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        createdById: manager.id,
      },
      select: { id: true },
    });
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: requirement.id,
        ownerId: recruiter.id,
        stage: 'SELECTED',
      },
      select: { id: true },
    });
    return { name, submissionId: submission.id };
  }

  /** Schedules the joining through the API and moves the candidate to Joined, as the pipeline does. */
  async function joined(client: { id: string }, joiningDate: string) {
    const s = await selected(client);
    const res = await send('post', cookies.manager, '/joinings', {
      submissionId: s.submissionId,
      joiningDate,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    await prisma.submission.update({
      where: { id: s.submissionId },
      data: { stage: 'JOINED' },
    });
    return { ...s, joining: res.body as { id: string } };
  }

  async function dueOf(
    clientId: string,
    query = '',
    cookie = cookies.accounts,
  ) {
    const res = await get(
      cookie,
      `/invoices/billing-due?clientId=${clientId}${query}`,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as {
      items: Due[];
      total: number;
      dueCount: number;
      upcomingCount: number;
    };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    await ensureCompanySettings(prisma);
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    cookies = {
      boss: await sessionFor(boss),
      manager: await sessionFor(manager),
      otherManager: await sessionFor(otherManager),
      accounts: await sessionFor(accounts),
      tl: await sessionFor(tl),
      recruiter: await sessionFor(recruiter),
    };
  });

  afterAll(async () => {
    const mine = { clientId: { in: clientIds } };
    await prisma.invoiceVoid.deleteMany({ where: { invoice: mine } });
    await prisma.invoiceLine.deleteMany({ where: { invoice: mine } });
    await prisma.invoice.deleteMany({ where: mine });
    const submissions = { requirement: { clientId: { in: clientIds } } };
    await prisma.joiningChange.deleteMany({
      where: { joining: { submission: submissions } },
    });
    await prisma.joiningBillingChange.deleteMany({
      where: { joining: { submission: submissions } },
    });
    await prisma.joining.deleteMany({ where: { submission: submissions } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: submissions },
    });
    await prisma.submission.deleteMany({ where: submissions });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('a joining shows its billing days and maturity date', () => {
    it("copies the client's days when scheduled and answers joining date + days (201)", async () => {
      const client = await makeClient({ billingDays: 30 });
      const p = await joined(client, addDays(TODAY, 2));
      const res = await get(
        cookies.manager,
        `/joinings/${p.joining.id}`,
      ).expect(200);
      expect(res.body).toMatchObject({
        billingDays: 30,
        maturesOn: addDays(TODAY, 32),
      });
    });

    it('a client with no billing days gives a joining that matures on its joining date', async () => {
      const client = await makeClient({ billingDays: null });
      const p = await joined(client, addDays(TODAY, 2));
      expect(p.joining).toMatchObject({
        billingDays: 0,
        maturesOn: addDays(TODAY, 2),
      });
    });

    it('keeps the days after the client changes them', async () => {
      const client = await makeClient({ billingDays: 30 });
      const p = await joined(client, addDays(TODAY, 2));
      await prisma.client.update({
        where: { id: client.id },
        data: { billingDays: 90 },
      });
      const res = await get(
        cookies.manager,
        `/joinings/${p.joining.id}`,
      ).expect(200);
      expect(res.body).toMatchObject({
        billingDays: 30,
        maturesOn: addDays(TODAY, 32),
      });
      const due = await dueOf(client.id);
      expect(due.items[0]).toMatchObject({ billingDays: 30 });
    });

    it('a moved joining date moves the maturity date, in the joining and on the due list', async () => {
      const client = await makeClient({ billingDays: 30 });
      const p = await joined(client, addDays(TODAY, 2));
      const moved = await send(
        'patch',
        cookies.manager,
        `/joinings/${p.joining.id}`,
        { joiningDate: addDays(TODAY, 9), note: 'Notice period' },
      );
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      expect(moved.body).toMatchObject({
        billingDays: 30,
        maturesOn: addDays(TODAY, 39),
      });
      const due = await dueOf(client.id);
      expect(due.items).toHaveLength(1);
      expect(due.items[0]).toMatchObject({
        joiningDate: addDays(TODAY, 9),
        maturesOn: addDays(TODAY, 39),
      });
    });
  });

  describe('GET /invoices/billing-due', () => {
    it('carries the expected invoice: fee, due day from credit days and the JD replacement end (T-1736)', async () => {
      const client = await makeClient({ billingDays: 10 });
      await prisma.client.update({
        where: { id: client.id },
        data: { creditDays: 15 },
      });
      const p = await joined(client, addDays(TODAY, -12));
      const res = await dueOf(client.id);
      expect(res.items).toHaveLength(1);
      expect(
        (res.items[0] as unknown as { expected: unknown }).expected,
      ).toMatchObject({
        amountPaise: 3_600_000,
        basis: 'CLIENT',
        invoiceOn: addDays(TODAY, -2),
        dueOn: addDays(TODAY, 13),
        daysToDue: 13,
        replacementEndsOn: null,
        replacementOpen: false,
      });
      expect(p.name).toBeTruthy();
    });

    /** Sets the JD commercial on the placement's requirement, and the CTC on the joining. */
    async function commercial(
      p: { submissionId: string; joining: { id: string } },
      jd: {
        feePaise?: number | null;
        feePercentBp?: number | null;
        replacementDays?: number | null;
        approvalStatus?: 'APPROVED' | 'PENDING';
      },
      annualCtcPaise?: number,
    ) {
      const sub = await prisma.submission.findUniqueOrThrow({
        where: { id: p.submissionId },
        select: { requirementId: true },
      });
      await prisma.requirement.update({
        where: { id: sub.requirementId },
        data: jd,
      });
      if (annualCtcPaise !== undefined) {
        await prisma.joining.update({
          where: { id: p.joining.id },
          data: { annualCtcPaise },
        });
      }
    }

    async function expectedOf(clientId: string) {
      const res = await dueOf(clientId);
      expect(res.items).toHaveLength(1);
      return (
        res.items[0] as unknown as {
          expected: {
            amountPaise: number | null;
            basis: string | null;
            replacementEndsOn: string | null;
            replacementOpen: boolean;
            reminderOn: string;
            reminderHeld: boolean;
          };
        }
      ).expected;
    }

    it('an approved JD flat fee beats the client fee and its replacement period is dated (T-1736)', async () => {
      const client = await makeClient({ billingDays: 10 });
      const p = await joined(client, addDays(TODAY, -12));
      await commercial(p, { feePaise: 4_200_000, replacementDays: 90 });
      expect(await expectedOf(client.id)).toMatchObject({
        amountPaise: 4_200_000,
        basis: 'JD_FLAT',
        replacementEndsOn: addDays(TODAY, 78),
        replacementOpen: true,
      });
    });

    it('an open replacement period holds the reminder but not a manual raise (T-2310, D-22310)', async () => {
      const client = await makeClient({ billingDays: 10 });
      const p = await joined(client, addDays(TODAY, -12));
      await commercial(p, { feePaise: 4_200_000, replacementDays: 90 });
      const expected = await expectedOf(client.id);
      expect(expected).toMatchObject({
        replacementOpen: true,
        reminderHeld: true,
        reminderOn: addDays(TODAY, 79),
      });
      const raised = await send('post', cookies.accounts, '/invoices', {
        clientId: client.id,
        joiningIds: [p.joining.id],
      });
      expect(raised.status, JSON.stringify(raised.body)).toBe(201);
    });

    it('an approved JD percent works off the offered CTC (T-1736)', async () => {
      const client = await makeClient({ billingDays: 10 });
      const p = await joined(client, addDays(TODAY, -12));
      await commercial(p, { feePercentBp: 1000 }, 50_000_000);
      expect(await expectedOf(client.id)).toMatchObject({
        amountPaise: 5_000_000,
        basis: 'JD_PERCENT',
      });
    });

    it('a JD that is not approved yet adds nothing: the client fee, no replacement end (T-1736)', async () => {
      const client = await makeClient({ billingDays: 10 });
      const p = await joined(client, addDays(TODAY, -12));
      await commercial(
        p,
        {
          feePaise: 4_200_000,
          feePercentBp: 1000,
          replacementDays: 90,
          approvalStatus: 'PENDING',
        },
        50_000_000,
      );
      expect(await expectedOf(client.id)).toMatchObject({
        amountPaise: 3_600_000,
        basis: 'CLIENT',
        replacementEndsOn: null,
        replacementOpen: false,
      });
    });

    it('the raise bills the expected amount: a JD percent of CTC, not the flat fee (T-1796)', async () => {
      const client = await makeClient({ billingDays: 10 });
      const p = await joined(client, addDays(TODAY, -12));
      await commercial(p, { feePercentBp: 1000 }, 50_000_000);
      const due = await dueOf(client.id);
      expect(due.items[0].feePaise).toBe(5_000_000);
      const raised = await send('post', cookies.accounts, '/invoices', {
        clientId: client.id,
        joiningIds: [p.joining.id],
      });
      expect(raised.status, JSON.stringify(raised.body)).toBe(201);
      expect(raised.body.lines[0].feePaise).toBe(5_000_000);
      expect(raised.body.subtotalPaise).toBe(5_000_000);
    });

    it('a move to Joined copies the JD commercial, so a later JD edit moves nothing (T-1798)', async () => {
      const client = await makeClient({ billingDays: 10 });
      const s = await selected(client);
      const made = await send('post', cookies.manager, '/joinings', {
        submissionId: s.submissionId,
        joiningDate: addDays(TODAY, -12),
      });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const p = { ...s, joining: made.body as { id: string } };
      await commercial(
        p,
        { feePercentBp: 1000, feePaise: 4_200_000, replacementDays: 90 },
        50_000_000,
      );
      const moved = await send(
        'post',
        cookies.manager,
        `/submissions/${s.submissionId}/move`,
        { stage: 'JOINED' },
      );
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      // The JD is edited after Joined: a higher percent, no replacement days.
      await commercial(
        p,
        { feePercentBp: 2000, feePaise: 9_000_000, replacementDays: 10 },
        undefined,
      );
      expect(await expectedOf(client.id)).toMatchObject({
        amountPaise: 5_000_000,
        basis: 'JD_PERCENT',
        replacementEndsOn: addDays(TODAY, 78),
      });
      const raised = await send('post', cookies.accounts, '/invoices', {
        clientId: client.id,
        joiningIds: [p.joining.id],
      });
      expect(raised.status, JSON.stringify(raised.body)).toBe(201);
      expect(raised.body.lines[0].feePaise).toBe(5_000_000);
    });

    it('a move to Joined copies the fee basis and take-home, so a later client or joining edit moves nothing (T-2111, D-2380)', async () => {
      const client = await makeClient({ billingDays: 10 });
      await prisma.client.update({
        where: { id: client.id },
        data: { feeCtcBasis: 'TAKE_HOME' },
      });
      const s = await selected(client);
      const made = await send('post', cookies.manager, '/joinings', {
        submissionId: s.submissionId,
        joiningDate: addDays(TODAY, -12),
        monthlyTakeHomePaise: 4_000_000,
      });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const p = { ...s, joining: made.body as { id: string } };
      await commercial(p, { feePercentBp: 1000 }, 60_000_000);
      const moved = await send(
        'post',
        cookies.manager,
        `/submissions/${s.submissionId}/move`,
        { stage: 'JOINED' },
      );
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      // 10% of the ₹40,000 take-home.
      expect(await expectedOf(client.id)).toMatchObject({
        amountPaise: 400_000,
        basis: 'JD_PERCENT',
      });
      // After Joined the client moves to the annual CTC and the take-home is edited: the copy holds.
      await prisma.client.update({
        where: { id: client.id },
        data: { feeCtcBasis: null },
      });
      const edited = await http()
        .patch(`/api/v1/joinings/${p.joining.id}`)
        .set('Cookie', cookies.manager)
        .set('X-Requested-With', 'fetch')
        .send({
          joiningDate: addDays(TODAY, -12),
          monthlyTakeHomePaise: 9_000_000,
        });
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect(await expectedOf(client.id)).toMatchObject({
        amountPaise: 400_000,
      });
      const raised = await send('post', cookies.accounts, '/invoices', {
        clientId: client.id,
        joiningIds: [p.joining.id],
      });
      expect(raised.status, JSON.stringify(raised.body)).toBe(201);
      expect(raised.body.lines[0].feePaise).toBe(400_000);
    });

    it('a take-home entered after Joined still prices the joining, on the basis copied at Joined (T-2111, D-2380)', async () => {
      const client = await makeClient({ billingDays: 10 });
      await prisma.client.update({
        where: { id: client.id },
        data: { feeCtcBasis: 'TAKE_HOME' },
      });
      const s = await selected(client);
      const made = await send('post', cookies.manager, '/joinings', {
        submissionId: s.submissionId,
        joiningDate: addDays(TODAY, -12),
      });
      const p = { ...s, joining: made.body as { id: string } };
      await commercial(p, { feePercentBp: 1000 }, 60_000_000);
      await send(
        'post',
        cookies.manager,
        `/submissions/${s.submissionId}/move`,
        { stage: 'JOINED' },
      ).expect(200);
      await prisma.client.update({
        where: { id: client.id },
        data: { feeCtcBasis: 'MONTHLY_CTC' },
      });
      await prisma.joining.update({
        where: { id: p.joining.id },
        data: { monthlyTakeHomePaise: 3_000_000 },
      });
      expect(await expectedOf(client.id)).toMatchObject({
        amountPaise: 300_000,
        basis: 'JD_PERCENT',
      });
    });

    it('a JD that was not approved at Joined snapshots no commercial: the client fee holds (T-1798)', async () => {
      const client = await makeClient({ billingDays: 10 });
      const s = await selected(client);
      const made = await send('post', cookies.manager, '/joinings', {
        submissionId: s.submissionId,
        joiningDate: addDays(TODAY, -12),
      });
      const p = { ...s, joining: made.body as { id: string } };
      await commercial(
        p,
        { feePaise: 4_200_000, approvalStatus: 'PENDING' },
        undefined,
      );
      const moved = await send(
        'post',
        cookies.manager,
        `/submissions/${s.submissionId}/move`,
        { stage: 'JOINED' },
      );
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      // Approving later does not change a placement already made.
      await commercial(p, { approvalStatus: 'APPROVED' }, undefined);
      expect(await expectedOf(client.id)).toMatchObject({
        amountPaise: 3_600_000,
        basis: 'CLIENT',
      });
    });

    it('lists upcoming and due placements soonest first, with days left and the fee', async () => {
      const client = await makeClient({ billingDays: 30 });
      const upcoming = await joined(client, addDays(TODAY, -10));
      const today = await joined(client, addDays(TODAY, -30));
      const past = await joined(client, addDays(TODAY, -45));
      const res = await dueOf(client.id);
      expect(res.total).toBe(3);
      expect(res.dueCount).toBe(2);
      expect(res.upcomingCount).toBe(1);
      expect(res.items.map((i) => [i.candidate.name, i.status])).toEqual([
        [past.name, 'DUE'],
        [today.name, 'DUE'],
        [upcoming.name, 'UPCOMING'],
      ]);
      expect(res.items.map((i) => i.daysToMaturity)).toEqual([-15, 0, 20]);
      expect(res.items[0]).toMatchObject({
        billingDays: 30,
        maturesOn: addDays(TODAY, -15),
        feePaise: 3_600_000,
      });
    });

    it('filters by status and keeps both counts', async () => {
      const client = await makeClient({ billingDays: 30 });
      await joined(client, addDays(TODAY, -10));
      await joined(client, addDays(TODAY, -40));
      const due = await dueOf(client.id, '&status=DUE');
      expect(due).toMatchObject({ total: 1, dueCount: 1, upcomingCount: 1 });
      expect(due.items.map((i) => i.status)).toEqual(['DUE']);
      const upcoming = await dueOf(client.id, '&status=UPCOMING');
      expect(upcoming).toMatchObject({
        total: 1,
        dueCount: 1,
        upcomingCount: 1,
      });
      expect(upcoming.items.map((i) => i.status)).toEqual(['UPCOMING']);
    });

    it('pages on the server', async () => {
      const client = await makeClient({ billingDays: 0 });
      for (let i = 0; i < 3; i += 1) await joined(client, addDays(TODAY, -i));
      const page = await dueOf(client.id, '&pageSize=2&page=2');
      expect(page).toMatchObject({ total: 3, page: 2, pageSize: 2 });
      expect(page.items).toHaveLength(1);
    });

    it('searches the candidate and leaves a placement out once it is on a live invoice', async () => {
      const client = await makeClient({ billingDays: 0 });
      const a = await joined(client, addDays(TODAY, -5));
      const b = await joined(client, addDays(TODAY, -4));
      const found = await dueOf(client.id, `&q=${encodeURIComponent(a.name)}`);
      expect(found.items.map((i) => i.candidate.name)).toEqual([a.name]);
      const raised = await send('post', cookies.accounts, '/invoices', {
        clientId: client.id,
        joiningIds: [a.joining.id],
      });
      expect(raised.status, JSON.stringify(raised.body)).toBe(201);
      const after = await dueOf(client.id);
      expect(after.items.map((i) => i.candidate.name)).toEqual([b.name]);
    });

    it('its due rows are the per-joining rows of the billable list', async () => {
      const client = await makeClient({ billingDays: 10 });
      await joined(client, addDays(TODAY, -3));
      await joined(client, addDays(TODAY, -20));
      await joined(client, addDays(TODAY, -15));
      const due = await dueOf(client.id, '&status=DUE');
      const billable = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${client.id}`,
      ).expect(200);
      expect(due.items.map((i) => i.joiningId)).toEqual(
        (billable.body.items as { joiningId: string }[]).map(
          (i) => i.joiningId,
        ),
      );
    });

    it('leaves out a client billed per selection and a candidate who is not at Joined', async () => {
      const perSelection = await makeClient({ feeModel: 'PER_SELECTION' });
      await joined(perSelection, addDays(TODAY, -40));
      expect((await dueOf(perSelection.id)).total).toBe(0);
      const client = await makeClient();
      const p = await joined(client, addDays(TODAY, -40));
      await prisma.submission.update({
        where: { id: p.submissionId },
        data: { stage: 'DROPPED' },
      });
      expect((await dueOf(client.id)).total).toBe(0);
    });

    it('refuses to raise a joining before its maturity date and says from when', async () => {
      const client = await makeClient({ billingDays: 30 });
      const p = await joined(client, addDays(TODAY, -10));
      const res = await send('post', cookies.accounts, '/invoices', {
        clientId: client.id,
        joiningIds: [p.joining.id],
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toContain('can be billed from');
    });
  });

  // T-806 (D-140): the Owner and Accounts override the days of one placement.
  describe('PATCH /joinings/:id/billing-days', () => {
    const setDays = (
      cookie: string,
      id: string,
      billingDays: unknown,
      extra = {},
    ) =>
      send('patch', cookie, `/joinings/${id}/billing-days`, {
        billingDays,
        ...extra,
      });

    it('Accounts sets the days: maturity, due list and billable list follow, and the change is logged', async () => {
      const client = await makeClient({ billingDays: 30 });
      const p = await joined(client, addDays(TODAY, -10));
      expect((await dueOf(client.id)).items[0]).toMatchObject({
        status: 'UPCOMING',
        billingDays: 30,
      });
      const res = await setDays(cookies.accounts, p.joining.id, 10, {
        note: 'Agreed with the client',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toEqual({
        id: p.joining.id,
        billingDays: 10,
        maturesOn: TODAY,
      });
      const due = await dueOf(client.id);
      expect(due.items[0]).toMatchObject({
        billingDays: 10,
        maturesOn: TODAY,
        status: 'DUE',
        daysToMaturity: 0,
      });
      const billable = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${client.id}`,
      ).expect(200);
      expect(
        (billable.body.items as { joiningId: string }[]).map(
          (i) => i.joiningId,
        ),
      ).toEqual([p.joining.id]);
      const joining = await get(
        cookies.manager,
        `/joinings/${p.joining.id}`,
      ).expect(200);
      expect(joining.body).toMatchObject({ billingDays: 10, maturesOn: TODAY });
      const log = await prisma.joiningBillingChange.findMany({
        where: { joiningId: p.joining.id },
      });
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({
        fromDays: 30,
        toDays: 10,
        changedById: accounts.id,
        note: 'Agreed with the client',
      });
    });

    it('the Owner can set it too, and a later raise honours the new days', async () => {
      const client = await makeClient({ billingDays: 30 });
      const p = await joined(client, addDays(TODAY, -40));
      await setDays(cookies.boss, p.joining.id, 60).expect(200);
      const refused = await send('post', cookies.accounts, '/invoices', {
        clientId: client.id,
        joiningIds: [p.joining.id],
      });
      expect(refused.status).toBe(400);
      expect(refused.body.message).toContain('can be billed from');
      await setDays(cookies.boss, p.joining.id, 0).expect(200);
      const raised = await send('post', cookies.accounts, '/invoices', {
        clientId: client.id,
        joiningIds: [p.joining.id],
      });
      expect(raised.status, JSON.stringify(raised.body)).toBe(201);
    });

    it('a client edit and a moved joining date leave the override alone', async () => {
      const client = await makeClient({ billingDays: 30 });
      const p = await joined(client, addDays(TODAY, 2));
      await setDays(cookies.accounts, p.joining.id, 5).expect(200);
      await prisma.client.update({
        where: { id: client.id },
        data: { billingDays: 90 },
      });
      const moved = await send(
        'patch',
        cookies.manager,
        `/joinings/${p.joining.id}`,
        {
          joiningDate: addDays(TODAY, 9),
        },
      );
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      expect(moved.body).toMatchObject({
        billingDays: 5,
        maturesOn: addDays(TODAY, 14),
      });
    });

    it('logs every change in order, from the days it held', async () => {
      const client = await makeClient({ billingDays: 30 });
      const p = await joined(client, addDays(TODAY, 2));
      await setDays(cookies.accounts, p.joining.id, 15).expect(200);
      await setDays(cookies.boss, p.joining.id, 0).expect(200);
      const log = await prisma.joiningBillingChange.findMany({
        where: { joiningId: p.joining.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(log.map((l) => [l.fromDays, l.toDays, l.changedById])).toEqual([
        [30, 15, accounts.id],
        [15, 0, boss.id],
      ]);
    });

    it('refuses the same days, one out of range or not whole, and a body with no days (400), logging nothing', async () => {
      const client = await makeClient({ billingDays: 30 });
      const p = await joined(client, addDays(TODAY, 2));
      for (const bad of [30, -1, 3651, 1.5, '12', null]) {
        await setDays(cookies.accounts, p.joining.id, bad).expect(400);
      }
      await send(
        'patch',
        cookies.accounts,
        `/joinings/${p.joining.id}/billing-days`,
        {},
      ).expect(400);
      await setDays(cookies.accounts, p.joining.id, 3650).expect(200);
      expect(
        await prisma.joiningBillingChange.count({
          where: { joiningId: p.joining.id },
        }),
      ).toBe(1);
    });

    it('is 409 once the placement is on a live invoice, and editable again after a void', async () => {
      const client = await makeClient({ billingDays: 0 });
      const p = await joined(client, addDays(TODAY, -5));
      const raised = await send('post', cookies.accounts, '/invoices', {
        clientId: client.id,
        joiningIds: [p.joining.id],
      });
      expect(raised.status, JSON.stringify(raised.body)).toBe(201);
      const refused = await setDays(cookies.accounts, p.joining.id, 20);
      expect(refused.status).toBe(409);
      expect(refused.body.message).toContain('already on an invoice');
      const voided = await send(
        'post',
        cookies.accounts,
        `/invoices/${raised.body.id}/void`,
        {
          reason: 'Raised on the wrong placement',
        },
      );
      expect(voided.status, JSON.stringify(voided.body)).toBe(200);
      await setDays(cookies.accounts, p.joining.id, 20).expect(200);
    });

    it('is 400 for a client billed per selection: its days are the clients', async () => {
      const client = await makeClient({ feeModel: 'PER_SELECTION' });
      const p = await joined(client, addDays(TODAY, 2));
      const res = await setDays(cookies.accounts, p.joining.id, 5);
      expect(res.status).toBe(400);
      expect(res.body.message).toContain('billed per selection');
    });

    it('is 403 for a Manager (even of the client), a Team Lead and a Recruiter, and changes nothing', async () => {
      const client = await makeClient({
        billingDays: 30,
        managerId: manager.id,
      });
      const p = await joined(client, addDays(TODAY, 2));
      for (const cookie of [
        cookies.manager,
        cookies.otherManager,
        cookies.tl,
        cookies.recruiter,
      ]) {
        await setDays(cookie, p.joining.id, 5).expect(403);
      }
      const joining = await get(
        cookies.boss,
        `/joinings/${p.joining.id}`,
      ).expect(200);
      expect(joining.body.billingDays).toBe(30);
      expect(
        await prisma.joiningBillingChange.count({
          where: { joiningId: p.joining.id },
        }),
      ).toBe(0);
    });

    it('is 404 for an unknown joining and one of an archived candidate, 400 for a bad id, 401 without a session', async () => {
      await setDays(cookies.accounts, randomUUID(), 5).expect(404);
      const client = await makeClient({ billingDays: 30 });
      const p = await joined(client, addDays(TODAY, 2));
      await prisma.submission.update({
        where: { id: p.submissionId },
        data: { archivedAt: new Date() },
      });
      await setDays(cookies.accounts, p.joining.id, 5).expect(404);
      await setDays(cookies.accounts, 'nope', 5).expect(400);
      await http()
        .patch(`/api/v1/joinings/${p.joining.id}/billing-days`)
        .set('X-Requested-With', 'fetch')
        .send({ billingDays: 5 })
        .expect(401);
    });
  });

  describe('who sees the due list', () => {
    it('Owner and Accounts see every client, a Manager only their own clients, other roles are 403', async () => {
      const client = await makeClient({ managerId: manager.id });
      const p = await joined(client, addDays(TODAY, -40));
      for (const cookie of [cookies.boss, cookies.accounts, cookies.manager]) {
        const res = await dueOf(client.id, '', cookie);
        expect(res.items.map((i) => i.joiningId)).toEqual([p.joining.id]);
      }
      expect((await dueOf(client.id, '', cookies.otherManager)).total).toBe(0);
      for (const cookie of [cookies.tl, cookies.recruiter]) {
        await get(cookie, `/invoices/billing-due?clientId=${client.id}`).expect(
          403,
        );
      }
    });

    it('rejects an unknown status and a bad client id (400)', async () => {
      await get(cookies.accounts, '/invoices/billing-due?status=LATE').expect(
        400,
      );
      await get(cookies.accounts, '/invoices/billing-due?clientId=nope').expect(
        400,
      );
    });

    it('needs a session (401)', async () => {
      await http().get('/api/v1/invoices/billing-due').expect(401);
    });
  });
});
