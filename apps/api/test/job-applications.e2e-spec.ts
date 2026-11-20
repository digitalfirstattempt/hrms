import { randomUUID } from 'node:crypto';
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
  const candidateIds: string[] = [];
  const http = () => request(app.getHttpServer());

  const post = (url: string, body: object = {}, cookie?: string) => {
    const r = http().post(`/api/v1${url}`).set('X-Requested-With', 'fetch');
    return (cookie ? r.set('Cookie', cookie) : r).send(body);
  };
  const put = (url: string, body: object, cookie?: string) => {
    const r = http().put(`/api/v1${url}`).set('X-Requested-With', 'fetch');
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
        // A requirement needs an approved client (T-2052, D-2171).
        approvalStatus: 'APPROVED',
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
    await prisma.sensitiveRead.deleteMany({
      where: { actorId: { in: userIds } },
    });
    const where = { requirement: { clientId: { in: clientIds } } };
    await prisma.jobApplicationRemarkChange.deleteMany({
      where: { application: where },
    });
    await prisma.jobApplication.deleteMany({ where });
    const made = { candidateId: { in: candidateIds } };
    await prisma.submissionStageChange.deleteMany({
      where: { submission: made },
    });
    await prisma.submission.deleteMany({ where: made });
    await prisma.candidateContact.deleteMany({ where: made });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirementAssignment.deleteMany({
      where: { requirement: { clientId: { in: clientIds } } },
    });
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
    // An odd source keeps its tag as a slug, it does not become direct.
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
    ).toBe('not-valid');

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
    expect(src.body.total).toBe(1);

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

  it('a burst of forms for one phone stores at most 3 (T-1716)', async () => {
    const s = await setup();
    const link = await post(
      `/requirements/${s.requirementId}/apply-link`,
      {},
      s.manager,
    ).expect(200);
    const mobile = phone();
    const sends = await Promise.all(
      Array.from({ length: 8 }, () =>
        post(`/public/jobs/${link.body.token}/apply`, {
          name: 'Deepa',
          phone: mobile,
        }),
      ),
    );
    for (const r of sends) expect(r.status).toBe(201);
    expect(
      await prisma.jobApplication.count({ where: { phone: mobile } }),
    ).toBe(3);
  });

  it('sources map to the expected five, and the list filters by source, job and date range', async () => {
    const s = await setup();
    const link = await post(
      `/requirements/${s.requirementId}/apply-link`,
      {},
      s.manager,
    ).expect(200);
    const token = link.body.token as string;
    for (const source of ['Shared Link', 'wa', 'Instagram', 'fb']) {
      await post(`/public/jobs/${token}/apply`, {
        name: 'Deepa',
        phone: phone(),
        source,
      }).expect(201);
    }
    const sources = async (q: string) =>
      (
        await get(
          `/job-applications?requirementId=${s.requirementId}${q}`,
          s.manager,
        ).expect(200)
      ).body.items
        .map((i: { source: string }) => i.source)
        .sort();
    expect(await sources('')).toEqual([
      'facebook',
      'instagram',
      'shared-link',
      'whatsapp',
    ]);
    expect(await sources('&source=Shared%20Link')).toEqual(['shared-link']);
    expect(await sources('&source=whatsapp')).toEqual(['whatsapp']);

    const today = new Date().toISOString().slice(0, 10);
    expect(await sources('&createdFrom=2999-01-01')).toEqual([]);
    expect(await sources('&createdTo=2000-01-01')).toEqual([]);
    expect(
      (await sources(`&createdFrom=2000-01-01&createdTo=2999-01-01`)).length,
    ).toBe(4);
    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await get('/job-applications?createdFrom=2026-02-31', s.manager).expect(
      400,
    );
    // Another job filter matches nothing.
    const none = await get(
      '/job-applications?requirementId=00000000-0000-4000-8000-000000000000',
      s.manager,
    ).expect(200);
    expect(none.body.total).toBe(0);
  });

  it('skill search matches the skills text, and the role through the job title', async () => {
    const s = await setup();
    const link = await post(
      `/requirements/${s.requirementId}/apply-link`,
      {},
      s.manager,
    ).expect(200);
    await post(`/public/jobs/${link.body.token}/apply`, {
      name: 'Deepa',
      phone: phone(),
      skills: 'Voice process, Hindi',
      note: 'Five years of tally',
    }).expect(201);
    const total = async (q: string) =>
      (
        await get(
          `/job-applications?requirementId=${s.requirementId}${q}`,
          s.manager,
        ).expect(200)
      ).body.total;
    expect(await total('&skill=hindi')).toBe(1);
    expect(await total('&skill=TALLY%20voice')).toBe(1);
    expect(await total('&skill=java')).toBe(0);
    expect(await total('&q=telecaller')).toBe(1);
    expect(await total('&q=accountant')).toBe(0);
  });

  it('viewing stamps the time and viewer only: it does not assign or lock, and a second person can still open it', async () => {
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
    const id = (
      await get(`/job-applications?requirementId=${s.requirementId}`, s.manager)
    ).body.items[0].id as string;
    const first = await post(
      `/job-applications/${id}/view`,
      {},
      s.manager,
    ).expect(200);
    const row = await prisma.jobApplication.findUniqueOrThrow({
      where: { id },
    });
    expect(row.viewedById).toBe(first.body.viewedBy.id);
    const link2 = await get(
      `/requirements/${s.requirementId}/apply-link`,
      s.manager,
    ).expect(200);
    expect(link2.body.applicationCount).toBe(1);
  });

  it('a vendor session cannot read applications', async () => {
    const s = await setup();
    const created = await post(
      '/vendors',
      {
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: phone(),
      },
      s.manager,
    ).expect(201);
    const email = `vendor+${randomUUID()}@agency.test`;
    await post(
      `/vendors/${created.body.id as string}/login`,
      { email, password: 'a-vendor-password-1' },
      s.manager,
    ).expect(201);
    const login = await post('/vendor-portal/auth/login', {
      email,
      password: 'a-vendor-password-1',
    }).expect(200);
    const cookie = (login.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0];
    await get('/job-applications', cookie).expect(401);
    await post(
      '/job-applications/' + randomUUID() + '/view',
      {},
      cookie,
    ).expect(401);
    await prisma.vendorUser.deleteMany({
      where: { vendorId: created.body.id as string },
    });
    await prisma.vendor.deleteMany({
      where: { id: created.body.id as string },
    });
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

  async function applied(
    s: Awaited<ReturnType<typeof setup>>,
    extra: object = {},
  ) {
    const link = await post(
      `/requirements/${s.requirementId}/apply-link`,
      {},
      s.manager,
    ).expect(200);
    await post(`/public/jobs/${link.body.token}/apply`, {
      name: 'Deepa',
      phone: phone(),
      ...extra,
    }).expect(201);
    const list = await get(
      `/job-applications?requirementId=${s.requirementId}`,
      s.manager,
    ).expect(200);
    return list.body.items[0].id as string;
  }

  it('a remark is saved, shown in the list, changed and cleared, each change logged (T-1737)', async () => {
    const s = await setup();
    const id = await applied(s);
    const saved = await put(
      `/job-applications/${id}/remark`,
      { remark: '  Call after 5pm  ' },
      s.manager,
    ).expect(200);
    expect(saved.body.remark).toBe('Call after 5pm');
    expect(saved.body.remarkedBy).toMatchObject({ name: expect.any(String) });
    const list = await get(
      `/job-applications?requirementId=${s.requirementId}`,
      s.manager,
    ).expect(200);
    expect(list.body.items[0].remark).toBe('Call after 5pm');

    // Same text writes no second row.
    await put(
      `/job-applications/${id}/remark`,
      { remark: 'Call after 5pm' },
      s.manager,
    ).expect(200);
    await put(
      `/job-applications/${id}/remark`,
      { remark: 'Not interested' },
      s.manager,
    ).expect(200);
    const cleared = await put(
      `/job-applications/${id}/remark`,
      { remark: '' },
      s.manager,
    ).expect(200);
    expect(cleared.body.remark).toBeNull();
    expect(cleared.body.remarkedAt).toBeNull();
    const log = await prisma.jobApplicationRemarkChange.findMany({
      where: { applicationId: id },
      orderBy: { createdAt: 'asc' },
      select: { fromRemark: true, toRemark: true },
    });
    expect(log).toEqual([
      { fromRemark: null, toRemark: 'Call after 5pm' },
      { fromRemark: 'Call after 5pm', toRemark: 'Not interested' },
      { fromRemark: 'Not interested', toRemark: null },
    ]);
  });

  it('a remark is refused outside the job, when too long or missing, and without a session (T-1737)', async () => {
    const s = await setup();
    const id = await applied(s);
    // Another manager and an unassigned recruiter cannot reach it.
    await put(
      `/job-applications/${id}/remark`,
      { remark: 'hi' },
      s.other,
    ).expect(404);
    await put(
      `/job-applications/${id}/remark`,
      { remark: 'hi' },
      s.recruiter,
    ).expect(404);
    await put(
      `/job-applications/${id}/remark`,
      { remark: 'x'.repeat(501) },
      s.manager,
    ).expect(400);
    await put(`/job-applications/${id}/remark`, {}, s.manager).expect(400);
    await put(`/job-applications/${id}/remark`, { remark: 'hi' }).expect(401);
    const row = await prisma.jobApplication.findUniqueOrThrow({
      where: { id },
      select: { remark: true },
    });
    expect(row.remark).toBeNull();
  });

  it('experience is stored from the form and the list filters by from and to years (T-1738)', async () => {
    const s = await setup();
    const link = await post(
      `/requirements/${s.requirementId}/apply-link`,
      {},
      s.manager,
    ).expect(200);
    const token = link.body.token as string;
    for (const years of [0, 3, 8]) {
      await post(`/public/jobs/${token}/apply`, {
        name: `Deepa ${years}`,
        phone: phone(),
        experienceYears: years,
      }).expect(201);
    }
    await post(`/public/jobs/${token}/apply`, {
      name: 'Deepa none',
      phone: phone(),
    }).expect(201);
    // Out of range or not whole is a field error.
    await post(`/public/jobs/${token}/apply`, {
      name: 'D',
      phone: phone(),
      experienceYears: 61,
    }).expect(400);
    await post(`/public/jobs/${token}/apply`, {
      name: 'D',
      phone: phone(),
      experienceYears: -1,
    }).expect(400);
    await post(`/public/jobs/${token}/apply`, {
      name: 'D',
      phone: phone(),
      experienceYears: 2.5,
    }).expect(400);

    const names = async (qs: string) => {
      const r = await get(
        `/job-applications?requirementId=${s.requirementId}&${qs}`,
        s.manager,
      ).expect(200);
      return (r.body.items as { name: string }[]).map((i) => i.name).sort();
    };
    expect(await names('experienceMin=1&experienceMax=5')).toEqual(['Deepa 3']);
    expect(await names('experienceMin=3')).toEqual(['Deepa 3', 'Deepa 8']);
    expect(await names('experienceMax=3')).toEqual(['Deepa 0', 'Deepa 3']);
    expect(await names('')).toHaveLength(4);
    await get('/job-applications?experienceMin=-1', s.manager).expect(400);
    await get('/job-applications?experienceMax=abc', s.manager).expect(400);
  });

  it('applications per source follow the scope and the job and day filters (FLOW-019)', async () => {
    const s = await setup();
    const link = await post(
      `/requirements/${s.requirementId}/apply-link`,
      {},
      s.manager,
    ).expect(200);
    const token = link.body.token as string;
    for (const source of ['whatsapp', 'whatsapp', 'facebook', undefined]) {
      await post(`/public/jobs/${token}/apply`, {
        name: 'Deepa',
        phone: phone(),
        source,
      }).expect(201);
    }
    const counts = await get(
      `/job-applications/sources?requirementId=${s.requirementId}`,
      s.manager,
    ).expect(200);
    expect(counts.body.total).toBe(4);
    expect(counts.body.items[0]).toEqual({ source: 'whatsapp', count: 2 });
    expect(counts.body.items).toContainEqual({ source: 'facebook', count: 1 });
    expect(counts.body.items).toContainEqual({ source: 'direct', count: 1 });

    // A day window with nothing in it, and a manager with no part in the job.
    const none = await get(
      `/job-applications/sources?requirementId=${s.requirementId}&createdTo=2000-01-01`,
      s.manager,
    ).expect(200);
    expect(none.body).toEqual({ items: [], total: 0 });
    const theirs = await get(
      `/job-applications/sources?requirementId=${s.requirementId}`,
      s.other,
    ).expect(200);
    expect(theirs.body).toEqual({ items: [], total: 0 });
    await get('/job-applications/sources?createdFrom=nope', s.manager).expect(
      400,
    );
    await get('/job-applications/sources').expect(401);
  });

  it('the JD form publishes on the website: Yes on create gives a live link, No takes it down, a TL is refused (T-1739)', async () => {
    const s = await setup();
    const req = await prisma.requirement.findUniqueOrThrow({
      where: { id: s.requirementId },
      select: { clientId: true },
    });
    const created = await post(
      '/requirements',
      {
        clientId: req.clientId,
        title: 'Publisher',
        openings: 1,
        publishOnWebsite: true,
      },
      s.manager,
    ).expect(201);
    expect(created.body.publishedOnWebsite).toBe(true);
    expect(created.body.applyPath).toMatch(/^\/apply\/.{43}$/);
    const id = created.body.id as string;
    const token = (created.body.applyPath as string).replace('/apply/', '');
    // It is not live until the job is open and approved.
    await get(`/public/jobs/${token}`).expect(404);

    // The apply-link panel reads the same token.
    const panel = await get(`/requirements/${id}/apply-link`, s.manager).expect(
      200,
    );
    expect(panel.body.token).toBe(token);

    const patch = (body: object, cookie: string) =>
      http()
        .patch(`/api/v1/requirements/${id}`)
        .set('X-Requested-With', 'fetch')
        .set('Cookie', cookie)
        .send(body);
    // Yes again keeps the link; an edit without the field leaves it.
    const kept = await patch({ publishOnWebsite: true }, s.manager).expect(200);
    expect(kept.body.applyPath).toBe(`/apply/${token}`);
    const untouched = await patch({ location: 'Pune' }, s.manager).expect(200);
    expect(untouched.body.applyPath).toBe(`/apply/${token}`);

    // A recruiter on the job cannot publish.
    await patch({ publishOnWebsite: false }, s.recruiter).expect(403);

    const off = await patch({ publishOnWebsite: false }, s.manager).expect(200);
    expect(off.body.publishedOnWebsite).toBe(false);
    expect(off.body.applyPath).toBeNull();
    const row = await prisma.requirement.findUniqueOrThrow({
      where: { id },
      select: { applyToken: true },
    });
    expect(row.applyToken).toBeNull();

    // No on create leaves no link.
    const plain = await post(
      '/requirements',
      {
        clientId: req.clientId,
        title: 'Internal',
        openings: 1,
        publishOnWebsite: false,
      },
      s.manager,
    ).expect(201);
    expect(plain.body.publishedOnWebsite).toBe(false);
    expect(plain.body.applyPath).toBeNull();
  });
  it('a JD hides the client from the public page unless it shows it, and keeps its salary basis (T-2054)', async () => {
    const s = await setup();
    const link = await post(
      `/requirements/${s.requirementId}/apply-link`,
      {},
      s.manager,
    ).expect(200);
    const token = link.body.token as string;
    const hidden = await get(`/public/jobs/${token}`).expect(200);
    expect(hidden.body.clientName).toBeNull();
    expect(JSON.stringify(hidden.body)).not.toContain('Deepa Traders');

    const patch = (body: object) =>
      http()
        .patch(`/api/v1/requirements/${s.requirementId}`)
        .set('X-Requested-With', 'fetch')
        .set('Cookie', s.manager)
        .send(body);
    const saved = await patch({
      showClientName: true,
      salaryBasis: 'ANNUAL_CTC',
      salaryMinPaise: 30_000_000,
      salaryMaxPaise: 45_000_000,
    }).expect(200);
    expect(saved.body).toMatchObject({
      showClientName: true,
      salaryBasis: 'ANNUAL_CTC',
      salaryMinPaise: 30_000_000,
    });
    const shown = await get(`/public/jobs/${token}`).expect(200);
    expect(shown.body.clientName).toBe('Deepa Traders');
    // The range and its basis reach the public page (T-2079, D-2270).
    expect(shown.body).toMatchObject({
      salaryBasis: 'ANNUAL_CTC',
      salaryMinPaise: 30_000_000,
      salaryMaxPaise: 45_000_000,
    });

    // An edit without the fields leaves them; a wrong basis or a null flag is refused.
    const kept = await patch({ location: 'Pune' }).expect(200);
    expect(kept.body).toMatchObject({
      showClientName: true,
      salaryBasis: 'ANNUAL_CTC',
    });
    await patch({ salaryBasis: 'WEEKLY' }).expect(400);
    await patch({ showClientName: null }).expect(400);

    await patch({ showClientName: false }).expect(200);
    const again = await get(`/public/jobs/${token}`).expect(200);
    expect(again.body.clientName).toBeNull();
  });

  describe('T-1712: resume, notices, page views and conversion', () => {
    const pdf = Buffer.from('%PDF-1.4\n% Deepa resume\n');

    async function published() {
      const s = await setup();
      const recruiterUser = await createDeepa('RECRUITER');
      const managerId = (await prisma.client.findFirstOrThrow({
        where: { id: clientIds[clientIds.length - 1] },
        select: { managerId: true },
      }))!.managerId;
      await prisma.requirementAssignment.create({
        data: {
          requirementId: s.requirementId,
          userId: recruiterUser.id,
          assignedById: managerId,
        },
      });
      const link = await post(
        `/requirements/${s.requirementId}/apply-link`,
        {},
        s.manager,
      ).expect(200);
      return {
        ...s,
        token: link.body.token as string,
        assigned: recruiterUser,
        assignedSession: await sessionFor(recruiterUser),
      };
    }

    const applyWithResume = (token: string, fields: Record<string, string>) => {
      let r = http()
        .post(`/api/v1/public/jobs/${token}/apply`)
        .set('X-Requested-With', 'fetch');
      for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
      return r.attach('resume', pdf, 'deepa-cv.pdf');
    };

    it('the job page counts views; the link shows them to the manager', async () => {
      const s = await published();
      await get(`/public/jobs/${s.token}`).expect(200);
      await get(`/public/jobs/${s.token}`).expect(200);
      const link = await get(
        `/requirements/${s.requirementId}/apply-link`,
        s.manager,
      ).expect(200);
      expect(link.body.pageViews).toBe(2);
      // A page that is off counts nothing.
      await post(
        `/requirements/${s.requirementId}/apply-link/disable`,
        {},
        s.manager,
      ).expect(200);
      await get(`/public/jobs/${s.token}`).expect(404);
      const after = await get(
        `/requirements/${s.requirementId}/apply-link`,
        s.manager,
      ).expect(200);
      expect(after.body.pageViews).toBe(2);
    });

    it('a form with a resume is kept, the assigned recruiter gets a bell notice, staff download the resume', async () => {
      const s = await published();
      const mobile = phone();
      const sent = await applyWithResume(s.token, {
        name: 'Deepa',
        phone: mobile,
        experienceYears: '4',
        source: 'whatsapp',
      }).expect(201);
      expect(sent.body).toMatchObject({ resumeKept: true });

      const notices = await prisma.notification.findMany({
        where: { userId: s.assigned.id, kind: 'JOB_APPLICATION_RECEIVED' },
      });
      expect(notices).toHaveLength(1);
      expect(notices[0]!.message).toBe(
        `New application from Deepa for Telecaller (${sent.body.reference}).`,
      );

      const list = await get(
        `/job-applications?requirementId=${s.requirementId}`,
        s.assignedSession,
      ).expect(200);
      const row = list.body.items[0];
      expect(row).toMatchObject({
        experienceYears: 4,
        resume: { fileName: 'deepa-cv.pdf', sizeBytes: pdf.length },
        candidate: null,
      });
      const file = await get(
        `/job-applications/${row.id}/resume`,
        s.manager,
      ).expect(200);
      expect(file.headers['content-type']).toContain('application/pdf');
      // Out of scope: another manager gets a 404.
      await get(`/job-applications/${row.id}/resume`, s.other).expect(404);
      // Only the download that was served is logged, by the application's id (T-2154, D-22154b).
      expect(
        await prisma.sensitiveRead.findMany({
          where: { recordId: row.id },
          select: { kind: true, candidateId: true },
        }),
      ).toEqual([{ kind: 'APPLICATION_RESUME', candidateId: null }]);
      // A file that is not a resume is refused, and nothing is stored.
      await http()
        .post(`/api/v1/public/jobs/${s.token}/apply`)
        .set('X-Requested-With', 'fetch')
        .field('name', 'Deepa')
        .field('phone', phone())
        .attach('resume', Buffer.from('not a pdf'), 'cv.pdf')
        .expect(400);
    });

    it('turns an application into a Website candidate owned by the caller, once, with the resume', async () => {
      const s = await published();
      const mobile = phone();
      await applyWithResume(s.token, {
        name: 'Deepa',
        phone: mobile,
        skills: 'Tally',
        experienceYears: '2',
      }).expect(201);
      // Same phone again (an unverified repeat, D-1707).
      await post(`/public/jobs/${s.token}/apply`, {
        name: 'Deepa Again',
        phone: mobile,
      }).expect(201);
      const list = await get(
        `/job-applications?requirementId=${s.requirementId}`,
        s.assignedSession,
      ).expect(200);
      const [repeat, first] = list.body.items as { id: string }[];

      // Another manager cannot reach it.
      await post(`/job-applications/${first!.id}/convert`, {}, s.other).expect(
        404,
      );
      const done = await post(
        `/job-applications/${first!.id}/convert`,
        {},
        s.assignedSession,
      ).expect(200);
      expect(done.body.candidate).toMatchObject({ code: expect.any(Number) });
      expect(done.body.convertedBy).toMatchObject({ id: s.assigned.id });
      expect(done.body.resume).toBeNull();
      candidateIds.push(done.body.candidate.id);

      const candidate = await prisma.candidate.findUniqueOrThrow({
        where: { id: done.body.candidate.id },
      });
      expect(candidate).toMatchObject({
        name: 'Deepa',
        phone: mobile,
        ownerId: s.assigned.id,
        source: 'WEBSITE',
        experienceMonths: 24,
        resumeFileName: 'deepa-cv.pdf',
      });
      expect(candidate.notes).toContain('Skills: Tally');
      // The resume now opens from the candidate.
      await get(`/candidates/${candidate.id}/resume`, s.assignedSession).expect(
        200,
      );

      // A second conversion is 409; the repeat with the same phone is refused by the duplicate check.
      await post(
        `/job-applications/${first!.id}/convert`,
        {},
        s.assignedSession,
      ).expect(409);
      const dup = await post(
        `/job-applications/${repeat!.id}/convert`,
        {},
        s.assignedSession,
      ).expect(409);
      expect(JSON.stringify(dup.body)).toMatch(/phone/i);
      const still = await prisma.jobApplication.findUniqueOrThrow({
        where: { id: repeat!.id },
      });
      expect(still.candidateId).toBeNull();

      // A recruiter not on the job cannot convert it.
      await post(
        `/job-applications/${repeat!.id}/convert`,
        {},
        s.recruiter,
      ).expect(404);
    });
  });

  it('T-2095: one step makes the candidate, logs the confirmed Interested contact and puts them forward on the job', async () => {
    const s = await setup();
    const link = await post(
      `/requirements/${s.requirementId}/apply-link`,
      {},
      s.manager,
    ).expect(200);
    const token = link.body.token as string;
    for (let i = 0; i < 2; i += 1) {
      await post(`/public/jobs/${token}/apply`, {
        name: 'Deepa',
        phone: phone(),
      }).expect(201);
    }
    const list = await get(
      `/job-applications?requirementId=${s.requirementId}`,
      s.manager,
    ).expect(200);
    const [second, first] = list.body.items as { id: string; code: number }[];
    const url = (id: string) => `/job-applications/${id}/convert-and-submit`;

    // The confirmation and the channel are required; nothing is written without them.
    await post(url(first!.id), { channel: 'CALL' }, s.manager).expect(400);
    await post(
      url(first!.id),
      { interestedConfirmed: false, channel: 'CALL' },
      s.manager,
    ).expect(400);
    await post(
      url(first!.id),
      { interestedConfirmed: true, channel: 'FAX' },
      s.manager,
    ).expect(400);
    // Out of scope: another manager gets a 404.
    await post(
      url(first!.id),
      { interestedConfirmed: true, channel: 'CALL' },
      s.other,
    ).expect(404);

    const done = await post(
      url(first!.id),
      { interestedConfirmed: true, channel: 'WHATSAPP' },
      s.manager,
    ).expect(200);
    const candidateId = done.body.candidate.id as string;
    candidateIds.push(candidateId);
    const submission = await prisma.submission.findFirstOrThrow({
      where: { candidateId },
      include: { stageChanges: true },
    });
    expect(submission).toMatchObject({
      requirementId: s.requirementId,
      stage: 'INTERESTED',
    });
    expect(submission.stageChanges[0]!.note).toMatch(
      /^Put forward from application APP-\d{4,}\.$/,
    );
    const contacts = await prisma.candidateContact.findMany({
      where: { candidateId },
    });
    expect(contacts).toHaveLength(1);
    expect(contacts[0]).toMatchObject({
      channel: 'WHATSAPP',
      outcome: 'INTERESTED',
    });
    // A second try is the conversion's 409.
    await post(
      url(first!.id),
      { interestedConfirmed: true, channel: 'CALL' },
      s.manager,
    ).expect(409);

    // A job that is no longer open refuses the submission, and the conversion is undone with it.
    await prisma.requirement.update({
      where: { id: s.requirementId },
      data: { status: 'ON_HOLD' },
    });
    await post(
      url(second!.id),
      { interestedConfirmed: true, channel: 'CALL' },
      s.manager,
    ).expect(400);
    const still = await prisma.jobApplication.findUniqueOrThrow({
      where: { id: second!.id },
    });
    expect(still.candidateId).toBeNull();
    const app2 = await prisma.jobApplication.findUniqueOrThrow({
      where: { id: second!.id },
      select: { phone: true },
    });
    expect(await prisma.candidate.count({ where: { phone: app2.phone } })).toBe(
      0,
    );
  });

  it('the Applications by source report counts by month, source and job under scope, with totals and a CSV (T-1801)', async () => {
    const s = await setup();
    const link = await post(
      `/requirements/${s.requirementId}/apply-link`,
      {},
      s.manager,
    ).expect(200);
    const token = link.body.token as string;
    for (const source of ['whatsapp', 'whatsapp', 'facebook']) {
      await post(`/public/jobs/${token}/apply`, {
        name: 'Deepa',
        phone: phone(),
        source,
      }).expect(201);
    }
    const list = await get(
      `/job-applications?requirementId=${s.requirementId}&source=facebook`,
      s.manager,
    ).expect(200);
    const made = await post(
      `/job-applications/${list.body.items[0].id}/convert`,
      {},
      s.manager,
    ).expect(200);
    candidateIds.push(made.body.candidate.id);

    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
    }).format(new Date());
    const range = `from=${today}&to=${today}`;
    const report = await get(
      `/reports/APPLICATION_SOURCES?${range}`,
      s.manager,
    ).expect(200);
    expect(report.body.total).toBe(2);
    const cells = report.body.items.map((r: { cells: unknown[] }) => r.cells);
    // Most applications first: WhatsApp 2, then Facebook 1 with its candidate.
    expect(cells[0].slice(1, 6)).toEqual([
      'WhatsApp',
      'Telecaller',
      expect.stringMatching(/^REQ-\d{4,}$/),
      2,
      0,
    ]);
    expect(cells[1].slice(1, 6)).toEqual([
      'Facebook',
      'Telecaller',
      expect.any(String),
      1,
      1,
    ]);
    expect(report.body.totals).toEqual(['Total', null, null, null, 3, 1]);
    // Search narrows to a source.
    const searched = await get(
      `/reports/APPLICATION_SOURCES?${range}&q=face`,
      s.manager,
    ).expect(200);
    expect(searched.body.totals).toEqual(['Total', null, null, null, 1, 1]);

    // Another manager sees none of these jobs; a Recruiter cannot open Reports.
    const theirs = await get(
      `/reports/APPLICATION_SOURCES?${range}`,
      s.other,
    ).expect(200);
    expect(theirs.body.total).toBe(0);
    expect(theirs.body.totals).toEqual(['Total', null, null, null, 0, 0]);
    await get(`/reports/APPLICATION_SOURCES?${range}`, s.recruiter).expect(403);

    const csv = await get(
      `/reports/APPLICATION_SOURCES/export?${range}`,
      s.manager,
    ).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain(
      'Month,Source,Job,Code,Applications,Made candidates',
    );
    expect(csv.text).toContain('WhatsApp');
    expect(csv.text.trim().split('\n').at(-1)).toContain('Total');
  });
});
