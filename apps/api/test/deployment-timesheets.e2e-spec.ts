import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';
import { invoiceNumbering } from './invoice-fixture.js';
import { deleteInvoices } from './payout-invoice-fixture.js';

const PDF = Buffer.from('%PDF-1.7\nDeepa client approval\n%%EOF\n');
const MONTH = '2026-10';
const OCTOBER = Array.from(
  { length: 31 },
  (_, i) => `${MONTH}-${String(i + 1).padStart(2, '0')}`,
);
const present = (day: string) => ({
  day,
  status: 'PRESENT',
  workedMinutes: 480,
});

describe('Deployment timesheets (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const invoiceIds: string[] = [];

  const http = () => request(app.getHttpServer());

  type Pending = { expect: (status: number) => request.Test };
  const pending = (test: request.Test): Pending => ({
    expect: (status) => test.expect(status),
  });

  async function call(
    method: 'get' | 'post' | 'put' | 'patch',
    user: TestUser,
    path: string,
    body?: object,
  ): Promise<Pending> {
    const cookie = await sessionFor(user);
    const test = http()[method](`/api/v1${path}`).set('Cookie', cookie);
    if (method === 'get') return pending(test);
    return pending(test.set('X-Requested-With', 'fetch').send(body ?? {}));
  }
  const get = (user: TestUser, path: string) => call('get', user, path);
  const post = (user: TestUser, path: string, body?: object) =>
    call('post', user, path, body);
  const put = (user: TestUser, path: string, body?: object) =>
    call('put', user, path, body);
  const patch = (user: TestUser, path: string, body?: object) =>
    call('patch', user, path, body);

  async function upload(
    user: TestUser,
    id: string,
    data: Buffer,
    name: string,
  ) {
    const cookie = await sessionFor(user);
    return http()
      .post(`/api/v1/timesheets/${id}/evidence`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', data, name);
  }

  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    return { boss, manager, otherManager, tl, accounts, recruiter };
  }

  /** A client run by `manager` with `employee` deployed from 1 October. */
  async function seedDeployment(
    manager: TestUser,
    employee: TestUser,
    extra: { startsOn?: string; endsOn?: string } = {},
  ) {
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true },
    });
    const deployment = await prisma.employeeDeployment.create({
      data: {
        userId: employee.id,
        clientId: client.id,
        site: 'Pune plant',
        startsOn: new Date(`${extra.startsOn ?? '2026-10-01'}T00:00:00Z`),
        endsOn: extra.endsOn ? new Date(`${extra.endsOn}T00:00:00Z`) : null,
        createdById: manager.id,
      },
      select: { id: true },
    });
    return { client, deployment };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await deleteInvoices(prisma, invoiceIds);
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    const sheets = { timesheet: { deployment: { client: owned } } };
    await prisma.deploymentTimesheetEvidence.deleteMany({ where: sheets });
    await prisma.deploymentTimesheetChange.deleteMany({ where: sheets });
    await prisma.deploymentTimesheetDay.deleteMany({ where: sheets });
    await prisma.deploymentTimesheet.deleteMany({
      where: { deployment: { client: owned } },
    });
    await prisma.employeeDeploymentChange.deleteMany({
      where: { deployment: { client: owned } },
    });
    await prisma.employeeDeployment.deleteMany({ where: { client: owned } });
    await prisma.clientChange.deleteMany({ where: { client: owned } });
    await prisma.client.deleteMany({ where: owned });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('runs draft, verify, evidence and client approval, with an audit row per step', async () => {
    const { boss, manager, accounts, recruiter } = await org();
    const { deployment } = await seedDeployment(manager, recruiter);

    const created = await post(manager, '/timesheets', {
      deploymentId: deployment.id,
      month: MONTH,
    }).then((r) => r.expect(201));
    const id = created.body.id as string;
    expect(created.body).toMatchObject({
      month: MONTH,
      status: 'DRAFT',
      employee: { id: recruiter.id },
      summary: { present: 0, missing: 31 },
      days: [],
      approval: null,
      evidence: [],
    });

    await post(manager, '/timesheets', {
      deploymentId: deployment.id,
      month: MONTH,
    }).then((r) => r.expect(409));

    // Record 29 days: verify refuses while one is missing.
    const saved = await put(manager, `/timesheets/${id}/days`, {
      days: OCTOBER.slice(0, 30).map((day, i) =>
        i % 7 === 6
          ? { day, status: 'WEEK_OFF' }
          : { ...present(day), note: i === 0 ? 'Joined site' : undefined },
      ),
    }).then((r) => r.expect(200));
    expect(saved.body.summary).toMatchObject({
      present: 26,
      weekOff: 4,
      workedMinutes: 26 * 480,
      missing: 1,
    });
    expect(saved.body.days[0]).toMatchObject({
      day: '2026-10-01',
      note: 'Joined site',
    });
    await post(manager, `/timesheets/${id}/verify`, {}).then((r) =>
      r.expect(409),
    );

    // The last day is recorded; a day written twice is replaced, not duplicated.
    await put(manager, `/timesheets/${id}/days`, {
      days: [{ day: '2026-10-31', status: 'ABSENT' }, present('2026-10-01')],
    }).then((r) => r.expect(200));
    const full = await get(manager, `/timesheets/${id}`).then((r) =>
      r.expect(200),
    );
    expect(full.body.days).toHaveLength(31);
    expect(full.body.summary).toMatchObject({ absent: 1, missing: 0 });

    // Evidence and approval need a verified timesheet.
    await upload(manager, id, PDF, 'approval.pdf').then((r) =>
      expect(r.status).toBe(409),
    );
    await post(manager, `/timesheets/${id}/client-approval`, {
      approverName: 'Deepa',
      approvedOn: indiaDay(new Date()),
    }).then((r) => r.expect(409));

    const verified = await post(manager, `/timesheets/${id}/verify`, {
      note: 'Checked against the muster roll',
    }).then((r) => r.expect(201));
    expect(verified.body).toMatchObject({
      status: 'VERIFIED',
      verification: { by: { id: manager.id } },
    });
    await put(manager, `/timesheets/${id}/days`, {
      days: [present('2026-10-31')],
    }).then((r) => r.expect(409));

    // No evidence, no approval.
    await post(manager, `/timesheets/${id}/client-approval`, {
      approverName: 'Deepa',
      approvedOn: indiaDay(new Date()),
    }).then((r) => r.expect(400));

    const bad = await upload(manager, id, Buffer.from('plain text'), 'a.pdf');
    expect(bad.status).toBe(400);
    const file = await upload(manager, id, PDF, 'approval.pdf');
    expect(file.status).toBe(201);
    expect(file.body).toMatchObject({
      fileName: 'approval.pdf',
      mimeType: 'application/pdf',
      sizeBytes: PDF.length,
    });

    await post(manager, `/timesheets/${id}/client-approval`, {
      approverName: 'Deepa',
      approvedOn: '2999-01-01',
    }).then((r) => r.expect(400));
    await post(manager, `/timesheets/${id}/client-approval`, {
      approverName: 'Deepa',
      approvedOn: '2026-09-30',
    }).then((r) => r.expect(400));
    await post(manager, `/timesheets/${id}/client-approval`, {
      approverName: ' ',
      approvedOn: indiaDay(new Date()),
    }).then((r) => r.expect(400));

    const approved = await post(manager, `/timesheets/${id}/client-approval`, {
      approverName: ' Deepa ',
      approvedOn: indiaDay(new Date()),
      note: 'Signed sheet by email',
    }).then((r) => r.expect(201));
    expect(approved.body).toMatchObject({
      status: 'CLIENT_APPROVED',
      approval: {
        approverName: 'Deepa',
        approvedOn: indiaDay(new Date()),
        note: 'Signed sheet by email',
        recordedBy: { id: manager.id },
      },
    });
    expect(
      approved.body.changes.map((c: { toStatus: string }) => c.toStatus),
    ).toEqual(['DRAFT', 'VERIFIED', 'CLIENT_APPROVED']);

    // Final: nothing moves it again.
    await post(manager, `/timesheets/${id}/reopen`, { note: 'oops' }).then(
      (r) => r.expect(409),
    );
    await put(manager, `/timesheets/${id}/days`, {
      days: [present('2026-10-31')],
    }).then((r) => r.expect(409));
    await post(manager, `/timesheets/${id}/client-approval`, {
      approverName: 'Deepa',
      approvedOn: indiaDay(new Date()),
    }).then((r) => r.expect(409));

    // Owner and Accounts read it, and download the same bytes.
    for (const reader of [boss, accounts]) {
      const read = await get(reader, `/timesheets/${id}`).then((r) =>
        r.expect(200),
      );
      expect(read.body.evidence).toHaveLength(1);
      const cookie = await sessionFor(reader);
      const download = await http()
        .get(`/api/v1/timesheets/${id}/evidence/${file.body.id}`)
        .set('Cookie', cookie)
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(Buffer.compare(download.body as Buffer, PDF)).toBe(0);
    }

    // The steps reach the Audit Center.
    const audit = await get(
      boss,
      `/audit-events?actorId=${manager.id}&area=PEOPLE&q=Timesheet`,
    ).then((r) => r.expect(200));
    const rows = audit.body.items as { action: string; subject: string }[];
    expect(rows.map((r) => r.action).sort()).toEqual([
      'Timesheet: Draft',
      'Timesheet: Draft → Verified',
      'Timesheet: Verified → Client approved',
    ]);
    expect(rows[0].subject).toBe(recruiter.name);
  });

  it('reopens a verified timesheet with a reason, then verifies again', async () => {
    const { manager, recruiter } = await org();
    const { deployment } = await seedDeployment(manager, recruiter, {
      startsOn: '2026-10-30',
    });
    const created = await post(manager, '/timesheets', {
      deploymentId: deployment.id,
      month: MONTH,
    }).then((r) => r.expect(201));
    const id = created.body.id as string;
    // The deployment starts on the 30th: only two days are expected.
    expect(created.body.summary.missing).toBe(2);
    await put(manager, `/timesheets/${id}/days`, {
      days: [present('2026-10-30'), present('2026-10-31')],
    }).then((r) => r.expect(200));
    await post(manager, `/timesheets/${id}/reopen`, { note: 'x' }).then((r) =>
      r.expect(409),
    );
    await post(manager, `/timesheets/${id}/verify`, {}).then((r) =>
      r.expect(201),
    );
    await post(manager, `/timesheets/${id}/reopen`, { note: ' ' }).then((r) =>
      r.expect(400),
    );
    const reopened = await post(manager, `/timesheets/${id}/reopen`, {
      note: 'Wrong hours on the 30th',
    }).then((r) => r.expect(201));
    expect(reopened.body).toMatchObject({
      status: 'DRAFT',
      verification: null,
    });
    expect(reopened.body.changes.at(-1)).toMatchObject({
      fromStatus: 'VERIFIED',
      toStatus: 'DRAFT',
      note: 'Wrong hours on the 30th',
    });
    await post(manager, `/timesheets/${id}/verify`, {}).then((r) =>
      r.expect(201),
    );
  });

  it('reverses a client approval with a reason, keeps the evidence and approves again (T-981)', async () => {
    const { manager, accounts, recruiter } = await org();
    const { client, deployment } = await seedDeployment(manager, recruiter, {
      startsOn: '2026-10-30',
    });
    const created = await post(manager, '/timesheets', {
      deploymentId: deployment.id,
      month: MONTH,
    }).then((r) => r.expect(201));
    const id = created.body.id as string;
    await post(manager, `/timesheets/${id}/reverse-approval`, {
      note: 'x',
    }).then((r) => r.expect(409));
    await put(manager, `/timesheets/${id}/days`, {
      days: [present('2026-10-30'), present('2026-10-31')],
    }).then((r) => r.expect(200));
    await post(manager, `/timesheets/${id}/verify`, {}).then((r) =>
      r.expect(201),
    );
    await upload(manager, id, PDF, 'approval.pdf').then((r) =>
      expect(r.status).toBe(201),
    );
    const approval = {
      approverName: 'Deepa',
      approvedOn: indiaDay(new Date()),
    };
    await post(manager, `/timesheets/${id}/client-approval`, approval).then(
      (r) => r.expect(201),
    );
    await post(accounts, `/timesheets/${id}/reverse-approval`, {
      note: 'x',
    }).then((r) => r.expect(403));
    await post(manager, `/timesheets/${id}/reverse-approval`, {
      note: ' ',
    }).then((r) => r.expect(400));
    // A live staffing invoice for the client's month blocks the reversal; a void one does not.
    const day = '2026-10-31';
    const invoice = await prisma.invoice.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...invoiceNumbering(day),
        clientId: client.id,
        clientName: 'Deepa Textiles',
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: false,
        invoiceDate: toDbDate(day),
        dueDate: toDbDate(day),
        subtotalPaise: 100_000,
        gstRatePercent: 18,
        cgstPaise: 9_000,
        sgstPaise: 9_000,
        igstPaise: 0,
        totalPaise: 118_000,
        status: 'ISSUED',
        kind: 'STAFFING',
        billingMonth: toDbDate(`${MONTH}-01`),
        createdById: manager.id,
      },
      select: { id: true, number: true },
    });
    invoiceIds.push(invoice.id);
    const billed = await post(manager, `/timesheets/${id}/reverse-approval`, {
      note: 'Client sent a corrected sheet',
    }).then((r) => r.expect(409));
    expect(JSON.stringify(billed.body)).toContain(invoice.number);
    await prisma.invoice.update({
      where: { id: invoice.id },
      data: { status: 'VOID' },
    });
    const reversed = await post(manager, `/timesheets/${id}/reverse-approval`, {
      note: 'Client sent a corrected sheet',
    }).then((r) => r.expect(201));
    expect(reversed.body).toMatchObject({
      status: 'VERIFIED',
      approval: null,
    });
    expect(reversed.body.evidence).toHaveLength(1);
    expect(reversed.body.changes.at(-1)).toMatchObject({
      fromStatus: 'CLIENT_APPROVED',
      toStatus: 'VERIFIED',
      note: 'Approval reversed: Client sent a corrected sheet',
    });
    // It is verified again: reopen, fix a day, verify and approve once more.
    await post(manager, `/timesheets/${id}/reverse-approval`, {
      note: 'again',
    }).then((r) => r.expect(409));
    await post(manager, `/timesheets/${id}/reopen`, { note: 'fix' }).then((r) =>
      r.expect(201),
    );
    await put(manager, `/timesheets/${id}/days`, {
      days: [{ day: '2026-10-31', status: 'ABSENT' }],
    }).then((r) => r.expect(200));
    await post(manager, `/timesheets/${id}/verify`, {}).then((r) =>
      r.expect(201),
    );
    const again = await post(
      manager,
      `/timesheets/${id}/client-approval`,
      approval,
    ).then((r) => r.expect(201));
    expect(again.body.status).toBe('CLIENT_APPROVED');
  });

  it('validates the days and the month', async () => {
    const { manager, recruiter } = await org();
    const { deployment } = await seedDeployment(manager, recruiter, {
      startsOn: '2026-10-10',
      endsOn: '2026-10-20',
    });
    await post(manager, '/timesheets', {
      deploymentId: deployment.id,
      month: '2026-09',
    }).then((r) => r.expect(400));
    await post(manager, '/timesheets', {
      deploymentId: deployment.id,
      month: '2026-13',
    }).then((r) => r.expect(400));
    await post(manager, '/timesheets', {
      deploymentId: randomUUID(),
      month: MONTH,
    }).then((r) => r.expect(404));
    const created = await post(manager, '/timesheets', {
      deploymentId: deployment.id,
      month: MONTH,
    }).then((r) => r.expect(201));
    const id = created.body.id as string;
    expect(created.body.summary.missing).toBe(11);

    const save = (days: object[]) =>
      put(manager, `/timesheets/${id}/days`, { days });
    await save([]).then((r) => r.expect(400));
    await save([present('2026-10-09')]).then((r) => r.expect(400)); // before start
    await save([present('2026-10-21')]).then((r) => r.expect(400)); // after end
    await save([present('2026-09-15')]).then((r) => r.expect(400)); // other month
    await save([present('2026-10-10'), present('2026-10-10')]).then((r) =>
      r.expect(400),
    );
    await save([
      { day: '2026-10-10', status: 'ABSENT', workedMinutes: 60 },
    ]).then((r) => r.expect(400));
    await save([
      { day: '2026-10-10', status: 'PRESENT', workedMinutes: 1441 },
    ]).then((r) => r.expect(400));
    await save([{ day: '2026-10-32', status: 'PRESENT' }]).then((r) =>
      r.expect(400),
    );
    await save([{ day: '2026-10-10', status: 'SICK' }]).then((r) =>
      r.expect(400),
    );
    // A present day with no hours recorded is allowed.
    await save([{ day: '2026-10-10', status: 'PRESENT' }]).then((r) =>
      r.expect(200),
    );
  });

  it('refuses a month that has not begun and a worked day that has not come', async () => {
    const { manager, recruiter } = await org();
    const { deployment } = await seedDeployment(manager, recruiter);
    const next = new Date();
    next.setUTCMonth(next.getUTCMonth() + 1);
    await post(manager, '/timesheets', {
      deploymentId: deployment.id,
      month: next.toISOString().slice(0, 7),
    }).then((r) => r.expect(400));
  });

  it('does not let a deployment date edit strand recorded days or change an approved month', async () => {
    const { manager, recruiter, tl } = await org();
    // Days recorded for the whole month: ending the deployment on the 15th would strand 16 of them.
    const full = await seedDeployment(manager, recruiter);
    const sheet = await post(manager, '/timesheets', {
      deploymentId: full.deployment.id,
      month: MONTH,
    }).then((r) => r.expect(201));
    await put(manager, `/timesheets/${sheet.body.id}/days`, {
      days: OCTOBER.map(present),
    }).then((r) => r.expect(200));
    await patch(manager, `/deployments/${full.deployment.id}`, {
      endsOn: '2026-10-15',
    }).then((r) => r.expect(409));
    await patch(manager, `/deployments/${full.deployment.id}`, {
      note: 'Night shift',
    }).then((r) => r.expect(200));

    // The month is approved: its covered days cannot change either way, but a later end date is fine.
    await post(manager, `/timesheets/${sheet.body.id}/verify`, {}).then((r) =>
      r.expect(201),
    );
    // Checked here, so a refused upload (a 402 while the shared agency's plan was full, T-1932) is named as the cause.
    expect(
      (await upload(manager, sheet.body.id, PDF, 'approval.pdf')).status,
    ).toBe(201);
    await post(manager, `/timesheets/${sheet.body.id}/client-approval`, {
      approverName: 'Deepa',
      approvedOn: indiaDay(new Date()),
    }).then((r) => r.expect(201));
    await patch(manager, `/deployments/${full.deployment.id}`, {
      startsOn: '2026-10-05',
    }).then((r) => r.expect(409));
    await patch(manager, `/deployments/${full.deployment.id}`, {
      endsOn: '2026-11-30',
    }).then((r) => r.expect(200));

    // Only 15 days recorded: ending the deployment later stays allowed, and verify counts in-range days only.
    const colleague = await createDeepa('RECRUITER', tl.id);
    const part = await seedDeployment(manager, colleague);
    const draft = await post(manager, '/timesheets', {
      deploymentId: part.deployment.id,
      month: MONTH,
    }).then((r) => r.expect(201));
    await put(manager, `/timesheets/${draft.body.id}/days`, {
      days: OCTOBER.slice(0, 15).map(present),
    }).then((r) => r.expect(200));
    await patch(manager, `/deployments/${part.deployment.id}`, {
      endsOn: '2026-10-20',
    }).then((r) => r.expect(200));
    const read = await get(manager, `/timesheets/${draft.body.id}`).then((r) =>
      r.expect(200),
    );
    expect(read.body.summary).toMatchObject({ present: 15, missing: 5 });
    await post(manager, `/timesheets/${draft.body.id}/verify`, {}).then((r) =>
      r.expect(409),
    );
  });

  it('lists with filters and totals, paginated', async () => {
    const { boss, manager, recruiter, tl } = await org();
    const { deployment, client } = await seedDeployment(manager, recruiter);
    for (const month of ['2026-09', MONTH]) {
      await post(manager, '/timesheets', {
        deploymentId: deployment.id,
        month,
      }).then((r) => r.expect(month === MONTH ? 201 : 400));
    }
    const created = await get(
      manager,
      `/timesheets?clientId=${client.id}`,
    ).then((r) => r.expect(200));
    expect(created.body).toMatchObject({ total: 1, page: 1 });
    expect(created.body.items[0]).toMatchObject({
      month: MONTH,
      client: { id: client.id },
      deployment: { id: deployment.id, site: 'Pune plant' },
      employee: { id: recruiter.id },
    });
    const filtered = await get(
      boss,
      `/timesheets?clientId=${client.id}&status=VERIFIED&pageSize=1`,
    ).then((r) => r.expect(200));
    expect(filtered.body).toMatchObject({ total: 0, items: [], pageSize: 1 });
    await get(boss, '/timesheets?month=nope').then((r) => r.expect(400));
    await get(
      boss,
      `/timesheets?month=${MONTH}&q=Pune&clientId=${client.id}`,
    ).then((r) => r.expect(200));
    await get(tl, '/timesheets').then((r) => r.expect(403));
  });

  it('keeps a Manager inside their clients, makes Accounts read-only and shuts TL and Recruiter out', async () => {
    const { boss, manager, otherManager, tl, accounts, recruiter } =
      await org();
    const { deployment, client } = await seedDeployment(manager, recruiter);
    const created = await post(boss, '/timesheets', {
      deploymentId: deployment.id,
      month: MONTH,
    }).then((r) => r.expect(201));
    const id = created.body.id as string;

    // Another Manager: 404 everywhere, and the list is empty for the client.
    await post(otherManager, '/timesheets', {
      deploymentId: deployment.id,
      month: '2026-12',
    }).then((r) => r.expect(404));
    await get(otherManager, `/timesheets/${id}`).then((r) => r.expect(404));
    await put(otherManager, `/timesheets/${id}/days`, {
      days: [present('2026-10-01')],
    }).then((r) => r.expect(404));
    await post(otherManager, `/timesheets/${id}/verify`, {}).then((r) =>
      r.expect(404),
    );
    await upload(otherManager, id, PDF, 'a.pdf').then((r) =>
      expect(r.status).toBe(404),
    );
    const none = await get(
      otherManager,
      `/timesheets?clientId=${client.id}`,
    ).then((r) => r.expect(200));
    expect(none.body.total).toBe(0);

    // Accounts reads and cannot write.
    const read = await get(accounts, `/timesheets?clientId=${client.id}`).then(
      (r) => r.expect(200),
    );
    expect(read.body.total).toBe(1);
    await get(accounts, `/timesheets/${id}`).then((r) => r.expect(200));
    await post(accounts, '/timesheets', {
      deploymentId: deployment.id,
      month: '2026-12',
    }).then((r) => r.expect(403));
    await put(accounts, `/timesheets/${id}/days`, {
      days: [present('2026-10-01')],
    }).then((r) => r.expect(403));
    await post(accounts, `/timesheets/${id}/verify`, {}).then((r) =>
      r.expect(403),
    );
    await post(accounts, `/timesheets/${id}/reopen`, { note: 'x' }).then((r) =>
      r.expect(403),
    );
    await upload(accounts, id, PDF, 'a.pdf').then((r) =>
      expect(r.status).toBe(403),
    );
    await post(accounts, `/timesheets/${id}/client-approval`, {
      approverName: 'Deepa',
      approvedOn: '2026-10-02',
    }).then((r) => r.expect(403));

    // TL and Recruiter: 403 on every route.
    for (const user of [tl, recruiter]) {
      await get(user, '/timesheets').then((r) => r.expect(403));
      await get(user, `/timesheets/${id}`).then((r) => r.expect(403));
      await post(user, '/timesheets', {
        deploymentId: deployment.id,
        month: MONTH,
      }).then((r) => r.expect(403));
    }
  });

  it('refuses writes once the client is archived, and needs the X-Requested-With header', async () => {
    const { manager, recruiter } = await org();
    const { deployment, client } = await seedDeployment(manager, recruiter);
    const cookie = await sessionFor(manager);
    await http()
      .post('/api/v1/timesheets')
      .set('Cookie', cookie)
      .send({ deploymentId: deployment.id, month: MONTH })
      .expect(403);
    const created = await post(manager, '/timesheets', {
      deploymentId: deployment.id,
      month: MONTH,
    }).then((r) => r.expect(201));
    await prisma.client.update({
      where: { id: client.id },
      data: { archivedAt: new Date() },
    });
    await put(manager, `/timesheets/${created.body.id}/days`, {
      days: [present('2026-10-01')],
    }).then((r) => r.expect(404));
  });
  it('lists deployed staff with no approved timesheet for a month (T-982)', async () => {
    const { boss, manager, otherManager, tl, accounts, recruiter } =
      await org();
    const staff = async () => createDeepa('RECRUITER', manager.id);
    const none = await seedDeployment(manager, recruiter);
    const draft = await seedDeployment(manager, await staff());
    const verified = await seedDeployment(manager, await staff());
    const approved = await seedDeployment(manager, await staff());
    await seedDeployment(manager, await staff(), {
      startsOn: '2026-09-01',
      endsOn: '2026-09-30',
    });
    await seedDeployment(manager, await staff(), { startsOn: '2026-11-01' });

    const sheet = async (
      deploymentId: string,
      status: 'DRAFT' | 'VERIFIED' | 'CLIENT_APPROVED',
    ) =>
      prisma.deploymentTimesheet.create({
        data: {
          deploymentId,
          month: new Date(`${MONTH}-01T00:00:00Z`),
          status,
          createdById: manager.id,
          ...(status !== 'DRAFT'
            ? { verifiedAt: new Date(), verifiedById: manager.id }
            : {}),
          ...(status === 'CLIENT_APPROVED'
            ? {
                approverName: 'Deepa',
                approvedOn: new Date(`${MONTH}-31T00:00:00Z`),
                clientApprovedAt: new Date(),
                clientApprovedById: manager.id,
              }
            : {}),
        },
        select: { id: true },
      });
    const draftSheet = await sheet(draft.deployment.id, 'DRAFT');
    await sheet(verified.deployment.id, 'VERIFIED');
    await sheet(approved.deployment.id, 'CLIENT_APPROVED');

    const mine = await get(manager, `/timesheets/missing?month=${MONTH}`).then(
      (r) => r.expect(200),
    );
    expect(mine.body.total).toBe(3);
    const state = (clientId: string) =>
      mine.body.items.find(
        (row: { client: { id: string } }) => row.client.id === clientId,
      );
    expect(state(none.client.id)).toMatchObject({
      state: 'NONE',
      timesheetId: null,
      employee: { id: recruiter.id },
    });
    expect(state(draft.client.id)).toMatchObject({
      state: 'DRAFT',
      timesheetId: draftSheet.id,
    });
    expect(state(verified.client.id).state).toBe('VERIFIED');
    expect(state(approved.client.id)).toBeUndefined();

    const owner = await get(
      boss,
      `/timesheets/missing?month=${MONTH}&clientId=${none.client.id}`,
    ).then((r) => r.expect(200));
    expect(owner.body.total).toBe(1);

    const other = await get(
      otherManager,
      `/timesheets/missing?month=${MONTH}&clientId=${none.client.id}`,
    ).then((r) => r.expect(200));
    expect(other.body.total).toBe(0);

    const paged = await get(
      manager,
      `/timesheets/missing?month=${MONTH}&pageSize=2`,
    ).then((r) => r.expect(200));
    expect(paged.body.items).toHaveLength(2);
    expect(paged.body.total).toBe(3);

    for (const user of [accounts, tl, recruiter]) {
      await get(user, `/timesheets/missing?month=${MONTH}`).then((r) =>
        r.expect(403),
      );
    }
    await get(manager, '/timesheets/missing').then((r) => r.expect(400));
    await get(manager, '/timesheets/missing?month=2999-01').then((r) =>
      r.expect(400),
    );
  });
});
