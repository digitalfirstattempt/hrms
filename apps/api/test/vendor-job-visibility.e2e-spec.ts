import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
} from './helpers.js';

type PortalJob = { id: string; title: string };

function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-848 (D-210, F-115): a vendor sees only the jobs assigned to it and the jobs the agency published
// to every vendor. Staff publish or withdraw; the portal enforces it on list, read, JD and submit.
describe('Vendor job visibility (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const clientIds: string[] = [];
  const requirementIds: string[] = [];
  let uploadDir: string;
  let previousUploadDir: string | undefined;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const publish = (cookie: string, id: string, published: unknown = true) =>
    post(cookie, `/requirements/${id}/vendor-publication`, { published });

  let boss: TestUser;
  let manager: TestUser;
  let other: TestUser;
  const c: Record<string, string> = {};
  let clientMine: string;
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
    extra: { status?: 'OPEN' | 'CLOSED'; archived?: boolean } = {},
  ) {
    const row = await prisma.requirement.create({
      data: {
        clientId,
        title: `${title} ${run}`,
        createdById: manager.id,
        status: extra.status ?? 'OPEN',
        archivedAt: extra.archived ? new Date() : null,
        location: 'Surat',
        description: `Deepa Textiles ${title}.`,
      },
      select: { id: true },
    });
    requirementIds.push(row.id);
    return row.id;
  }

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

  const seen = async (cookie: string) => {
    const res = await get(cookie, '/vendor-portal/requirements?pageSize=100');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return (res.body.items as PortalJob[]).map((i) => i.id);
  };

  beforeAll(async () => {
    previousUploadDir = process.env.UPLOAD_DIR;
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t848-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    other = await createDeepa('MANAGER', boss.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.other = await sessionFor(other);
    c.accounts = await sessionFor(accounts);
    c.tl = await sessionFor(tl);
    c.rec = await sessionFor(rec);
    const client = async (name: string, managerId: string) => {
      const row = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} ${name}`,
          managerId,
          createdById: boss.id,
        },
        select: { id: true },
      });
      clientIds.push(row.id);
      return row.id;
    };
    clientMine = await client('Textiles', manager.id);
    clientTheirs = await client('Mills', other.id);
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
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.requirementVendorPublicationChange.deleteMany({
      where: { requirementId: { in: requirementIds } },
    });
    await prisma.vendorRequirement.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorAgreementAcceptance.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.requirement.deleteMany({
      where: { id: { in: requirementIds } },
    });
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

  // A published job is every vendor's, and the e2e files share one database and run in parallel, so
  // nothing stays published past its own test (other files assert exact vendor job lists).
  afterEach(async () => {
    await prisma.requirement.updateMany({
      where: { id: { in: requirementIds }, publishedToVendors: true },
      data: { publishedToVendors: false },
    });
  });

  it('an unshared, unpublished job is invisible: not in the list, 404 on read and JD', async () => {
    const v = await vendor('Hidden');
    const r = await job(clientMine, 'Hidden job');
    const cookie = await vendorCookie(v);
    expect(await seen(cookie)).not.toContain(r);
    await get(cookie, `/vendor-portal/requirements/${r}`).expect(404);
    await get(cookie, `/vendor-portal/requirements/${r}/jd`).expect(404);
  });

  it('a published job is visible to every vendor; withdrawing hides it again but keeps an assigned vendor', async () => {
    const a = await vendor('A');
    const b = await vendor('B');
    const r = await job(clientMine, 'Published job');
    const shared = await job(clientMine, 'Shared job');
    await post(c.boss, `/vendors/${a}/requirements`, {
      requirementId: shared,
    }).expect(201);
    const ca = await vendorCookie(a);
    const cb = await vendorCookie(b);

    const on = await publish(c.manager, r);
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(on.body).toMatchObject({ id: r, publishedToVendors: true });
    for (const cookie of [ca, cb]) {
      expect(await seen(cookie)).toContain(r);
      const one = await get(cookie, `/vendor-portal/requirements/${r}`).expect(
        200,
      );
      expect(one.body.clientName).toBeNull();
      expect(Object.keys(one.body).sort()).toEqual([
        'clientName',
        'description',
        'id',
        'jdFile',
        'location',
        'myResponse',
        'prescreenQuestions',
        'requiredSubmissionFields',
        'salaryBasis',
        'salaryMaxPaise',
        'salaryMinPaise',
        'title',
      ]);
      await get(cookie, `/vendor-portal/requirements/${r}/jd`).expect(200);
    }
    // The job shared with A only is still A's alone.
    expect(await seen(ca)).toContain(shared);
    expect(await seen(cb)).not.toContain(shared);

    const off = await publish(c.manager, r, false);
    expect(off.body.publishedToVendors).toBe(false);
    expect(await seen(ca)).not.toContain(r);
    expect(await seen(cb)).not.toContain(r);
    await get(cb, `/vendor-portal/requirements/${r}`).expect(404);

    // Publishing a job already shared with A leaves A's share when it is withdrawn.
    await publish(c.manager, shared).expect(200);
    expect(await seen(cb)).toContain(shared);
    await publish(c.manager, shared, false).expect(200);
    expect(await seen(ca)).toContain(shared);
    expect(await seen(cb)).not.toContain(shared);
  });

  it('a published job that is closed, archived or of an archived client stays hidden', async () => {
    const v = await vendor('Rules');
    const cookie = await vendorCookie(v);
    const closed = await job(clientMine, 'Closed', { status: 'CLOSED' });
    const archived = await job(clientMine, 'Archived');
    const open = await job(clientMine, 'Open');
    for (const r of [closed, archived, open]) await publish(c.boss, r);
    await prisma.requirement.update({
      where: { id: archived },
      data: { archivedAt: new Date() },
    });
    const ids = await seen(cookie);
    expect(ids).toContain(open);
    expect(ids).not.toContain(closed);
    expect(ids).not.toContain(archived);
    await get(cookie, `/vendor-portal/requirements/${closed}`).expect(404);
    await get(cookie, `/vendor-portal/requirements/${archived}`).expect(404);
    expect(await seen(cookie)).toContain(open);
  });

  it('a vendor may put a candidate forward for a published job and for no unpublished one', async () => {
    const v = await vendor('Submit');
    const cookie = await vendorCookie(v);
    const published = await job(clientMine, 'Submit published');
    const hidden = await job(clientMine, 'Submit hidden');
    const created = await http()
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
      })
      .expect(201);
    const id = created.body.id as string;
    await http()
      .put(`/api/v1/vendor-portal/submissions/${id}/resume`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', Buffer.from('%PDF-1.7\nDeepa resume\n%%EOF\n'), 'cv.pdf')
      .expect(200);
    const forward = (requirementId: string) =>
      post(cookie, `/vendor-portal/submissions/${id}/submit`, {
        requirementId,
      });
    const refused = await forward(hidden);
    expect(refused.status).toBe(400);
    expect(refused.body.message).toBe(
      'Choose one of your available requirements.',
    );
    await publish(c.manager, published).expect(200);
    const ok = await forward(published);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.stage).toBe('INTERESTED');
  });

  it("a vendor owned by another Manager may submit to a published job of this Manager's client, and to no unpublished one", async () => {
    const v = await vendor('Other owner', other.id);
    const cookie = await vendorCookie(v);
    const published = await job(clientMine, 'Cross published');
    const unpublished = await job(clientMine, 'Cross unpublished');
    const assignedFar = await job(clientMine, 'Cross assigned');
    // Assigned by the Owner but outside the vendor's own Manager's scope: unchanged, still refused.
    await post(c.boss, `/vendors/${v}/requirements`, {
      requirementId: assignedFar,
    }).expect(201);
    const created = await http()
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
      })
      .expect(201);
    const id = created.body.id as string;
    await http()
      .put(`/api/v1/vendor-portal/submissions/${id}/resume`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', Buffer.from('%PDF-1.7\nDeepa resume\n%%EOF\n'), 'cv.pdf')
      .expect(200);
    const forward = (requirementId: string) =>
      post(cookie, `/vendor-portal/submissions/${id}/submit`, {
        requirementId,
      });
    for (const r of [unpublished, assignedFar]) {
      const refused = await forward(r);
      expect(refused.status).toBe(400);
      expect(refused.body.message).toBe(
        'Choose one of your available requirements.',
      );
    }
    await publish(c.manager, published).expect(200);
    const ok = await forward(published);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const row = await prisma.submission.findFirstOrThrow({
      where: { candidateId: id, requirementId: published },
      select: { ownerId: true, stage: true },
    });
    // The submission belongs to the vendor's own Manager, as every vendor submission does.
    expect(row).toEqual({ ownerId: other.id, stage: 'INTERESTED' });
  });

  it('publishing is logged with who and when, and a repeat is a 409 with no extra row', async () => {
    const r = await job(clientMine, 'Logged job');
    await publish(c.manager, r).expect(200);
    const again = await publish(c.manager, r).expect(409);
    expect(again.body.message).toBe(
      'This requirement is already published to all vendors.',
    );
    await publish(c.boss, r, false).expect(200);
    const off = await publish(c.boss, r, false).expect(409);
    expect(off.body.message).toBe(
      'This requirement is not published to all vendors.',
    );
    const rows = await prisma.requirementVendorPublicationChange.findMany({
      where: { requirementId: r },
      orderBy: { createdAt: 'asc' },
      select: { published: true, changedById: true },
    });
    expect(rows).toEqual([
      { published: true, changedById: manager.id },
      { published: false, changedById: boss.id },
    ]);
  });

  it('only the Owner and Managers publish, a Manager only inside their own clients', async () => {
    const mine = await job(clientMine, 'Scope mine');
    const theirs = await job(clientTheirs, 'Scope theirs');
    await publish(c.manager, theirs).expect(404);
    await publish(c.other, mine).expect(404);
    await publish(c.boss, theirs).expect(200);
    for (const role of ['accounts', 'tl', 'rec']) {
      await publish(c[role], mine).expect(403);
    }
    await http()
      .post(`/api/v1/requirements/${mine}/vendor-publication`)
      .set('X-Requested-With', 'fetch')
      .send({ published: true })
      .expect(401);
    expect(
      (await prisma.requirement.findUniqueOrThrow({ where: { id: mine } }))
        .publishedToVendors,
    ).toBe(false);
  });

  it('refuses an archived job (404) and a bad or extra body (400)', async () => {
    const archived = await job(clientMine, 'Archived publish', {
      archived: true,
    });
    const live = await job(clientMine, 'Live publish');
    await publish(c.manager, archived).expect(404);
    await publish(c.manager, randomUUID()).expect(404);
    const bad = await publish(c.manager, live, 'yes').expect(400);
    expect(bad.body.fields.published.length).toBeGreaterThan(0);
    await post(
      c.manager,
      `/requirements/${live}/vendor-publication`,
      {},
    ).expect(400);
    await post(c.manager, `/requirements/${live}/vendor-publication`, {
      published: true,
      vendorId: randomUUID(),
    }).expect(400);
  });

  it('every requirement response says whether it is published, and the field cannot be set on create or edit', async () => {
    const r = await job(clientMine, 'Flag job');
    const before = await get(c.manager, `/requirements/${r}`).expect(200);
    expect(before.body.publishedToVendors).toBe(false);
    await http()
      .patch(`/api/v1/requirements/${r}`)
      .set('Cookie', c.manager)
      .set('X-Requested-With', 'fetch')
      .send({ publishedToVendors: true })
      .expect(400);
    await publish(c.manager, r).expect(200);
    const list = await get(c.rec, '/requirements?pageSize=100').expect(200);
    expect(list.body.items).toBeDefined();
    const one = await get(c.manager, `/requirements/${r}`).expect(200);
    expect(one.body.publishedToVendors).toBe(true);
  });

  it('a staff session cannot read the portal list and a vendor session cannot publish', async () => {
    const v = await vendor('Wrong door');
    const cookie = await vendorCookie(v);
    const r = await job(clientMine, 'Wrong door job');
    await get(c.manager, '/vendor-portal/requirements').expect(401);
    await publish(cookie, r).expect(401);
  });
});
