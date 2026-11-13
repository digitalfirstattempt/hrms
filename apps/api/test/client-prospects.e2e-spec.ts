import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

type Prospect = {
  id: string;
  company: string;
  stage: string;
  lostReason: string | null;
  owner: { id: string };
  inquiryId: string | null;
  clientId: string | null;
  convertedAt: string | null;
  phone: string | null;
};

type Inquiry = {
  id: string;
  assignee: { id: string };
  prospectId: string | null;
};

// T-1641 (D-1641; FLOW-008 to FLOW-010): client prospects, inquiries and routing.
describe('Client prospects and inquiries (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const put = (cookie: string, path: string, body: object) =>
    http()
      .put(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const patch = (cookie: string, path: string, body: object) =>
    http()
      .patch(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    return {
      boss,
      manager,
      otherManager,
      bossCookie: await sessionFor(boss),
      managerCookie: await sessionFor(manager),
      otherManagerCookie: await sessionFor(otherManager),
      tlCookie: await sessionFor(tl),
      accountsCookie: await sessionFor(accounts),
    };
  }

  async function addProspect(cookie: string, body: object = {}) {
    const res = await post(cookie, '/client-prospects', {
      company: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
      source: 'MANUAL',
      industry: 'BFSI',
      location: 'Pune',
      ...body,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Prospect;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    await prisma.clientProspectChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.clientProspect.deleteMany({
      where: { ownerId: { in: userIds } },
    });
    await prisma.clientInquiry.deleteMany({
      where: { assigneeId: { in: userIds } },
    });
    await prisma.clientInquiryRoute.deleteMany({
      where: { assigneeId: { in: userIds } },
    });
    await prisma.clientChange.deleteMany({ where: { client: owned } });
    await prisma.clientCommercialSnapshot.deleteMany({
      where: { client: owned },
    });
    await prisma.client.deleteMany({ where: owned });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('a Manager adds a prospect at New and moves it through the stages, each move logged', async () => {
    const { manager, managerCookie } = await org();
    const phone = randomPhone();
    const created = await addProspect(managerCookie, {
      phone: `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`,
    });
    expect(created).toMatchObject({
      stage: 'NEW',
      owner: { id: manager.id },
      phone,
      clientId: null,
    });
    for (const stage of ['CONTACTED', 'PROPOSAL', 'NEGOTIATION']) {
      const res = await post(
        managerCookie,
        `/client-prospects/${created.id}/stage`,
        { stage },
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.stage).toBe(stage);
    }
    const changes = await prisma.clientProspectChange.findMany({
      where: { prospectId: created.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(changes.map((c) => c.toStage).sort()).toEqual([
      'CONTACTED',
      'NEGOTIATION',
      'NEW',
      'PROPOSAL',
    ]);
    expect(changes.every((c) => c.changedById === manager.id)).toBe(true);
  });

  it('Lost needs a reason, the same stage is refused', async () => {
    const { managerCookie } = await org();
    const p = await addProspect(managerCookie);
    await post(managerCookie, `/client-prospects/${p.id}/stage`, {
      stage: 'LOST',
    }).then((r) => expect(r.status).toBe(400));
    await post(managerCookie, `/client-prospects/${p.id}/stage`, {
      stage: 'NEW',
    }).then((r) => expect(r.status).toBe(400));
    const lost = await post(managerCookie, `/client-prospects/${p.id}/stage`, {
      stage: 'LOST',
      lostReason: 'Went with another agency',
    });
    expect(lost.status).toBe(200);
    expect(lost.body.lostReason).toBe('Went with another agency');
    const back = await post(managerCookie, `/client-prospects/${p.id}/stage`, {
      stage: 'CONTACTED',
    });
    expect(back.body.lostReason).toBeNull();
  });

  it('a Won prospect becomes a client once; before Won it is refused', async () => {
    const { manager, managerCookie } = await org();
    const p = await addProspect(managerCookie);
    await post(managerCookie, `/client-prospects/${p.id}/convert`).then((r) =>
      expect(r.status).toBe(400),
    );
    await post(managerCookie, `/client-prospects/${p.id}/stage`, {
      stage: 'WON',
    }).then((r) => expect(r.status).toBe(200));
    const res = await post(managerCookie, `/client-prospects/${p.id}/convert`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.clientId).toBeTruthy();
    expect(res.body.convertedAt).toBeTruthy();
    const client = await prisma.client.findUniqueOrThrow({
      where: { id: res.body.clientId },
    });
    expect(client).toMatchObject({
      name: p.company,
      managerId: manager.id,
      industry: 'BFSI',
      city: 'Pune',
    });
    await post(managerCookie, `/client-prospects/${p.id}/convert`).then((r) =>
      expect(r.status).toBe(409),
    );
    await post(managerCookie, `/client-prospects/${p.id}/stage`, {
      stage: 'LOST',
      lostReason: 'x',
    }).then((r) => expect(r.status).toBe(409));
  });

  it('the Owner converts a Manager prospect into a client that Manager runs', async () => {
    const { manager, managerCookie, bossCookie } = await org();
    const p = await addProspect(managerCookie);
    await post(managerCookie, `/client-prospects/${p.id}/stage`, {
      stage: 'WON',
    });
    const res = await post(bossCookie, `/client-prospects/${p.id}/convert`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const client = await prisma.client.findUniqueOrThrow({
      where: { id: res.body.clientId },
    });
    expect(client.managerId).toBe(manager.id);
  });

  it('scope: the Owner sees all, a Manager only their own (404 for another), TL and Accounts are 403', async () => {
    const {
      managerCookie,
      otherManagerCookie,
      bossCookie,
      tlCookie,
      accountsCookie,
    } = await org();
    const p = await addProspect(managerCookie);
    await get(otherManagerCookie, `/client-prospects/${p.id}`).then((r) =>
      expect(r.status).toBe(404),
    );
    await post(otherManagerCookie, `/client-prospects/${p.id}/stage`, {
      stage: 'CONTACTED',
    }).then((r) => expect(r.status).toBe(404));
    await get(bossCookie, `/client-prospects/${p.id}`).then((r) =>
      expect(r.status).toBe(200),
    );
    const mine = await get(managerCookie, '/client-prospects?q=Deepa');
    expect(mine.body.items.map((i: Prospect) => i.id)).toContain(p.id);
    const theirs = await get(
      otherManagerCookie,
      `/client-prospects?q=${encodeURIComponent(p.company)}`,
    );
    expect(theirs.body.total).toBe(0);
    for (const cookie of [tlCookie, accountsCookie]) {
      await get(cookie, '/client-prospects').then((r) =>
        expect(r.status).toBe(403),
      );
      await get(cookie, '/client-inquiries').then((r) =>
        expect(r.status).toBe(403),
      );
      await get(cookie, '/client-inquiry-routes').then((r) =>
        expect(r.status).toBe(403),
      );
    }
  });

  it('archive hides the prospect and edits are refused afterwards', async () => {
    const { managerCookie } = await org();
    const p = await addProspect(managerCookie);
    const edited = await patch(managerCookie, `/client-prospects/${p.id}`, {
      location: 'Mumbai',
      industry: null,
    });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ location: 'Mumbai', industry: null });
    await post(managerCookie, `/client-prospects/${p.id}/archive`).then((r) =>
      expect(r.status).toBe(200),
    );
    await post(managerCookie, `/client-prospects/${p.id}/archive`).then((r) =>
      expect(r.status).toBe(404),
    );
    await patch(managerCookie, `/client-prospects/${p.id}`, {
      location: 'Delhi',
    }).then((r) => expect(r.status).toBe(404));
    const list = await get(
      managerCookie,
      `/client-prospects?q=${encodeURIComponent(p.company)}`,
    );
    expect(list.body.total).toBe(0);
  });

  it('an inquiry is routed by its source rule to that person and opens a prospect they own', async () => {
    const {
      manager,
      otherManager,
      bossCookie,
      otherManagerCookie,
      managerCookie,
    } = await org();
    const rule = await put(bossCookie, '/client-inquiry-routes/REFERRAL', {
      assigneeId: manager.id,
    });
    expect(rule.status, JSON.stringify(rule.body)).toBe(200);
    expect(
      rule.body.items.find((r: { source: string }) => r.source === 'REFERRAL')
        .assignee.id,
    ).toBe(manager.id);

    const res = await post(otherManagerCookie, '/client-inquiries', {
      source: 'REFERRAL',
      name: 'Deepa',
      company: 'Deepa Foods',
      phone: randomPhone(),
      message: 'We need 20 sales hires.',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const inquiry = res.body as Inquiry;
    expect(inquiry.assignee.id).toBe(manager.id);
    expect(inquiry.prospectId).toBeTruthy();

    const prospect = await get(
      managerCookie,
      `/client-prospects/${inquiry.prospectId}`,
    );
    expect(prospect.status).toBe(200);
    expect(prospect.body).toMatchObject({
      stage: 'NEW',
      owner: { id: manager.id },
      inquiryId: inquiry.id,
      company: 'Deepa Foods',
    });

    // The routed person sees it, the Manager who logged it does not (not theirs), the Owner does.
    const mine = await get(managerCookie, '/client-inquiries');
    expect(mine.body.items.map((i: Inquiry) => i.id)).toContain(inquiry.id);
    const theirs = await get(otherManagerCookie, '/client-inquiries');
    expect(theirs.body.items.map((i: Inquiry) => i.id)).not.toContain(
      inquiry.id,
    );
    const all = await get(bossCookie, '/client-inquiries?source=REFERRAL');
    expect(all.body.items.map((i: Inquiry) => i.id)).toContain(inquiry.id);
    expect(otherManager.id).not.toBe(manager.id);
  });

  it('with no rule an Owner logging an inquiry gets it; a rule needs an active manager or Owner', async () => {
    const { boss, tlCookie, bossCookie } = await org();
    const tl = await prisma.user.findFirstOrThrow({
      where: { role: 'TL', reportsTo: { reportsToId: boss.id } },
    });
    const bad = await put(bossCookie, '/client-inquiry-routes/WEBSITE', {
      assigneeId: tl.id,
    });
    expect(bad.status).toBe(400);
    const res = await post(bossCookie, '/client-inquiries', {
      source: 'OTHER',
      name: 'Deepa',
      message: 'Call me.',
    });
    expect(res.status).toBe(201);
    expect(res.body.assignee.id).toBe(boss.id);
    await post(bossCookie, '/client-inquiries', {
      source: 'OTHER',
      name: 'Deepa',
    }).then((r) => expect(r.status).toBe(400));
    expect(tlCookie).toBeTruthy();
  });
});
