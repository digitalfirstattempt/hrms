import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  PASSWORD,
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  acceptedAgreement,
  logInterested,
} from './helpers.js';

function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/** Collects a binary body (supertest does not buffer a zip download). */
function binaryBody(
  res: request.Response,
  done: (err: Error | null, body: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
}

/** The files of a zip, read through its central directory: name to text. */
function unzip(zip: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  const count = zip.readUInt16LE(zip.length - 12);
  let at = zip.readUInt32LE(zip.length - 6);
  for (let i = 0; i < count; i++) {
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26);
    out[zip.toString('utf8', at + 46, at + 46 + nameLength)] = inflateRawSync(
      zip.subarray(start, start + size),
    ).toString('utf8');
    at += 46 + nameLength;
  }
  return out;
}

// T-708 (D-090): a vendor submits a candidate against one of its assigned requirements, and
// downloads every assigned JD as one zip. The vendor still never sees a client.
describe('Vendor submits against a requirement, and Download all JDs (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const clientIds: string[] = [];
  const previousUploadDir = process.env.UPLOAD_DIR;
  let uploadDir: string;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  let boss: TestUser;
  let manager: TestUser;
  let other: TestUser;
  const c: Record<string, string> = {};
  let clientMine: string;
  let clientName: string;
  let clientTheirs: string;

  async function vendor(label: string, ownerId = manager.id) {
    const row = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId,
        createdById: boss.id,
        agreementAcceptances: await acceptedAgreement(prisma, boss.id),
      },
      select: { id: true },
    });
    vendorIds.push(row.id);
    return row.id;
  }

  async function job(
    clientId: string,
    title: string,
    extra: {
      status?: 'OPEN' | 'ON_HOLD' | 'CLOSED';
      archived?: boolean;
      description?: string | null;
    } = {},
  ) {
    const row = await prisma.requirement.create({
      data: {
        clientId,
        title: `${title} ${run}`,
        createdById: manager.id,
        status: extra.status ?? 'OPEN',
        archivedAt: extra.archived ? new Date() : null,
        location: 'Surat',
        description:
          extra.description === undefined
            ? `${title}: two years of experience.`
            : extra.description,
      },
      select: { id: true },
    });
    return row.id;
  }

  const share = (vendorId: string, requirementId: string) =>
    prisma.vendorRequirement.create({
      data: { vendorId, requirementId, assignedById: boss.id },
    });

  /** A vendor with a portal login, signed in: its `fa_vendor_session` cookie. */
  async function vendorCookie(vendorId: string) {
    const email = `deepa.vendor.${randomUUID().slice(0, 8)}@agency.test`;
    await post(c.boss, `/vendors/${vendorId}/login`, {
      email,
      password: PASSWORD,
    });
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0];
  }

  const submit = (cookie: string, body: object) =>
    http()
      .post('/api/v1/vendor-portal/submissions')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  function body(extra: object = {}) {
    return {
      name: 'Deepa',
      phone: randomPhone(),
      email: `deepa+${randomUUID()}@candidate.test`,
      currentLocation: 'Pune',
      experienceMonths: 30,
      currentCtcPaise: 24_000_000,
      expectedCtcPaise: 30_000_000,
      noticePeriodDays: 15,
      consent: true,
      ...extra,
    };
  }

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t881-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    other = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.other = await sessionFor(other);
    c.rec = await sessionFor(rec);

    const client = async (name: string, managerId: string) => {
      const row = await prisma.client.create({
        data: {
          // A requirement needs an approved client (T-2052, D-2171).
          approvalStatus: 'APPROVED',
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} ${name}`,
          managerId,
          createdById: boss.id,
        },
        select: { id: true, name: true },
      });
      clientIds.push(row.id);
      return row;
    };
    const mine = await client('Textiles', manager.id);
    clientMine = mine.id;
    clientName = mine.name;
    clientTheirs = (await client('Mills', other.id)).id;
  });

  afterAll(async () => {
    const candidates = await prisma.candidate.findMany({
      where: { vendorId: { in: vendorIds } },
      select: { id: true },
    });
    const candidateIds = candidates.map((x) => x.id);
    const submissions = await prisma.submission.findMany({
      where: { candidateId: { in: candidateIds } },
      select: { id: true },
    });
    const submissionIds = submissions.map((s) => s.id);
    await prisma.prescreenAnswer.deleteMany({
      where: { submissionId: { in: submissionIds } },
    });
    await prisma.submissionStageChange.deleteMany({
      where: { submissionId: { in: submissionIds } },
    });
    await prisma.submission.deleteMany({
      where: { id: { in: submissionIds } },
    });
    await prisma.candidateContact.deleteMany({
      where: { candidate: { id: { in: candidateIds } } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.vendorRequirement.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorJobResponse.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.prescreenQuestion.deleteMany({
      where: { requirement: { clientId: { in: clientIds } } },
    });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.vendorSeatEvent.deleteMany({
      where: { seat: { vendorId: { in: vendorIds } } },
    });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorAgreementAcceptance.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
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

  const PDF = Buffer.from('%PDF-1.7\nDeepa resume\n%%EOF\n');
  const upload = (cookie: string, id: string) =>
    http()
      .put(`/api/v1/vendor-portal/submissions/${id}/resume`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', PDF, 'cv.pdf');
  const forward = (cookie: string, id: string, body: object) =>
    http()
      .post(`/api/v1/vendor-portal/submissions/${id}/submit`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  /** A candidate with its resume, ready to be put forward. */
  async function ready(cookie: string, extra: object = {}) {
    const res = await submit(cookie, body(extra)).expect(201);
    await upload(cookie, res.body.id).expect(200);
    return res.body.id as string;
  }

  describe('submit against a requirement (T-881, D-180)', () => {
    it('puts the candidate forward only after the gates pass, and tells the vendor nothing about the job', async () => {
      const v = await vendor('Link');
      const r = await job(clientMine, 'Sales executive');
      await share(v, r);
      const cookie = await vendorCookie(v);

      const created = await submit(cookie, body()).expect(201);
      expect(created.body.stage).toBeNull();
      expect(created.body.resume).toBeNull();
      const id = created.body.id as string;

      // No resume yet: the gate names it and nothing enters the pipeline.
      const early = await forward(cookie, id, { requirementId: r });
      expect(early.status).toBe(400);
      expect(early.body.message).toBe(
        'This candidate is not ready to submit. Upload the resume.',
      );
      expect(
        await prisma.submission.count({ where: { candidateId: id } }),
      ).toBe(0);

      await upload(cookie, id).expect(200);
      const res = await forward(cookie, id, { requirementId: r });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({ name: 'Deepa', stage: 'INTERESTED' });
      const text = JSON.stringify(res.body);
      expect(text).not.toContain(r);
      expect(text).not.toContain(clientName);

      const list = await get(
        c.manager,
        `/submissions?candidateId=${id}`,
      ).expect(200);
      expect(list.body.total).toBe(1);
      expect(list.body.items[0]).toMatchObject({
        stage: 'INTERESTED',
        owner: { id: manager.id },
        requirement: { id: r },
      });
      const log = await get(
        c.manager,
        `/submissions/${list.body.items[0].id}/stage-changes`,
      ).expect(200);
      expect(log.body.items[0]).toMatchObject({
        fromStage: null,
        toStage: 'INTERESTED',
        note: `Submitted by vendor Deepa ${run} Link.`,
      });
      const theirs = await get(
        c.other,
        `/submissions?candidateId=${id}`,
      ).expect(200);
      expect(theirs.body.total).toBe(0);

      // Again for the same job: the pipeline already holds the candidate.
      await forward(cookie, id, { requirementId: r }).expect(409);
    });

    it('a candidate with no requirement stays a plain submission', async () => {
      const v = await vendor('Plain');
      const cookie = await vendorCookie(v);
      const res = await submit(cookie, body()).expect(201);
      expect(res.body.stage).toBeNull();
      expect(
        await prisma.submission.count({ where: { candidateId: res.body.id } }),
      ).toBe(0);
    });

    it('names every gap a staff edit left, in one sentence', async () => {
      const v = await vendor('Gaps');
      const r = await job(clientMine, 'Gaps job');
      await share(v, r);
      const cookie = await vendorCookie(v);
      const id = await ready(cookie);
      await prisma.candidate.update({
        where: { id },
        data: { currentLocation: null, experienceMonths: null },
      });
      const res = await forward(cookie, id, { requirementId: r });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        'This candidate is not ready to submit. Ask First Attempt to complete: experience, current location.',
      );
    });

    it('is a 404 for another vendor’s candidate and 401 for a staff session', async () => {
      const v = await vendor('Mine');
      const w = await vendor('Theirs');
      const r = await job(clientMine, 'Shared job');
      await share(v, r);
      await share(w, r);
      const mine = await vendorCookie(v);
      const theirs = await vendorCookie(w);
      const id = await ready(mine);
      await forward(theirs, id, { requirementId: r }).expect(404);
      await forward(c.manager, id, { requirementId: r }).expect(401);
      expect(
        await prisma.submission.count({ where: { candidateId: id } }),
      ).toBe(0);
    });

    it('is one 400 sentence for a requirement that is not an open one assigned to this vendor', async () => {
      const v = await vendor('Refuse');
      const stranger = await vendor('Stranger');
      const mine = await job(clientMine, 'Mine job');
      const closed = await job(clientMine, 'Closed job', { status: 'CLOSED' });
      const held = await job(clientMine, 'Held job', { status: 'ON_HOLD' });
      const archived = await job(clientMine, 'Archived job', {
        archived: true,
      });
      const unshared = await job(clientMine, 'Unshared job');
      const theirs = await job(clientMine, 'Stranger job');
      for (const r of [mine, closed, held, archived]) await share(v, r);
      await share(stranger, theirs);
      const cookie = await vendorCookie(v);
      const id = await ready(cookie);

      const sentences = new Set<string>();
      for (const r of [
        closed,
        held,
        archived,
        unshared,
        theirs,
        randomUUID(),
      ]) {
        const res = await forward(cookie, id, { requirementId: r });
        expect(res.status, r).toBe(400);
        sentences.add(res.body.message);
      }
      expect([...sentences]).toEqual([
        'Choose one of your available requirements.',
      ]);
      const notUuid = await forward(cookie, id, { requirementId: 'abc' });
      expect(notUuid.status).toBe(400);
      expect(notUuid.body.fields).toHaveProperty('requirementId');
      expect(
        await prisma.submission.count({ where: { candidateId: id } }),
      ).toBe(0);
      await forward(cookie, id, { requirementId: mine }).expect(201);
    });

    it('is the same 400 when the job is outside the vendor’s manager scope now', async () => {
      const v = await vendor('Moved');
      const r = await job(clientMine, 'Moved job');
      await share(v, r);
      const cookie = await vendorCookie(v);
      const id = await ready(cookie);
      await prisma.client.update({
        where: { id: clientMine },
        data: { managerId: other.id },
      });
      try {
        const res = await forward(cookie, id, { requirementId: r });
        expect(res.status).toBe(400);
        expect(res.body.message).toBe(
          'Choose one of your available requirements.',
        );
      } finally {
        await prisma.client.update({
          where: { id: clientMine },
          data: { managerId: manager.id },
        });
      }
    });

    it('a duplicate phone is still the one 409 sentence', async () => {
      const v = await vendor('Dup');
      const cookie = await vendorCookie(v);
      const input = body();
      await submit(cookie, input).expect(201);
      const again = await submit(cookie, {
        ...input,
        email: `deepa+${randomUUID()}@candidate.test`,
      });
      expect(again.status).toBe(409);
      expect(again.body.message).toBe(
        'We already have this candidate, so it cannot be submitted again.',
      );
    });

    it('is the same 400 for a job whose client is archived, and the job leaves the list and the zip', async () => {
      const v = await vendor('ArchivedClient');
      const archivedClient = await prisma.client.create({
        data: {
          // A requirement needs an approved client (T-2052, D-2171).
          approvalStatus: 'APPROVED',
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} Archived`,
          managerId: manager.id,
          createdById: boss.id,
        },
        select: { id: true },
      });
      clientIds.push(archivedClient.id);
      const r = await job(archivedClient.id, 'Archived client job');
      const open = await job(clientMine, 'Open client job');
      await share(v, r);
      await share(v, open);
      const cookie = await vendorCookie(v);
      await get(cookie, '/vendor-portal/requirements')
        .expect(200)
        .expect((res) => expect(res.body.total).toBe(2));
      const id = await ready(cookie);
      await prisma.client.update({
        where: { id: archivedClient.id },
        data: { archivedAt: new Date() },
      });
      const res = await forward(cookie, id, { requirementId: r });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        'Choose one of your available requirements.',
      );
      const list = await get(cookie, '/vendor-portal/requirements').expect(200);
      expect((list.body.items as { id: string }[]).map((i) => i.id)).toEqual([
        open,
      ]);
      await get(cookie, `/vendor-portal/requirements/${r}`).expect(404);
      const zip = await http()
        .get('/api/v1/vendor-portal/requirements/jds.zip')
        .set('Cookie', cookie)
        .buffer(true)
        .parse(binaryBody)
        .expect(200);
      expect(Object.keys(unzip(zip.body as Buffer))).toEqual([
        `Open client job ${run}-JD.txt`,
      ]);
    });

    it('takes a fresher: zero experience, CTC and notice are real values', async () => {
      const v = await vendor('Fresher');
      const r = await job(clientMine, 'Fresher job');
      await share(v, r);
      const cookie = await vendorCookie(v);
      const id = await ready(cookie, {
        experienceMonths: 0,
        currentCtcPaise: 0,
        expectedCtcPaise: 0,
        noticePeriodDays: 0,
      });
      await forward(cookie, id, { requirementId: r }).expect(201);
    });

    it('is the one 409 when the vendor’s manager is no longer an Owner or Manager', async () => {
      const v = await vendor('Orphan');
      const r = await job(clientMine, 'Orphan job');
      await share(v, r);
      const cookie = await vendorCookie(v);
      const id = await ready(cookie);
      const rec = await createDeepa('RECRUITER', manager.id);
      await prisma.vendor.update({
        where: { id: v },
        data: { ownerId: rec.id },
      });
      const res = await forward(cookie, id, { requirementId: r });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(
        'Submissions are not available right now. Please contact First Attempt.',
      );
      expect(
        await prisma.submission.count({ where: { candidateId: id } }),
      ).toBe(0);
    });

    it('staff may still put a vendor candidate forward without the gates (D-182)', async () => {
      const v = await vendor('StaffPath');
      const r = await job(clientMine, 'Staff path job');
      await share(v, r);
      const cookie = await vendorCookie(v);
      const created = await submit(cookie, body()).expect(201);
      expect(created.body.resume).toBeNull();
      await logInterested(prisma, created.body.id);
      await post(c.manager, '/submissions', {
        candidateId: created.body.id,
        requirementId: r,
      }).expect(201);
    });

    describe('pre-screening answers (D-161, D-181)', () => {
      async function screened() {
        const v = await vendor('Screened');
        const r = await job(clientMine, 'Screened job');
        await share(v, r);
        const required = await prisma.prescreenQuestion.create({
          data: {
            requirementId: r,
            text: 'Own laptop?',
            type: 'YES_NO',
            mandatory: true,
          },
        });
        const must = await prisma.prescreenQuestion.create({
          data: {
            requirementId: r,
            text: 'Can relocate?',
            type: 'YES_NO',
            mandatory: true,
            knockout: true,
            expectedYes: true,
            score: 10,
          },
        });
        const cookie = await vendorCookie(v);
        return { r, cookie, required, must, id: await ready(cookie) };
      }

      it('shows the questions without the answer key', async () => {
        const { r, cookie, required } = await screened();
        const res = await get(
          cookie,
          `/vendor-portal/requirements/${r}`,
        ).expect(200);
        expect(res.body.prescreenQuestions).toHaveLength(2);
        expect(res.body.prescreenQuestions[0]).toEqual({
          id: required.id,
          text: 'Own laptop?',
          type: 'YES_NO',
          mandatory: true,
        });
        expect(JSON.stringify(res.body)).not.toMatch(
          /knockout|expectedYes|minNumber|score/,
        );
      });

      it('refuses a missing mandatory answer and leaves no submission', async () => {
        const { r, cookie, id } = await screened();
        const res = await forward(cookie, id, { requirementId: r });
        expect(res.status).toBe(400);
        expect(res.body.message).toContain(
          'Answer the required questions first',
        );
        expect(
          await prisma.submission.count({ where: { candidateId: id } }),
        ).toBe(0);
      });

      it('refuses a failed knockout without telling the vendor which question it was', async () => {
        const { r, cookie, id, required, must } = await screened();
        const res = await forward(cookie, id, {
          requirementId: r,
          answers: [
            { questionId: required.id, answer: 'YES' },
            { questionId: must.id, answer: 'NO' },
          ],
        });
        expect(res.status).toBe(400);
        expect(res.body.message).toBe(
          'This candidate cannot be put forward for this requirement.',
        );
        expect(
          await prisma.submission.count({ where: { candidateId: id } }),
        ).toBe(0);
        expect(
          await prisma.prescreenAnswer.count({
            where: { questionId: must.id },
          }),
        ).toBe(0);
      });

      it('saves the answers with the submission when they pass', async () => {
        const { r, cookie, id, required, must } = await screened();
        await forward(cookie, id, {
          requirementId: r,
          answers: [
            { questionId: required.id, answer: 'YES' },
            { questionId: must.id, answer: 'YES' },
          ],
        }).expect(201);
        const sub = await prisma.submission.findFirstOrThrow({
          where: { candidateId: id },
        });
        const rows = await prisma.prescreenAnswer.findMany({
          where: { submissionId: sub.id },
        });
        expect(rows).toHaveLength(2);
        expect(rows.reduce((n, a) => n + a.scoreAwarded, 0)).toBe(10);
        // Staff see the answers on the submission; the vendor's list shows nothing of them.
        const staff = await get(
          c.manager,
          `/submissions/${sub.id}/prescreen`,
        ).expect(200);
        expect(staff.body.answers).toHaveLength(2);
      });

      it('says the questions changed when an answer is for one that is gone', async () => {
        const { r, cookie, id, required, must } = await screened();
        await prisma.prescreenQuestion.update({
          where: { id: required.id },
          data: { archivedAt: new Date() },
        });
        const res = await forward(cookie, id, {
          requirementId: r,
          answers: [
            { questionId: required.id, answer: 'YES' },
            { questionId: must.id, answer: 'YES' },
          ],
        });
        expect(res.status).toBe(400);
        expect(res.body.message).toBe(
          'The questions for this requirement changed. Reload them and answer again.',
        );
        expect(
          await prisma.submission.count({ where: { candidateId: id } }),
        ).toBe(0);
      });

      it('an optional-only requirement needs no answers', async () => {
        const v = await vendor('Optional');
        const r = await job(clientMine, 'Optional job');
        await share(v, r);
        await prisma.prescreenQuestion.create({
          data: { requirementId: r, text: 'Notes?', type: 'TEXT' },
        });
        const cookie = await vendorCookie(v);
        const id = await ready(cookie);
        await forward(cookie, id, { requirementId: r }).expect(201);
      });
    });
  });

  describe('GET /vendor-portal/requirements/jds.zip', () => {
    it('holds one text file per open assigned requirement and nothing of the client or of any other job', async () => {
      const v = await vendor('Zip');
      const other2 = await vendor('ZipOther');
      const a = await job(clientMine, 'Sales executive', {
        description: 'Field sales.\nWeekly reports.',
      });
      const b = await job(clientTheirs, 'Accounts assistant', {
        description: null,
      });
      // Same title as `a`: the second file is numbered.
      const dup = await job(clientMine, 'Sales executive');
      const closed = await job(clientMine, 'Closed job', { status: 'CLOSED' });
      const held = await job(clientMine, 'Held job', { status: 'ON_HOLD' });
      const archived = await job(clientMine, 'Archived job', {
        archived: true,
      });
      const unshared = await job(clientMine, 'Unshared job');
      const strangers = await job(clientMine, 'Strangers job');
      for (const r of [a, b, dup, closed, held, archived]) await share(v, r);
      await share(other2, strangers);
      void unshared;
      const cookie = await vendorCookie(v);

      const res = await http()
        .get('/api/v1/vendor-portal/requirements/jds.zip')
        .set('Cookie', cookie)
        .buffer(true)
        .parse(binaryBody)
        .expect(200);
      expect(res.headers['content-type']).toMatch(/application\/zip/);
      expect(res.headers['content-disposition']).toContain(
        'filename="Assigned-JDs.zip"',
      );
      const files = unzip(res.body as Buffer);
      expect(Object.keys(files).sort()).toEqual(
        [
          `Accounts assistant ${run}-JD.txt`,
          `Sales executive ${run}-JD.txt`,
          `Sales executive ${run} (2)-JD.txt`,
        ].sort(),
      );
      expect(files[`Accounts assistant ${run}-JD.txt`]).toBe(
        `Accounts assistant ${run}\nLocation: Surat\n\nNo further details have been shared for this requirement yet.\n`,
      );
      const all = Object.values(files).join('\n');
      expect(all).toContain('Field sales.\nWeekly reports.');
      // Nothing of the client (names of both clients), of any other job, or a requirement id.
      expect(all).not.toContain('Deepa ' + run);
      for (const id of [
        a,
        b,
        dup,
        closed,
        held,
        archived,
        unshared,
        strangers,
      ]) {
        expect(all).not.toContain(id);
      }
      expect(all).not.toMatch(
        /Closed job|Held job|Archived job|Unshared job|Strangers job/,
      );
      // The same JD downloads one at a time with the same text.
      const single = await get(cookie, `/vendor-portal/requirements/${b}/jd`)
        .buffer(true)
        .parse(binaryBody)
        .expect(200);
      expect((single.body as Buffer).toString('utf8')).toBe(
        files[`Accounts assistant ${run}-JD.txt`],
      );
    });

    it('downloads one JD whose title has an emoji at the file name limit (200, not a 500)', async () => {
      const v = await vendor('Emoji');
      const row = await prisma.requirement.create({
        data: {
          clientId: clientMine,
          title: `${'x'.repeat(119)}😀tail`,
          createdById: manager.id,
          status: 'OPEN',
          description: 'Emoji job.',
        },
        select: { id: true },
      });
      await share(v, row.id);
      const cookie = await vendorCookie(v);
      const single = await get(
        cookie,
        `/vendor-portal/requirements/${row.id}/jd`,
      )
        .buffer(true)
        .parse(binaryBody)
        .expect(200);
      expect(single.headers['content-disposition']).toContain(
        `filename*=UTF-8''${'x'.repeat(119)}%F0%9F%98%80-JD.txt`,
      );
      const zip = await http()
        .get('/api/v1/vendor-portal/requirements/jds.zip')
        .set('Cookie', cookie)
        .buffer(true)
        .parse(binaryBody)
        .expect(200);
      expect(Object.keys(unzip(zip.body as Buffer))).toEqual([
        `${'x'.repeat(119)}😀-JD.txt`,
      ]);
    });

    it('is 404 when nothing is shared, and 401 for no session, a staff session or a staff route', async () => {
      const v = await vendor('ZipNone');
      const cookie = await vendorCookie(v);
      const none = await get(cookie, '/vendor-portal/requirements/jds.zip');
      expect(none.status).toBe(404);
      expect(none.body.message).toBe(
        'No requirements have been shared with you yet.',
      );
      await http()
        .get('/api/v1/vendor-portal/requirements/jds.zip')
        .expect(401);
      for (const staff of [c.boss, c.manager, c.rec]) {
        await get(staff, '/vendor-portal/requirements/jds.zip').expect(401);
      }
    });
  });
  describe('recruiter seats (T-886, D-369, D-370)', () => {
    async function seatCookie(mainCookie: string) {
      const email = `seat.${randomUUID().slice(0, 8)}@agency.test`;
      await http()
        .post('/api/v1/vendor-portal/seats')
        .set('Cookie', mainCookie)
        .set('X-Requested-With', 'fetch')
        .send({ name: 'Deepa Seat', email, password: PASSWORD })
        .expect(201);
      const res = await http()
        .post('/api/v1/vendor-portal/auth/login')
        .set('X-Requested-With', 'fetch')
        .send({ email, password: PASSWORD })
        .expect(200);
      const header = res.headers['set-cookie'] as unknown as string[];
      return {
        cookie: header
          .find((h) => h.startsWith('fa_vendor_session='))!
          .split(';')[0],
        email,
      };
    }

    it('a seat puts its own candidate forward and the candidate stays attributed to the seat', async () => {
      const v = await vendor('Seats');
      const r = await job(clientMine, 'Seat job');
      await share(v, r);
      const main = await vendorCookie(v);
      const seat = await seatCookie(main);
      const id = await ready(seat.cookie);
      const res = await forward(seat.cookie, id, { requirementId: r });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const stored = await prisma.candidate.findUniqueOrThrow({
        where: { id },
        select: {
          vendorId: true,
          submittedByVendorUser: { select: { email: true } },
        },
      });
      expect(stored.vendorId).toBe(v);
      expect(stored.submittedByVendorUser?.email).toBe(seat.email);
      expect(
        await prisma.submission.count({
          where: { candidateId: id, requirementId: r },
        }),
      ).toBe(1);
      // The main login sees the seat's candidate; another seat does not.
      const other = await seatCookie(main);
      const ids = (
        await http()
          .get('/api/v1/vendor-portal/submissions')
          .set('Cookie', other.cookie)
          .expect(200)
      ).body.items.map((i: { id: string }) => i.id);
      expect(ids).not.toContain(id);
      await forward(other.cookie, id, { requirementId: r }).expect(404);
      await forward(main, id, { requirementId: r }).expect(409);
    });

    it('a seat reads the shared jobs but cannot answer one (403); the main login can', async () => {
      const v = await vendor('SeatResponse');
      const r = await job(clientMine, 'Response job');
      await share(v, r);
      const main = await vendorCookie(v);
      const seat = await seatCookie(main);
      const list = await http()
        .get('/api/v1/vendor-portal/requirements')
        .set('Cookie', seat.cookie)
        .expect(200);
      expect(list.body.items.map((i: { id: string }) => i.id)).toContain(r);
      const answer = (cookie: string) =>
        http()
          .put(`/api/v1/vendor-portal/requirements/${r}/response`)
          .set('Cookie', cookie)
          .set('X-Requested-With', 'fetch')
          .send({ response: 'INTERESTED', note: null });
      expect((await answer(seat.cookie)).status).toBe(403);
      expect((await answer(main)).status).toBe(200);
    });

    it('an archived vendor ends the seats sessions and sign-in', async () => {
      const v = await vendor('SeatArchived');
      const main = await vendorCookie(v);
      const seat = await seatCookie(main);
      await http()
        .get('/api/v1/vendor-portal/submissions')
        .set('Cookie', seat.cookie)
        .expect(200);
      await prisma.vendor.update({
        where: { id: v },
        data: { archivedAt: new Date() },
      });
      await http()
        .get('/api/v1/vendor-portal/submissions')
        .set('Cookie', seat.cookie)
        .expect(401);
      await http()
        .post('/api/v1/vendor-portal/auth/login')
        .set('X-Requested-With', 'fetch')
        .send({ email: seat.email, password: PASSWORD })
        .expect(401);
    });
  });
});
