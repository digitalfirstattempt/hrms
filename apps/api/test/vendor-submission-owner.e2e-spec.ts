import { randomInt, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { hashPassword } from './../src/auth/password.js';
import { indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  acceptedAgreement,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const VENDOR_PASSWORD = 'vendor-horse-battery';
const PDF = Buffer.from('%PDF-1.7\nDeepa resume\n%%EOF\n');

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-2338 (D-22338): a vendor's new candidate and submission are owned by the vendor's mapped recruiter (a cover's
// recruiter while one runs) when that person is unarchived, a TL or Recruiter and inside the managing Manager's tree;
// otherwise by the vendor's Manager, as before. Existing rows are never re-owned. The vendor still sees its status.
describe('Vendor submission owner is the mapped recruiter (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const vendorIds: string[] = [];
  const clientIds: string[] = [];
  const ownCandidateIds: string[] = [];
  const previousUploadDir = process.env.UPLOAD_DIR;
  let uploadDir: string;
  const http = () => request(app.getHttpServer());

  const get = async (who: TestUser, path: string) =>
    http()
      .get(`/api/v1${path}`)
      .set('Cookie', await sessionFor(who));
  const post = async (who: TestUser, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', await sessionFor(who))
      .set('X-Requested-With', 'fetch')
      .send(body);
  const patch = async (who: TestUser, path: string, body: object) =>
    http()
      .patch(`/api/v1${path}`)
      .set('Cookie', await sessionFor(who))
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    return { boss, manager, tl, recruiter };
  }

  async function makeVendor(ownerId: string, recruiterId: string | null) {
    const email = `vendor+${randomUUID()}@agency.test`;
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId,
        recruiterId,
        createdById: ownerId,
        agreementAcceptances: await acceptedAgreement(prisma, ownerId),
        logins: {
          create: {
            email,
            isMain: true,
            passwordHash: await hashPassword(VENDOR_PASSWORD),
            createdById: ownerId,
          },
        },
      },
      select: { id: true },
    });
    vendorIds.push(vendor.id);
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: VENDOR_PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    const cookie = header
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0];
    return { id: vendor.id, cookie };
  }

  /** An open job on an approved client the Manager runs, assigned to the vendor. */
  async function job(managerId: string, createdById: string, vendorId: string) {
    const client = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 6)}`,
        managerId,
        createdById,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: 'Deepa role',
        createdById: managerId,
        status: 'OPEN',
        location: 'Surat',
      },
      select: { id: true },
    });
    await prisma.vendorRequirement.create({
      data: {
        vendorId,
        requirementId: requirement.id,
        assignedById: managerId,
      },
    });
    return requirement.id;
  }

  /** The vendor adds a candidate with a resume: its id. */
  async function add(cookie: string) {
    const res = await http()
      .post('/api/v1/vendor-portal/submissions')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({
        name: 'Deepa',
        phone: randomPhone(),
        email: `deepa+${randomUUID()}@candidate.test`,
        currentLocation: 'Pune',
        experienceMonths: 30,
        currentCtcPaise: 24_000_000,
        expectedCtcPaise: 30_000_000,
        noticePeriodDays: 15,
        consent: true,
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const id = res.body.id as string;
    await http()
      .put(`/api/v1/vendor-portal/submissions/${id}/resume`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', PDF, 'cv.pdf')
      .expect(200);
    return id;
  }

  async function forward(cookie: string, id: string, requirementId: string) {
    const res = await http()
      .post(`/api/v1/vendor-portal/submissions/${id}/submit`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({ requirementId });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  }

  const owners = async (candidateId: string) => {
    const row = await prisma.candidate.findUniqueOrThrow({
      where: { id: candidateId },
      select: {
        ownerId: true,
        vendorRecruiterId: true,
        submissions: { select: { id: true, ownerId: true } },
      },
    });
    return {
      candidate: row.ownerId,
      stamp: row.vendorRecruiterId,
      submission: row.submissions[0]?.ownerId ?? null,
      submissionId: row.submissions[0]?.id ?? null,
    };
  };

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t2338-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const candidates = await prisma.candidate.findMany({
      where: { vendorId: { in: vendorIds } },
      select: { id: true },
    });
    const ids = [...candidates.map((c) => c.id), ...ownCandidateIds];
    const where = { submission: { candidateId: { in: ids } } };
    await prisma.candidateNote.deleteMany({
      where: { candidateId: { in: ids } },
    });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.stageRequestStatusChange.deleteMany({
      where: { request: where },
    });
    await prisma.stageChangeRequest.deleteMany({ where });
    await prisma.interviewChange.deleteMany({ where: { interview: where } });
    await prisma.interview.deleteMany({ where });
    await prisma.prescreenAnswer.deleteMany({ where });
    await prisma.submissionStageChange.deleteMany({ where });
    await prisma.submission.deleteMany({ where: { candidateId: { in: ids } } });
    await prisma.candidate.deleteMany({ where: { id: { in: ids } } });
    await prisma.vendorRequirement.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    const byVendor = { where: { vendorId: { in: vendorIds } } };
    await prisma.vendorCover.deleteMany(byVendor);
    await prisma.vendorRecruiterChange.deleteMany(byVendor);
    await prisma.vendorUser.deleteMany(byVendor);
    await prisma.vendorAgreementAcceptance.deleteMany(byVendor);
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
    await rm(uploadDir, { recursive: true, force: true });
  });

  it('the mapped recruiter owns and sees the candidate and the submission, works it, and the vendor still sees status', async () => {
    const { manager, tl, recruiter } = await org();
    const v = await makeVendor(manager.id, recruiter.id);
    const r = await job(manager.id, manager.id, v.id);
    const id = await add(v.cookie);
    await forward(v.cookie, id, r);

    const o = await owners(id);
    expect(o).toMatchObject({
      candidate: recruiter.id,
      stamp: recruiter.id,
      submission: recruiter.id,
    });

    const subs = await get(recruiter, `/submissions?candidateId=${id}`);
    expect(subs.status).toBe(200);
    expect(subs.body.total).toBe(1);
    expect(subs.body.items[0]).toMatchObject({
      owner: { id: recruiter.id },
      requirement: { id: r },
    });
    const cands = await get(recruiter, `/candidates?vendorId=${v.id}`);
    expect(cands.status).toBe(200);
    expect((cands.body.items as { id: string }[]).map((c) => c.id)).toContain(
      id,
    );
    expect((await get(recruiter, `/candidates/${id}`)).status).toBe(200);
    // The Manager still sees it through their client, and the TL through the team.
    const mgr = await get(manager, `/submissions?candidateId=${id}`);
    expect(mgr.body.total).toBe(1);
    expect((await get(tl, `/submissions?candidateId=${id}`)).body.total).toBe(
      1,
    );

    // The recruiter works it: an interview, and Selected through a stage-change request (D-136 unchanged).
    const interview = await post(recruiter, '/interviews', {
      submissionId: o.submissionId,
      scheduledAt: '2026-12-03',
      mode: 'VIDEO',
    });
    expect(interview.status, JSON.stringify(interview.body)).toBe(201);
    const direct = await post(
      recruiter,
      `/submissions/${o.submissionId}/move`,
      {
        stage: 'SELECTED',
      },
    );
    expect(direct.status).toBe(403);
    const asked = await post(recruiter, '/stage-change-requests', {
      submissionId: o.submissionId,
      stage: 'SELECTED',
      note: 'Client said yes.',
    });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);

    // The vendor's status view is unchanged and names no staff.
    const own = await http()
      .get('/api/v1/vendor-portal/submissions')
      .set('Cookie', v.cookie)
      .expect(200);
    const mine = (
      own.body.items as { id: string; status: string | null }[]
    ).find((i) => i.id === id);
    expect(mine?.status).toBeTruthy();
    expect(JSON.stringify(own.body)).not.toContain(recruiter.id);
    expect(JSON.stringify(own.body)).not.toMatch(/recruiter|ownerId/i);
  });

  it('an archived mapped recruiter falls back to the Manager, still credited on the candidate', async () => {
    const { manager, recruiter } = await org();
    const v = await makeVendor(manager.id, recruiter.id);
    const r = await job(manager.id, manager.id, v.id);
    await prisma.user.update({
      where: { id: recruiter.id },
      data: { archivedAt: new Date() },
    });
    const id = await add(v.cookie);
    await forward(v.cookie, id, r);
    expect(await owners(id)).toMatchObject({
      candidate: manager.id,
      stamp: recruiter.id,
      submission: manager.id,
    });
    expect(
      (await get(manager, `/submissions?candidateId=${id}`)).body.items[0],
    ).toMatchObject({ owner: { id: manager.id } });
  });

  it('a mapped recruiter outside the managing Manager’s tree falls back to the Manager', async () => {
    const { boss, manager } = await org();
    const other = await createDeepa('MANAGER', boss.id);
    const outsider = await createDeepa('RECRUITER', other.id);
    const v = await makeVendor(manager.id, outsider.id);
    const r = await job(manager.id, manager.id, v.id);
    const id = await add(v.cookie);
    await forward(v.cookie, id, r);
    expect(await owners(id)).toMatchObject({
      candidate: manager.id,
      stamp: outsider.id,
      submission: manager.id,
    });
    expect(
      (await get(outsider, `/submissions?candidateId=${id}`)).body.total,
    ).toBe(0);
  });

  it('with no mapped recruiter the Manager owns both rows, as before', async () => {
    const { manager } = await org();
    const v = await makeVendor(manager.id, null);
    const r = await job(manager.id, manager.id, v.id);
    const id = await add(v.cookie);
    await forward(v.cookie, id, r);
    expect(await owners(id)).toMatchObject({
      candidate: manager.id,
      stamp: null,
      submission: manager.id,
    });
  });

  it('a running cover’s recruiter owns new rows; re-mapping never re-owns the earlier ones', async () => {
    const { manager, tl, recruiter } = await org();
    const cover = await createDeepa('RECRUITER', tl.id);
    const v = await makeVendor(manager.id, recruiter.id);
    const r1 = await job(manager.id, manager.id, v.id);
    const r2 = await job(manager.id, manager.id, v.id);
    const before = await add(v.cookie);
    await forward(v.cookie, before, r1);

    const today = indiaDay(new Date());
    const started = await post(manager, `/vendors/${v.id}/covers`, {
      toUserId: cover.id,
      startsOn: today,
      endsOn: today,
    });
    expect(started.status, JSON.stringify(started.body)).toBe(201);
    expect(started.body.status).toBe('ACTIVE');

    const during = await add(v.cookie);
    await forward(v.cookie, during, r1);
    expect(await owners(during)).toMatchObject({
      candidate: cover.id,
      stamp: cover.id,
      submission: cover.id,
    });
    // The earlier candidate and submission stay with the first recruiter.
    expect(await owners(before)).toMatchObject({
      candidate: recruiter.id,
      submission: recruiter.id,
    });

    // The earlier candidate put forward again under the cover: the cover cannot work it, so the Manager owns the
    // new submission; the candidate stays with the first recruiter.
    await forward(v.cookie, before, r2);
    const subs = await prisma.submission.findMany({
      where: { candidateId: before },
      select: { requirementId: true, ownerId: true },
    });
    expect(subs.find((s) => s.requirementId === r2)?.ownerId).toBe(manager.id);
    expect(await owners(before)).toMatchObject({ candidate: recruiter.id });
  });

  it('a cleared mapping sends a recruiter-owned candidate’s next submission to the Manager', async () => {
    const { manager, recruiter } = await org();
    const v = await makeVendor(manager.id, recruiter.id);
    const r = await job(manager.id, manager.id, v.id);
    const id = await add(v.cookie);
    await prisma.vendor.update({
      where: { id: v.id },
      data: { recruiterId: null },
    });
    await forward(v.cookie, id, r);
    expect(await owners(id)).toMatchObject({
      candidate: recruiter.id,
      stamp: recruiter.id,
      submission: manager.id,
    });
    expect(
      (await get(manager, `/submissions?candidateId=${id}`)).body.items[0],
    ).toMatchObject({ owner: { id: manager.id } });
  });

  it('an older Manager-owned candidate put forward after a mapping stays with the Manager', async () => {
    const { manager, recruiter } = await org();
    const v = await makeVendor(manager.id, null);
    const r = await job(manager.id, manager.id, v.id);
    const id = await add(v.cookie);
    await prisma.vendor.update({
      where: { id: v.id },
      data: { recruiterId: recruiter.id },
    });
    await forward(v.cookie, id, r);
    expect(await owners(id)).toMatchObject({
      candidate: manager.id,
      stamp: null,
      submission: manager.id,
    });
  });

  // T-2338a (D-22338a): the vendor's Manager READS a recruiter-owned vendor candidate not yet put forward to a job,
  // and cannot change it; the mapped recruiter keeps working it. Another Manager sees nothing.
  describe("the vendor's Manager reads, never writes, a recruiter-owned vendor candidate (T-2338a)", () => {
    it('reads it in the list and by id; another Manager gets 404', async () => {
      const { boss, manager, recruiter } = await org();
      const other = await createDeepa('MANAGER', boss.id);
      const v = await makeVendor(manager.id, recruiter.id);
      const id = await add(v.cookie);
      expect(await owners(id)).toMatchObject({
        candidate: recruiter.id,
        submission: null,
      });

      const list = await get(manager, `/candidates?vendorId=${v.id}`);
      expect(list.status).toBe(200);
      expect((list.body.items as { id: string }[]).map((c) => c.id)).toContain(
        id,
      );
      expect((await get(manager, `/candidates/${id}`)).status).toBe(200);

      const theirs = await get(other, `/candidates?vendorId=${v.id}`);
      expect(theirs.status).toBe(200);
      expect(
        (theirs.body.items as { id: string }[]).map((c) => c.id),
      ).not.toContain(id);
      expect((await get(other, `/candidates/${id}`)).status).toBe(404);
    });

    it('cannot edit, note, put forward or merge it; the mapped recruiter still edits it', async () => {
      const { manager, recruiter } = await org();
      const v = await makeVendor(manager.id, recruiter.id);
      const r = await job(manager.id, manager.id, v.id);
      const id = await add(v.cookie);

      expect(
        (
          await patch(manager, `/candidates/${id}`, {
            currentLocation: 'Surat',
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await post(manager, `/candidates/${id}/notes`, {
            body: 'Deepa called back.',
          })
        ).status,
      ).toBe(404);
      // A candidate named in the body that the caller cannot write is a 400, as for any other (NO_CANDIDATE).
      const putForward = await post(manager, '/submissions', {
        candidateId: id,
        requirementId: r,
      });
      expect(putForward.status).toBe(400);
      expect(putForward.body.message).toBe('Choose one of your candidates.');

      // A merge needs both records in the write scope: the Manager's own candidate cannot swallow it.
      const own = await prisma.candidate.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa',
          phone: randomPhone(),
          ownerId: manager.id,
        },
        select: { id: true },
      });
      ownCandidateIds.push(own.id);
      expect(
        (
          await post(manager, `/candidates/${own.id}/merge`, {
            loserId: id,
            reason: 'Same person.',
          })
        ).status,
      ).toBe(404);

      const edited = await patch(recruiter, `/candidates/${id}`, {
        currentLocation: 'Surat',
      });
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect(
        (
          await post(recruiter, `/candidates/${id}/notes`, {
            body: 'Deepa called back.',
          })
        ).status,
      ).toBe(201);
    });
  });
});
