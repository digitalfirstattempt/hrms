import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Stage } from '@fa/shared';
import request from 'supertest';
import {
  addDays,
  indiaDay,
  indiaDayStart,
  toDbDate,
} from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  COMPANY_GSTIN,
  COMPANY_STATUTORY,
  ensureCompanySettings,
  restoreCompanySettings,
} from './company-settings-fixture.js';
import { backdatedDays } from './invoice-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/** Same state code (27) as the company's GSTIN: CGST + SGST. */
const GSTIN_SAME_STATE = '27BBBBB1111B1Z5';
/** State code 29: IGST. */
const GSTIN_OTHER_STATE = '29BBBBB1111B1Z6';

type BillableJoining = {
  feeModel: 'PER_JOINING' | 'PER_SELECTION';
  submissionId: string;
  joiningId: string | null;
  joiningDate: string | null;
  selectedOn: string | null;
  billableFrom: string;
  candidate: { name: string };
  client: { id: string; billingDays: number | null };
  feePaise: number | null;
  blockedReason: string | null;
};

type Statutory = {
  companyName: string | null;
  companyAddress: string | null;
  companyPan: string | null;
  clientAddress: string | null;
  clientPan: string | null;
  placeOfSupply: string | null;
  sacCode: string | null;
  totalInWords: string | null;
  bankHolder: string | null;
  bankName: string | null;
  bankBranch: string | null;
  bankAccountNumber: string | null;
  bankIfsc: string | null;
  terms: string | null;
  signatoryName: string | null;
  signatoryTitle: string | null;
};

type Invoice = {
  id: string;
  code: number;
  number: string;
  statutory: Statutory;
  client: { id: string; name: string };
  clientGstin: string;
  companyGstin: string;
  interState: boolean;
  invoiceDate: string;
  dueDate: string;
  subtotalPaise: number;
  gstRatePercent: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  outstandingPaise: number;
  status: string;
  standing: string;
  lineCount: number;
  notes: string | null;
  lines: {
    joiningId: string | null;
    submissionId: string | null;
    joiningDate: string | null;
    selectedOn: string | null;
    candidateName: string;
    requirementTitle: string;
    feePaise: number;
    sacCode: string | null;
  }[];
  voided: { reason: string; voidedBy: { id: string } } | null;
};

function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-501 (D-038): invoices raised from joinings.
describe('Invoices (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clientIds: string[] = [];
  const TODAY = indiaDay(new Date());
  /** Backdated invoice dates, in a financial year of this file's own (D-097; see `backdatedDays`). */
  const pastDay = backdatedDays(2013);

  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let otherManager: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let cookies: Record<
    'boss' | 'manager' | 'accounts' | 'otherManager' | 'tl' | 'recruiter',
    string
  >;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  type ClientOptions = {
    gstin?: string | null;
    address?: string | null;
    feePaise?: number | null;
    billingDays?: number | null;
    feeModel?: 'PER_JOINING' | 'PER_SELECTION';
    managerId?: string;
    serviceType?: 'RECRUITMENT' | 'PAYROLL_STAFFING' | 'BOTH';
    sourcingFeePaise?: number | null;
    sourcingFeeBasisPoints?: number | null;
    feeCtcBasis?: 'MONTHLY_CTC' | 'TAKE_HOME' | null;
  };

  /** A client with a GSTIN in the company's state, an address and a ₹36,000 fee unless told otherwise. */
  async function makeClient(options: ClientOptions = {}) {
    const client = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        gstin: options.gstin === undefined ? GSTIN_SAME_STATE : options.gstin,
        address:
          options.address === undefined
            ? '7 Sample Lane, Pune, Maharashtra 411002'
            : options.address,
        feePaise: options.feePaise === undefined ? 3_600_000 : options.feePaise,
        billingDays:
          options.billingDays === undefined ? 0 : options.billingDays,
        feeModel: options.feeModel ?? 'PER_JOINING',
        managerId: options.managerId ?? manager.id,
        serviceType: options.serviceType ?? 'RECRUITMENT',
        sourcingFeePaise: options.sourcingFeePaise ?? null,
        sourcingFeeBasisPoints: options.sourcingFeeBasisPoints ?? null,
        feeCtcBasis: options.feeCtcBasis ?? null,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(client.id);
    return client;
  }

  /** A candidate placed with `client`, at `stage`, with a joining on `joiningDate`. */
  async function placement(
    client: { id: string },
    options: {
      joiningDate?: string;
      stage?: Stage;
      requirementFee?: number | null;
      title?: string;
      annualCtcPaise?: number | null;
      monthlyTakeHomePaise?: number | null;
    } = {},
  ) {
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
        title: options.title ?? `Telecaller ${randomUUID().slice(0, 8)}`,
        feePaise: options.requirementFee ?? null,
        createdById: manager.id,
      },
      select: { id: true, title: true },
    });
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: requirement.id,
        ownerId: recruiter.id,
        stage: options.stage ?? 'JOINED',
      },
      select: { id: true },
    });
    // A joining holds the client's days from when it was scheduled (T-802).
    const { billingDays } = await prisma.client.findUniqueOrThrow({
      where: { id: client.id },
      select: { billingDays: true },
    });
    const joining = await prisma.joining.create({
      data: {
        submissionId: submission.id,
        joiningDate: toDbDate(options.joiningDate ?? addDays(TODAY, -5)),
        billingDays: billingDays ?? 0,
        annualCtcPaise: options.annualCtcPaise ?? null,
        monthlyTakeHomePaise: options.monthlyTakeHomePaise ?? null,
        createdById: manager.id,
      },
      select: { id: true },
    });
    return { name, title: requirement.title, joiningId: joining.id };
  }

  /**
   * A candidate placed with `client` and moved to Selected `selectedDaysAgo` days ago (an India
   * day, noon, in the stage log); `stage` is where the submission is now. With `joiningDate` they
   * also have a joining, as a selected candidate may or may not.
   */
  async function selection(
    client: { id: string },
    options: {
      selectedDaysAgo?: number;
      stage?: Stage;
      requirementFee?: number | null;
      title?: string;
      joiningDate?: string;
      archived?: boolean;
      logSelected?: boolean;
    } = {},
  ) {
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
        title: options.title ?? `Telecaller ${randomUUID().slice(0, 8)}`,
        feePaise: options.requirementFee ?? null,
        createdById: manager.id,
      },
      select: { id: true, title: true },
    });
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: requirement.id,
        ownerId: recruiter.id,
        stage: options.stage ?? 'SELECTED',
        archivedAt: options.archived ? new Date() : null,
      },
      select: { id: true },
    });
    const selectedOn = addDays(TODAY, -(options.selectedDaysAgo ?? 5));
    if (options.logSelected !== false) {
      await selectedMove(submission.id, selectedOn);
    }
    let joiningId: string | null = null;
    if (options.joiningDate) {
      joiningId = (
        await prisma.joining.create({
          data: {
            submissionId: submission.id,
            joiningDate: toDbDate(options.joiningDate),
            createdById: manager.id,
          },
          select: { id: true },
        })
      ).id;
    }
    return {
      name,
      title: requirement.title,
      submissionId: submission.id,
      joiningId,
      selectedOn,
    };
  }

  /** A stage-log row: the submission moved to Selected at noon (India) on `day`. */
  function selectedMove(submissionId: string, day: string) {
    return prisma.submissionStageChange.create({
      data: {
        submissionId,
        fromStage: 'INTERVIEW_COMPLETED',
        toStage: 'SELECTED',
        changedById: recruiter.id,
        createdAt: new Date(indiaDayStart(day).getTime() + 12 * 3_600_000),
      },
    });
  }

  function raiseSelections(
    cookie: string,
    clientId: string,
    submissionIds: string[],
    extra: object = {},
  ) {
    return post(cookie, '/invoices', { clientId, submissionIds, ...extra });
  }

  async function billableOf(clientId: string): Promise<BillableJoining[]> {
    const res = await get(
      cookies.accounts,
      `/invoices/billable-joinings?clientId=${clientId}`,
    ).expect(200);
    return res.body.items as BillableJoining[];
  }

  function raise(
    cookie: string,
    clientId: string,
    joiningIds: string[],
    extra: object = {},
  ) {
    return post(cookie, '/invoices', { clientId, joiningIds, ...extra });
  }

  /** Raises as Accounts and returns the invoice, failing with the body when it is not a 201. */
  async function raised(
    clientId: string,
    joiningIds: string[],
    extra: object = {},
  ): Promise<Invoice> {
    const res = await raise(cookies.accounts, clientId, joiningIds, extra);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Invoice;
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
    await prisma.invoiceEligibilityOverride.deleteMany({
      where: { invoice: mine },
    });
    await prisma.invoiceVoid.deleteMany({ where: { invoice: mine } });
    await prisma.invoiceLine.deleteMany({ where: { invoice: mine } });
    await prisma.invoice.deleteMany({ where: mine });
    const submissions = {
      requirement: { clientId: { in: clientIds } },
    };
    await prisma.joining.deleteMany({ where: { submission: submissions } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: submissions },
    });
    await prisma.submission.deleteMany({ where: submissions });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientApprovalChange.deleteMany({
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

  describe('GET /invoices/billable-joinings', () => {
    it('lists joined candidates past their billing period with the fee an invoice would bill', async () => {
      const client = await makeClient({ billingDays: 30, feePaise: 3_600_000 });
      const own = await placement(client, {
        joiningDate: addDays(TODAY, -45),
        requirementFee: 4_200_000,
      });
      const clients = await placement(client, {
        joiningDate: addDays(TODAY, -45),
      });
      const res = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${client.id}`,
      ).expect(200);
      expect(res.body.total).toBe(2);
      const byId = new Map(
        (res.body.items as BillableJoining[]).map((i) => [i.joiningId, i]),
      );
      expect(byId.get(own.joiningId)).toMatchObject({
        candidate: { name: own.name },
        joiningDate: addDays(TODAY, -45),
        billableFrom: addDays(TODAY, -15),
        // The requirement's own fee wins over the client's.
        feePaise: 4_200_000,
        blockedReason: null,
        client: { id: client.id, billingDays: 30 },
      });
      expect(byId.get(clients.joiningId)).toMatchObject({
        feePaise: 3_600_000,
        blockedReason: null,
      });
    });

    it('bills the fee in force today even when the client row was never synced to a revision (T-895, D-337)', async () => {
      const client = await makeClient({ billingDays: 0, feePaise: 3_600_000 });
      const joining = await placement(client, {
        joiningDate: addDays(TODAY, -45),
      });
      const row = (effectiveFrom: string, feePaise: number) => ({
        clientId: client.id,
        effectiveFrom: new Date(`${effectiveFrom}T00:00:00.000Z`),
        model: 'FLAT' as const,
        feePaise,
        status: 'APPROVED' as const,
        reason: 'Test revision.',
        requestedById: boss.id,
        decidedById: boss.id,
        decidedAt: new Date(),
      });
      // Approved earlier for a day that has come, and one for tomorrow; `clients.feePaise` still holds the old fee.
      await prisma.clientFeeRevision.createMany({
        data: [
          row(addDays(TODAY, -90), 3_600_000),
          row(addDays(TODAY, 0), 5_000_000),
          row(addDays(TODAY, 1), 7_000_000),
        ],
      });
      const res = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${client.id}`,
      ).expect(200);
      const item = (res.body.items as BillableJoining[]).find(
        (i) => i.joiningId === joining.joiningId,
      );
      expect(item?.feePaise).toBe(5_000_000);
      expect(
        (
          await prisma.client.findUniqueOrThrow({
            where: { id: client.id },
            select: { feePaise: true },
          })
        ).feePaise,
      ).toBe(3_600_000);
    });

    it('leaves out a joining until joining date + billing days has come (India day)', async () => {
      const client = await makeClient({ billingDays: 30 });
      const onTheDay = await placement(client, {
        joiningDate: addDays(TODAY, -30),
      });
      const dayBefore = await placement(client, {
        joiningDate: addDays(TODAY, -29),
      });
      const res = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${client.id}`,
      ).expect(200);
      expect(
        (res.body.items as BillableJoining[]).map((i) => i.joiningId),
      ).toEqual([onTheDay.joiningId]);
      expect(dayBefore.joiningId).not.toBe(onTheDay.joiningId);
    });

    it('bills at once when the client has no billing days, but not before the joining date', async () => {
      const client = await makeClient({ billingDays: null });
      const joined = await placement(client, { joiningDate: TODAY });
      await placement(client, { joiningDate: addDays(TODAY, 1) });
      const res = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${client.id}`,
      ).expect(200);
      expect(
        (res.body.items as BillableJoining[]).map((i) => i.joiningId),
      ).toEqual([joined.joiningId]);
    });

    it('leaves out candidates who have not joined, and a per-selection candidate with no move to Selected in the stage log', async () => {
      const perJoining = await makeClient();
      await placement(perJoining, { stage: 'SELECTED' });
      await placement(perJoining, { stage: 'DROPPED' });
      const perSelection = await makeClient({ feeModel: 'PER_SELECTION' });
      await placement(perSelection);
      for (const client of [perJoining, perSelection]) {
        const res = await get(
          cookies.accounts,
          `/invoices/billable-joinings?clientId=${client.id}`,
        ).expect(200);
        expect(res.body.items).toEqual([]);
      }
    });

    it('says why a joining cannot be invoiced yet when no fee is agreed or the client has no GSTIN', async () => {
      const noFee = await makeClient({ feePaise: null });
      await placement(noFee);
      const noGstin = await makeClient({ gstin: null });
      await placement(noGstin);
      const a = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${noFee.id}`,
      ).expect(200);
      expect(a.body.items[0]).toMatchObject({
        feePaise: null,
        blockedReason:
          'No fee is agreed. Set one on the requirement or the client.',
      });
      const b = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${noGstin.id}`,
      ).expect(200);
      expect(b.body.items[0].blockedReason).toBe(
        `Add ${noGstin.name}'s GSTIN on the client.`,
      );
    });

    it('drops a joining once it is on a live invoice and brings it back when the invoice is voided', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const invoice = await raised(client.id, [p.joiningId]);
      const after = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${client.id}`,
      ).expect(200);
      expect(after.body.items).toEqual([]);
      await post(cookies.accounts, `/invoices/${invoice.id}/void`, {
        reason: 'Wrong fee.',
      }).expect(200);
      const back = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${client.id}`,
      ).expect(200);
      expect(
        (back.body.items as BillableJoining[]).map((i) => i.joiningId),
      ).toEqual([p.joiningId]);
    });

    it('searches by candidate and pages on the server', async () => {
      const client = await makeClient();
      const a = await placement(client);
      await placement(client);
      await placement(client);
      const page = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${client.id}&pageSize=2&page=2`,
      ).expect(200);
      expect(page.body).toMatchObject({ total: 3, page: 2, pageSize: 2 });
      expect(page.body.items).toHaveLength(1);
      const found = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${client.id}&q=${encodeURIComponent(a.name)}`,
      ).expect(200);
      expect(found.body.total).toBe(1);
    });

    it("shows a Manager only their own clients' joinings; Owner and Accounts see all; TL and Recruiter get 403", async () => {
      const own = await makeClient({ managerId: manager.id });
      const theirs = await makeClient({ managerId: otherManager.id });
      await placement(own);
      await placement(theirs);
      const query = (c: { id: string }) =>
        `/invoices/billable-joinings?clientId=${c.id}`;
      expect(
        (await get(cookies.manager, query(own)).expect(200)).body.total,
      ).toBe(1);
      expect(
        (await get(cookies.manager, query(theirs)).expect(200)).body.total,
      ).toBe(0);
      for (const who of ['boss', 'accounts'] as const) {
        expect(
          (await get(cookies[who], query(theirs)).expect(200)).body.total,
        ).toBe(1);
      }
      await get(cookies.tl, query(own)).expect(403);
      await get(cookies.recruiter, query(own)).expect(403);
    });

    it('rejects a bad client id with 400', async () => {
      await get(
        cookies.accounts,
        '/invoices/billable-joinings?clientId=nope',
      ).expect(400);
    });
  });

  describe('POST /invoices', () => {
    it('bills the agreed fee: the invoice total is the fee plus 18% GST, split CGST + SGST (201)', async () => {
      const client = await makeClient({ feePaise: 3_600_000 });
      const a = await placement(client, { requirementFee: 3_600_000 });
      const b = await placement(client, { requirementFee: 4_200_000 });
      const invoice = await raised(client.id, [a.joiningId, b.joiningId], {
        notes: '  Pay by NEFT.  ',
      });
      // ₹36,000 + ₹42,000 = ₹78,000; 9% = ₹7,020 each; total ₹92,040.
      expect(invoice).toMatchObject({
        client: { id: client.id, name: client.name },
        clientGstin: GSTIN_SAME_STATE,
        companyGstin: COMPANY_GSTIN,
        interState: false,
        invoiceDate: TODAY,
        dueDate: addDays(TODAY, 30),
        subtotalPaise: 7_800_000,
        gstRatePercent: 18,
        cgstPaise: 702_000,
        sgstPaise: 702_000,
        igstPaise: 0,
        totalPaise: 9_204_000,
        outstandingPaise: 9_204_000,
        status: 'ISSUED',
        standing: 'OPEN',
        lineCount: 2,
        notes: 'Pay by NEFT.',
        voided: null,
      });
      expect(invoice.code).toBeGreaterThan(0);
      expect(invoice.lines.map((l) => l.feePaise).sort()).toEqual([
        3_600_000, 4_200_000,
      ]);
      expect(invoice.lines.map((l) => l.candidateName).sort()).toEqual(
        [a.name, b.name].sort(),
      );
    });

    it('charges IGST when the client is in another state', async () => {
      const client = await makeClient({ gstin: GSTIN_OTHER_STATE });
      const p = await placement(client);
      const invoice = await raised(client.id, [p.joiningId]);
      expect(invoice).toMatchObject({
        interState: true,
        subtotalPaise: 3_600_000,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 648_000,
        totalPaise: 4_248_000,
      });
    });

    it('prints the company HSN/SAC code on every line (T-1908)', async () => {
      const client = await makeClient();
      const a = await placement(client);
      const b = await placement(client);
      const invoice = await raised(client.id, [a.joiningId, b.joiningId]);
      expect(invoice.lines.map((l) => l.sacCode)).toEqual([
        COMPANY_STATUTORY.sacCode,
        COMPANY_STATUTORY.sacCode,
      ]);
    });

    it('takes the chosen place of supply, and IGST follows it, not the client GSTIN (T-1908, D-1740)', async () => {
      // The client GSTIN is in our state (27); the supply is to Karnataka (29).
      const client = await makeClient({ gstin: GSTIN_SAME_STATE });
      const p = await placement(client);
      const invoice = await raised(client.id, [p.joiningId], {
        placeOfSupplyCode: '29',
      });
      expect(invoice).toMatchObject({
        interState: true,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 648_000,
      });
      expect(invoice.statutory.placeOfSupply).toBe('Karnataka (29)');
      // And the other way: a client GSTIN in another state, supplied in our own state.
      const other = await makeClient({ gstin: GSTIN_OTHER_STATE });
      const q = await placement(other);
      const same = await raised(other.id, [q.joiningId], {
        placeOfSupplyCode: '27',
      });
      expect(same).toMatchObject({ interState: false, igstPaise: 0 });
      expect(same.statutory.placeOfSupply).toBe('Maharashtra (27)');
    });

    it('refuses a place of supply that is not a GST state (400)', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const res = await raise(cookies.accounts, client.id, [p.joiningId], {
        placeOfSupplyCode: '55',
      });
      expect(res.status).toBe(400);
    });

    it('keeps the fee, name and GSTIN it was raised with when the client changes afterwards', async () => {
      const client = await makeClient({ feePaise: 3_600_000 });
      const p = await placement(client);
      const invoice = await raised(client.id, [p.joiningId]);
      await prisma.client.update({
        where: { id: client.id },
        data: {
          feePaise: 9_900_000,
          name: 'Renamed',
          gstin: GSTIN_OTHER_STATE,
        },
      });
      const again = await get(
        cookies.accounts,
        `/invoices/${invoice.id}`,
      ).expect(200);
      expect(again.body).toMatchObject({
        client: { name: client.name },
        clientGstin: GSTIN_SAME_STATE,
        subtotalPaise: 3_600_000,
        totalPaise: 4_248_000,
      });
    });

    it("an empty due date follows the client's credit days, ahead of the default (T-833)", async () => {
      const client = await makeClient({ feePaise: 3_600_000 });
      const put = (creditDays: number | null) =>
        http()
          .patch(`/api/v1/clients/${client.id}`)
          .set('Cookie', cookies.boss)
          .set('X-Requested-With', 'fetch')
          .send({ creditDays });
      await put(181).expect(400);
      await put(-1).expect(400);
      const saved = await put(15).expect(200);
      expect(saved.body.creditDays).toBe(15);
      // Credit days are a commercial term, so the edit sends the client back for approval (T-2052, D-2171).
      await prisma.client.update({
        where: { id: client.id },
        data: { approvalStatus: 'APPROVED' },
      });

      const billable = await get(
        cookies.accounts,
        `/invoices/billable-joinings?clientId=${client.id}`,
      ).expect(200);
      expect(billable.body.items).toEqual([]);

      const first = await raised(client.id, [
        (await placement(client)).joiningId,
      ]);
      expect(first.dueDate).toBe(addDays(TODAY, 15));
      // A typed due date wins over the credit days and is stored as given.
      const typed = await raised(
        client.id,
        [(await placement(client)).joiningId],
        { dueDate: addDays(TODAY, 3) },
      );
      expect(typed.dueDate).toBe(addDays(TODAY, 3));
      // Zero credit days is a real term: due on the invoice date.
      await put(0).expect(200);
      await prisma.client.update({
        where: { id: client.id },
        data: { approvalStatus: 'APPROVED' },
      });
      const cash = await raised(client.id, [
        (await placement(client)).joiningId,
      ]);
      expect(cash.dueDate).toBe(TODAY);
      // A typed due date still wins, and null goes back to the default (30).
      await put(null).expect(200);
      await prisma.client.update({
        where: { id: client.id },
        data: { approvalStatus: 'APPROVED' },
      });
      const back = await raised(client.id, [
        (await placement(client)).joiningId,
      ]);
      expect(back.dueDate).toBe(addDays(TODAY, 30));
    });

    it('refuses a GST rate outside the list and a number prefix outside 1 to 4 capitals or digits, and says what is set (T-857, D-201, D-202)', async () => {
      const set = (key: string, value: string) =>
        http()
          .put(`/api/v1/settings/app/${key}`)
          .set('Cookie', cookies.boss)
          .set('X-Requested-With', 'fetch')
          .send({ value });
      await set('invoices.gstRatePercent', '7').expect(400);
      await set('invoices.gstRatePercent', 18 as unknown as string).expect(400);
      for (const bad of ['fa', 'ABCDE', 'FA/1', 'F A', '']) {
        await set('invoices.numberPrefix', bad).expect(400);
      }
      // Accounts read the rate on the form without the settings list.
      const page = await get(
        cookies.accounts,
        '/invoices/billable-joinings?pageSize=1',
      ).expect(200);
      expect(page.body.gstRatePercent).toBe(18);
    });

    it("an empty due date follows the Owner's default due days, and a raised invoice keeps its own (T-791)", async () => {
      const KEY = 'invoices.defaultDueDays';
      const setDays = (cookie: string, value: number) =>
        http()
          .put(`/api/v1/settings/app/${KEY}`)
          .set('Cookie', cookie)
          .set('X-Requested-With', 'fetch')
          .send({ value });
      const billableDays = async () =>
        (
          await get(
            cookies.accounts,
            '/invoices/billable-joinings?pageSize=1',
          ).expect(200)
        ).body.defaultDueDays as number;
      const client = await makeClient();
      try {
        expect(await billableDays()).toBe(30);
        const first = await raised(client.id, [
          (await placement(client)).joiningId,
        ]);
        expect(first.dueDate).toBe(addDays(TODAY, 30));

        // Only the Owner writes it, within 1 to 180.
        await setDays(cookies.accounts, 45).expect(403);
        await setDays(cookies.boss, 0).expect(400);
        await setDays(cookies.boss, 181).expect(400);
        await setDays(cookies.boss, 45).expect(200);

        // Accounts raise and read it without being able to open the settings list.
        expect(await billableDays()).toBe(45);
        const second = await raised(client.id, [
          (await placement(client)).joiningId,
        ]);
        expect(second.dueDate).toBe(addDays(TODAY, 45));
        // A due date typed on the form still wins.
        const typed = await raised(
          client.id,
          [(await placement(client)).joiningId],
          { dueDate: addDays(TODAY, 5) },
        );
        expect(typed.dueDate).toBe(addDays(TODAY, 5));
        // The invoice raised before the change keeps the due date it was raised with.
        const again = await get(
          cookies.accounts,
          `/invoices/${first.id}`,
        ).expect(200);
        expect(again.body.dueDate).toBe(addDays(TODAY, 30));
        expect(
          await prisma.appSettingChange.findMany({
            where: { settingKey: KEY },
            select: { fromValue: true, toValue: true, changedById: true },
          }),
        ).toEqual([{ fromValue: 30, toValue: 45, changedById: boss.id }]);
      } finally {
        await prisma.appSetting.deleteMany({ where: { key: KEY } });
        await prisma.appSettingChange.deleteMany({
          where: { settingKey: KEY, changedById: boss.id },
        });
      }
    });

    it('uses the dates it is given and keeps the due date after the invoice date', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const invoiceDate = pastDay();
      const invoice = await raised(client.id, [p.joiningId], {
        invoiceDate,
        dueDate: addDays(TODAY, 10),
      });
      expect(invoice).toMatchObject({
        invoiceDate,
        dueDate: addDays(TODAY, 10),
      });
      const q = await placement(client);
      const bad = await raise(cookies.accounts, client.id, [q.joiningId], {
        invoiceDate: TODAY,
        dueDate: addDays(TODAY, -1),
      });
      expect(bad.status).toBe(400);
      expect(bad.body.message).toBe(
        "The due date can't be before the invoice date.",
      );
    });

    it('lets the Owner raise too', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const res = await raise(cookies.boss, client.id, [p.joiningId]);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.createdBy.id).toBe(boss.id);
    });

    it('refuses a client with no GSTIN, naming the client (400)', async () => {
      const client = await makeClient({ gstin: null });
      const p = await placement(client);
      const res = await raise(cookies.accounts, client.id, [p.joiningId]);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        `Add ${client.name}'s GSTIN on the client before raising an invoice.`,
      );
    });

    it('refuses a client with no address, naming the client, and writes nothing (400)', async () => {
      for (const address of [null, '   ']) {
        const client = await makeClient({ address });
        const p = await placement(client);
        const res = await raise(cookies.accounts, client.id, [p.joiningId]);
        expect(res.status, JSON.stringify(res.body)).toBe(400);
        expect(res.body.message).toBe(
          `Add ${client.name}'s address on the client before raising an invoice.`,
        );
        expect(
          await prisma.invoice.count({ where: { clientId: client.id } }),
        ).toBe(0);
      }
    });

    it('copies the statutory details onto the invoice: PANs and place of supply from the GSTINs, the total in words from the total (201)', async () => {
      const client = await makeClient({ gstin: GSTIN_OTHER_STATE });
      const p = await placement(client);
      const invoice = await raised(client.id, [p.joiningId]);
      // 36,000.00 + 18% IGST = 42,480.00.
      const { legalName, address, ...copied } = COMPANY_STATUTORY;
      expect(invoice.statutory).toEqual({
        ...copied,
        companyName: legalName,
        companyAddress: address,
        companyPan: 'AAPFU0939F',
        clientAddress: '7 Sample Lane, Pune, Maharashtra 411002',
        clientPan: 'BBBBB1111B',
        placeOfSupply: 'Karnataka (29)',
        totalInWords: 'Rupees Forty Two Thousand Four Hundred Eighty Only',
      });
      const again = await get(
        cookies.accounts,
        `/invoices/${invoice.id}`,
      ).expect(200);
      expect(again.body.statutory).toEqual(invoice.statutory);
      const row = await prisma.invoice.findUniqueOrThrow({
        where: { id: invoice.id },
        select: { companyPan: true, placeOfSupply: true, totalInWords: true },
      });
      expect(row).toEqual({
        companyPan: 'AAPFU0939F',
        placeOfSupply: 'Karnataka (29)',
        totalInWords: 'Rupees Forty Two Thousand Four Hundred Eighty Only',
      });
    });

    it('keeps the statutory details it was raised with when the company settings or the client change afterwards', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const invoice = await raised(client.id, [p.joiningId]);
      try {
        await prisma.companySettings.updateMany({
          data: {
            legalName: 'Renamed Staffing',
            address: 'New address',
            bankName: 'Other Bank',
            bankIfsc: 'OTHR0000002',
            sacCode: '998511',
            terms: 'New terms',
            signatoryName: 'Someone Else',
          },
        });
        await prisma.client.update({
          where: { id: client.id },
          data: { address: 'Moved elsewhere', gstin: GSTIN_OTHER_STATE },
        });
        const again = await get(
          cookies.accounts,
          `/invoices/${invoice.id}`,
        ).expect(200);
        expect(again.body.statutory).toEqual(invoice.statutory);
        const pdf = (
          (
            await get(
              cookies.accounts,
              `/invoices/${invoice.id}/pdf`,
            ).responseType('blob')
          ).body as Buffer
        ).toString('latin1');
        expect(pdf).toContain(`(${COMPANY_STATUTORY.legalName})`);
        expect(pdf).toContain('(7 Sample Lane, Pune, Maharashtra 411002)');
        expect(pdf).toContain('(Test Bank)');
        expect(pdf).toContain('(998512)');
        expect(pdf).not.toContain('Renamed Staffing');
        expect(pdf).not.toContain('Moved elsewhere');
        expect(pdf).not.toContain('Other Bank');
        expect(pdf).not.toContain('Someone Else');
      } finally {
        await restoreCompanySettings(prisma);
      }
    });

    it('refuses statutory values sent in the body: the API writes them itself (400)', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const res = await raise(cookies.accounts, client.id, [p.joiningId], {
        companyName: 'Someone Else',
        totalInWords: 'Rupees One Only',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(400);
      expect(
        await prisma.invoice.count({ where: { clientId: client.id } }),
      ).toBe(0);
    });

    it('refuses joinings for a client billed per selection (400)', async () => {
      const client = await makeClient({ feeModel: 'PER_SELECTION' });
      const p = await placement(client);
      const res = await raise(cookies.accounts, client.id, [p.joiningId]);
      expect(res.status).toBe(400);
      expect(res.body.message).toContain('billed per selection');
    });

    it('refuses a joining with no fee on the requirement or the client (400)', async () => {
      const client = await makeClient({ feePaise: null });
      const p = await placement(client);
      const res = await raise(cookies.accounts, client.id, [p.joiningId]);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        `No fee is agreed for ${p.name}. Set one on the requirement or the client first.`,
      );
    });

    it('refuses a candidate who has not joined (400)', async () => {
      const client = await makeClient();
      const p = await placement(client, { stage: 'SELECTED' });
      const res = await raise(cookies.accounts, client.id, [p.joiningId]);
      expect(res.status).toBe(400);
      expect(res.body.message).toContain('has not joined');
    });

    it('refuses a joining still in its billing period and says from when it can be billed (400)', async () => {
      const client = await makeClient({ billingDays: 60 });
      const p = await placement(client, { joiningDate: addDays(TODAY, -10) });
      const res = await raise(cookies.accounts, client.id, [p.joiningId]);
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(
        new RegExp(
          `^${p.name} can be billed from \\d{1,2} [A-Za-z]{3,4} \\d{4}, when the billing period ends\\.$`,
        ),
      );
    });

    it("refuses a joining of another client (400) and one that doesn't exist (404)", async () => {
      const client = await makeClient();
      const other = await makeClient();
      const p = await placement(other);
      const wrong = await raise(cookies.accounts, client.id, [p.joiningId]);
      expect(wrong.status).toBe(400);
      expect(wrong.body.message).toContain('One invoice bills one client.');
      const missing = await raise(cookies.accounts, client.id, [randomUUID()]);
      expect(missing.status).toBe(404);
      const noClient = await raise(cookies.accounts, randomUUID(), [
        p.joiningId,
      ]);
      expect(noClient.status).toBe(404);
    });

    it('refuses a joining that is already on a live invoice, naming it (409)', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const first = await raised(client.id, [p.joiningId]);
      const res = await raise(cookies.accounts, client.id, [p.joiningId]);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(
        `${p.name} is already billed on ${first.number}.`,
      );
    });

    it('lets only one of two raises at once win the joining (201 and 409)', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const results = await Promise.all([
        raise(cookies.accounts, client.id, [p.joiningId]),
        raise(cookies.boss, client.id, [p.joiningId]),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const live = await prisma.invoiceLine.count({
        where: { joiningId: p.joiningId, archivedAt: null },
      });
      expect(live).toBe(1);
    });

    it('rejects an invoice over the largest amount, writing nothing (400)', async () => {
      const client = await makeClient({ feePaise: 1_500_000_000 });
      const a = await placement(client);
      const b = await placement(client);
      const res = await raise(cookies.accounts, client.id, [
        a.joiningId,
        b.joiningId,
      ]);
      expect(res.status).toBe(400);
      expect(res.body.message).toContain('over ₹2.14 crore');
      expect(
        await prisma.invoice.count({ where: { clientId: client.id } }),
      ).toBe(0);
    });

    it('validates the body (400)', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const bad = async (body: object) =>
        (await post(cookies.accounts, '/invoices', body)).status;
      expect(await bad({ clientId: client.id, joiningIds: [] })).toBe(400);
      expect(await bad({ clientId: client.id })).toBe(400);
      expect(await bad({ joiningIds: [p.joiningId] })).toBe(400);
      expect(await bad({ clientId: 'x', joiningIds: [p.joiningId] })).toBe(400);
      expect(await bad({ clientId: client.id, joiningIds: ['x'] })).toBe(400);
      expect(
        await bad({
          clientId: client.id,
          joiningIds: [p.joiningId, p.joiningId],
        }),
      ).toBe(400);
      expect(
        await bad({
          clientId: client.id,
          joiningIds: Array.from({ length: 101 }, () => randomUUID()),
        }),
      ).toBe(400);
      expect(
        await bad({
          clientId: client.id,
          joiningIds: [p.joiningId],
          invoiceDate: '2026-02-31',
        }),
      ).toBe(400);
      expect(
        await bad({
          clientId: client.id,
          joiningIds: [p.joiningId],
          invoiceDate: addDays(TODAY, 1),
        }),
      ).toBe(400);
      expect(
        await bad({ clientId: client.id, joiningIds: [p.joiningId], total: 1 }),
      ).toBe(400);
    });

    it('is for the Owner and Accounts only: Manager, TL and Recruiter get 403', async () => {
      const client = await makeClient();
      const p = await placement(client);
      for (const who of ['manager', 'tl', 'recruiter'] as const) {
        await raise(cookies[who], client.id, [p.joiningId]).expect(403);
      }
      expect(
        await prisma.invoice.count({ where: { clientId: client.id } }),
      ).toBe(0);
    });
  });

  // T-513 (D-052): a client billed per selection is invoiced once the candidate is selected.
  describe("billing a Payroll Staffing client's sourcing fee (T-2053, D-2132)", () => {
    it('bills a joining at the flat sourcing fee, not the monthly service fee', async () => {
      const client = await makeClient({
        serviceType: 'PAYROLL_STAFFING',
        feePaise: 90_000,
        sourcingFeePaise: 1_500_000,
      });
      const p = await placement(client, { annualCtcPaise: 36_000_000 });
      const listed = await billableOf(client.id);
      expect(listed.find((b) => b.joiningId === p.joiningId)).toMatchObject({
        feePaise: 1_500_000,
        blockedReason: null,
      });
      const invoice = await raised(client.id, [p.joiningId]);
      expect(invoice.lines.map((l) => l.feePaise)).toEqual([1_500_000]);
      expect(invoice.subtotalPaise).toBe(1_500_000);
    });

    it('bills a joining at the percent sourcing fee of the annual CTC', async () => {
      const client = await makeClient({
        serviceType: 'PAYROLL_STAFFING',
        feePaise: 90_000,
        sourcingFeeBasisPoints: 500,
      });
      // 5% of ₹3,60,000 = ₹18,000.
      const p = await placement(client, { annualCtcPaise: 36_000_000 });
      const invoice = await raised(client.id, [p.joiningId]);
      expect(invoice.lines.map((l) => l.feePaise)).toEqual([1_800_000]);
      expect(invoice.totalPaise).toBe(2_124_000);
    });

    it('bills the percent sourcing fee of the monthly CTC or the monthly take-home, in whole paise (T-2306)', async () => {
      const monthly = await makeClient({
        serviceType: 'PAYROLL_STAFFING',
        feePaise: 90_000,
        sourcingFeeBasisPoints: 500,
        feeCtcBasis: 'MONTHLY_CTC',
      });
      // 5% of one month of ₹3,60,000 a year = ₹1,500.
      const m = await placement(monthly, { annualCtcPaise: 36_000_000 });
      const invoice = await raised(monthly.id, [m.joiningId]);
      expect(invoice.lines.map((l) => l.feePaise)).toEqual([150_000]);

      const takeHome = await makeClient({
        serviceType: 'PAYROLL_STAFFING',
        feePaise: 90_000,
        sourcingFeeBasisPoints: 500,
        feeCtcBasis: 'TAKE_HOME',
      });
      const t = await placement(takeHome, { annualCtcPaise: 36_000_000 });
      const refused = await raise(cookies.accounts, takeHome.id, [t.joiningId]);
      expect(refused.status).toBe(400);
      expect(refused.body.message).toBe(
        `The fee for ${t.name} is worked out from the offered monthly take-home, which is not on the joining. Enter it on the joining first.`,
      );
      const withPay = await placement(takeHome, {
        annualCtcPaise: 36_000_000,
        monthlyTakeHomePaise: 2_000_333,
      });
      // 5% of ₹20,003.33 = ₹1,000.1665, to the nearest paisa.
      const paid = await raised(takeHome.id, [withPay.joiningId]);
      expect(paid.lines.map((l) => l.feePaise)).toEqual([100_017]);
    });

    it('a percent sourcing fee with no CTC on the joining has no amount yet: the raise is refused', async () => {
      const client = await makeClient({
        serviceType: 'PAYROLL_STAFFING',
        sourcingFeeBasisPoints: 500,
      });
      const p = await placement(client);
      const listed = await billableOf(client.id);
      // The sentence names the missing CTC, not "No fee is agreed" (T-2087).
      expect(listed.find((b) => b.joiningId === p.joiningId)).toMatchObject({
        feePaise: null,
        blockedReason:
          'The fee is worked out from the offered CTC, which is not on the joining. Enter it on the joining first.',
      });
      const res = await raise(cookies.accounts, client.id, [p.joiningId]);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        `The fee for ${p.name} is worked out from the offered CTC, which is not on the joining. Enter it on the joining first.`,
      );
    });

    it('a Recruitment client keeps its own fee; an approved JD fee still wins over the sourcing fee', async () => {
      const recruitment = await makeClient({
        feePaise: 3_600_000,
        sourcingFeePaise: 1_500_000,
      });
      const r = await placement(recruitment);
      expect((await raised(recruitment.id, [r.joiningId])).subtotalPaise).toBe(
        3_600_000,
      );
      const staffing = await makeClient({
        serviceType: 'PAYROLL_STAFFING',
        sourcingFeePaise: 1_500_000,
      });
      const jd = await placement(staffing, { requirementFee: 2_000_000 });
      expect((await raised(staffing.id, [jd.joiningId])).subtotalPaise).toBe(
        2_000_000,
      );
    });
  });

  describe("fee bases from the client's commercial terms (T-1797, D-2230)", () => {
    /** Sets the client's terms and fee basis on the row, as the commercial-terms write does. */
    async function terms(
      client: { id: string },
      data: {
        commercialModel: 'PERCENT_OF_CTC' | 'SLAB' | 'MILESTONE';
        feePaise?: number | null;
        feeBasisPoints?: number | null;
        minFeePaise?: number | null;
        feeRules?: object[];
        feeCtcBasis?: 'MONTHLY_CTC' | 'TAKE_HOME' | null;
      },
    ) {
      await prisma.client.update({
        where: { id: client.id },
        data: { feePaise: null, ...data },
      });
    }

    it('bills a percent of the annual CTC, and of the monthly CTC when that is the fee basis', async () => {
      const annual = await makeClient();
      await terms(annual, {
        commercialModel: 'PERCENT_OF_CTC',
        feeBasisPoints: 833,
      });
      // 8.33% of ₹6,00,000 = ₹49,980.
      const a = await placement(annual, { annualCtcPaise: 60_000_000 });
      expect(
        (await billableOf(annual.id)).find((b) => b.joiningId === a.joiningId),
      ).toMatchObject({ feePaise: 4_998_000, blockedReason: null });
      expect(
        (await raised(annual.id, [a.joiningId])).lines.map((l) => l.feePaise),
      ).toEqual([4_998_000]);

      const monthly = await makeClient();
      await terms(monthly, {
        commercialModel: 'PERCENT_OF_CTC',
        feeBasisPoints: 10000,
        feeCtcBasis: 'MONTHLY_CTC',
      });
      // 100% of one month of ₹6,00,000 a year = ₹50,000.
      const m = await placement(monthly, { annualCtcPaise: 60_000_000 });
      expect(
        (await raised(monthly.id, [m.joiningId])).lines.map((l) => l.feePaise),
      ).toEqual([5_000_000]);
    });

    it('bills a percent of the monthly take-home, refusing while it is not on the joining', async () => {
      const client = await makeClient();
      await terms(client, {
        commercialModel: 'PERCENT_OF_CTC',
        feeBasisPoints: 5000,
        feeCtcBasis: 'TAKE_HOME',
      });
      const p = await placement(client, { annualCtcPaise: 60_000_000 });
      const refused = await raise(cookies.accounts, client.id, [p.joiningId]);
      expect(refused.status).toBe(400);
      expect(refused.body.message).toBe(
        `The fee for ${p.name} is worked out from the offered monthly take-home, which is not on the joining. Enter it on the joining first.`,
      );
      // The take-home is entered on the joining like the CTC.
      const { joiningDate } = await prisma.joining.findUniqueOrThrow({
        where: { id: p.joiningId },
        select: { joiningDate: true },
      });
      const saved = await http()
        .patch(`/api/v1/joinings/${p.joiningId}`)
        .set('Cookie', cookies.manager)
        .set('X-Requested-With', 'fetch')
        .send({
          joiningDate: joiningDate.toISOString().slice(0, 10),
          monthlyTakeHomePaise: 4_000_000,
        });
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      expect(saved.body.monthlyTakeHomePaise).toBe(4_000_000);
      expect(
        (await raised(client.id, [p.joiningId])).lines.map((l) => l.feePaise),
      ).toEqual([2_000_000]);
    });

    it('falls back to the flat fee when the CTC a percentage needs is missing, and refuses only with no flat fee (D-2230)', async () => {
      const withFlat = await makeClient({ feePaise: 3_600_000 });
      await prisma.client.update({
        where: { id: withFlat.id },
        data: { commercialModel: 'PERCENT_OF_CTC', feeBasisPoints: 833 },
      });
      const noCtc = await placement(withFlat);
      const withCtc = await placement(withFlat, { annualCtcPaise: 60_000_000 });
      expect(
        (await billableOf(withFlat.id)).find(
          (b) => b.joiningId === noCtc.joiningId,
        ),
      ).toMatchObject({ feePaise: 3_600_000, blockedReason: null });
      expect(
        (await raised(withFlat.id, [noCtc.joiningId, withCtc.joiningId])).lines
          .map((l) => l.feePaise)
          .sort((x, y) => x - y),
      ).toEqual([3_600_000, 4_998_000]);

      const noFlat = await makeClient({ feePaise: null });
      await prisma.client.update({
        where: { id: noFlat.id },
        data: { commercialModel: 'PERCENT_OF_CTC', feeBasisPoints: 833 },
      });
      const p = await placement(noFlat);
      const refused = await raise(cookies.accounts, noFlat.id, [p.joiningId]);
      expect(refused.status).toBe(400);
      expect(refused.body.message).toBe(
        `The fee for ${p.name} is worked out from the offered CTC, which is not on the joining. Enter it on the joining first.`,
      );
    });

    it('the expected-invoice reminder names the amount the raise bills, under a later approved fee revision', async () => {
      // A Manager of their own, so the reminder reads only this client's joinings.
      const owner = await createDeepa('MANAGER', boss.id);
      const cookie = await sessionFor(owner);
      const client = await makeClient({
        feePaise: 3_600_000,
        managerId: owner.id,
      });
      await prisma.client.update({
        where: { id: client.id },
        data: { creditDays: 0 },
      });
      const p = await placement(client, { joiningDate: addDays(TODAY, -45) });
      const revision = (effectiveFrom: string, feePaise: number) => ({
        clientId: client.id,
        effectiveFrom: new Date(`${effectiveFrom}T00:00:00.000Z`),
        model: 'FLAT' as const,
        feePaise,
        status: 'APPROVED' as const,
        reason: 'Test revision.',
        requestedById: boss.id,
        decidedById: boss.id,
        decidedAt: new Date(),
      });
      // The client row still holds ₹36,000; the revision in force today is ₹50,000.
      await prisma.clientFeeRevision.createMany({
        data: [
          revision(addDays(TODAY, -90), 3_600_000),
          revision(addDays(TODAY, -1), 5_000_000),
        ],
      });
      expect(
        (await billableOf(client.id)).find((b) => b.joiningId === p.joiningId)
          ?.feePaise,
      ).toBe(5_000_000);
      await get(cookie, '/notifications/unread-count').expect(200);
      const notice = await prisma.notification.findFirstOrThrow({
        where: {
          userId: owner.id,
          documentKey: `expected-invoice:${p.joiningId}`,
        },
        select: { message: true },
      });
      expect(notice.message).toContain('(expected ₹50,000)');
      expect((await raised(client.id, [p.joiningId])).subtotalPaise).toBe(
        5_000_000,
      );
      await prisma.notification.deleteMany({ where: { userId: owner.id } });
    });

    it('bills the slab the annual CTC falls in, and a milestone client its whole fee once', async () => {
      const slab = await makeClient();
      await terms(slab, {
        commercialModel: 'SLAB',
        feeRules: [
          { upToCtcPaise: 50_000_000, flatPaise: 3_000_000, basisPoints: null },
          { upToCtcPaise: null, flatPaise: null, basisPoints: 1000 },
        ],
      });
      const low = await placement(slab, { annualCtcPaise: 40_000_000 });
      const high = await placement(slab, { annualCtcPaise: 80_000_000 });
      const none = await placement(slab);
      expect(
        (await raised(slab.id, [low.joiningId, high.joiningId])).lines
          .map((l) => l.feePaise)
          .sort((x, y) => x - y),
      ).toEqual([3_000_000, 8_000_000]);
      expect(
        (await raise(cookies.accounts, slab.id, [none.joiningId])).body.message,
      ).toBe(
        `The fee for ${none.name} is worked out from the offered CTC, which is not on the joining. Enter it on the joining first.`,
      );

      const milestone = await makeClient();
      await terms(milestone, {
        commercialModel: 'MILESTONE',
        feePaise: 9_000_000,
        feeRules: [
          { label: 'On joining', afterDays: 0, shareBasisPoints: 5000 },
          { label: 'After 90 days', afterDays: 90, shareBasisPoints: 5000 },
        ],
      });
      const m = await placement(milestone);
      expect((await raised(milestone.id, [m.joiningId])).subtotalPaise).toBe(
        9_000_000,
      );
    });
  });

  describe('billing a client per selection', () => {
    const void_ = (id: string) =>
      post(cookies.accounts, `/invoices/${id}/void`, { reason: 'Wrong fee' });

    it('lists a selected candidate with the fee, the selection day and the day it became billable', async () => {
      const client = await makeClient({
        feeModel: 'PER_SELECTION',
        billingDays: 30,
        feePaise: 3_600_000,
      });
      const own = await selection(client, {
        selectedDaysAgo: 45,
        requirementFee: 4_200_000,
      });
      const clients = await selection(client, { selectedDaysAgo: 45 });
      const items = await billableOf(client.id);
      expect(items).toHaveLength(2);
      const bySubmission = new Map(items.map((i) => [i.submissionId, i]));
      expect(bySubmission.get(own.submissionId)).toMatchObject({
        feeModel: 'PER_SELECTION',
        joiningId: null,
        joiningDate: null,
        candidate: { name: own.name },
        selectedOn: addDays(TODAY, -45),
        billableFrom: addDays(TODAY, -15),
        // The requirement's own fee wins over the client's.
        feePaise: 4_200_000,
        blockedReason: null,
        client: { id: client.id, billingDays: 30 },
      });
      expect(bySubmission.get(clients.submissionId)).toMatchObject({
        feePaise: 3_600_000,
        blockedReason: null,
      });
    });

    it('leaves out a selection until selection day + billing days has come (India day)', async () => {
      const client = await makeClient({
        feeModel: 'PER_SELECTION',
        billingDays: 30,
      });
      const onTheDay = await selection(client, { selectedDaysAgo: 30 });
      await selection(client, { selectedDaysAgo: 29 });
      const items = await billableOf(client.id);
      expect(items.map((i) => i.submissionId)).toEqual([onTheDay.submissionId]);
    });

    it('bills at once when the client has no billing days, never before the selection day', async () => {
      const client = await makeClient({
        feeModel: 'PER_SELECTION',
        billingDays: null,
      });
      const today = await selection(client, { selectedDaysAgo: 0 });
      // Selected tomorrow cannot happen yet, but a row dated ahead must not be billable.
      await selection(client, { selectedDaysAgo: -1 });
      const items = await billableOf(client.id);
      expect(items.map((i) => i.submissionId)).toEqual([today.submissionId]);
    });

    it('counts the billing days from the latest move to Selected', async () => {
      const client = await makeClient({
        feeModel: 'PER_SELECTION',
        billingDays: 30,
      });
      const p = await selection(client, { selectedDaysAgo: 60 });
      expect(await billableOf(client.id)).toHaveLength(1);
      // Moved back and selected again 5 days ago: the new selection stands.
      await selectedMove(p.submissionId, addDays(TODAY, -5));
      expect(await billableOf(client.id)).toEqual([]);
    });

    it('lists a candidate who has since joined, once, as a selection', async () => {
      const client = await makeClient({ feeModel: 'PER_SELECTION' });
      const p = await selection(client, {
        stage: 'JOINED',
        selectedDaysAgo: 20,
        joiningDate: addDays(TODAY, -10),
      });
      const items = await billableOf(client.id);
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        feeModel: 'PER_SELECTION',
        submissionId: p.submissionId,
        joiningId: null,
        selectedOn: addDays(TODAY, -20),
      });
    });

    it('leaves out candidates who are not selected, were dropped or archived, or have no Selected row in the log, and other fee models', async () => {
      const client = await makeClient({ feeModel: 'PER_SELECTION' });
      await selection(client, { stage: 'INTERVIEW_COMPLETED' });
      await selection(client, { stage: 'DROPPED' });
      await selection(client, { archived: true });
      await selection(client, { logSelected: false });
      expect(await billableOf(client.id)).toEqual([]);
      // A selected candidate of a client billed per joining is not billable until they join.
      const perJoining = await makeClient();
      await selection(perJoining);
      expect(await billableOf(perJoining.id)).toEqual([]);
    });

    it('says why a selection cannot be invoiced yet when no fee is agreed or the client has no GSTIN', async () => {
      const noFee = await makeClient({
        feeModel: 'PER_SELECTION',
        feePaise: null,
      });
      await selection(noFee);
      const noGstin = await makeClient({
        feeModel: 'PER_SELECTION',
        gstin: null,
      });
      await selection(noGstin);
      expect((await billableOf(noFee.id))[0]).toMatchObject({
        feePaise: null,
        blockedReason:
          'No fee is agreed. Set one on the requirement or the client.',
      });
      expect((await billableOf(noGstin.id))[0]?.blockedReason).toBe(
        `Add ${noGstin.name}'s GSTIN on the client.`,
      );
    });

    it('invoices a selected candidate once, at the agreed fee plus 18% GST (201), then refuses it (409)', async () => {
      const client = await makeClient({
        feeModel: 'PER_SELECTION',
        feePaise: 3_600_000,
      });
      const p = await selection(client, { selectedDaysAgo: 3 });
      const res = await raiseSelections(cookies.accounts, client.id, [
        p.submissionId,
      ]);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const invoice = res.body as Invoice;
      expect(invoice).toMatchObject({
        subtotalPaise: 3_600_000,
        cgstPaise: 324_000,
        sgstPaise: 324_000,
        igstPaise: 0,
        totalPaise: 4_248_000,
        outstandingPaise: 4_248_000,
        status: 'ISSUED',
        lineCount: 1,
      });
      expect(invoice.lines).toEqual([
        expect.objectContaining({
          joiningId: null,
          joiningDate: null,
          submissionId: p.submissionId,
          selectedOn: p.selectedOn,
          candidateName: p.name,
          requirementTitle: p.title,
          feePaise: 3_600_000,
        }),
      ]);
      // Gone from the billable list, and a second raise names the invoice.
      expect(await billableOf(client.id)).toEqual([]);
      const again = await raiseSelections(cookies.accounts, client.id, [
        p.submissionId,
      ]);
      expect(again.status).toBe(409);
      expect(again.body.message).toBe(
        `${p.name} is already billed on ${invoice.number}.`,
      );
      // The invoice reads back with its selection line, and the PDF says "Selected on".
      const read = await get(
        cookies.accounts,
        `/invoices/${invoice.id}`,
      ).expect(200);
      expect((read.body as Invoice).lines[0]?.submissionId).toBe(
        p.submissionId,
      );
      const pdf = await get(
        cookies.accounts,
        `/invoices/${invoice.id}/pdf`,
      ).expect(200);
      expect((pdf.body as Buffer).toString('latin1')).toContain(
        '(Selected on)',
      );
    });

    it('lets only one of two raises at once win the selection (201 and 409)', async () => {
      const client = await makeClient({ feeModel: 'PER_SELECTION' });
      const p = await selection(client);
      const results = await Promise.all([
        raiseSelections(cookies.accounts, client.id, [p.submissionId]),
        raiseSelections(cookies.boss, client.id, [p.submissionId]),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const live = await prisma.invoiceLine.count({
        where: { submissionId: p.submissionId, archivedAt: null },
      });
      expect(live).toBe(1);
    });

    it('keeps the invoice when the candidate is dropped later; voiding it frees the candidate to be billed again', async () => {
      const client = await makeClient({ feeModel: 'PER_SELECTION' });
      const p = await selection(client);
      const invoice = await (async () => {
        const res = await raiseSelections(cookies.accounts, client.id, [
          p.submissionId,
        ]);
        expect(res.status, JSON.stringify(res.body)).toBe(201);
        return res.body as Invoice;
      })();
      await prisma.submission.update({
        where: { id: p.submissionId },
        data: { stage: 'DROPPED' },
      });
      // The invoice stays; Accounts voids it by hand.
      const read = await get(
        cookies.accounts,
        `/invoices/${invoice.id}`,
      ).expect(200);
      expect(read.body).toMatchObject({ status: 'ISSUED', standing: 'OPEN' });
      expect((await void_(invoice.id)).status).toBe(200);
      const lines = await prisma.invoiceLine.findMany({
        where: { submissionId: p.submissionId },
        select: { archivedAt: true },
      });
      expect(lines.map((l) => l.archivedAt !== null)).toEqual([true]);
      // A dropped candidate is not billable again, a selected one is.
      expect(await billableOf(client.id)).toEqual([]);
      await prisma.submission.update({
        where: { id: p.submissionId },
        data: { stage: 'SELECTED' },
      });
      expect(await billableOf(client.id)).toHaveLength(1);
      const second = await raiseSelections(cookies.accounts, client.id, [
        p.submissionId,
      ]);
      expect(second.status, JSON.stringify(second.body)).toBe(201);
    });

    it('does not bill a candidate again on joining, whichever way the client is billed later', async () => {
      const client = await makeClient({ feeModel: 'PER_SELECTION' });
      const p = await selection(client, { selectedDaysAgo: 20 });
      const first = await raiseSelections(cookies.accounts, client.id, [
        p.submissionId,
      ]);
      expect(first.status, JSON.stringify(first.body)).toBe(201);
      // The client moves to per-joining billing and the candidate joins.
      await prisma.client.update({
        where: { id: client.id },
        data: { feeModel: 'PER_JOINING' },
      });
      await prisma.submission.update({
        where: { id: p.submissionId },
        data: { stage: 'JOINED' },
      });
      const joining = await prisma.joining.create({
        data: {
          submissionId: p.submissionId,
          joiningDate: toDbDate(addDays(TODAY, -5)),
          createdById: manager.id,
        },
        select: { id: true },
      });
      expect(await billableOf(client.id)).toEqual([]);
      const res = await raise(cookies.accounts, client.id, [joining.id]);
      expect(res.status).toBe(409);
      expect(res.body.message).toContain(`${p.name} is already billed on FA/`);

      // And the other way round: billed on joining, then billed per selection.
      const other = await makeClient();
      const q = await placement(other);
      await raised(other.id, [q.joiningId]);
      const submission = await prisma.joining.findUniqueOrThrow({
        where: { id: q.joiningId },
        select: { submissionId: true },
      });
      await selectedMove(submission.submissionId, addDays(TODAY, -20));
      await prisma.client.update({
        where: { id: other.id },
        data: { feeModel: 'PER_SELECTION' },
      });
      expect(await billableOf(other.id)).toEqual([]);
      const back = await raiseSelections(cookies.accounts, other.id, [
        submission.submissionId,
      ]);
      expect(back.status).toBe(409);
    });

    it('refuses joinings for a client billed per selection and selections for one billed per joining (400)', async () => {
      const perSelection = await makeClient({ feeModel: 'PER_SELECTION' });
      const p = await placement(perSelection);
      const wrong = await raise(cookies.accounts, perSelection.id, [
        p.joiningId,
      ]);
      expect(wrong.status).toBe(400);
      expect(wrong.body.message).toBe(
        `${perSelection.name} is billed per selection. Choose their selected candidates.`,
      );
      const perJoining = await makeClient();
      const s = await selection(perJoining);
      const other = await raiseSelections(cookies.accounts, perJoining.id, [
        s.submissionId,
      ]);
      expect(other.status).toBe(400);
      expect(other.body.message).toBe(
        `${perJoining.name} is billed per joining. Choose their joined candidates.`,
      );
    });

    it('refuses a candidate who is not selected, is still in the billing period or has no fee (400)', async () => {
      const client = await makeClient({
        feeModel: 'PER_SELECTION',
        billingDays: 30,
      });
      const early = await selection(client, { selectedDaysAgo: 10 });
      const res = await raiseSelections(cookies.accounts, client.id, [
        early.submissionId,
      ]);
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(
        new RegExp(
          `^${early.name} can be billed from \\d{1,2} [A-Za-z]{3,4} \\d{4}, when the billing period ends\\.$`,
        ),
      );
      const open = await makeClient({ feeModel: 'PER_SELECTION' });
      const notSelected = await selection(open, {
        stage: 'INTERVIEW_COMPLETED',
        logSelected: false,
      });
      const dropped = await selection(open, { stage: 'DROPPED' });
      for (const p of [notSelected, dropped]) {
        const refused = await raiseSelections(cookies.accounts, open.id, [
          p.submissionId,
        ]);
        expect(refused.status).toBe(400);
        expect(refused.body.message).toBe(
          `${p.name} is not selected. Move them to Selected in the pipeline first.`,
        );
      }
      const noFee = await makeClient({
        feeModel: 'PER_SELECTION',
        feePaise: null,
      });
      const p = await selection(noFee);
      const refused = await raiseSelections(cookies.accounts, noFee.id, [
        p.submissionId,
      ]);
      expect(refused.status).toBe(400);
      expect(refused.body.message).toBe(
        `No fee is agreed for ${p.name}. Set one on the requirement or the client first.`,
      );
    });

    it("refuses a candidate of another client (400), one that doesn't exist (404) and an empty body (400)", async () => {
      const client = await makeClient({ feeModel: 'PER_SELECTION' });
      const other = await makeClient({ feeModel: 'PER_SELECTION' });
      const p = await selection(other);
      const wrong = await raiseSelections(cookies.accounts, client.id, [
        p.submissionId,
      ]);
      expect(wrong.status).toBe(400);
      expect(wrong.body.message).toContain('One invoice bills one client.');
      const missing = await raiseSelections(cookies.accounts, client.id, [
        randomUUID(),
      ]);
      expect(missing.status).toBe(404);
      const empty = await post(cookies.accounts, '/invoices', {
        clientId: client.id,
      });
      expect(empty.status).toBe(400);
      expect(empty.body.message).toBe('Choose at least one candidate to bill.');
      const none = await raiseSelections(cookies.accounts, client.id, []);
      expect(none.status).toBe(400);
      const bad = await raiseSelections(cookies.accounts, client.id, ['nope']);
      expect(bad.status).toBe(400);
    });

    it("shows a Manager only their own clients' selections and lets only the Owner and Accounts raise", async () => {
      const own = await makeClient({ feeModel: 'PER_SELECTION' });
      const theirs = await makeClient({
        feeModel: 'PER_SELECTION',
        managerId: otherManager.id,
      });
      const mine = await selection(own);
      await selection(theirs);
      const asManager = async (clientId: string) =>
        (
          await get(
            cookies.manager,
            `/invoices/billable-joinings?clientId=${clientId}`,
          ).expect(200)
        ).body.items as BillableJoining[];
      expect((await asManager(own.id)).map((i) => i.submissionId)).toEqual([
        mine.submissionId,
      ]);
      expect(await asManager(theirs.id)).toEqual([]);
      for (const role of ['manager', 'tl', 'recruiter'] as const) {
        const res = await raiseSelections(cookies[role], own.id, [
          mine.submissionId,
        ]);
        expect(res.status).toBe(403);
      }
    });

    it('rejects both lists with the wrong fee model, and the database refuses a line with both or neither reference', async () => {
      const client = await makeClient({ feeModel: 'PER_SELECTION' });
      const p = await selection(client);
      const res = await post(cookies.accounts, '/invoices', {
        clientId: client.id,
        joiningIds: [randomUUID()],
        submissionIds: [p.submissionId],
      });
      expect(res.status).toBe(400);
      const invoice = await (async () => {
        const raisedRes = await raiseSelections(cookies.accounts, client.id, [
          p.submissionId,
        ]);
        expect(raisedRes.status, JSON.stringify(raisedRes.body)).toBe(201);
        return raisedRes.body as Invoice;
      })();
      const joined = await placement(client);
      await expect(
        prisma.invoiceLine.create({
          data: {
            invoiceId: invoice.id,
            joiningId: joined.joiningId,
            submissionId: p.submissionId,
            candidateName: 'Deepa',
            requirementTitle: 'Telecaller',
            joiningDate: toDbDate(TODAY),
            selectedOn: toDbDate(TODAY),
            feePaise: 100,
            archivedAt: new Date(),
          },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.invoiceLine.create({
          data: {
            invoiceId: invoice.id,
            candidateName: 'Deepa',
            requirementTitle: 'Telecaller',
            feePaise: 100,
            archivedAt: new Date(),
          },
        }),
      ).rejects.toThrow();
    });
  });

  // T-519 (D-070): one list across both fee models, by joining date or selection day, oldest first.
  describe('ordering the billable list by date', () => {
    /** The day an item is ordered by. */
    const dayOf = (i: BillableJoining) => i.joiningDate ?? i.selectedOn;
    const keyOf = (i: BillableJoining) => i.joiningId ?? i.submissionId;

    async function walk(
      cookie: string,
      query: string,
      pageSize: number,
    ): Promise<{ items: BillableJoining[]; totals: number[] }> {
      const items: BillableJoining[] = [];
      const totals: number[] = [];
      for (let page = 1; ; page += 1) {
        const res = await get(
          cookie,
          `/invoices/billable-joinings?${query}&page=${page}&pageSize=${pageSize}`,
        ).expect(200);
        totals.push(res.body.total as number);
        const got = res.body.items as BillableJoining[];
        items.push(...got);
        if (got.length < pageSize) return { items, totals };
      }
    }

    /**
     * Six items under one title across two clients: per joining 20, 10 and 5 days ago, per selection
     * 25, 15 and 10 days ago. The selection 25 days ago is made last, so its submission changed
     * last: the old order (by last change) put it after the one selected 15 days ago.
     */
    async function mixed(managerId = manager.id) {
      const token = `Order ${randomUUID().slice(0, 8)}`;
      const perJoining = await makeClient({ managerId });
      const perSelection = await makeClient({
        feeModel: 'PER_SELECTION',
        managerId,
      });
      const joined = (daysAgo: number) =>
        placement(perJoining, {
          title: token,
          joiningDate: addDays(TODAY, -daysAgo),
        });
      const selected = (daysAgo: number) =>
        selection(perSelection, { title: token, selectedDaysAgo: daysAgo });
      const s15 = await selected(15);
      const j20 = await joined(20);
      const s10 = await selected(10);
      const j10 = await joined(10);
      const j5 = await joined(5);
      const s25 = await selected(25);
      return { token, perJoining, s25, j20, s15, j10, s10, j5 };
    }

    it('orders a mixed list by joining date or selection day, oldest first, across 2 pages, every item once', async () => {
      const m = await mixed();
      const query = `q=${encodeURIComponent(m.token)}`;
      const { items, totals } = await walk(cookies.accounts, query, 4);
      expect(totals).toEqual([6, 6]);
      expect(items).toHaveLength(6);
      expect(new Set(items.map(keyOf)).size).toBe(6);
      expect(items.map(dayOf)).toEqual(
        [25, 20, 15, 10, 10, 5].map((d) => addDays(TODAY, -d)),
      );
      expect(items.map((i) => i.feeModel)).toEqual([
        'PER_SELECTION',
        'PER_JOINING',
        'PER_SELECTION',
        expect.any(String),
        expect.any(String),
        'PER_JOINING',
      ]);
      expect(keyOf(items[0]!)).toBe(m.s25.submissionId);
      expect(keyOf(items[1]!)).toBe(m.j20.joiningId);
      expect(keyOf(items[2]!)).toBe(m.s15.submissionId);
      // Same day: both kinds, in a fixed order (by id).
      expect(new Set(items.slice(3, 5).map(keyOf))).toEqual(
        new Set([m.j10.joiningId, m.s10.submissionId]),
      );
      expect(keyOf(items[5]!)).toBe(m.j5.joiningId);
    });

    it('keeps pages stable: the same order at every page size, and on every read', async () => {
      const m = await mixed();
      const query = `q=${encodeURIComponent(m.token)}`;
      const whole = (await walk(cookies.accounts, query, 100)).items.map(keyOf);
      expect(whole).toHaveLength(6);
      for (const pageSize of [1, 2, 4, 5]) {
        const { items, totals } = await walk(cookies.accounts, query, pageSize);
        expect(items.map(keyOf), `pageSize ${pageSize}`).toEqual(whole);
        expect(new Set(totals)).toEqual(new Set([6]));
      }
      // Past the last page: no items, the same total.
      const past = await get(
        cookies.accounts,
        `/invoices/billable-joinings?${query}&page=3&pageSize=4`,
      ).expect(200);
      expect(past.body).toMatchObject({ items: [], total: 6, page: 3 });
    });

    it('applies the data scope to the mixed list: a Manager sees only their own clients, in the same order', async () => {
      const own = await mixed(manager.id);
      const theirs = await mixed(otherManager.id);
      const keys = async (cookie: string, token: string) =>
        (await walk(cookie, `q=${encodeURIComponent(token)}`, 4)).items.map(
          keyOf,
        );
      const all = await keys(cookies.accounts, own.token);
      expect(all).toHaveLength(6);
      expect(await keys(cookies.manager, own.token)).toEqual(all);
      expect(await keys(cookies.boss, own.token)).toEqual(all);
      expect(await keys(cookies.manager, theirs.token)).toEqual([]);
      expect(await keys(cookies.otherManager, theirs.token)).toHaveLength(6);
      await get(
        cookies.tl,
        `/invoices/billable-joinings?q=${encodeURIComponent(own.token)}`,
      ).expect(403);
    });

    it('drops an invoiced item from the order and moves the rest up', async () => {
      const m = await mixed();
      const query = `q=${encodeURIComponent(m.token)}`;
      const before = (await walk(cookies.accounts, query, 4)).items.map(keyOf);
      await raised(m.perJoining.id, [m.j20.joiningId]);
      const after = (await walk(cookies.accounts, query, 4)).items.map(keyOf);
      expect(after).toEqual(before.filter((k) => k !== m.j20.joiningId));
    });

    it('matches % and _ in the search as themselves', async () => {
      const client = await makeClient();
      const percent = await placement(client, {
        title: 'Telecaller 50% bonus',
      });
      await placement(client, { title: 'Telecaller 50 bonus' });
      for (const q of ['%', '50%', '0%_b']) {
        const res = await get(
          cookies.accounts,
          `/invoices/billable-joinings?clientId=${client.id}&q=${encodeURIComponent(q)}`,
        ).expect(200);
        const ids = (res.body.items as BillableJoining[]).map(
          (i) => i.joiningId,
        );
        expect(ids, q).toEqual(q === '0%_b' ? [] : [percent.joiningId]);
      }
    });
  });

  describe('GET /invoices and GET /invoices/:id', () => {
    it('lists newest first with the totals of every match, not just the page', async () => {
      const client = await makeClient();
      const a = await placement(client);
      const b = await placement(client);
      const c = await placement(client);
      const first = await raised(client.id, [a.joiningId], {
        invoiceDate: pastDay(),
      });
      const second = await raised(client.id, [b.joiningId, c.joiningId], {
        invoiceDate: pastDay(),
      });
      const res = await get(
        cookies.accounts,
        `/invoices?clientId=${client.id}&pageSize=1`,
      ).expect(200);
      expect(res.body).toMatchObject({
        total: 2,
        page: 1,
        pageSize: 1,
        invoicedPaise: first.totalPaise + second.totalPaise,
        outstandingPaise: first.totalPaise + second.totalPaise,
      });
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toMatchObject({
        id: second.id,
        lineCount: 2,
        firstLine: { candidateName: expect.any(String) },
      });
    });

    it('filters by standing: open, overdue and void', async () => {
      const client = await makeClient();
      const open = await raised(client.id, [
        (await placement(client)).joiningId,
      ]);
      const overdue = await raised(
        client.id,
        [(await placement(client)).joiningId],
        {
          invoiceDate: pastDay(),
          dueDate: addDays(TODAY, -10),
        },
      );
      const voided = await raised(client.id, [
        (await placement(client)).joiningId,
      ]);
      await post(cookies.accounts, `/invoices/${voided.id}/void`, {
        reason: 'Duplicate.',
      }).expect(200);
      const ids = async (standing: string) =>
        (
          (
            await get(
              cookies.accounts,
              `/invoices?clientId=${client.id}&standing=${standing}`,
            ).expect(200)
          ).body.items as Invoice[]
        ).map((i) => i.id);
      expect(await ids('OPEN')).toEqual([open.id]);
      expect(await ids('OVERDUE')).toEqual([overdue.id]);
      expect(await ids('VOID')).toEqual([voided.id]);
      expect(await ids('PAID')).toEqual([]);
      const all = await get(
        cookies.accounts,
        `/invoices?clientId=${client.id}`,
      ).expect(200);
      // The void invoice is listed, but its amount is out of the totals.
      expect(all.body.total).toBe(3);
      expect(all.body.invoicedPaise).toBe(open.totalPaise + overdue.totalPaise);
      const row = (all.body.items as Invoice[]).find(
        (i) => i.id === overdue.id,
      );
      expect(row).toMatchObject({
        standing: 'OVERDUE',
        outstandingPaise: overdue.totalPaise,
      });
    });

    it('searches by invoice code, client name and billed candidate', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const invoice = await raised(client.id, [p.joiningId]);
      const ids = async (q: string) =>
        (
          (
            await get(
              cookies.accounts,
              `/invoices?clientId=${client.id}&q=${encodeURIComponent(q)}`,
            ).expect(200)
          ).body.items as Invoice[]
        ).map((i) => i.id);
      // The statutory number (whole, in lower case, or its tail) and the internal code both find it.
      expect(await ids(invoice.number)).toEqual([invoice.id]);
      expect(await ids(invoice.number.toLowerCase())).toEqual([invoice.id]);
      expect(await ids(invoice.number.slice(-9))).toEqual([invoice.id]);
      expect(await ids(`INV-${String(invoice.code).padStart(4, '0')}`)).toEqual(
        [invoice.id],
      );
      expect(await ids(String(invoice.code))).toEqual([invoice.id]);
      expect(await ids(client.name.toLowerCase())).toEqual([invoice.id]);
      expect(await ids(p.name)).toEqual([invoice.id]);
      expect(await ids('nobody-by-this-name')).toEqual([]);
    });

    it("limits a Manager to their own clients' invoices; out of scope is 404", async () => {
      const own = await makeClient({ managerId: manager.id });
      const theirs = await makeClient({ managerId: otherManager.id });
      const ownInvoice = await raised(own.id, [
        (await placement(own)).joiningId,
      ]);
      const theirInvoice = await raised(theirs.id, [
        (await placement(theirs)).joiningId,
      ]);
      const list = await get(cookies.manager, '/invoices?pageSize=100').expect(
        200,
      );
      const ids = (list.body.items as Invoice[]).map((i) => i.id);
      expect(ids).toContain(ownInvoice.id);
      expect(ids).not.toContain(theirInvoice.id);
      await get(cookies.manager, `/invoices/${ownInvoice.id}`).expect(200);
      await get(cookies.manager, `/invoices/${theirInvoice.id}`).expect(404);
      await get(cookies.boss, `/invoices/${theirInvoice.id}`).expect(200);
      await get(cookies.accounts, `/invoices/${theirInvoice.id}`).expect(200);
      await get(cookies.tl, `/invoices/${ownInvoice.id}`).expect(403);
      await get(cookies.recruiter, '/invoices').expect(403);
    });

    it('404s an unknown invoice and 400s a bad id', async () => {
      await get(cookies.accounts, `/invoices/${randomUUID()}`).expect(404);
      await get(cookies.accounts, '/invoices/not-a-uuid').expect(400);
    });

    it('rejects bad list filters (400)', async () => {
      await get(cookies.accounts, '/invoices?standing=LATE').expect(400);
      await get(cookies.accounts, '/invoices?from=2026-02-31').expect(400);
      await get(cookies.accounts, '/invoices?pageSize=1000').expect(400);
    });
  });

  // T-512 (D-097): the statutory number. Every test takes financial years in the past that no other
  // file writes invoices into (accounting-export owns 2005, receipts 2012, payments 2014; see
  // `backdatedDays`), and the counter rows of those years are reset around the file, because deleting
  // a test's invoices does not rewind a counter.
  describe('invoice numbers (D-097)', () => {
    const OWN_YEARS = [
      '2003-04',
      '2007-08',
      '2008-09',
      '2011-12',
      '2015-16',
      '2016-17',
      '2018-19',
      '2019-20',
    ];
    const resetCounters = () =>
      prisma.invoiceSeries.deleteMany({
        where: { financialYear: { in: OWN_YEARS } },
      });
    beforeAll(resetCounters);
    afterAll(resetCounters);

    /** A new client with one joined candidate, raised on `invoiceDate` (default: 201 expected). */
    async function raiseOn(invoiceDate: string, cookie = cookies.accounts) {
      const client = await makeClient();
      const p = await placement(client);
      const res = await raise(cookie, client.id, [p.joiningId], {
        invoiceDate,
      });
      return { res, client, p, invoice: res.body as Invoice };
    }
    async function raisedOn(invoiceDate: string) {
      const out = await raiseOn(invoiceDate);
      expect(out.res.status, JSON.stringify(out.res.body)).toBe(201);
      return out;
    }

    it('numbers invoices FA/yy-yy/0001, 0002, 0003 within a financial year and shows the number everywhere', async () => {
      const a = (await raisedOn('2003-05-01')).invoice;
      const b = (await raisedOn('2003-05-02')).invoice;
      const c = (await raisedOn('2003-05-02')).invoice;
      expect([a.number, b.number, c.number]).toEqual([
        'FA/03-04/0001',
        'FA/03-04/0002',
        'FA/03-04/0003',
      ]);
      expect(a.number.length).toBeLessThanOrEqual(16);
      const stored = await prisma.invoice.findMany({
        where: { id: { in: [a.id, b.id, c.id] } },
        orderBy: { seq: 'asc' },
        select: { financialYear: true, seq: true, number: true, code: true },
      });
      expect(stored.map((r) => [r.financialYear, r.seq, r.number])).toEqual([
        ['2003-04', 1, 'FA/03-04/0001'],
        ['2003-04', 2, 'FA/03-04/0002'],
        ['2003-04', 3, 'FA/03-04/0003'],
      ]);
      // The internal code stays a separate reference.
      expect(stored[0]?.code).toBe(a.code);
      const read = await get(cookies.accounts, `/invoices/${b.id}`).expect(200);
      expect(read.body.number).toBe('FA/03-04/0002');
      const list = await get(
        cookies.accounts,
        `/invoices?clientId=${c.client.id}`,
      ).expect(200);
      expect(list.body.items[0].number).toBe('FA/03-04/0003');
    });

    it('starts each financial year again at 0001 on 1 April, with no job, and the years count apart', async () => {
      const march = (await raisedOn('2008-03-31')).invoice;
      const april = (await raisedOn('2008-04-01')).invoice;
      const next = (await raisedOn('2008-04-02')).invoice;
      expect(march.number).toBe('FA/07-08/0001');
      expect(april.number).toBe('FA/08-09/0001');
      expect(next.number).toBe('FA/08-09/0002');
      // An old year is still open to an invoice dated in it, and carries on its own count.
      const late = (await raisedOn('2008-03-31')).invoice;
      expect(late.number).toBe('FA/07-08/0002');
    });

    it('keeps a void invoice number for good: it stays listed, the number is not reused, and the re-raise takes the next', async () => {
      const first = await raisedOn('2011-05-01');
      expect(first.invoice.number).toBe('FA/11-12/0001');
      await post(cookies.accounts, `/invoices/${first.invoice.id}/void`, {
        reason: 'Wrong fee.',
      }).expect(200);
      const read = await get(
        cookies.accounts,
        `/invoices/${first.invoice.id}`,
      ).expect(200);
      expect(read.body).toMatchObject({
        status: 'VOID',
        number: 'FA/11-12/0001',
      });
      const list = await get(
        cookies.accounts,
        `/invoices?clientId=${first.client.id}`,
      ).expect(200);
      expect(list.body.items[0]).toMatchObject({
        number: 'FA/11-12/0001',
        standing: 'VOID',
      });
      // The joining is free again; billing it again takes the next number, never 0001.
      const again = await raise(
        cookies.accounts,
        first.client.id,
        [first.p.joiningId],
        { invoiceDate: '2011-05-01' },
      );
      expect(again.status, JSON.stringify(again.body)).toBe(201);
      expect(again.body.number).toBe('FA/11-12/0002');
    });

    it('gives the number back when the raise fails: a refused backdated date and a lost race leave no gap', async () => {
      const ok = await raisedOn('2015-05-10');
      expect(ok.invoice.number).toBe('FA/15-16/0001');
      // Refused after the counter was taken, inside the transaction: the number comes back.
      const refused = await raiseOn('2015-05-09');
      expect(refused.res.status).toBe(400);
      expect(refused.res.body.message).toContain('10 May 2015');
      const second = await raisedOn('2015-05-11');
      expect(second.invoice.number).toBe('FA/15-16/0002');
      // Two raises of one joining at once: one wins, one is 409 and rolls back.
      const client = await makeClient();
      const p = await placement(client);
      const results = await Promise.all([
        raise(cookies.accounts, client.id, [p.joiningId], {
          invoiceDate: '2015-05-12',
        }),
        raise(cookies.boss, client.id, [p.joiningId], {
          invoiceDate: '2015-05-12',
        }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const third = await raisedOn('2015-05-13');
      expect(third.invoice.number).toBe('FA/15-16/0004');
      // 0003 belongs to the race winner: seq 1..4 all exist, none twice.
      const seqs = await prisma.invoice.findMany({
        where: { financialYear: '2015-16' },
        orderBy: { seq: 'asc' },
        select: { seq: true },
      });
      expect(seqs.map((r) => r.seq)).toEqual([1, 2, 3, 4]);
      const series = await prisma.invoiceSeries.findFirstOrThrow({
        where: { financialYear: '2015-16', kind: 'PLACEMENT' },
      });
      expect(series.lastSeq).toBe(4);
    });

    it('gives raises at the same moment distinct, consecutive numbers', async () => {
      const COUNT = 8;
      const jobs = await Promise.all(
        Array.from({ length: COUNT }, async () => {
          const client = await makeClient();
          const p = await placement(client);
          return { client, p };
        }),
      );
      const results = await Promise.all(
        jobs.map(({ client, p }) =>
          raise(cookies.accounts, client.id, [p.joiningId], {
            invoiceDate: '2016-05-01',
          }),
        ),
      );
      expect(
        results.map((r) => r.status),
        JSON.stringify(results.map((r) => r.body)),
      ).toEqual(Array(COUNT).fill(201));
      const seqs = results.map((r) => (r.body as Invoice).number).sort();
      expect(seqs).toEqual(
        Array.from(
          { length: COUNT },
          (_, i) => `FA/16-17/${String(i + 1).padStart(4, '0')}`,
        ),
      );
    });

    it('refuses an invoice date before the latest one of the year, naming that date (400), void ones included', async () => {
      const first = await raisedOn('2019-06-10');
      expect(first.invoice.number).toBe('FA/19-20/0001');
      const early = await raiseOn('2019-06-09');
      expect(early.res.status).toBe(400);
      expect(early.res.body.message).toBe(
        "The invoice date can't be before 10 Jun 2019, the date of the latest invoice in 2019-20. Invoice numbers and dates go in the same order.",
      );
      expect(
        await prisma.invoice.count({ where: { clientId: early.client.id } }),
      ).toBe(0);
      // The same day and a later day are fine; a void invoice's date still counts.
      expect((await raisedOn('2019-06-10')).invoice.number).toBe(
        'FA/19-20/0002',
      );
      const later = await raisedOn('2019-07-01');
      await post(cookies.accounts, `/invoices/${later.invoice.id}/void`, {
        reason: 'Duplicate.',
      }).expect(200);
      const stillEarly = await raiseOn('2019-06-30');
      expect(stillEarly.res.status).toBe(400);
      expect(stillEarly.res.body.message).toContain('1 Jul 2019');
      // An earlier financial year has its own latest date.
      expect((await raisedOn('2019-03-31')).invoice.number).toBe(
        'FA/18-19/0001',
      );
    });

    it('lets the Owner raise into the same series', async () => {
      const own = await raiseOn('2019-07-02', cookies.boss);
      expect(own.res.status, JSON.stringify(own.res.body)).toBe(201);
      expect(own.invoice.number).toMatch(/^FA\/19-20\/\d{4}$/);
    });
  });

  describe('eligibility checks (T-855, F-122, D-240, D-241)', () => {
    const eligibility = (
      cookie: string,
      clientId: string,
      joiningIds: string[],
    ) => post(cookie, '/invoices/eligibility', { clientId, joiningIds });

    it('lists the failures per candidate: an open billing period is soft, no fee is hard', async () => {
      const client = await makeClient({ billingDays: 30, feePaise: null });
      const open = await placement(client, {
        joiningDate: addDays(TODAY, -5),
        requirementFee: 3_600_000,
      });
      const noFee = await placement(client, {
        joiningDate: addDays(TODAY, -45),
      });
      const res = await eligibility(cookies.accounts, client.id, [
        open.joiningId,
        noFee.joiningId,
      ]);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        blocked: true,
        needsOverride: false,
        canOverride: false,
      });
      const byName = Object.fromEntries(
        res.body.items.map(
          (item: {
            candidateName: string;
            failures: { code: string; severity: string }[];
          }) => [item.candidateName, item.failures],
        ),
      );
      expect(byName[open.name]).toMatchObject([
        { code: 'BILLING_PERIOD_OPEN', severity: 'SOFT' },
      ]);
      expect(byName[noFee.name]).toMatchObject([
        { code: 'FEE_NOT_AGREED', severity: 'HARD' },
      ]);
    });

    it('answers an eligible candidate with no failures, and raises nothing', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const res = await eligibility(cookies.boss, client.id, [p.joiningId]);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        blocked: false,
        needsOverride: false,
        canOverride: true,
        items: [{ candidateName: p.name, failures: [] }],
      });
      expect(
        await prisma.invoiceLine.count({ where: { joiningId: p.joiningId } }),
      ).toBe(0);
    });

    it('refuses a soft failure with INVOICE_NOT_ELIGIBLE and every failure, then lets the Owner bill past it with a reason that is kept', async () => {
      const client = await makeClient({ billingDays: 30 });
      const p = await placement(client, { joiningDate: addDays(TODAY, -5) });
      const refused = await raise(cookies.boss, client.id, [p.joiningId]);
      expect(refused.status, JSON.stringify(refused.body)).toBe(400);
      expect(refused.body).toMatchObject({
        code: 'INVOICE_NOT_ELIGIBLE',
        failures: [{ code: 'BILLING_PERIOD_OPEN' }],
      });

      const res = await raise(cookies.boss, client.id, [p.joiningId], {
        overrideReason: '  Client agreed in writing to bill early.  ',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.eligibilityOverride).toMatchObject({
        reason: 'Client agreed in writing to bill early.',
        overriddenBy: { id: boss.id },
        failures: [{ code: 'BILLING_PERIOD_OPEN' }],
      });
      const row = await prisma.invoiceEligibilityOverride.findUniqueOrThrow({
        where: { invoiceId: res.body.id },
      });
      expect(row.overriddenById).toBe(boss.id);
      const read = await get(cookies.accounts, `/invoices/${res.body.id}`);
      expect(read.body.eligibilityOverride.reason).toBe(
        'Client agreed in writing to bill early.',
      );
    });

    it('is 403 when Accounts or a Manager gives an override reason, and nothing is raised', async () => {
      const client = await makeClient({ billingDays: 30 });
      const p = await placement(client, { joiningDate: addDays(TODAY, -5) });
      const res = await raise(cookies.accounts, client.id, [p.joiningId], {
        overrideReason: 'Please.',
      });
      expect(res.status).toBe(403);
      const manager403 = await raise(
        cookies.manager,
        client.id,
        [p.joiningId],
        {
          overrideReason: 'Please.',
        },
      );
      expect(manager403.status).toBe(403);
      expect(
        await prisma.invoiceLine.count({ where: { joiningId: p.joiningId } }),
      ).toBe(0);
    });

    it('never overrides a hard failure, not even for the Owner (400), and an already-billed joining stays 409', async () => {
      const client = await makeClient({ feePaise: null });
      const p = await placement(client);
      const noFee = await raise(cookies.boss, client.id, [p.joiningId], {
        overrideReason: 'Bill it anyway.',
      });
      expect(noFee.status).toBe(400);
      expect(noFee.body.failures[0]).toMatchObject({
        code: 'FEE_NOT_AGREED',
        severity: 'HARD',
      });

      const priced = await makeClient();
      const q = await placement(priced);
      await raised(priced.id, [q.joiningId]);
      const again = await raise(cookies.boss, priced.id, [q.joiningId], {
        overrideReason: 'Again.',
      });
      expect(again.status).toBe(409);
      expect(again.body.failures[0]).toMatchObject({
        code: 'ALREADY_INVOICED',
      });
    });

    it('treats a client on hold as a soft failure', async () => {
      const client = await makeClient();
      await prisma.client.update({
        where: { id: client.id },
        data: { status: 'ON_HOLD' },
      });
      const p = await placement(client);
      const check = await eligibility(cookies.boss, client.id, [p.joiningId]);
      expect(check.body).toMatchObject({
        blocked: false,
        needsOverride: true,
        items: [
          { failures: [{ code: 'CLIENT_NOT_ACTIVE', severity: 'SOFT' }] },
        ],
      });
    });

    it('is for Owner and Accounts only: a Manager, TL and Recruiter get 403', async () => {
      const client = await makeClient();
      const p = await placement(client);
      expect(
        (await eligibility(cookies.manager, client.id, [p.joiningId])).status,
      ).toBe(403);
      expect(
        (await eligibility(cookies.tl, client.id, [p.joiningId])).status,
      ).toBe(403);
      expect(
        (await eligibility(cookies.recruiter, client.id, [p.joiningId])).status,
      ).toBe(403);
    });

    it('rejects an empty choice and a bad client id with 400', async () => {
      const client = await makeClient();
      expect(
        (
          await post(cookies.accounts, '/invoices/eligibility', {
            clientId: client.id,
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await post(cookies.accounts, '/invoices/eligibility', {
            clientId: 'nope',
            joiningIds: [],
          })
        ).status,
      ).toBe(400);
    });
  });

  describe('GET /invoices/:id/pdf', () => {
    const pdfOf = (cookie: string, id: string) =>
      get(cookie, `/invoices/${id}/pdf`)
        // A binary body arrives as a Buffer.
        .responseType('blob');

    it('downloads a tax invoice as a PDF attachment whose total is the invoice total (200)', async () => {
      const client = await makeClient();
      const p = await placement(client, { title: 'Telecaller PDF' });
      const invoice = await raised(client.id, [p.joiningId]);
      const res = await pdfOf(cookies.accounts, invoice.id).expect(200);
      // `FA/26-27/0001` → `invoice-FA-26-27-0001.pdf`: a slash can't be in a file name.
      const fileName = `invoice-${invoice.number.replaceAll('/', '-')}.pdf`;
      expect(fileName).toMatch(/^invoice-FA-\d{2}-\d{2}-\d{4,}\.pdf$/);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toBe(
        `attachment; filename="${fileName}"; filename*=UTF-8''${fileName}`,
      );
      const body = res.body as Buffer;
      expect(Number(res.headers['content-length'])).toBe(body.length);
      const text = body.toString('latin1');
      expect(text.startsWith('%PDF-1.4')).toBe(true);
      expect(text).toContain('(TAX INVOICE)');
      expect(text).toContain(`(${invoice.number})`);
      expect(text).not.toContain(`(INV-`);
      expect(text).toContain(`(GSTIN ${COMPANY_GSTIN})`);
      expect(text).toContain(`(GSTIN ${GSTIN_SAME_STATE})`);
      expect(text).toContain(`(${p.name})`);
      expect(text).toContain('(Telecaller PDF)');
      // The 36,000 fee, 9% CGST and SGST of 3,240 each, and 42,480 in all: the stored amounts.
      expect(invoice.totalPaise).toBe(4_248_000);
      expect(text).toContain('(INR 36,000.00)');
      expect(text).toContain('(INR 3,240.00)');
      expect(text).toContain('(INR 42,480.00)');
    });

    it('prints every statutory detail and works nothing out from the live client (200)', async () => {
      const client = await makeClient({ gstin: GSTIN_OTHER_STATE });
      const p = await placement(client);
      const invoice = await raised(client.id, [p.joiningId]);
      const text = (
        (await pdfOf(cookies.accounts, invoice.id).expect(200)).body as Buffer
      ).toString('latin1');
      for (const value of [
        COMPANY_STATUTORY.legalName,
        COMPANY_STATUTORY.address,
        'PAN AAPFU0939F',
        '7 Sample Lane, Pune, Maharashtra 411002',
        'PAN BBBBB1111B',
        'Karnataka \\(29\\)',
        'No',
        '998512',
        'Rupees Forty Two Thousand Four Hundred Eighty Only',
        COMPANY_STATUTORY.bankName,
        COMPANY_STATUTORY.bankBranch,
        COMPANY_STATUTORY.bankAccountNumber,
        COMPANY_STATUTORY.bankIfsc,
        COMPANY_STATUTORY.terms,
        `For ${COMPANY_STATUTORY.legalName}`,
        COMPANY_STATUTORY.signatoryName,
        COMPANY_STATUTORY.signatoryTitle,
        'Authorised signatory',
      ]) {
        expect(text, value).toContain(`(${value})`);
      }
    });

    it('prints an invoice raised before T-518 without the statutory lines (200)', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const invoice = await raised(client.id, [p.joiningId]);
      // What an invoice written before the migration holds: every statutory column null.
      await prisma.invoice.update({
        where: { id: invoice.id },
        data: Object.fromEntries(
          Object.keys(invoice.statutory).map((key) => [key, null]),
        ),
      });
      await prisma.invoiceLine.updateMany({
        where: { invoiceId: invoice.id },
        data: { sacCode: null },
      });
      const detail = await get(
        cookies.accounts,
        `/invoices/${invoice.id}`,
      ).expect(200);
      expect(
        Object.values(detail.body.statutory).every((v) => v === null),
      ).toBe(true);
      const text = (
        (await pdfOf(cookies.accounts, invoice.id).expect(200)).body as Buffer
      ).toString('latin1');
      expect(text).toContain('(TAX INVOICE)');
      expect(text).toContain('(First Attempt)');
      expect(text).toContain(`(GSTIN ${COMPANY_GSTIN})`);
      expect(text).toContain('(INR 42,480.00)');
      for (const label of [
        'PAN ',
        'Place of supply',
        'Reverse charge',
        'HSN/SAC',
        'AMOUNT IN WORDS',
        'PAY TO',
        'TERMS',
        'Authorised signatory',
      ]) {
        expect(text, label).not.toContain(label);
      }
    });

    it('shows one IGST amount for a client in another state', async () => {
      const client = await makeClient({ gstin: GSTIN_OTHER_STATE });
      const invoice = await raised(client.id, [
        (await placement(client)).joiningId,
      ]);
      const text = (
        (await pdfOf(cookies.boss, invoice.id).expect(200)).body as Buffer
      ).toString('latin1');
      expect(text).toContain('(IGST 18%)');
      expect(text).toContain('(INR 6,480.00)');
      expect(text).not.toContain('(CGST 9%)');
      expect(text).toContain('(INR 42,480.00)');
    });

    it('still downloads a void invoice and marks it void', async () => {
      const client = await makeClient();
      const invoice = await raised(client.id, [
        (await placement(client)).joiningId,
      ]);
      await post(cookies.accounts, `/invoices/${invoice.id}/void`, {
        reason: 'Wrong client.',
      }).expect(200);
      const text = (
        (await pdfOf(cookies.accounts, invoice.id).expect(200)).body as Buffer
      ).toString('latin1');
      expect(text).toMatch(/\(VOID\. Voided on .* by Deepa: Wrong client\.\)/);
    });

    it('continues an invoice with many joinings on more pages', async () => {
      const client = await makeClient({ feePaise: 100_000 });
      const joiningIds: string[] = [];
      for (let i = 0; i < 30; i++) {
        joiningIds.push((await placement(client)).joiningId);
      }
      const invoice = await raised(client.id, joiningIds);
      const text = (
        (await pdfOf(cookies.accounts, invoice.id).expect(200)).body as Buffer
      ).toString('latin1');
      const pages = text.match(/\/Type \/Page /g)?.length ?? 0;
      expect(pages).toBeGreaterThan(1);
      expect(text).toContain(`(Page ${pages} of ${pages})`);
      for (const line of invoice.lines) {
        expect(text).toContain(`(${line.candidateName})`);
      }
    });

    it("limits a Manager to their own clients' invoices (404 otherwise); TL and Recruiter get 403", async () => {
      const own = await makeClient({ managerId: manager.id });
      const theirs = await makeClient({ managerId: otherManager.id });
      const ownInvoice = await raised(own.id, [
        (await placement(own)).joiningId,
      ]);
      const theirInvoice = await raised(theirs.id, [
        (await placement(theirs)).joiningId,
      ]);
      await pdfOf(cookies.manager, ownInvoice.id).expect(200);
      await pdfOf(cookies.manager, theirInvoice.id).expect(404);
      await pdfOf(cookies.tl, ownInvoice.id).expect(403);
      await pdfOf(cookies.recruiter, ownInvoice.id).expect(403);
    });

    it('404s an unknown invoice and 400s a bad id', async () => {
      await pdfOf(cookies.accounts, randomUUID()).expect(404);
      await pdfOf(cookies.accounts, 'not-a-uuid').expect(400);
    });
  });

  describe('POST /invoices/:id/void', () => {
    it('voids with a reason, frees the joining and writes the audit row (200)', async () => {
      const client = await makeClient();
      const p = await placement(client);
      const invoice = await raised(client.id, [p.joiningId]);
      const res = await post(cookies.accounts, `/invoices/${invoice.id}/void`, {
        reason: '  Billed at the wrong fee.  ',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        status: 'VOID',
        standing: 'VOID',
        outstandingPaise: 0,
        voided: {
          reason: 'Billed at the wrong fee.',
          voidedBy: { id: accounts.id },
        },
      });
      const audit = await prisma.invoiceVoid.findUniqueOrThrow({
        where: { invoiceId: invoice.id },
      });
      expect(audit.voidedById).toBe(accounts.id);
      // The lines are archived with the invoice, and the joining can be billed again.
      expect(
        await prisma.invoiceLine.count({
          where: { invoiceId: invoice.id, archivedAt: null },
        }),
      ).toBe(0);
      const again = await raised(client.id, [p.joiningId]);
      expect(again.code).toBeGreaterThan(invoice.code);
    });

    it('answers 409 when the invoice is already void, also for two voids at once', async () => {
      const client = await makeClient();
      const invoice = await raised(client.id, [
        (await placement(client)).joiningId,
      ]);
      await post(cookies.accounts, `/invoices/${invoice.id}/void`, {
        reason: 'Duplicate.',
      }).expect(200);
      const second = await post(cookies.boss, `/invoices/${invoice.id}/void`, {
        reason: 'Again.',
      });
      expect(second.status).toBe(409);
      expect(second.body.message).toBe('This invoice is already void.');

      const other = await raised(client.id, [
        (await placement(client)).joiningId,
      ]);
      const race = await Promise.all([
        post(cookies.accounts, `/invoices/${other.id}/void`, {
          reason: 'One.',
        }),
        post(cookies.boss, `/invoices/${other.id}/void`, { reason: 'Two.' }),
      ]);
      expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(
        await prisma.invoiceVoid.count({ where: { invoiceId: other.id } }),
      ).toBe(1);
    });

    it('needs a reason (400) and is for the Owner and Accounts only (403)', async () => {
      const client = await makeClient();
      const invoice = await raised(client.id, [
        (await placement(client)).joiningId,
      ]);
      for (const body of [
        {},
        { reason: '' },
        { reason: '   ' },
        { reason: 'x'.repeat(501) },
      ]) {
        await post(
          cookies.accounts,
          `/invoices/${invoice.id}/void`,
          body,
        ).expect(400);
      }
      for (const who of ['manager', 'tl', 'recruiter'] as const) {
        await post(cookies[who], `/invoices/${invoice.id}/void`, {
          reason: 'No.',
        }).expect(403);
      }
      const still = await get(
        cookies.accounts,
        `/invoices/${invoice.id}`,
      ).expect(200);
      expect(still.body.status).toBe('ISSUED');
    });

    it('404s an unknown invoice', async () => {
      await post(cookies.accounts, `/invoices/${randomUUID()}/void`, {
        reason: 'Nope.',
      }).expect(404);
    });
  });
});
