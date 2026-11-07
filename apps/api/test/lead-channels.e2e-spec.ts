import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { indiaDay, toDbDate } from './../src/common/date-only.js';
import type { LeadChannelsResponse } from './../src/leads/dto/lead-channels.response.js';
import type { ReportResponse } from './../src/reports/dto/report.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

/** A random Indian mobile number in its stored form (10 digits). */
function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-771 (D-102): per-channel performance over `Lead.source`, counted with the Reports code, so the
// channel counts match the Reports page for the same window and caller.
describe('Lead channels (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const today = indiaDay(new Date());

  const get = (cookie: string, path: string) =>
    request(app.getHttpServer()).get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    request(app.getHttpServer())
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function addLead(cookie: string, source: string) {
    const res = await post(cookie, '/leads', {
      name: `Deepa ${run}`,
      phone: randomPhone(),
      source,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string };
  }

  const channelsOf = async (cookie: string, query = '') =>
    (await get(cookie, `/leads/channels${query}`).expect(200))
      .body as LeadChannelsResponse;
  const rowOf = (body: LeadChannelsResponse, source: string) =>
    body.items.find((i) => i.source === source)!;

  type Fixture = Awaited<ReturnType<typeof fixture>>;
  let fx: Fixture;

  async function fixture() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} Textiles`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    const otherClient = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} Traders`,
        managerId: otherManager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    const job = (clientId: string, createdById: string) =>
      prisma.requirement.create({
        data: { clientId, title: `Telecaller ${run}`, createdById },
        select: { id: true },
      });
    return {
      boss,
      manager,
      tl,
      client,
      requirement: await job(client.id, manager.id),
      otherRequirement: await job(otherClient.id, otherManager.id),
      bossCookie: await sessionFor(boss),
      managerCookie: await sessionFor(manager),
      otherManagerCookie: await sessionFor(otherManager),
      tlCookie: await sessionFor(tl),
      recCookie: await sessionFor(rec),
      accountsCookie: await sessionFor(accounts),
    };
  }

  /**
   * The manager's leads: two Naukri (both assigned, one of them Joined today), one LinkedIn
   * (assigned), one Referral left open, and the TL's Walk-in lead, converted only. A Naukri lead from
   * 90 days ago, and the other manager's Instagram lead assigned to the other manager's job.
   * A candidate with no lead is also put forward for the manager's job.
   */
  async function seed() {
    const { manager, requirement, otherRequirement, tl } = fx;
    const assign = (cookie: string, leadId: string, requirementId: string) =>
      post(cookie, `/leads/${leadId}/assign`, { requirementId }).expect(200);

    const joined = await addLead(fx.managerCookie, 'NAUKRI');
    const joinedSubmission = (
      await assign(fx.managerCookie, joined.id, requirement.id)
    ).body.submission.id as string;
    await assign(
      fx.managerCookie,
      (await addLead(fx.managerCookie, 'NAUKRI')).id,
      requirement.id,
    );
    await assign(
      fx.managerCookie,
      (await addLead(fx.managerCookie, 'LINKEDIN')).id,
      requirement.id,
    );
    await addLead(fx.managerCookie, 'REFERRAL');
    const walkIn = await addLead(fx.tlCookie, 'WALK_IN');
    await post(fx.tlCookie, `/leads/${walkIn.id}/convert`).expect(200);
    const old = await addLead(fx.managerCookie, 'NAUKRI');
    await prisma.lead.update({
      where: { id: old.id },
      data: { createdAt: new Date(Date.now() - 90 * 86_400_000) },
    });
    const foreign = await addLead(fx.otherManagerCookie, 'INSTAGRAM');
    await assign(fx.otherManagerCookie, foreign.id, otherRequirement.id);

    // The first Naukri candidate joined today.
    await prisma.joining.create({
      data: {
        submissionId: joinedSubmission,
        joiningDate: toDbDate(today),
        createdById: manager.id,
      },
    });
    await prisma.submission.update({
      where: { id: joinedSubmission },
      data: { stage: 'JOINED' },
    });

    // Not from a lead: in the Reports counts, in no channel.
    const direct = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} direct`,
        phone: randomPhone(),
        ownerId: tl.id,
      },
      select: { id: true },
    });
    await prisma.submission.create({
      data: {
        candidateId: direct.id,
        requirementId: requirement.id,
        ownerId: tl.id,
      },
    });
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    fx = await fixture();
    await seed();
  });

  afterAll(async () => {
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.joining.deleteMany({ where: { submission: mine } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.lead.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.client.deleteMany({
      where: { createdById: { in: userIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('Manager: counts per channel over this month, every source listed, scope applied', async () => {
    const body = await channelsOf(fx.managerCookie);
    expect(body.from <= today && today <= body.to).toBe(true);
    expect(body.items).toHaveLength(13);
    expect(rowOf(body, 'NAUKRI')).toEqual({
      source: 'NAUKRI',
      leads: 2,
      candidates: 2,
      submissions: 2,
      joinings: 1,
      successPercent: 50,
    });
    expect(rowOf(body, 'LINKEDIN')).toMatchObject({
      leads: 1,
      candidates: 1,
      submissions: 1,
      joinings: 0,
      successPercent: 0,
    });
    expect(rowOf(body, 'REFERRAL')).toMatchObject({
      leads: 1,
      candidates: 0,
      submissions: 0,
      successPercent: null,
    });
    // The TL's lead is in the Manager's reporting line; the other manager's is not.
    expect(rowOf(body, 'WALK_IN')).toMatchObject({
      leads: 1,
      candidates: 1,
      submissions: 0,
    });
    expect(rowOf(body, 'INSTAGRAM')).toMatchObject({
      leads: 0,
      candidates: 0,
      submissions: 0,
    });
    expect(body.totals).toEqual({
      leads: 5,
      candidates: 4,
      submissions: 3,
      joinings: 1,
      successPercent: 33.3,
    });
  });

  it('matches the Reports page for the same window: the lead-sourced part of the client row', async () => {
    const channels = await channelsOf(fx.managerCookie);
    const res = await get(
      fx.managerCookie,
      `/reports/CLIENT?q=${run}&from=${channels.from}&to=${channels.to}`,
    ).expect(200);
    const report = res.body as ReportResponse;
    const col = (key: string) => report.columns.findIndex((c) => c.key === key);
    expect(report.items).toHaveLength(1);
    const cells = report.items[0].cells;
    // The client has one more submission, the candidate that came from no lead.
    expect(cells[col('submissions')]).toBe(channels.totals.submissions + 1);
    expect(cells[col('joinings')]).toBe(channels.totals.joinings);
  });

  it('a window that reaches back adds the old lead; a window in the past counts nothing', async () => {
    const wide = await channelsOf(
      fx.managerCookie,
      `?from=${indiaDay(new Date(Date.now() - 120 * 86_400_000))}`,
    );
    expect(rowOf(wide, 'NAUKRI').leads).toBe(3);
    const past = await channelsOf(
      fx.managerCookie,
      '?from=2001-01-01&to=2001-01-31',
    );
    expect(past.totals).toEqual({
      leads: 0,
      candidates: 0,
      submissions: 0,
      joinings: 0,
      successPercent: null,
    });
  });

  it('TL: only their own team’s leads', async () => {
    const body = await channelsOf(fx.tlCookie);
    expect(rowOf(body, 'WALK_IN')).toMatchObject({ leads: 1, candidates: 1 });
    expect(body.totals).toMatchObject({ leads: 1, candidates: 1 });
  });

  it('Owner: sees every lead below, so at least the fixture’s own', async () => {
    const body = await channelsOf(fx.bossCookie);
    expect(rowOf(body, 'NAUKRI').leads).toBeGreaterThanOrEqual(2);
    expect(rowOf(body, 'INSTAGRAM').leads).toBeGreaterThanOrEqual(1);
    expect(body.totals.leads).toBeGreaterThanOrEqual(6);
  });

  it('Recruiter and Accounts get 403; a bad window is 400', async () => {
    await get(fx.recCookie, '/leads/channels').expect(403);
    await get(fx.accountsCookie, '/leads/channels').expect(403);
    await get(
      fx.managerCookie,
      '/leads/channels?from=2026-10-10&to=2026-10-01',
    ).expect(400);
    await get(fx.managerCookie, '/leads/channels?from=2026-02-31').expect(400);
  });
});
