import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JOINING_DOCUMENT_TYPES, LEAD_SOURCES, ROLES } from '@fa/shared';
import request from 'supertest';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
  logInterested,
} from './helpers.js';

/**
 * The tenant leak audit (T-1501, T-1503, T-1504; D-790 to D-792; `docs/tenant-audit.md`). One case per module
 * the audit fixed: a person of agency B never lists, opens, names or changes what agency A holds, and answers
 * 404 for it. A lookup that answers 404 for the other agency but 200 for the own agency is the control.
 */
describe('Tenant leak audit (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let otherAgencyId: string;

  const http = () => request(app.getHttpServer());
  const cookies = new Map<string, string>();
  const as = (user: TestUser) => cookies.get(user.id) ?? '';
  const get = (user: TestUser, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', as(user));
  const send = (
    method: 'post' | 'patch',
    user: TestUser,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', as(user))
      .set('X-Requested-With', 'fetch')
      .send(body);
  const post = (user: TestUser, path: string, body?: object) =>
    send('post', user, path, body);
  const patch = (user: TestUser, path: string, body?: object) =>
    send('patch', user, path, body);
  const phone = () => String(6_000_000_000 + randomInt(0, 999_999_999));
  const idsOf = (body: unknown) =>
    (body as { items: { id: string }[] }).items.map((i) => i.id);

  const runIds: string[] = [];
  const policyIds: string[] = [];
  const loginRecordIds: string[] = [];
  const exportEventIds: string[] = [];

  async function agencyWith(agencyId: string) {
    const extra = { agencyId };
    const boss = await createDeepa('BOSS', null, extra);
    const manager = await createDeepa('MANAGER', boss.id, extra);
    const tl = await createDeepa('TL', manager.id, extra);
    const recruiter = await createDeepa('RECRUITER', tl.id, extra);
    for (const user of [boss, manager, tl, recruiter]) {
      cookies.set(user.id, await sessionFor(user));
    }
    return { boss, manager, tl, recruiter };
  }

  let a: Awaited<ReturnType<typeof agencyWith>>;
  let b: Awaited<ReturnType<typeof agencyWith>>;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const agency = await prisma.agency.create({
      data: { name: 'Audit Other Agency' },
    });
    otherAgencyId = agency.id;
    a = await agencyWith(BOOTSTRAP_AGENCY_ID);
    b = await agencyWith(otherAgencyId);
  });

  afterAll(async () => {
    await prisma.loginRecord.deleteMany({
      where: { id: { in: loginRecordIds } },
    });
    await prisma.dataExportEvent.deleteMany({
      where: { id: { in: exportEventIds } },
    });
    await prisma.migrationRecord.deleteMany({
      where: { runId: { in: runIds } },
    });
    await prisma.migrationRun.deleteMany({ where: { id: { in: runIds } } });
    await prisma.scheduledReportRecipient.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.scheduledReportRun.deleteMany({
      where: { schedule: { ownerId: { in: userIds } } },
    });
    await prisma.scheduledReport.deleteMany({
      where: { ownerId: { in: userIds } },
    });
    await prisma.lead.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.policyAcknowledgement.deleteMany({
      where: { policyId: { in: policyIds } },
    });
    await prisma.policyChange.deleteMany({
      where: { policyId: { in: policyIds } },
    });
    await prisma.policy.deleteMany({ where: { id: { in: policyIds } } });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.offerLetterEmail.deleteMany({
      where: { offerLetter: { submission: mine } },
    });
    await prisma.offerLetter.deleteMany({ where: { submission: mine } });
    await prisma.joiningDocument.deleteMany({
      where: { joining: { submission: mine } },
    });
    await prisma.joiningChange.deleteMany({
      where: { joining: { submission: mine } },
    });
    await prisma.joining.deleteMany({ where: { submission: mine } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.candidateContact.deleteMany({
      where: { candidate: { ownerId: { in: userIds } } },
    });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirementAssignment.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.clientChange.deleteMany({
      where: { client: { managerId: { in: userIds } } },
    });
    await prisma.client.deleteMany({ where: { managerId: { in: userIds } } });
    await prisma.mfaEvent.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.recordScopeChange.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.userChange.deleteMany({ where: { userId: { in: userIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [otherAgencyId]);
    await prisma.agencySubscription.deleteMany({
      where: { agencyId: otherAgencyId },
    });
    await prisma.agency.delete({ where: { id: otherAgencyId } });
    await app.close();
  });

  it('scheduled report recipients are people of the Owner own agency (T-1503)', async () => {
    const body = {
      kind: 'RECRUITER',
      frequency: 'WEEKLY',
      weekday: 1,
      time: '09:00',
    };
    const refused = await post(b.boss, '/scheduled-reports', {
      ...body,
      recipientIds: [a.manager.id],
    });
    expect(refused.status, JSON.stringify(refused.body)).toBe(400);
    const options = await get(
      b.boss,
      '/scheduled-reports/recipients?pageSize=100',
    ).expect(200);
    expect(idsOf(options.body)).not.toContain(a.manager.id);
    expect(idsOf(options.body)).toContain(b.manager.id);
  });

  it('data migration runs, the report, the undo and the old-system ids stay per agency (T-1501, T-1503)', async () => {
    const run = await prisma.migrationRun.create({
      data: {
        entity: 'CLIENT',
        fileName: 'audit.csv',
        headers: ['Id'],
        sourceRows: 1,
        createdRows: 1,
        skippedRows: 0,
        failedRows: 0,
        outcomes: [],
        createdById: a.boss.id,
      },
      select: { id: true },
    });
    runIds.push(run.id);
    const externalId = `OLD-${randomUUID()}`;
    await prisma.migrationRecord.create({
      data: {
        entity: 'CLIENT',
        externalId,
        recordId: randomUUID(),
        runId: run.id,
        agencyId: a.boss.agencyId,
      },
    });
    const listedA = await get(a.boss, '/data-migration/runs?pageSize=100');
    expect(listedA.status).toBe(200);
    expect(idsOf(listedA.body)).toContain(run.id);
    const listedB = await get(b.boss, '/data-migration/runs?pageSize=100');
    expect(idsOf(listedB.body)).not.toContain(run.id);
    await get(b.boss, `/data-migration/runs/${run.id}/report`).expect(404);
    const undone = await post(b.boss, `/data-migration/runs/${run.id}/undo`, {
      reason: 'Not mine',
    });
    expect(undone.status).toBe(404);
    // The other agency's own import of the same old-system id is not blocked by it.
    const runB = await prisma.migrationRun.create({
      data: {
        entity: 'CLIENT',
        fileName: 'audit-b.csv',
        headers: ['Id'],
        sourceRows: 1,
        createdRows: 1,
        skippedRows: 0,
        failedRows: 0,
        outcomes: [],
        createdById: b.boss.id,
      },
      select: { id: true },
    });
    runIds.push(runB.id);
    await prisma.migrationRecord.create({
      data: {
        entity: 'CLIENT',
        externalId,
        recordId: randomUUID(),
        runId: runB.id,
        agencyId: b.boss.agencyId,
      },
    });
    const summary = await get(b.boss, '/data-migration/summary').expect(200);
    const clients = (
      summary.body as { items: { entity: string; linked: number }[] }
    ).items.find((i) => i.entity === 'CLIENT');
    expect(clients?.linked).toBe(1);
  });

  it('a lead phone is unique per agency and a lead of the other agency is a 404 (T-1503)', async () => {
    const number = phone();
    const body = { name: 'Deepa', phone: number, source: LEAD_SOURCES[0] };
    const mine = await post(a.boss, '/leads', body);
    expect(mine.status, JSON.stringify(mine.body)).toBe(201);
    const theirs = await post(b.boss, '/leads', body);
    expect(theirs.status, JSON.stringify(theirs.body)).toBe(201);
    const again = await post(a.boss, '/leads', body);
    expect(again.status).toBe(409);
    const leadA = (mine.body as { id: string }).id;
    const leadB = (theirs.body as { id: string }).id;
    await get(a.boss, `/leads/${leadB}`).expect(404);
    await get(b.boss, `/leads/${leadA}`).expect(404);
    await patch(b.boss, `/leads/${leadA}`, { name: 'Changed' }).expect(404);
    expect(idsOf((await get(b.boss, '/leads?pageSize=100')).body)).toEqual([
      leadB,
    ]);
    const row = await prisma.lead.findUniqueOrThrow({ where: { id: leadB } });
    expect(row.agencyId).toBe(otherAgencyId);
  });

  it('company policies are read, acknowledged and revised inside the agency (T-1501)', async () => {
    const created = await post(a.boss, '/policies', {
      title: `Leave ${randomUUID().slice(0, 8)}`,
      body: 'Deepa policy text',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = (created.body as { id: string }).id;
    policyIds.push(id);
    expect(idsOf((await get(a.boss, '/policies?pageSize=100')).body)).toContain(
      id,
    );
    expect(
      idsOf((await get(b.boss, '/policies?pageSize=100')).body),
    ).not.toContain(id);
    await post(b.recruiter, `/policies/${id}/acknowledge`, {
      version: 1,
    }).expect(404);
    await get(b.boss, `/policies/${id}/pending`).expect(404);
    await get(b.boss, `/policies/${id}/changes`).expect(404);
    await patch(b.boss, `/policies/${id}`, {
      title: 'Taken over',
      body: 'x',
      version: 1,
    }).expect(404);
    await post(b.boss, `/policies/${id}/archive`, {}).expect(404);
    await post(a.recruiter, `/policies/${id}/acknowledge`, {
      version: 1,
    }).expect(200);
  });

  it("an Owner cannot reset another agency's two-step verification (T-1501)", async () => {
    await post(b.boss, `/auth/mfa/${a.recruiter.id}/reset`, {}).expect(404);
    const own = await post(b.boss, `/auth/mfa/${b.recruiter.id}/reset`, {});
    expect(own.status).not.toBe(404);
  });

  it('login records and export history list only the agency own people (T-1501)', async () => {
    const record = await prisma.loginRecord.create({
      data: {
        userId: a.recruiter.id,
        email: a.recruiter.email,
        result: 'WRONG_PASSWORD',
        ip: '203.0.113.9',
        userAgent: 'Audit/1.0',
      },
      select: { id: true },
    });
    loginRecordIds.push(record.id);
    const seenByA = await get(a.boss, '/login-records?pageSize=100').expect(
      200,
    );
    expect(idsOf(seenByA.body)).toContain(record.id);
    const seenByB = await get(b.boss, '/login-records?pageSize=100').expect(
      200,
    );
    expect(idsOf(seenByB.body)).not.toContain(record.id);

    const event = await prisma.dataExportEvent.create({
      data: {
        dataset: 'candidates',
        fromDay: new Date('2026-01-01'),
        toDay: new Date('2026-01-31'),
        rowCount: 1,
        createdById: a.boss.id,
      },
      select: { id: true },
    });
    exportEventIds.push(event.id);
    const exportsA = await get(a.boss, '/data-recovery/exports?pageSize=100');
    expect(idsOf(exportsA.body)).toContain(event.id);
    const exportsB = await get(b.boss, '/data-recovery/exports?pageSize=100');
    expect(idsOf(exportsB.body)).not.toContain(event.id);
  });

  describe('write paths on a record the caller only reads (T-1504)', () => {
    async function selectedJoining() {
      const boss = await createDeepa('BOSS');
      const manager = await createDeepa('MANAGER', boss.id);
      const tl = await createDeepa('TL', manager.id);
      const rec = await createDeepa('RECRUITER', tl.id);
      const wideTl = await createDeepa('TL', manager.id);
      const people = { boss, manager, tl, rec, wideTl };
      for (const user of Object.values(people)) {
        cookies.set(user.id, await sessionFor(user));
      }
      const client = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa Textiles ${randomUUID()}`,
          managerId: manager.id,
          createdById: boss.id,
        },
        select: { id: true },
      });
      const requirement = await prisma.requirement.create({
        data: {
          clientId: client.id,
          title: `Telecaller ${randomUUID().slice(0, 8)}`,
          createdById: manager.id,
          assignments: {
            create: { userId: rec.id, assignedById: manager.id },
          },
        },
        select: { id: true },
      });
      const candidate = await post(rec, '/candidates', {
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        phone: phone(),
      }).expect(201);
      await logInterested(prisma, candidate.body.id);
      const submission = await post(rec, '/submissions', {
        candidateId: candidate.body.id,
        requirementId: requirement.id,
      }).expect(201);
      await post(tl, `/submissions/${submission.body.id}/move`, {
        stage: 'SELECTED',
      }).expect(200);
      const joining = await post(tl, '/joinings', {
        submissionId: submission.body.id,
        joiningDate: '2099-01-05',
      }).expect(201);
      const letter = await post(tl, '/offer-letters', {
        submissionId: submission.body.id,
        joiningDate: '2099-01-05',
        designation: 'Senior telecaller',
        annualCtcPaise: 60_000_000,
      }).expect(201);
      await patch(boss, `/employees/${wideTl.id}/record-access`, {
        recordScope: 'AGENCY',
        branch: null,
      }).expect(200);
      return {
        ...people,
        joiningId: joining.body.id as string,
        letterId: letter.body.id as string,
      };
    }

    it('joining documents: an agency-wide reader reads them but a change is a 404', async () => {
      const t = await selectedJoining();
      const type = JOINING_DOCUMENT_TYPES[0];
      await get(t.wideTl, `/joinings/${t.joiningId}/documents`).expect(200);
      await patch(t.wideTl, `/joinings/${t.joiningId}/documents/${type}`, {
        status: 'RECEIVED',
      }).expect(404);
      await patch(t.tl, `/joinings/${t.joiningId}/documents/${type}`, {
        status: 'RECEIVED',
      }).expect(200);
    });

    it('offer letter email: an agency-wide reader reads the letter but sending is a 404', async () => {
      const t = await selectedJoining();
      await get(t.wideTl, `/offer-letters/${t.letterId}`).expect(200);
      await post(t.wideTl, `/offer-letters/${t.letterId}/email`, {}).expect(
        404,
      );
      const own = await post(t.tl, `/offer-letters/${t.letterId}/email`, {});
      expect(own.status).not.toBe(404);
    });
  });
});
