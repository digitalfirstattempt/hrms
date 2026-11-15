import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

describe('Job applications (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clientIds: string[] = [];
  const http = () => request(app.getHttpServer());

  const post = (url: string, body: object = {}, cookie?: string) => {
    const r = http().post(`/api/v1${url}`).set('X-Requested-With', 'fetch');
    return (cookie ? r.set('Cookie', cookie) : r).send(body);
  };
  const get = (url: string, cookie?: string) => {
    const r = http().get(`/api/v1${url}`);
    return cookie ? r.set('Cookie', cookie) : r;
  };

  async function setup() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const other = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa Traders',
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: 'Telecaller',
        createdById: manager.id,
      },
      select: { id: true },
    });
    return {
      requirementId: requirement.id,
      manager: await sessionFor(manager),
      other: await sessionFor(other),
      recruiter: await sessionFor(recruiter),
    };
  }

  const phone = () =>
    `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

  beforeAll(async () => {
    // The public form is limited per IP; this file sends more than the shipped five an hour.
    process.env.INTAKE_SUBMITS_PER_IP = '100';
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const where = { requirement: { clientId: { in: clientIds } } };
    await prisma.jobApplication.deleteMany({ where });
    await prisma.requirement.deleteMany({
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

  it('a candidate applies from the public link and staff see source, view time and skill search', async () => {
    const s = await setup();
    const link = await post(
      `/requirements/${s.requirementId}/apply-link`,
      {},
      s.manager,
    ).expect(200);
    const token = link.body.token as string;
    expect(link.body.path).toBe(`/apply/${token}`);
    // Enabling again keeps the same link.
    const again = await post(
      `/requirements/${s.requirementId}/apply-link`,
      {},
      s.manager,
    ).expect(200);
    expect(again.body.token).toBe(token);

    // The public page shows the job only, with no sign-in.
    const job = await get(`/public/jobs/${token}`).expect(200);
    expect(job.body).toMatchObject({ title: 'Telecaller' });
    expect(job.body).not.toHaveProperty('clientId');

    const mobile = phone();
    const sent = await post(`/public/jobs/${token}/apply`, {
      name: 'Deepa',
      phone: mobile,
      skills: 'Excel, Tally, voice calls',
      source: 'LinkedIn',
      utmMedium: 'social',
    }).expect(201);
    expect(sent.body.reference).toMatch(/^APP-\d{4,}$/);

    // A repeat answers like a first one (T-1716): it never says the phone applied.
    const repeat = await post(`/public/jobs/${token}/apply`, {
      name: 'Deepa Repeat',
      phone: mobile,
    }).expect(201);
    expect(repeat.body.reference).toMatch(/^APP-\d{4,}$/);
    // A bad phone is a field error.
    await post(`/public/jobs/${token}/apply`, {
      name: 'Deepa',
      phone: '12',
    }).expect(400);
    // An unknown source falls back to direct.
    await post(`/public/jobs/${token}/apply`, {
      name: 'Deepa Two',
      phone: phone(),
      source: 'not valid!',
    }).expect(201);

    const list = await get(
      `/job-applications?requirementId=${s.requirementId}`,
      s.manager,
    ).expect(200);
    expect(list.body.total).toBe(3);
    const first = list.body.items.find(
      (i: { name: string }) => i.name === 'Deepa',
    );
    expect(first).toMatchObject({
      source: 'linkedin',
      utmMedium: 'social',
      viewedAt: null,
    });
    expect(
      list.body.items.find((i: { name: string }) => i.name === 'Deepa Two')
        .source,
    ).toBe('direct');

    // Skill search and source filter.
    const skill = await get(
      `/job-applications?requirementId=${s.requirementId}&skill=tally%20EXCEL`,
      s.manager,
    ).expect(200);
    expect(skill.body.total).toBe(1);
    const src = await get(
      `/job-applications?requirementId=${s.requirementId}&source=direct`,
      s.manager,
    ).expect(200);
    expect(src.body.total).toBe(2);

    // View time is stamped once, by the first opener.
    const viewed = await post(
      `/job-applications/${first.id}/view`,
      {},
      s.manager,
    ).expect(200);
    expect(viewed.body.viewedAt).not.toBeNull();
    const stamp = viewed.body.viewedAt;
    const second = await post(
      `/job-applications/${first.id}/view`,
      {},
      s.manager,
    ).expect(200);
    expect(second.body.viewedAt).toBe(stamp);
    const unviewed = await get(
      `/job-applications?requirementId=${s.requirementId}&unviewed=true`,
      s.manager,
    ).expect(200);
    expect(unviewed.body.total).toBe(2);
  });

  it('an unverified phone keeps up to 3 forms and past that answers the same without storing (T-1716)', async () => {
    const s = await setup();
    const link = await post(
      `/requirements/${s.requirementId}/apply-link`,
      {},
      s.manager,
    ).expect(200);
    const mobile = phone();
    for (let i = 0; i < 5; i++) {
      const res = await post(`/public/jobs/${link.body.token}/apply`, {
        name: 'Deepa',
        phone: mobile,
      }).expect(201);
      expect(res.body.reference).toMatch(/^APP-\d{4,}$/);
    }
    expect(
      await prisma.jobApplication.count({ where: { phone: mobile } }),
    ).toBe(3);
  });

  it('scope and roles: another manager sees nothing, a recruiter cannot manage the link', async () => {
    const s = await setup();
    const link = await post(
      `/requirements/${s.requirementId}/apply-link`,
      {},
      s.manager,
    ).expect(200);
    await post(`/public/jobs/${link.body.token}/apply`, {
      name: 'Deepa',
      phone: phone(),
    }).expect(201);
    const mine = await get(
      `/job-applications?requirementId=${s.requirementId}`,
      s.manager,
    ).expect(200);
    const id = mine.body.items[0].id as string;

    const theirs = await get(
      `/job-applications?requirementId=${s.requirementId}`,
      s.other,
    ).expect(200);
    expect(theirs.body.total).toBe(0);
    await post(`/job-applications/${id}/view`, {}, s.other).expect(404);
    await post(
      `/requirements/${s.requirementId}/apply-link`,
      {},
      s.other,
    ).expect(404);
    await post(
      `/requirements/${s.requirementId}/apply-link`,
      {},
      s.recruiter,
    ).expect(403);
    // A recruiter not assigned to the job sees none of it.
    const rec = await get('/job-applications', s.recruiter).expect(200);
    expect(rec.body.items.find((i: { id: string }) => i.id === id)).toBe(
      undefined,
    );
    // Signed-out staff routes are 401.
    await get('/job-applications').expect(401);
  });

  it('a disabled, closed or unknown link is one 404, and applications already sent stay', async () => {
    const s = await setup();
    const link = await post(
      `/requirements/${s.requirementId}/apply-link`,
      {},
      s.manager,
    ).expect(200);
    const token = link.body.token as string;
    await post(`/public/jobs/${token}/apply`, {
      name: 'Deepa',
      phone: phone(),
    }).expect(201);

    await prisma.requirement.update({
      where: { id: s.requirementId },
      data: { status: 'CLOSED' },
    });
    await get(`/public/jobs/${token}`).expect(404);
    await post(`/public/jobs/${token}/apply`, {
      name: 'Deepa',
      phone: phone(),
    }).expect(404);
    await prisma.requirement.update({
      where: { id: s.requirementId },
      data: { status: 'OPEN' },
    });
    await get(`/public/jobs/${token}`).expect(200);

    const off = await post(
      `/requirements/${s.requirementId}/apply-link/disable`,
      {},
      s.manager,
    ).expect(200);
    expect(off.body).toMatchObject({ token: null, applicationCount: 1 });
    await get(`/public/jobs/${token}`).expect(404);
    // A malformed token is the same 404.
    await get('/public/jobs/short').expect(404);
  });
});
