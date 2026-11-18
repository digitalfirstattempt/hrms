import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { hashPassword } from './../src/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  acceptedAgreement,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const VENDOR_PASSWORD = 'vendor-horse-battery';

function randomPhone(): string {
  return `6${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

type Who = { id: string; email: string };

// T-1902 (D-1735): a vendor is mapped to one internal recruiter; counts per recruiter; the recruiter sees only mapped
// vendors with their track record; the recruiter at submit time is credited on the candidate for good.
describe('Vendor to recruiter mapping (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const vendorIds: string[] = [];
  const http = () => request(app.getHttpServer());

  async function makeVendor(
    owner: Who,
    extra: { verificationStatus?: 'PENDING_REVIEW' } = {},
  ) {
    const email = `vendor+${randomUUID()}@agency.test`;
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: owner.id,
        createdById: owner.id,
        agreementAcceptances: await acceptedAgreement(prisma, owner.id),
        ...extra,
        logins: {
          create: {
            email,
            isMain: true,
            passwordHash: await hashPassword(VENDOR_PASSWORD),
            createdById: owner.id,
          },
        },
      },
      select: { id: true },
    });
    vendorIds.push(vendor.id);
    return { id: vendor.id, email };
  }

  async function vendorCookie(email: string) {
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: VENDOR_PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0];
  }

  const map = async (who: Who, vendorId: string, recruiterId: string | null) =>
    http()
      .put(`/api/v1/vendor-recruiters/${vendorId}`)
      .set('Cookie', await sessionFor(who))
      .set('X-Requested-With', 'fetch')
      .send({ recruiterId });
  const get = async (who: Who, path: string) =>
    http()
      .get(`/api/v1${path}`)
      .set('Cookie', await sessionFor(who));

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const candidates = await prisma.candidate.findMany({
      where: { vendorId: { in: vendorIds } },
      select: { id: true },
    });
    const ids = candidates.map((c) => c.id);
    await prisma.interview.deleteMany({
      where: { submission: { candidateId: { in: ids } } },
    });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: { candidateId: { in: ids } } },
    });
    await prisma.submission.deleteMany({ where: { candidateId: { in: ids } } });
    await prisma.candidate.deleteMany({ where: { id: { in: ids } } });
    await prisma.vendorRecruiterChange.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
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
    await app.close();
  });

  it('the Owner maps a vendor, the vendor shows its recruiter, the change is logged and null takes it off', async () => {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const recruiter = await createDeepa('RECRUITER', manager.id);
    const v = await makeVendor(manager);

    const res = await map(boss, v.id, recruiter.id);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      vendorId: v.id,
      recruiter: { id: recruiter.id, role: 'RECRUITER' },
    });
    const one = await get(boss, `/vendors/${v.id}`);
    expect(one.body.recruiter).toMatchObject({ id: recruiter.id });
    // The same value again writes no second row.
    await map(boss, v.id, recruiter.id).then((r) => expect(r.status).toBe(200));
    expect(
      await prisma.vendorRecruiterChange.count({ where: { vendorId: v.id } }),
    ).toBe(1);

    const cleared = await map(boss, v.id, null);
    expect(cleared.status).toBe(200);
    expect(cleared.body.recruiter).toBeNull();
    const rows = await prisma.vendorRecruiterChange.findMany({
      where: { vendorId: v.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(rows.map((r) => [r.fromRecruiterId, r.toRecruiterId])).toEqual([
      [null, recruiter.id],
      [recruiter.id, null],
    ]);
    expect(rows.every((r) => r.changedById === boss.id)).toBe(true);
  });

  // T-1917 (D-2010): the vendor list filters by recruiter.
  it('filters the vendor list by recruiter and refuses a bad recruiter id', async () => {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const recruiter = await createDeepa('RECRUITER', manager.id);
    const mapped = await makeVendor(manager);
    const other = await makeVendor(manager);
    expect((await map(boss, mapped.id, recruiter.id)).status).toBe(200);
    const list = await get(boss, `/vendors?recruiterId=${recruiter.id}`);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const ids = (list.body.items as { id: string }[]).map((v) => v.id);
    expect(ids).toContain(mapped.id);
    expect(ids).not.toContain(other.id);
    expect((await get(boss, '/vendors?recruiterId=nope')).status).toBe(400);
  });

  it('refuses a person who is not an active recruiter, an unapproved vendor and a bad body', async () => {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const gone = await createDeepa('RECRUITER', tl.id, {
      archivedAt: new Date(),
    });
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const v = await makeVendor(manager);
    expect((await map(boss, v.id, tl.id)).status).toBe(400);
    expect((await map(boss, v.id, gone.id)).status).toBe(400);
    expect((await map(boss, v.id, randomUUID())).status).toBe(400);
    const pending = await makeVendor(manager, {
      verificationStatus: 'PENDING_REVIEW',
    });
    expect((await map(boss, pending.id, recruiter.id)).status).toBe(400);
    const bad = await http()
      .put(`/api/v1/vendor-recruiters/${v.id}`)
      .set('Cookie', await sessionFor(boss))
      .set('X-Requested-With', 'fetch')
      .send({ recruiterId: 'not-a-uuid' });
    expect(bad.status).toBe(400);
    const noKey = await http()
      .put(`/api/v1/vendor-recruiters/${v.id}`)
      .set('Cookie', await sessionFor(boss))
      .set('X-Requested-With', 'fetch')
      .send({});
    expect(noKey.status).toBe(400);
  });

  it('a Manager maps only their own vendors to recruiters in their own team; others are 403 or 404', async () => {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const other = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const mine = await createDeepa('RECRUITER', tl.id);
    const theirs = await createDeepa('RECRUITER', other.id);
    const v = await makeVendor(manager);
    const foreign = await makeVendor(other);

    expect((await map(manager, v.id, mine.id)).status).toBe(200);
    expect((await map(manager, v.id, theirs.id)).status).toBe(400);
    expect((await map(manager, foreign.id, mine.id)).status).toBe(404);
    for (const who of [tl, mine, await createDeepa('ACCOUNTS', boss.id)]) {
      expect((await map(who, v.id, mine.id)).status).toBe(403);
    }
    expect((await get(tl, '/vendor-recruiters/counts')).status).toBe(403);
    expect((await get(manager, '/vendor-recruiters/mine')).status).toBe(403);
    await http()
      .put(`/api/v1/vendor-recruiters/${v.id}`)
      .set('X-Requested-With', 'fetch')
      .send({ recruiterId: null })
      .expect(401);
  });

  it('counts the mapped vendors per recruiter, by scope, with the unmapped number', async () => {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const other = await createDeepa('MANAGER', boss.id);
    const a = await createDeepa('RECRUITER', manager.id);
    const b = await createDeepa('RECRUITER', manager.id);
    const v1 = await makeVendor(manager);
    const v2 = await makeVendor(manager);
    await makeVendor(manager);
    const foreign = await makeVendor(other);
    await map(manager, v1.id, a.id);
    await map(manager, v2.id, a.id);
    await map(boss, foreign.id, b.id);

    const page = await get(manager, '/vendor-recruiters/counts?pageSize=100');
    expect(page.status).toBe(200);
    const items = page.body.items as {
      recruiter: { id: string };
      vendorCount: number;
    }[];
    // The Manager's team only; b holds a vendor of another Manager, which the Manager does not count.
    expect(items.find((i) => i.recruiter.id === a.id)?.vendorCount).toBe(2);
    expect(items.find((i) => i.recruiter.id === b.id)?.vendorCount).toBe(0);
    expect(items.some((i) => i.recruiter.id === foreign.id)).toBe(false);
    expect(page.body.unmappedCount).toBe(1);
    const ownerView = await get(boss, '/vendor-recruiters/counts?pageSize=100');
    const ownerItems = ownerView.body.items as typeof items;
    expect(ownerItems.find((i) => i.recruiter.id === b.id)?.vendorCount).toBe(
      1,
    );
    const paged = await get(boss, '/vendor-recruiters/counts?pageSize=1');
    expect(paged.body.items).toHaveLength(1);
  });

  it('credits the recruiter at submit time for good, and the recruiter sees only their own vendors with counts', async () => {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const first = await createDeepa('RECRUITER', manager.id);
    const second = await createDeepa('RECRUITER', manager.id);
    const v = await makeVendor(manager);
    const unmapped = await makeVendor(manager);
    await map(boss, v.id, first.id);
    const cookie = await vendorCookie(v.email);
    const body = () => ({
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
    const add = async () => {
      const res = await http()
        .post('/api/v1/vendor-portal/submissions')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body());
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return res.body.id as string;
    };
    const c1 = await add();
    // Re-mapping keeps the earlier application with the first recruiter.
    await map(boss, v.id, second.id);
    const c2 = await add();
    const rows = await prisma.candidate.findMany({
      where: { id: { in: [c1, c2] } },
      select: { id: true, vendorRecruiterId: true },
    });
    expect(rows.find((r) => r.id === c1)?.vendorRecruiterId).toBe(first.id);
    expect(rows.find((r) => r.id === c2)?.vendorRecruiterId).toBe(second.id);
    const staff = await get(boss, `/candidates/${c1}`);
    expect(staff.body.vendorRecruiter).toMatchObject({ id: first.id });
    // The vendor's own responses never name the recruiter.
    const own = await http()
      .get('/api/v1/vendor-portal/submissions')
      .set('Cookie', cookie);
    expect(JSON.stringify(own.body)).not.toMatch(/recruiter/i);

    // Give the second recruiter's candidate a submission, an interview, a selection and a joining.
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 6)}`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    const req = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: 'Deepa role',
        createdById: manager.id,
        status: 'OPEN',
      },
      select: { id: true },
    });
    const submission = await prisma.submission.create({
      data: {
        candidateId: c2,
        requirementId: req.id,
        ownerId: manager.id,
        stage: 'JOINED',
        stageChanges: {
          create: { toStage: 'JOINED', changedById: manager.id },
        },
        interviews: {
          create: {
            scheduledAt: new Date(),
            createdById: manager.id,
          },
        },
      },
      select: { id: true },
    });
    expect(submission.id).toBeTruthy();

    const mine = await get(second, '/vendor-recruiters/mine');
    expect(mine.status).toBe(200);
    expect(mine.body.total).toBe(1);
    expect(mine.body.items[0]).toMatchObject({
      id: v.id,
      candidates: 1,
      submissions: 1,
      interviews: 1,
      selections: 1,
      joinings: 1,
    });
    // The first recruiter is not mapped now, so sees none; credited candidates do not make a vendor visible.
    const none = await get(first, '/vendor-recruiters/mine');
    expect(none.body).toMatchObject({ total: 0, items: [] });
    expect(JSON.stringify(mine.body)).not.toContain(unmapped.id);

    await prisma.interview.deleteMany({
      where: { submissionId: submission.id },
    });
    await prisma.submissionStageChange.deleteMany({
      where: { submissionId: submission.id },
    });
    await prisma.submission.delete({ where: { id: submission.id } });
    await prisma.requirement.delete({ where: { id: req.id } });
    await prisma.client.delete({ where: { id: client.id } });
  });
});
