import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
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
  const del = (cookie: string, path: string) =>
    request(app.getHttpServer())
      .delete(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch');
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
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const otherRecruiter = await createDeepa('RECRUITER', tl.id);
    return {
      boss,
      manager,
      otherManager,
      tl,
      recruiter,
      recruiterCookie: await sessionFor(recruiter),
      otherRecruiterCookie: await sessionFor(otherRecruiter),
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
    await prisma.clientInquiryRouteChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.clientInquiryRoute.deleteMany({
      where: { assigneeId: { in: userIds } },
    });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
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

  it('scope: the Owner sees all, a Manager only their own (404 for another), TL and Accounts only what they own', async () => {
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
      const prospects = await get(cookie, '/client-prospects');
      expect(prospects.status).toBe(200);
      expect(prospects.body.total).toBe(0);
      await get(cookie, `/client-prospects/${p.id}`).then((r) =>
        expect(r.status).toBe(404),
      );
      const inquiries = await get(cookie, '/client-inquiries');
      expect(inquiries.status).toBe(200);
      expect(inquiries.body.total).toBe(0);
      await get(cookie, '/client-inquiry-routes').then((r) =>
        expect(r.status).toBe(403),
      );
      await post(cookie, '/client-prospects', {
        company: 'Deepa Mills',
        source: 'MANUAL',
      }).then((r) => expect(r.status).toBe(403));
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

  it('with no rule an Owner logging an inquiry gets it; a rule needs an active employee', async () => {
    const { boss, tlCookie, bossCookie } = await org();
    const gone = await createDeepa('RECRUITER');
    await prisma.user.update({
      where: { id: gone.id },
      data: { archivedAt: new Date() },
    });
    const bad = await put(bossCookie, '/client-inquiry-routes/WEBSITE', {
      assigneeId: gone.id,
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

  // T-1693 (D-2250; FLOW-008, FLOW-010): proposal fields and routing by responsible client.
  it('a prospect holds its proposal fields; bad values are refused; convert copies the client type', async () => {
    const { managerCookie } = await org();
    const p = await addProspect(managerCookie, {
      clientType: 'PAYROLL_STAFFING',
      proposedPayoutBp: 850,
      replacementRemarks: '90 days free replacement',
      proposalDirection: 'SENT',
      followUpDate: '2026-12-05',
    });
    expect(p).toMatchObject({
      clientType: 'PAYROLL_STAFFING',
      proposedPayoutBp: 850,
      replacementRemarks: '90 days free replacement',
      proposalDirection: 'SENT',
      followUpDate: '2026-12-05',
    });
    const edited = await patch(managerCookie, `/client-prospects/${p.id}`, {
      followUpDate: null,
      proposalDirection: 'RECEIVED',
    });
    expect(edited.body).toMatchObject({
      followUpDate: null,
      proposalDirection: 'RECEIVED',
      proposedPayoutBp: 850,
    });
    for (const body of [
      { proposedPayoutBp: 10001 },
      { proposedPayoutBp: 12.5 },
      { followUpDate: '2026-02-31' },
      { proposalDirection: 'BOTH' },
      { clientType: 'OTHER' },
    ]) {
      await patch(managerCookie, `/client-prospects/${p.id}`, body).then((r) =>
        expect(r.status, JSON.stringify(body)).toBe(400),
      );
    }
    await post(managerCookie, `/client-prospects/${p.id}/stage`, {
      stage: 'WON',
    });
    const res = await post(managerCookie, `/client-prospects/${p.id}/convert`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const client = await prisma.client.findUniqueOrThrow({
      where: { id: res.body.clientId },
    });
    expect(client.serviceType).toBe('PAYROLL_STAFFING');
  });

  it("an inquiry about a client goes to that client's rule, a recruiter sees and works only theirs", async () => {
    const {
      manager,
      recruiter,
      managerCookie,
      otherManagerCookie,
      recruiterCookie,
      otherRecruiterCookie,
      bossCookie,
    } = await org();
    const made = await post(managerCookie, '/clients', {
      name: `Deepa Retail ${randomUUID().slice(0, 8)}`,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const clientId = made.body.id as string;

    // No client rule yet: it goes to the client's manager, not to the source rule.
    const toManager = await post(bossCookie, '/client-inquiries', {
      source: 'WEBSITE',
      name: 'Deepa',
      message: 'Two more openings.',
      clientId,
    });
    expect(toManager.status, JSON.stringify(toManager.body)).toBe(201);
    expect(toManager.body.assignee.id).toBe(manager.id);
    expect(toManager.body.client.id).toBe(clientId);

    // Only the client's own manager (or the Owner) sets its rule; another manager gets 404.
    await put(
      otherManagerCookie,
      `/client-inquiry-routes/clients/${clientId}`,
      {
        assigneeId: recruiter.id,
      },
    ).then((r) => expect(r.status).toBe(404));
    await put(recruiterCookie, `/client-inquiry-routes/clients/${clientId}`, {
      assigneeId: recruiter.id,
    }).then((r) => expect(r.status).toBe(403));
    const rule = await put(
      managerCookie,
      `/client-inquiry-routes/clients/${clientId}`,
      { assigneeId: recruiter.id },
    );
    expect(rule.status, JSON.stringify(rule.body)).toBe(200);
    const rules = await get(managerCookie, '/client-inquiry-routes/clients');
    expect(
      rules.body.items.find(
        (r: { client: { id: string } }) => r.client.id === clientId,
      ).assignee.id,
    ).toBe(recruiter.id);
    const theirRules = await get(
      otherManagerCookie,
      '/client-inquiry-routes/clients',
    );
    expect(
      theirRules.body.items.some(
        (r: { client: { id: string } }) => r.client.id === clientId,
      ),
    ).toBe(false);
    // The source rule list stays one row per source.
    const sources = await get(managerCookie, '/client-inquiry-routes');
    expect(sources.body.items).toHaveLength(4);

    // A manager cannot name a client that is not theirs.
    await post(otherManagerCookie, '/client-inquiries', {
      source: 'WEBSITE',
      name: 'Deepa',
      message: 'Hello',
      clientId,
    }).then((r) => expect(r.status).toBe(400));

    const res = await post(managerCookie, '/client-inquiries', {
      source: 'REFERRAL',
      name: 'Deepa',
      company: 'Deepa Retail',
      message: 'Need store staff.',
      clientId,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const inquiry = res.body as Inquiry;
    expect(inquiry.assignee.id).toBe(recruiter.id);

    // The routed recruiter sees the inquiry and its prospect and can work it; another recruiter cannot.
    const mine = await get(recruiterCookie, '/client-inquiries');
    expect(mine.status).toBe(200);
    expect(mine.body.items.map((i: Inquiry) => i.id)).toEqual([inquiry.id]);
    const prospects = await get(recruiterCookie, '/client-prospects');
    expect(prospects.body.items.map((i: Prospect) => i.id)).toEqual([
      inquiry.prospectId,
    ]);
    const moved = await post(
      recruiterCookie,
      `/client-prospects/${inquiry.prospectId}/stage`,
      { stage: 'CONTACTED' },
    );
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const theirs = await get(otherRecruiterCookie, '/client-inquiries');
    expect(theirs.body.total).toBe(0);
    await get(
      otherRecruiterCookie,
      `/client-prospects/${inquiry.prospectId}`,
    ).then((r) => expect(r.status).toBe(404));
    await post(recruiterCookie, '/client-inquiries', {
      source: 'MANUAL',
      name: 'Deepa',
      message: 'x',
    }).then((r) => expect(r.status).toBe(403));
    await post(
      recruiterCookie,
      `/client-prospects/${inquiry.prospectId}/archive`,
    ).then((r) => expect(r.status).toBe(403));

    // The recruiter's manager sees it too (their people's inquiries).
    const managers = await get(managerCookie, '/client-inquiries');
    expect(managers.body.items.map((i: Inquiry) => i.id)).toContain(inquiry.id);
  });
  it('T-2116: the person a rule or an inquiry is routed to is told; a client rule can be cleared', async () => {
    const {
      manager,
      recruiter,
      managerCookie,
      otherManagerCookie,
      recruiterCookie,
    } = await org();
    const name = `Deepa Foods ${randomUUID().slice(0, 8)}`;
    const made = await post(managerCookie, '/clients', { name });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const clientId = made.body.id as string;
    const notices = (userId: string) =>
      prisma.notification.findMany({
        where: { userId, kind: 'CLIENT_INQUIRY_ROUTED' },
        orderBy: { createdAt: 'asc' },
        select: { message: true },
      });

    await put(managerCookie, `/client-inquiry-routes/clients/${clientId}`, {
      assigneeId: recruiter.id,
    }).then((r) => expect(r.status).toBe(200));
    // Naming the same person again tells nobody twice.
    await put(managerCookie, `/client-inquiry-routes/clients/${clientId}`, {
      assigneeId: recruiter.id,
    }).then((r) => expect(r.status).toBe(200));
    await post(managerCookie, '/client-inquiries', {
      source: 'REFERRAL',
      name: 'Deepa',
      message: 'Need cooks.',
      clientId,
    }).then((r) => expect(r.status).toBe(201));
    expect((await notices(recruiter.id)).map((n) => n.message)).toEqual([
      `You now handle client inquiries about ${name}.`,
      `A client inquiry from Deepa about ${name} (source Referral) was routed to you. Its prospect is yours.`,
    ]);

    // Clearing: another manager gets 404, a recruiter 403; the client's manager clears it.
    await del(
      otherManagerCookie,
      `/client-inquiry-routes/clients/${clientId}`,
    ).expect(404);
    await del(
      recruiterCookie,
      `/client-inquiry-routes/clients/${clientId}`,
    ).expect(403);
    const cleared = await del(
      managerCookie,
      `/client-inquiry-routes/clients/${clientId}`,
    ).expect(200);
    expect(
      cleared.body.items.some(
        (r: { client: { id: string } }) => r.client.id === clientId,
      ),
    ).toBe(false);
    // Clearing again is harmless.
    await del(
      managerCookie,
      `/client-inquiry-routes/clients/${clientId}`,
    ).expect(200);

    // Now it goes to the client's manager, who logged it, so no notice for them.
    const back = await post(managerCookie, '/client-inquiries', {
      source: 'REFERRAL',
      name: 'Deepa',
      message: 'Need waiters.',
      clientId,
    });
    expect(back.body.assignee.id).toBe(manager.id);
    expect(await notices(manager.id)).toEqual([]);
  });
  it('T-2133: setting, changing and clearing a routing rule each write an audit row the Audit Center lists', async () => {
    const { boss, manager, recruiter, bossCookie, managerCookie } = await org();
    const name = `Deepa Foods ${randomUUID().slice(0, 8)}`;
    const made = await post(managerCookie, '/clients', { name });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const clientId = made.body.id as string;
    const before = await prisma.clientInquiryRoute.findUnique({
      where: {
        agencyId_source: { agencyId: BOOTSTRAP_AGENCY_ID, source: 'OTHER' },
      },
      select: { assigneeId: true },
    });

    await put(bossCookie, '/client-inquiry-routes/OTHER', {
      assigneeId: recruiter.id,
    }).expect(200);
    await put(bossCookie, '/client-inquiry-routes/OTHER', {
      assigneeId: manager.id,
    }).expect(200);
    await put(managerCookie, `/client-inquiry-routes/clients/${clientId}`, {
      assigneeId: recruiter.id,
    }).expect(200);
    // The same person again changes nothing and logs nothing.
    await put(managerCookie, `/client-inquiry-routes/clients/${clientId}`, {
      assigneeId: recruiter.id,
    }).expect(200);
    await del(
      managerCookie,
      `/client-inquiry-routes/clients/${clientId}`,
    ).expect(200);
    // A clear with no rule logs nothing.
    await del(
      managerCookie,
      `/client-inquiry-routes/clients/${clientId}`,
    ).expect(200);

    const rows = await prisma.clientInquiryRouteChange.findMany({
      where: { changedById: { in: [boss.id, manager.id] } },
      orderBy: { createdAt: 'asc' },
      select: {
        source: true,
        clientId: true,
        fromAssigneeId: true,
        toAssigneeId: true,
        changedById: true,
      },
    });
    expect(rows).toEqual([
      {
        source: 'OTHER',
        clientId: null,
        fromAssigneeId: before?.assigneeId ?? null,
        toAssigneeId: recruiter.id,
        changedById: boss.id,
      },
      {
        source: 'OTHER',
        clientId: null,
        fromAssigneeId: recruiter.id,
        toAssigneeId: manager.id,
        changedById: boss.id,
      },
      {
        source: null,
        clientId,
        fromAssigneeId: null,
        toAssigneeId: recruiter.id,
        changedById: manager.id,
      },
      {
        source: null,
        clientId,
        fromAssigneeId: recruiter.id,
        toAssigneeId: null,
        changedById: manager.id,
      },
    ]);

    const audit = await get(
      bossCookie,
      `/audit-events?actorId=${manager.id}&area=CLIENTS`,
    );
    expect(audit.status, JSON.stringify(audit.body)).toBe(200);
    const routing = (
      audit.body.items as {
        action: string;
        subject: string | null;
        detail: string | null;
      }[]
    ).filter((i) => i.action.startsWith('Inquiry routing rule'));
    expect(routing).toEqual([
      expect.objectContaining({
        action: 'Inquiry routing rule cleared',
        subject: name,
        detail: 'Deepa → none',
      }),
      expect.objectContaining({
        action: 'Inquiry routing rule set',
        subject: name,
        detail: 'none → Deepa',
      }),
    ]);
    const bossAudit = await get(
      bossCookie,
      `/audit-events?actorId=${boss.id}&area=CLIENTS`,
    );
    expect(
      (bossAudit.body.items as { action: string; subject: string | null }[])
        .filter((i) => i.action.startsWith('Inquiry routing rule'))
        .map((i) => [i.action, i.subject]),
    ).toEqual([
      ['Inquiry routing rule changed', 'Source: Other'],
      [
        before ? 'Inquiry routing rule changed' : 'Inquiry routing rule set',
        'Source: Other',
      ],
    ]);
  });
});
