import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import {
  EMPLOYEE_DOCUMENT_MAX_BYTES,
  TIMESHEET_EVIDENCE_MAX_FILES,
} from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

const PDF = Buffer.from('%PDF-1.7\nDeepa timesheet coverage\n%%EOF\n');
const MONTH = '2026-10';
const OCTOBER = Array.from(
  { length: 31 },
  (_, i) => `${MONTH}-${String(i + 1).padStart(2, '0')}`,
);

/** Timesheets: list filters, the missing worklist search, day rules, evidence limits and downloads, and sums of absence-only months. */
describe('Timesheets coverage (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let uploadDir: string;
  const previousUploadDir = process.env.UPLOAD_DIR;
  const clientIds: string[] = [];

  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  const c: Record<string, string> = {};

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const write = (
    method: 'post' | 'put',
    cookie: string,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const upload = (cookie: string, id: string, data: Buffer, name: string) =>
    http()
      .post(`/api/v1/timesheets/${id}/evidence`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', data, name);

  async function seed(startsOn = '2026-10-01', site = 'Pune plant') {
    const client = await prisma.client.create({
      data: {
        agencyId,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(client.id);
    const worker = await createDeepa('RECRUITER', tl.id, {
      agencyId,
      name: `Deepa Worker ${randomUUID().slice(0, 8)}`,
    });
    const deployment = await prisma.employeeDeployment.create({
      data: {
        userId: worker.id,
        clientId: client.id,
        site,
        startsOn: toDbDate(startsOn),
        createdById: manager.id,
      },
      select: { id: true },
    });
    return { client, deployment, worker };
  }

  async function sheet(deploymentId: string, month = MONTH) {
    const res = await write('post', c.manager, '/timesheets', {
      deploymentId,
      month,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.id as string;
  }

  /** A verified October timesheet with every day recorded. */
  async function verified(deploymentId: string) {
    const id = await sheet(deploymentId);
    await write('put', c.manager, `/timesheets/${id}/days`, {
      days: OCTOBER.map((day) => ({
        day,
        status: 'PRESENT',
        workedMinutes: 480,
      })),
    }).expect(200);
    await write('post', c.manager, `/timesheets/${id}/verify`).expect(201);
    return id;
  }

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-timesheets-cov-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp());
    agencyId = (
      await prisma.agency.create({
        data: { name: `Deepa Timesheets Coverage ${randomUUID().slice(0, 8)}` },
      })
    ).id;
    const here = { agencyId };
    boss = await createDeepa('BOSS', null, here);
    manager = await createDeepa('MANAGER', boss.id, here);
    otherManager = await createDeepa('MANAGER', boss.id, here);
    accounts = await createDeepa('ACCOUNTS', manager.id, here);
    tl = await createDeepa('TL', manager.id, here);
    recruiter = await createDeepa('RECRUITER', tl.id, here);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.otherManager = await sessionFor(otherManager);
    c.accounts = await sessionFor(accounts);
    c.tl = await sessionFor(tl);
    c.recruiter = await sessionFor(recruiter);
  });

  afterAll(async () => {
    const own = { deployment: { clientId: { in: clientIds } } };
    await prisma.deploymentTimesheetEvidence.deleteMany({
      where: { timesheet: own },
    });
    await prisma.deploymentTimesheetChange.deleteMany({
      where: { timesheet: own },
    });
    await prisma.deploymentTimesheetDay.deleteMany({
      where: { timesheet: own },
    });
    await prisma.deploymentTimesheet.deleteMany({ where: own });
    await prisma.employeeDeploymentChange.deleteMany({
      where: { deployment: { clientId: { in: clientIds } } },
    });
    await prisma.employeeDeployment.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientChange.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of ['RECRUITER', 'ACCOUNTS', 'TL', 'MANAGER'] as const) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.delete({ where: { id: agencyId } });
    await app.close();
    await rm(uploadDir, { recursive: true, force: true });
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
  });

  it("filters the list by client, deployment, status, month and text, and hides other Managers' sheets", async () => {
    const first = await seed('2026-10-01', 'Nashik works');
    const second = await seed('2026-10-01', 'Satara depot');
    const a = await sheet(first.deployment.id);
    const b = await sheet(second.deployment.id);
    const ids = async (qs: string, as = c.boss) =>
      (
        (await get(as, `/timesheets?${qs}`).expect(200)).body.items as {
          id: string;
        }[]
      )
        .map((i) => i.id)
        .sort();
    expect(await ids(`clientId=${first.client.id}`)).toEqual([a]);
    expect(await ids(`deploymentId=${second.deployment.id}`)).toEqual([b]);
    expect(await ids(`clientId=${first.client.id}&status=VERIFIED`)).toEqual(
      [],
    );
    expect(
      await ids(`clientId=${first.client.id}&status=DRAFT&month=${MONTH}`),
    ).toEqual([a]);
    expect(await ids(`clientId=${first.client.id}&month=2026-09`)).toEqual([]);
    expect(await ids(`month=${MONTH}&q=Satara`)).toEqual([b]);
    expect(
      await ids(`month=${MONTH}&q=${encodeURIComponent(first.worker.name)}`),
    ).toEqual([a]);
    expect(await ids(`clientId=${first.client.id}`, c.accounts)).toEqual([a]);
    expect(await ids(`clientId=${first.client.id}`, c.otherManager)).toEqual(
      [],
    );
    await get(c.otherManager, `/timesheets/${a}`).expect(404);
    for (const role of ['tl', 'recruiter']) {
      await get(c[role]!, '/timesheets').expect(403);
    }
  });

  it('the missing worklist narrows by client and by text', async () => {
    const one = await seed('2026-10-01', 'Kolhapur yard');
    const two = await seed('2026-10-01', 'Solapur yard');
    const names = async (qs: string) =>
      (
        (
          await get(
            c.manager,
            `/timesheets/missing?month=${MONTH}&${qs}`,
          ).expect(200)
        ).body.items as { deployment: { id: string } }[]
      )
        .map((i) => i.deployment.id)
        .sort();
    expect(await names(`clientId=${one.client.id}`)).toEqual([
      one.deployment.id,
    ]);
    expect(await names('q=Solapur yard')).toEqual([two.deployment.id]);
    expect(
      await names(
        `q=${encodeURIComponent(two.worker.name)}&clientId=${two.client.id}`,
      ),
    ).toEqual([two.deployment.id]);
    await get(c.accounts, `/timesheets/missing?month=${MONTH}`).expect(403);
  });

  it('refuses a recorded day that is in the future, rejects hours on an off day and holds an open month back from verify', async () => {
    const today = indiaDay(new Date());
    const month = today.slice(0, 7);
    const { deployment } = await seed(`${month}-01`);
    const id = await sheet(deployment.id, month);
    const tomorrow = addDays(today, 1);
    const future = await write('put', c.manager, `/timesheets/${id}/days`, {
      days: [{ day: tomorrow, status: 'PRESENT', workedMinutes: 480 }],
    });
    expect(future.status).toBe(400);
    const absent = await write('put', c.manager, `/timesheets/${id}/days`, {
      days: [{ day: tomorrow, status: 'ABSENT' }],
    });
    expect(absent.status).toBe(400);
    // A planned day off in the future is allowed while it is still inside the month.
    const planned = await write('put', c.manager, `/timesheets/${id}/days`, {
      days: [{ day: tomorrow, status: 'WEEK_OFF' }],
    });
    expect(planned.status).toBe(tomorrow.startsWith(month) ? 200 : 400);
    const hours = await write('put', c.manager, `/timesheets/${id}/days`, {
      days: [{ day: `${month}-01`, status: 'ABSENT', workedMinutes: 60 }],
    }).expect(400);
    expect(hours.body.message).toContain('worked hours only go with');
    await write('put', c.manager, `/timesheets/${id}/days`, {
      days: [
        { day: `${month}-01`, status: 'PRESENT' },
        { day: `${month}-01`, status: 'ABSENT' },
      ],
    }).expect(400);
    const early = await write('post', c.manager, `/timesheets/${id}/verify`);
    expect(early.status).toBe(409);
    expect(
      await prisma.deploymentTimesheet.findUniqueOrThrow({
        where: { id },
        select: { status: true },
      }),
    ).toEqual({ status: 'DRAFT' });
  });

  it('sums an absence-only month to zero worked minutes and shows a deployment-free month as empty', async () => {
    const { deployment } = await seed('2026-10-01');
    const id = await sheet(deployment.id);
    await write('put', c.manager, `/timesheets/${id}/days`, {
      days: [
        { day: '2026-10-01', status: 'ABSENT' },
        { day: '2026-10-02', status: 'WEEK_OFF' },
      ],
    }).expect(200);
    const res = await get(c.boss, `/timesheets/${id}`).expect(200);
    expect(res.body.summary).toMatchObject({
      absent: 1,
      weekOff: 1,
      workedMinutes: 0,
    });
    const listed = await get(
      c.boss,
      `/timesheets?deploymentId=${deployment.id}&month=${MONTH}`,
    ).expect(200);
    expect(listed.body.items[0].summary).toMatchObject({
      absent: 1,
      weekOff: 1,
      workedMinutes: 0,
    });
    // A sheet for a month before the deployment began has no expected days at all.
    const early = await prisma.deploymentTimesheet.create({
      data: {
        deploymentId: deployment.id,
        month: toDbDate('2026-08-01'),
        createdById: manager.id,
      },
      select: { id: true },
    });
    const list = await get(
      c.boss,
      `/timesheets?deploymentId=${deployment.id}&month=2026-08`,
    ).expect(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].id).toBe(early.id);
    expect(list.body.items[0].summary).toMatchObject({
      present: 0,
      missing: 0,
    });
  });

  describe('evidence', () => {
    it('refuses no file, an empty file, one over the limit and one of the wrong type', async () => {
      const { deployment } = await seed();
      const id = await verified(deployment.id);
      const none = await write('post', c.manager, `/timesheets/${id}/evidence`);
      expect(none.status).toBe(400);
      const empty = await upload(c.manager, id, Buffer.alloc(0), 'empty.pdf');
      expect(empty.status).toBe(400);
      const big = await upload(
        c.manager,
        id,
        Buffer.concat([PDF, Buffer.alloc(EMPLOYEE_DOCUMENT_MAX_BYTES + 1, 7)]),
        'big.pdf',
      );
      expect([400, 413]).toContain(big.status);
      const wrong = await upload(c.manager, id, Buffer.from('plain'), 'a.pdf');
      expect(wrong.status).toBe(400);
      for (const role of ['accounts', 'tl', 'recruiter']) {
        const res = await upload(c[role]!, id, PDF, 'a.pdf');
        expect(res.status).toBe(403);
      }
      expect(
        await prisma.deploymentTimesheetEvidence.count({
          where: { timesheetId: id },
        }),
      ).toBe(0);
    });

    it('holds at most the file limit, then 409 with no file left behind', async () => {
      const { deployment } = await seed();
      const id = await verified(deployment.id);
      for (let i = 0; i < TIMESHEET_EVIDENCE_MAX_FILES; i++) {
        const ok = await upload(c.manager, id, PDF, `approval-${i}.pdf`);
        expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      }
      const over = await upload(c.manager, id, PDF, 'one-too-many.pdf');
      expect(over.status).toBe(409);
      expect(
        await prisma.deploymentTimesheetEvidence.count({
          where: { timesheetId: id },
        }),
      ).toBe(TIMESHEET_EVIDENCE_MAX_FILES);
    });

    it("downloads a file, and answers 404 for an unknown id, another sheet's file, a gone file and a Manager outside the scope", async () => {
      const { deployment } = await seed();
      const id = await verified(deployment.id);
      const made = await upload(c.manager, id, PDF, 'approval.pdf');
      expect(made.status).toBe(201);
      const evidenceId = made.body.id as string;
      const ok = await get(
        c.accounts,
        `/timesheets/${id}/evidence/${evidenceId}`,
      );
      expect(ok.status).toBe(200);
      expect(ok.headers['content-type']).toContain('application/pdf');
      await get(c.manager, `/timesheets/${id}/evidence/${randomUUID()}`).expect(
        404,
      );
      await get(
        c.otherManager,
        `/timesheets/${id}/evidence/${evidenceId}`,
      ).expect(404);
      const other = await seed();
      const otherId = await verified(other.deployment.id);
      await get(
        c.manager,
        `/timesheets/${otherId}/evidence/${evidenceId}`,
      ).expect(404);
      const row = await prisma.deploymentTimesheetEvidence.findUniqueOrThrow({
        where: { id: evidenceId },
        select: { key: true },
      });
      await unlink(join(uploadDir, row.key));
      await get(c.manager, `/timesheets/${id}/evidence/${evidenceId}`).expect(
        404,
      );
    });
  });
});
