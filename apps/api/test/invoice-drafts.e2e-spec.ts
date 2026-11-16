import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { APP_SETTINGS, ROLES } from '@fa/shared';
import request from 'supertest';
import { AppSettingsService } from './../src/app-settings/app-settings.service.js';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  COMPANY_GSTIN,
  COMPANY_STATE,
  COMPANY_STATUTORY,
} from './company-settings-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

type Draft = {
  id: string;
  status: string;
  lineCount: number;
  decisionNote: string | null;
  submittedBy: { id: string } | null;
  decidedBy: { id: string } | null;
  invoice: { id: string; number: string } | null;
};

const TODAY = indiaDay(new Date());
const randomPhone = () =>
  `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

// T-856 (F-123, D-252 to D-254): draft, submit, approve or reject, issue.
describe('Invoice approval workflow (e2e)', () => {
  let app: INestApplication;
  let gated: INestApplication;
  let prisma: PrismaService;
  const clientIds: string[] = [];
  // A private agency (T-968): the approvers' notices go to the agency's Owners, so in the shared agency a person another
  // spec deletes mid-request broke the notice insert (a foreign-key 409) on submit.
  let agencyId: string;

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
  let client: { id: string; name: string };

  const call =
    (server: () => INestApplication) =>
    (
      method: 'get' | 'post' | 'patch',
      cookie: string,
      path: string,
      body?: object,
    ) => {
      const req = request(server().getHttpServer())
        [method](`/api/v1${path}`)
        .set('Cookie', cookie);
      return method === 'get'
        ? req
        : req.set('X-Requested-With', 'fetch').send(body ?? {});
    };
  const send = call(() => app);

  async function makeClient(managerId: string) {
    const row = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        gstin: '27BBBBB1111B1Z5',
        address: '7 Sample Lane, Pune, Maharashtra 411002',
        feePaise: 3_600_000,
        billingDays: 0,
        managerId,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(row.id);
    return row;
  }

  /** A joined candidate of `owner`, billable now. */
  async function placement(owner: { id: string }) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        phone: randomPhone(),
        ownerId: recruiter.id,
      },
      select: { id: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: owner.id,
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
        stage: 'JOINED',
      },
      select: { id: true },
    });
    const joining = await prisma.joining.create({
      data: {
        submissionId: submission.id,
        joiningDate: toDbDate(addDays(TODAY, -5)),
        billingDays: 0,
        createdById: manager.id,
      },
      select: { id: true },
    });
    return joining.id;
  }

  async function draft(joiningId?: string, cookie = cookies.accounts) {
    const id = joiningId ?? (await placement(client));
    const res = await send('post', cookie, '/invoice-drafts', {
      clientId: client.id,
      joiningIds: [id],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Draft;
  }

  const act = (cookie: string, id: string, verb: string, body: object = {}) =>
    send('post', cookie, `/invoice-drafts/${id}/${verb}`, body);

  async function approved() {
    const d = await draft();
    const sub = await act(cookies.accounts, d.id, 'submit');
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    await act(cookies.manager, d.id, 'approve').expect(200);
    return d;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = (
      await prisma.agency.create({
        data: { name: `Deepa Drafts ${randomUUID().slice(0, 8)}` },
      })
    ).id;
    const here = { agencyId };
    boss = await createDeepa('BOSS', null, here);
    manager = await createDeepa('MANAGER', boss.id, here);
    otherManager = await createDeepa('MANAGER', boss.id, here);
    accounts = await createDeepa('ACCOUNTS', manager.id, here);
    tl = await createDeepa('TL', manager.id, here);
    recruiter = await createDeepa('RECRUITER', tl.id, here);
    cookies = {
      boss: await sessionFor(boss),
      manager: await sessionFor(manager),
      otherManager: await sessionFor(otherManager),
      accounts: await sessionFor(accounts),
      tl: await sessionFor(tl),
      recruiter: await sessionFor(recruiter),
    };
    await prisma.companySettings.create({
      data: {
        agencyId,
        gstin: COMPANY_GSTIN,
        state: COMPANY_STATE,
        ...COMPANY_STATUTORY,
        updatedById: boss.id,
      },
    });
    client = await makeClient(manager.id);
    // The Owner setting is one row every spec file shares, so the gate is tested on an app with its own.
    ({ app: gated } = await bootApp({
      overrides: [
        {
          provide: AppSettingsService,
          useValue: {
            get: async (key: keyof typeof APP_SETTINGS) =>
              key === 'invoices.requireApproval'
                ? true
                : APP_SETTINGS[key].default,
          },
        },
      ],
    }));
  });

  afterAll(async () => {
    const mine = { clientId: { in: clientIds } };
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.invoiceDraftChange.deleteMany({ where: { draft: mine } });
    await prisma.invoiceDraft.deleteMany({ where: mine });
    await prisma.invoiceLine.deleteMany({ where: { invoice: mine } });
    await prisma.invoice.deleteMany({ where: mine });
    const submissions = { requirement: { clientId: { in: clientIds } } };
    await prisma.joining.deleteMany({ where: { submission: submissions } });
    await prisma.submission.deleteMany({ where: submissions });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirement.deleteMany({ where: mine });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.companySettings.deleteMany({ where: { agencyId } });
    await prisma.invoiceSeries.deleteMany({ where: { agencyId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.deleteMany({ where: { id: agencyId } });
    await gated.close();
    await app.close();
  });

  describe('drafting', () => {
    it('Accounts drafts: no number yet, nothing billed, one log row', async () => {
      const joiningId = await placement(client);
      const d = await draft(joiningId);
      expect(d).toMatchObject({
        status: 'DRAFT',
        lineCount: 1,
        invoice: null,
      });
      expect(
        await prisma.invoice.count({ where: { clientId: client.id } }),
      ).toBe(0);
      const log = await send(
        'get',
        cookies.accounts,
        `/invoice-drafts/${d.id}/changes`,
      ).expect(200);
      expect(log.body.items).toHaveLength(1);
      expect(log.body.items[0]).toMatchObject({
        fromStatus: null,
        toStatus: 'DRAFT',
      });
    });

    it('refuses other roles to write, a client or candidate out of scope, and an empty draft', async () => {
      const joiningId = await placement(client);
      for (const cookie of [cookies.manager, cookies.tl, cookies.recruiter]) {
        await send('post', cookie, '/invoice-drafts', {
          clientId: client.id,
          joiningIds: [joiningId],
        }).expect(403);
      }
      await send('post', cookies.accounts, '/invoice-drafts', {
        clientId: client.id,
      }).expect(400);
      await send('post', cookies.accounts, '/invoice-drafts', {
        clientId: randomUUID(),
        joiningIds: [joiningId],
      }).expect(404);
      await send('post', cookies.accounts, '/invoice-drafts', {
        clientId: client.id,
        joiningIds: [randomUUID()],
      }).expect(404);
    });

    it('reads follow the client: the Manager of the client yes, another Manager 404, TL and Recruiter 403', async () => {
      const d = await draft();
      await send('get', cookies.manager, `/invoice-drafts/${d.id}`).expect(200);
      await send('get', cookies.otherManager, `/invoice-drafts/${d.id}`).expect(
        404,
      );
      await send('get', cookies.tl, `/invoice-drafts/${d.id}`).expect(403);
      await send('get', cookies.recruiter, '/invoice-drafts').expect(403);
      const other = await send(
        'get',
        cookies.otherManager,
        '/invoice-drafts?q=Deepa',
      );
      expect(
        (other.body.items as { id: string }[]).some((i) => i.id === d.id),
      ).toBe(false);
      const mine = await send(
        'get',
        cookies.manager,
        `/invoice-drafts?clientId=${client.id}`,
      ).expect(200);
      expect(
        (mine.body.items as { id: string }[]).some((i) => i.id === d.id),
      ).toBe(true);
    });

    it('edits a draft, and refuses an edit once it is submitted', async () => {
      const d = await draft();
      const edited = await send(
        'patch',
        cookies.accounts,
        `/invoice-drafts/${d.id}`,
        {
          notes: 'Quarter end',
          dueDate: addDays(TODAY, 15),
        },
      ).expect(200);
      expect(edited.body).toMatchObject({
        notes: 'Quarter end',
        dueDate: addDays(TODAY, 15),
        lineCount: 1,
      });
      await act(cookies.accounts, d.id, 'submit').expect(200);
      await send('patch', cookies.accounts, `/invoice-drafts/${d.id}`, {
        notes: 'Too late',
      }).expect(409);
    });
  });

  describe('submitting and deciding', () => {
    it('submit asks the Owner and the client Manager, never the caller', async () => {
      const d = await draft();
      const res = await act(cookies.accounts, d.id, 'submit').expect(200);
      expect(res.body).toMatchObject({
        status: 'PENDING',
        submittedBy: { id: accounts.id },
      });
      const told = await prisma.notification.findMany({
        where: { kind: 'INVOICE_APPROVAL_ASKED', userId: { in: userIds } },
        select: { userId: true },
      });
      const ids = told.map((n) => n.userId);
      expect(ids).toContain(manager.id);
      expect(ids).toContain(boss.id);
      expect(ids).not.toContain(accounts.id);
      expect(ids).not.toContain(otherManager.id);
      await act(cookies.accounts, d.id, 'submit').expect(409);
    });

    it('only the Owner and the client Manager decide; Accounts, TL, another Manager cannot', async () => {
      const d = await draft();
      await act(cookies.accounts, d.id, 'submit').expect(200);
      await act(cookies.accounts, d.id, 'approve').expect(403);
      await act(cookies.tl, d.id, 'approve').expect(403);
      await act(cookies.otherManager, d.id, 'approve').expect(404);
      await act(cookies.otherManager, d.id, 'reject', { note: 'No' }).expect(
        404,
      );
    });

    it('a rejection needs a reason, is told to the submitter, can be edited and resubmitted', async () => {
      const d = await draft();
      await act(cookies.accounts, d.id, 'submit').expect(200);
      await act(cookies.manager, d.id, 'reject', {}).expect(400);
      const res = await act(cookies.manager, d.id, 'reject', {
        note: 'Wrong period.',
      }).expect(200);
      expect(res.body).toMatchObject({
        status: 'REJECTED',
        decisionNote: 'Wrong period.',
        decidedBy: { id: manager.id },
      });
      const told = await prisma.notification.findFirst({
        where: {
          kind: 'INVOICE_APPROVAL_DECIDED',
          userId: accounts.id,
          message: { contains: 'Wrong period.' },
        },
      });
      expect(told).not.toBeNull();
      await act(cookies.accounts, d.id, 'issue').expect(409);
      await act(cookies.manager, d.id, 'approve').expect(409);
      await send('patch', cookies.accounts, `/invoice-drafts/${d.id}`, {
        notes: 'Fixed',
      }).expect(200);
      const again = await act(cookies.accounts, d.id, 'submit').expect(200);
      expect(again.body).toMatchObject({
        status: 'PENDING',
        decisionNote: null,
        decidedBy: null,
      });
      const log = await send(
        'get',
        cookies.boss,
        `/invoice-drafts/${d.id}/changes`,
      ).expect(200);
      expect(
        (log.body.items as { toStatus: string }[]).map((i) => i.toStatus),
      ).toEqual(['PENDING', 'REJECTED', 'REJECTED', 'PENDING', 'DRAFT']);
    });

    it('a second decision is 409, two at once leave one winner', async () => {
      const d = await draft();
      await act(cookies.accounts, d.id, 'submit').expect(200);
      const results = await Promise.all([
        act(cookies.manager, d.id, 'approve'),
        act(cookies.boss, d.id, 'reject', { note: 'Hold on.' }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      await act(cookies.manager, d.id, 'approve').expect(409);
    });

    it('the Owner can draft, submit and approve their own', async () => {
      const d = await draft(undefined, cookies.boss);
      await act(cookies.boss, d.id, 'submit').expect(200);
      await act(cookies.boss, d.id, 'approve').expect(200);
    });
  });

  describe('issuing', () => {
    it('raises the invoice with its number and links the draft; a second issue is 409', async () => {
      const d = await approved();
      const res = await act(cookies.accounts, d.id, 'issue');
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const invoice = res.body as {
        id: string;
        number: string;
        status: string;
      };
      expect(invoice.status).toBe('ISSUED');
      const after = await send(
        'get',
        cookies.manager,
        `/invoice-drafts/${d.id}`,
      ).expect(200);
      expect(after.body).toMatchObject({
        status: 'ISSUED',
        invoice: { id: invoice.id, number: invoice.number },
      });
      await act(cookies.accounts, d.id, 'issue').expect(409);
      await act(cookies.accounts, d.id, 'cancel').expect(409);
    });

    it('only Owner and Accounts issue, and only an approved draft', async () => {
      const d = await draft();
      await act(cookies.accounts, d.id, 'issue').expect(409);
      await act(cookies.accounts, d.id, 'submit').expect(200);
      await act(cookies.accounts, d.id, 'issue').expect(409);
      await act(cookies.manager, d.id, 'approve').expect(200);
      await act(cookies.manager, d.id, 'issue').expect(403);
      await act(cookies.otherManager, d.id, 'issue').expect(403);
    });

    it('a candidate billed meanwhile fails the issue, keeps the draft approved', async () => {
      const joiningId = await placement(client);
      const a = await draft(joiningId);
      const b = await draft(joiningId);
      for (const d of [a, b]) {
        await act(cookies.accounts, d.id, 'submit').expect(200);
        await act(cookies.manager, d.id, 'approve').expect(200);
      }
      await act(cookies.accounts, a.id, 'issue').expect(201);
      const res = await act(cookies.accounts, b.id, 'issue');
      expect(res.status).toBe(409);
      const still = await send('get', cookies.boss, `/invoice-drafts/${b.id}`);
      expect(still.body).toMatchObject({ status: 'APPROVED', invoice: null });
    });

    it('cancels a draft at any stage before issue; it can no longer move', async () => {
      const d = await approved();
      const res = await act(cookies.accounts, d.id, 'cancel').expect(200);
      expect(res.body.status).toBe('CANCELLED');
      await act(cookies.accounts, d.id, 'issue').expect(409);
      await act(cookies.accounts, d.id, 'submit').expect(409);
    });
  });

  describe('with Invoices need approval on', () => {
    it('refuses a direct raise but still issues an approved draft', async () => {
      const gate = call(() => gated);
      const joiningId = await placement(client);
      const direct = await gate('post', cookies.accounts, '/invoices', {
        clientId: client.id,
        joiningIds: [joiningId],
      });
      expect(direct.status).toBe(409);
      expect(direct.body.message).toMatch(/need approval/);
      const d = await draft(joiningId);
      await act(cookies.accounts, d.id, 'submit').expect(200);
      await act(cookies.manager, d.id, 'approve').expect(200);
      const res = await gate(
        'post',
        cookies.accounts,
        `/invoice-drafts/${d.id}/issue`,
      );
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    });
  });
});
