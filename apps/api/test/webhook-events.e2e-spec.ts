import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, WEBHOOK_EVENTS, type WebhookEvent } from '@fa/shared';
import request from 'supertest';
import { hashPassword } from './../src/auth/password.js';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { IntegrationSecret } from './../src/integrations/integration-secret.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { ensureCompanySettings } from './company-settings-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  acceptedAgreement,
  deleteOwnAgency,
  useOwnAgency,
} from './helpers.js';

const TODAY = indiaDay(new Date());
const MONTH = '2026-09';
const MONTH_DATE = new Date('2026-09-01T00:00:00.000Z');
const VENDOR_PASSWORD = 'vendor-horse-battery';
const randomPhone = () =>
  `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
const ID_KEYS: Record<WebhookEvent, string> = {
  'candidate.created': 'candidateId',
  'submission.stage_changed': 'submissionId',
  'joining.scheduled': 'joiningId',
  'invoice.issued': 'invoiceId',
  'import.completed': 'runId',
};

/**
 * T-989 (F-139, D-414, D-415): the events T-872 left out. Each one queues a delivery after its action committed, once per
 * real event, with ids only; a failure to queue never fails the action. Other spec files share the table, so every check
 * looks at the deliveries that name this file's own ids.
 */
describe('Webhook events (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let integrationId: string;
  let boss: TestUser;
  let manager: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let accounts: TestUser;
  let cookies: Record<
    'boss' | 'manager' | 'tl' | 'recruiter' | 'accounts',
    string
  >;
  let client: { id: string };
  let vendor: { id: string; email: string };
  let requirementId: string;
  const clientIds: string[] = [];
  const vendorIds: string[] = [];

  const http = () => request(app.getHttpServer());

  const setActive = (active: boolean) =>
    prisma.integration.update({
      where: { id: integrationId },
      data: { active },
    });

  /**
   * Makes the integration live only while this request runs. The sender other spec files drive (`runDue`) takes any
   * waiting row, so the integration must not collect events (or have rows waiting) longer than the action needs.
   */
  const live = <T extends request.Test>(req: T): T => {
    const run = req.then.bind(req);
    return Object.assign(req, {
      then: (
        onOk?: Parameters<typeof run>[0],
        onErr?: Parameters<typeof run>[1],
      ) =>
        setActive(true)
          .then(() => run((res) => res))
          .finally(() => setActive(false))
          .then(onOk, onErr),
    });
  };

  const send = (
    method: 'get' | 'post' | 'patch',
    cookie: string,
    path: string,
    body: object = {},
  ) => {
    const req = http()[method](`/api/v1${path}`).set('Cookie', cookie);
    return method === 'get'
      ? req
      : live(req.set('X-Requested-With', 'fetch').send(body));
  };

  /** The deliveries of `event` that name `id` in this file's integration. */
  const queued = (event: WebhookEvent, id: string) =>
    prisma.webhookDelivery.findMany({
      where: {
        integrationId,
        event,
        payload: { path: [ID_KEYS[event]], equals: id },
      },
    });

  /** A rolled-back action must not leave a `candidate.created` for a candidate that does not exist. */
  async function expectNoOrphanCandidateDeliveries() {
    const rows = await prisma.webhookDelivery.findMany({
      where: { integrationId, event: 'candidate.created' },
      select: { payload: true },
    });
    const ids = rows.map(
      (r) => (r.payload as { candidateId: string }).candidateId,
    );
    expect(await prisma.candidate.count({ where: { id: { in: ids } } })).toBe(
      ids.length,
    );
  }

  /** Queued for every event any step of this file saw, so the last test can prove every shared event was exercised. */
  const seen = new Set<WebhookEvent>();
  async function expectOne(
    event: WebhookEvent,
    id: string,
    data: Record<string, string>,
  ) {
    const rows = await queued(event, id);
    expect(rows).toHaveLength(1);
    // Ids only: the payload is exactly these keys, never a name, phone, email or amount.
    expect(rows[0].payload).toEqual(data);
    seen.add(event);
    return rows[0];
  }

  async function addLead() {
    const res = await send('post', cookies.tl, '/leads', {
      name: 'Deepa',
      phone: randomPhone(),
      source: 'NAUKRI',
      skills: 'Field sales',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string; phone: string };
  }

  async function submissionAt(stage: 'INTERESTED' | 'SELECTED' | 'JOINED') {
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
        clientId: client.id,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        createdById: manager.id,
      },
      select: { id: true },
    });
    return prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: requirement.id,
        ownerId: recruiter.id,
        stage,
      },
      select: { id: true },
    });
  }

  /** A joined candidate who is billable today. */
  async function placement() {
    const submission = await submissionAt('JOINED');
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

  async function vendorSession() {
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email: vendor.email, password: VENDOR_PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0];
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    // Its own agency (T-2134): payouts, vendor files and webhooks tell every Owner (and Accounts) of the agency, and in
    // the shared agency that reached people another file was deleting, a foreign-key 409.
    agencyId = await useOwnAgency();
    await ensureCompanySettings(prisma, agencyId);
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    cookies = {
      boss: await sessionFor(boss),
      manager: await sessionFor(manager),
      tl: await sessionFor(tl),
      recruiter: await sessionFor(recruiter),
      accounts: await sessionFor(accounts),
    };
    client = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        gstin: '27BBBBB1111B1Z5',
        address: '7 Sample Lane, Pune, Maharashtra 411002',
        feePaise: 3_600_000,
        billingDays: 0,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    requirementId = (
      await prisma.requirement.create({
        data: {
          clientId: client.id,
          title: 'Telecaller',
          createdById: manager.id,
          assignments: {
            create: { userId: tl.id, assignedById: manager.id },
          },
        },
        select: { id: true },
      })
    ).id;
    const email = `vendor+${randomUUID()}@agency.test`;
    vendor = {
      email,
      id: (
        await prisma.vendor.create({
          data: {
            agencyId,
            name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
            city: 'Pune',
            contactName: 'Deepa',
            contactPhone: randomPhone(),
            ownerId: manager.id,
            createdById: manager.id,
            agreementAcceptances: await acceptedAgreement(prisma, manager.id),
            logins: {
              create: {
                email,
                isMain: true,
                passwordHash: await hashPassword(VENDOR_PASSWORD),
                createdById: manager.id,
              },
            },
          },
          select: { id: true },
        })
      ).id,
    };
    vendorIds.push(vendor.id);
    // Written straight to the table, so the shared limit on live integrations (other files fill it) never fails this file.
    const id = randomUUID();
    const sealed = app.get(IntegrationSecret).seal(id, 'whsec_test');
    integrationId = (
      await prisma.integration.create({
        data: {
          id,
          name: 'Deepa CRM',
          targetUrl: 'https://hooks.example.com/fa',
          events: [...WEBHOOK_EVENTS],
          active: false,
          secretCipher: sealed.cipher,
          secretHint: sealed.hint,
          createdById: boss.id,
        },
        select: { id: true },
      })
    ).id;
  });

  // Rows a test leaves waiting are pushed far ahead, so another file's `runDue` never counts them in its batch.
  afterEach(async () => {
    await prisma.webhookDelivery.updateMany({
      where: { integrationId, status: 'PENDING' },
      data: { nextAttemptAt: new Date('2099-01-01T00:00:00.000Z') },
    });
  });

  afterAll(async () => {
    // Switch it off first, so no late event of this file reaches an active integration.
    await prisma.integration.updateMany({
      where: { id: integrationId },
      data: { active: false },
    });
    await prisma.webhookDelivery.deleteMany({ where: { integrationId } });
    await prisma.integration.deleteMany({ where: { id: integrationId } });
    const runs = await prisma.migrationRun.findMany({
      where: { createdById: { in: userIds } },
      select: { id: true },
    });
    await prisma.migrationRecord.deleteMany({
      where: { runId: { in: runs.map((r) => r.id) } },
    });
    await prisma.migrationRun.deleteMany({
      where: { id: { in: runs.map((r) => r.id) } },
    });
    const mine = { clientId: { in: clientIds } };
    await prisma.invoiceDraftChange.deleteMany({ where: { draft: mine } });
    await prisma.invoiceDraft.deleteMany({ where: mine });
    await prisma.invoiceLine.deleteMany({ where: { invoice: mine } });
    await prisma.invoice.deleteMany({ where: mine });
    await prisma.deploymentTimesheet.deleteMany({
      where: { deployment: { clientId: { in: clientIds } } },
    });
    await prisma.payslip.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.employeeDeploymentChange.deleteMany({
      where: { deployment: { clientId: { in: clientIds } } },
    });
    await prisma.employeeDeployment.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    const submissions = { requirement: { clientId: { in: clientIds } } };
    const subs = await prisma.submission.findMany({
      where: submissions,
      select: { id: true },
    });
    const subIds = subs.map((s) => s.id);
    await prisma.joiningChange.deleteMany({
      where: { joining: { submission: submissions } },
    });
    await prisma.joining.deleteMany({ where: { submission: submissions } });
    await prisma.submissionStageChange.deleteMany({
      where: { submissionId: { in: subIds } },
    });
    await prisma.submission.deleteMany({ where: { id: { in: subIds } } });
    await prisma.lead.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.candidate.deleteMany({
      where: {
        OR: [{ ownerId: { in: userIds } }, { vendorId: { in: vendorIds } }],
      },
    });
    const requirements = { requirement: { clientId: { in: clientIds } } };
    await prisma.requirementAssignmentChange.deleteMany({
      where: requirements,
    });
    await prisma.requirementAssignment.deleteMany({ where: requirements });
    await prisma.requirement.deleteMany({ where: mine });
    await prisma.clientChange.deleteMany({ where: mine });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorAgreementAcceptance.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.invoiceSeries.deleteMany({ where: { agencyId } });
    await prisma.companySettings.deleteMany({ where: { agencyId } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  async function countInvoiceDeliveries() {
    const invoices = await prisma.invoice.findMany({
      where: { clientId: client.id },
      select: { id: true },
    });
    let total = 0;
    for (const invoice of invoices) {
      total += (await queued('invoice.issued', invoice.id)).length;
    }
    return total;
  }

  describe('candidate.created from lead conversion', () => {
    it('queues one delivery with the candidate id when a lead is converted', async () => {
      const lead = await addLead();
      const res = await send('post', cookies.tl, `/leads/${lead.id}/convert`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      await expectOne('candidate.created', res.body.candidate.id, {
        candidateId: res.body.candidate.id,
      });
    });

    it('queues nothing when the conversion is refused', async () => {
      const lead = await addLead();
      // An archived match is refused (T-2488); a live one the TL may edit would be linked.
      const existing = await send('post', cookies.tl, '/candidates', {
        name: 'Deepa',
        phone: lead.phone,
      }).expect(201);
      await prisma.candidate.update({
        where: { id: existing.body.id as string },
        data: { archivedAt: new Date() },
      });
      await send('post', cookies.tl, `/leads/${lead.id}/convert`).expect(409);
      const row = await prisma.lead.findUniqueOrThrow({
        where: { id: lead.id },
        select: { candidateId: true },
      });
      expect(row.candidateId).toBeNull();
      await expectNoOrphanCandidateDeliveries();
    });

    it('assigning an open lead converts it and queues one delivery; assigning a converted lead queues none', async () => {
      const lead = await addLead();
      const first = await send('post', cookies.tl, `/leads/${lead.id}/assign`, {
        requirementId,
      });
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      const candidateId = first.body.lead.candidate.id as string;
      await expectOne('candidate.created', candidateId, { candidateId });

      // A second job for the same, already converted lead puts the same candidate forward again: no new candidate.
      const secondRequirement = await prisma.requirement.create({
        data: {
          clientId: client.id,
          title: 'Sales executive',
          createdById: manager.id,
          assignments: {
            create: { userId: tl.id, assignedById: manager.id },
          },
        },
        select: { id: true },
      });
      const second = await send(
        'post',
        cookies.tl,
        `/leads/${lead.id}/assign`,
        { requirementId: secondRequirement.id },
      );
      expect(second.status, JSON.stringify(second.body)).toBe(200);
      expect(await queued('candidate.created', candidateId)).toHaveLength(1);
    });

    it('a refused assign rolls back the conversion and queues nothing for it', async () => {
      const lead = await addLead();
      const closed = await prisma.requirement.create({
        data: {
          clientId: client.id,
          title: 'Closed job',
          status: 'CLOSED',
          createdById: manager.id,
          assignments: {
            create: { userId: tl.id, assignedById: manager.id },
          },
        },
        select: { id: true },
      });
      await send('post', cookies.tl, `/leads/${lead.id}/assign`, {
        requirementId: closed.id,
      }).expect(400);
      const row = await prisma.lead.findUniqueOrThrow({
        where: { id: lead.id },
        select: { candidateId: true },
      });
      expect(row.candidateId).toBeNull();
      await expectNoOrphanCandidateDeliveries();
    });
  });

  describe('candidate.created from vendor submissions', () => {
    it('queues one delivery with the new candidate id, and none for a refused duplicate', async () => {
      const cookie = await vendorSession();
      const phone = randomPhone();
      const body = {
        name: 'Deepa',
        phone,
        email: `deepa+${randomUUID()}@candidate.test`,
        currentLocation: 'Pune',
        experienceMonths: 30,
        currentCtcPaise: 24_000_000,
        expectedCtcPaise: 30_000_000,
        noticePeriodDays: 15,
        consent: true,
      };
      const res = await live(
        http()
          .post('/api/v1/vendor-portal/submissions')
          .set('Cookie', cookie)
          .set('X-Requested-With', 'fetch')
          .send(body),
      );
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const row = await expectOne('candidate.created', res.body.id, {
        candidateId: res.body.id,
      });
      expect(JSON.stringify(row.payload)).not.toContain(phone);

      await live(
        http()
          .post('/api/v1/vendor-portal/submissions')
          .set('Cookie', cookie)
          .set('X-Requested-With', 'fetch')
          .send({ ...body, email: `deepa+${randomUUID()}@candidate.test` }),
      ).expect(409);
      expect(await queued('candidate.created', res.body.id)).toHaveLength(1);
    });
  });

  describe('joining.scheduled', () => {
    it('queues one delivery with the joining and submission ids; moving the date and a refused repeat queue none', async () => {
      const submission = await submissionAt('SELECTED');
      const date = addDays(TODAY, 10);
      const res = await send('post', cookies.manager, '/joinings', {
        submissionId: submission.id,
        joiningDate: date,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      await expectOne('joining.scheduled', res.body.id, {
        joiningId: res.body.id,
        submissionId: submission.id,
      });

      await send('post', cookies.manager, '/joinings', {
        submissionId: submission.id,
        joiningDate: date,
      }).expect(409);
      await send('patch', cookies.manager, `/joinings/${res.body.id}`, {
        joiningDate: addDays(TODAY, 12),
      }).expect(200);
      expect(await queued('joining.scheduled', res.body.id)).toHaveLength(1);
    });

    it('queues nothing for a candidate who is not selected', async () => {
      const submission = await submissionAt('INTERESTED');
      await send('post', cookies.manager, '/joinings', {
        submissionId: submission.id,
        joiningDate: addDays(TODAY, 10),
      }).expect(400);
      expect(
        await prisma.webhookDelivery.count({
          where: {
            integrationId,
            event: 'joining.scheduled',
            payload: { path: ['submissionId'], equals: submission.id },
          },
        }),
      ).toBe(0);
    });
  });

  describe('invoice.issued', () => {
    it('queues one delivery on a direct raise, and none for a refused repeat', async () => {
      const joiningId = await placement();
      const res = await send('post', cookies.accounts, '/invoices', {
        clientId: client.id,
        joiningIds: [joiningId],
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      await expectOne('invoice.issued', res.body.id, {
        invoiceId: res.body.id,
        clientId: client.id,
      });

      await send('post', cookies.accounts, '/invoices', {
        clientId: client.id,
        joiningIds: [joiningId],
      }).expect(409);
      expect(await queued('invoice.issued', res.body.id)).toHaveLength(1);
    });

    it('a draft queues nothing while it is drafted, submitted and approved, and one delivery when it is issued', async () => {
      const joiningId = await placement();
      const before = await countInvoiceDeliveries();
      const draft = await send('post', cookies.accounts, '/invoice-drafts', {
        clientId: client.id,
        joiningIds: [joiningId],
      });
      expect(draft.status, JSON.stringify(draft.body)).toBe(201);
      await send(
        'post',
        cookies.accounts,
        `/invoice-drafts/${draft.body.id}/submit`,
      ).expect(200);
      await send(
        'post',
        cookies.manager,
        `/invoice-drafts/${draft.body.id}/approve`,
      ).expect(200);
      const line = await prisma.invoiceDraft.findUniqueOrThrow({
        where: { id: draft.body.id },
        select: { invoiceId: true },
      });
      expect(line.invoiceId).toBeNull();
      expect(await countInvoiceDeliveries()).toBe(before);

      const issued = await send(
        'post',
        cookies.accounts,
        `/invoice-drafts/${draft.body.id}/issue`,
      );
      expect(issued.status, JSON.stringify(issued.body)).toBe(201);
      await expectOne('invoice.issued', issued.body.id, {
        invoiceId: issued.body.id,
        clientId: client.id,
      });
    });

    it('a staffing raise queues one delivery; the preview queues none', async () => {
      const staffing = await prisma.client.create({
        data: {
          approvalStatus: 'APPROVED',
          agencyId,
          name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
          serviceType: 'PAYROLL_STAFFING',
          gstin: '27BBBBB1111B1Z5',
          address: '7 Sample Lane, Pune, Maharashtra 411002',
          commercialModel: 'PER_HEAD',
          feePaise: 200_000,
          managerId: manager.id,
          createdById: boss.id,
        },
        select: { id: true },
      });
      clientIds.push(staffing.id);
      const user = await createDeepa('RECRUITER', tl.id);
      const deployment = await prisma.employeeDeployment.create({
        data: {
          clientId: staffing.id,
          userId: user.id,
          createdById: boss.id,
          site: 'Pune',
          startsOn: new Date('2026-01-01T00:00:00.000Z'),
        },
        select: { id: true },
      });
      await prisma.payslip.create({
        data: {
          userId: user.id,
          generatedById: boss.id,
          month: MONTH_DATE,
          grossPaise: 1_000_000,
          earningsPaise: 100_000,
          unpaidLeavePaise: 50_000,
          employerContributionsPaise: 120_000,
        },
      });
      await prisma.deploymentTimesheet.create({
        data: {
          deploymentId: deployment.id,
          month: MONTH_DATE,
          status: 'CLIENT_APPROVED',
          verifiedAt: new Date(),
          verifiedById: boss.id,
          approverName: 'Deepa client',
          approvedOn: new Date('2026-09-30T00:00:00.000Z'),
          clientApprovedAt: new Date(),
          clientApprovedById: boss.id,
          createdById: boss.id,
        },
      });
      const body = { clientId: staffing.id, month: MONTH };
      await send(
        'post',
        cookies.accounts,
        '/invoices/staffing/preview',
        body,
      ).expect(200);
      expect(
        await prisma.webhookDelivery.count({
          where: {
            integrationId,
            event: 'invoice.issued',
            payload: { path: ['clientId'], equals: staffing.id },
          },
        }),
      ).toBe(0);

      const res = await send(
        'post',
        cookies.accounts,
        '/invoices/staffing',
        body,
      );
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      await expectOne('invoice.issued', res.body.id, {
        invoiceId: res.body.id,
        clientId: staffing.id,
      });
      await send('post', cookies.accounts, '/invoices/staffing', body).expect(
        409,
      );
      expect(await queued('invoice.issued', res.body.id)).toHaveLength(1);
    });
  });

  describe('a failure to queue', () => {
    it('never fails or undoes the action', async () => {
      const spy = vi
        .spyOn(app.get(PrismaService).webhookDelivery, 'createMany')
        .mockRejectedValue(new Error('queue down'));
      try {
        const submission = await submissionAt('SELECTED');
        const joined = await send('post', cookies.manager, '/joinings', {
          submissionId: submission.id,
          joiningDate: addDays(TODAY, 10),
        });
        expect(joined.status, JSON.stringify(joined.body)).toBe(201);
        expect(
          await prisma.joining.count({ where: { id: joined.body.id } }),
        ).toBe(1);
        expect(await queued('joining.scheduled', joined.body.id)).toHaveLength(
          0,
        );

        const joiningId = await placement();
        const invoice = await send('post', cookies.accounts, '/invoices', {
          clientId: client.id,
          joiningIds: [joiningId],
        });
        expect(invoice.status, JSON.stringify(invoice.body)).toBe(201);
        expect(
          await prisma.invoice.count({ where: { id: invoice.body.id } }),
        ).toBe(1);

        const lead = await addLead();
        const converted = await send(
          'post',
          cookies.tl,
          `/leads/${lead.id}/convert`,
        );
        expect(converted.status, JSON.stringify(converted.body)).toBe(200);
        expect(converted.body.candidate).not.toBeNull();
        expect(spy).toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });
  });

  it('still queues the stage move T-872 wired, once', async () => {
    const submission = await submissionAt('INTERESTED');
    const res = await send(
      'post',
      cookies.recruiter,
      `/submissions/${submission.id}/move`,
      { stage: 'CV_SUBMITTED' },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const row = await queued('submission.stage_changed', submission.id);
    expect(row).toHaveLength(1);
    expect(row[0].payload).toEqual({
      submissionId: submission.id,
      stage: 'CV_SUBMITTED',
    });
    seen.add('submission.stage_changed');
  });

  describe('import.completed (D-905)', () => {
    const upload = (
      path: string,
      fields: Record<string, string>,
      csv: string,
    ) =>
      live(
        http()
          .post(`/api/v1${path}`)
          .set('Cookie', cookies.boss)
          .set('X-Requested-With', 'fetch')
          .field('mapping', fields.mapping)
          .field(
            path.startsWith('/data-migration') ? { entity: 'CANDIDATE' } : {},
          )
          .field('validateOnly', fields.validateOnly ?? 'false')
          .attach('file', Buffer.from(csv), 'rows.csv'),
      );
    const rowsCsv = (tag: string, phonesOf: string[]) =>
      [
        'Id,Name,Mobile',
        ...phonesOf.map((p, i) => `${tag}-${i},Deepa ${i},${p}`),
      ].join('\n');
    const MAP = JSON.stringify({
      externalId: 'Id',
      name: 'Name',
      phone: 'Mobile',
    });
    const IMPORT_MAP = JSON.stringify({ name: 'Name', phone: 'Mobile' });
    const candidateDeliveries = () =>
      prisma.webhookDelivery.count({
        where: { integrationId, event: 'candidate.created' },
      });

    it('a candidate import queues one summary with its run id and counts, and none per row', async () => {
      const before = await candidateDeliveries();
      const p = [randomPhone(), randomPhone(), randomPhone()];
      const res = await upload(
        '/candidates/import',
        { mapping: IMPORT_MAP },
        rowsCsv('imp', [...p, 'bad']),
      ).expect(200);
      expect(res.body).toMatchObject({ imported: 3 });
      const rows = await queued('import.completed', res.body.runId);
      expect(rows).toHaveLength(1);
      expect(rows[0].payload).toEqual({
        runId: res.body.runId,
        source: 'candidate_import',
        entity: 'CANDIDATE',
        created: 3,
        skipped: 0,
        failed: 1,
      });
      seen.add('import.completed');
      expect(await candidateDeliveries()).toBe(before);
    });

    it('a dry run, and a run that adds nothing, queue nothing', async () => {
      const before = await prisma.webhookDelivery.count({
        where: { integrationId, event: 'import.completed' },
      });
      await upload(
        '/candidates/import',
        { mapping: IMPORT_MAP, validateOnly: 'true' },
        rowsCsv('dry', [randomPhone()]),
      ).expect(200);
      await upload(
        '/candidates/import',
        { mapping: IMPORT_MAP },
        rowsCsv('none', ['bad']),
      ).expect(200);
      await upload(
        '/data-migration/import',
        { mapping: MAP, validateOnly: 'true' },
        rowsCsv('dry2', [randomPhone()]),
      ).expect(200);
      expect(
        await prisma.webhookDelivery.count({
          where: { integrationId, event: 'import.completed' },
        }),
      ).toBe(before);
    });

    it('a data migration run queues one summary with the saved run id and counts, and none per row', async () => {
      const before = await candidateDeliveries();
      const p = randomPhone();
      const res = await upload(
        '/data-migration/import',
        { mapping: MAP },
        rowsCsv('mig', [p, p, randomPhone(), 'bad']),
      ).expect(200);
      expect(res.body).toMatchObject({ created: 2, skipped: 0, failed: 2 });
      const rows = await queued('import.completed', res.body.runId);
      expect(rows).toHaveLength(1);
      expect(rows[0].payload).toEqual({
        runId: res.body.runId,
        source: 'data_migration',
        entity: 'CANDIDATE',
        created: 2,
        skipped: 0,
        failed: 2,
      });
      expect(await candidateDeliveries()).toBe(before);
    });
  });

  it('every event in the shared list was queued by a real action in this file', () => {
    // A new `WEBHOOK_EVENTS` entry fails here until a test above makes it queue.
    expect([...seen].sort()).toEqual([...WEBHOOK_EVENTS].sort());
  });
});
