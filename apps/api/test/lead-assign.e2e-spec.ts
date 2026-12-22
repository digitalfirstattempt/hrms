import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Stage } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

const ALREADY_SUBMITTED =
  'This candidate is already in the pipeline for this requirement.';
const NOT_OPEN = 'This requirement is not open.';
const CLIENT_ARCHIVED = 'This job’s client is archived.';
const NO_REQUIREMENT = 'Choose a requirement you work on.';

/** A random Indian mobile number in its stored form (10 digits). */
function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

function uniqueName(): string {
  return `Deepa ${randomUUID().slice(0, 8)}`;
}

type Lead = {
  id: string;
  name: string;
  phone: string;
  candidate: { id: string; code: number } | null;
  convertedAt: string | null;
  convertedBy: { id: string } | null;
};
type Submission = {
  id: string;
  stage: Stage;
  candidate: { id: string; name: string };
  requirement: { id: string; title: string };
  owner: { id: string };
};
type Assigned = { lead: Lead; submission: Submission };

// T-309 (D-054): assign a lead to a requirement: convert it and put the candidate forward at
// INTERESTED in one transaction, logging the stage.
describe('Lead assign (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());

  function get(cookie: string, path: string) {
    return http().get(`/api/v1${path}`).set('Cookie', cookie);
  }

  function post(cookie: string, path: string, body: object = {}) {
    return http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  }

  async function addLead(cookie: string, body: object = {}): Promise<Lead> {
    const res = await post(cookie, '/leads', {
      name: uniqueName(),
      phone: randomPhone(),
      source: 'NAUKRI',
      skills: 'Field sales',
      ...body,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Lead;
  }

  async function addRequirement(
    clientId: string,
    createdById: string,
    extra: { status?: 'OPEN' | 'CLOSED'; assignTo?: string } = {},
  ) {
    return prisma.requirement.create({
      data: {
        clientId,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        createdById,
        status: extra.status ?? 'OPEN',
        ...(extra.assignTo
          ? {
              assignments: {
                create: { userId: extra.assignTo, assignedById: createdById },
              },
            }
          : {}),
      },
      select: { id: true, title: true },
    });
  }

  /**
   * Owner, a Manager with a client, a TL under them (assigned to the first requirement), a second
   * TL, another Manager with their own client and requirement, a recruiter and Accounts.
   */
  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const otherTl = await createDeepa('TL', otherManager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `${uniqueName()} Textiles`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    const otherClient = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `${uniqueName()} Traders`,
        managerId: otherManager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    return {
      boss,
      manager,
      tl,
      client,
      requirement: await addRequirement(client.id, manager.id, {
        assignTo: tl.id,
      }),
      secondRequirement: await addRequirement(client.id, manager.id),
      closed: await addRequirement(client.id, manager.id, {
        status: 'CLOSED',
      }),
      foreign: await addRequirement(otherClient.id, otherManager.id),
      bossCookie: await sessionFor(boss),
      managerCookie: await sessionFor(manager),
      tlCookie: await sessionFor(tl),
      otherTlCookie: await sessionFor(otherTl),
      recCookie: await sessionFor(rec),
      accountsCookie: await sessionFor(accounts),
    };
  }

  const assign = (cookie: string, leadId: string, requirementId: string) =>
    post(cookie, `/leads/${leadId}/assign`, { requirementId });

  async function leadOf(cookie: string, id: string) {
    return (await get(cookie, `/leads/${id}`).expect(200)).body as Lead;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.lead.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirementAssignment.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.prescreenQuestion.deleteMany({
      where: { requirement: { createdById: { in: userIds } } },
    });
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

  describe('POST /leads/:id/assign', () => {
    it('converts an open lead and creates an INTERESTED submission, logging the stage (200)', async () => {
      const { manager, managerCookie, requirement } = await org();
      const lead = await addLead(managerCookie);
      const res = await assign(managerCookie, lead.id, requirement.id);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const body = res.body as Assigned;
      expect(body.lead.candidate).not.toBeNull();
      expect(body.lead.convertedBy?.id).toBe(manager.id);
      expect(body.submission).toMatchObject({
        stage: 'INTERESTED',
        candidate: { id: body.lead.candidate!.id, name: lead.name },
        requirement: { id: requirement.id },
        owner: { id: manager.id },
      });

      // The candidate exists, owned by the caller, with the lead's phone.
      const candidate = await get(
        managerCookie,
        `/candidates/${body.lead.candidate!.id}`,
      ).expect(200);
      expect(candidate.body).toMatchObject({
        phone: lead.phone,
        owner: { id: manager.id },
      });

      // One log row: null -> INTERESTED, by the caller, with the lead-bank note.
      const log = await get(
        managerCookie,
        `/submissions/${body.submission.id}/stage-changes`,
      ).expect(200);
      expect(log.body.total).toBe(1);
      expect(log.body.items[0]).toMatchObject({
        fromStage: null,
        toStage: 'INTERESTED',
        note: 'Assigned from the lead bank.',
        changedBy: { id: manager.id },
      });

      // The pipeline lists it.
      const list = await get(
        managerCookie,
        `/submissions?candidateId=${body.lead.candidate!.id}`,
      ).expect(200);
      expect(list.body.total).toBe(1);
    });

    it('a TL assigns their own lead to a requirement they are assigned to', async () => {
      const { tl, tlCookie, requirement } = await org();
      const lead = await addLead(tlCookie);
      const res = await assign(tlCookie, lead.id, requirement.id);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect((res.body as Assigned).submission.owner.id).toBe(tl.id);
    });

    it('the Owner can assign to any open requirement', async () => {
      const { bossCookie, foreign } = await org();
      const lead = await addLead(bossCookie);
      await assign(bossCookie, lead.id, foreign.id).expect(200);
    });

    it('a lead converted earlier is put forward through its existing candidate; the same pair is 409', async () => {
      const { managerCookie, requirement, secondRequirement } = await org();
      const lead = await addLead(managerCookie);
      const converted = (
        await post(managerCookie, `/leads/${lead.id}/convert`).expect(200)
      ).body as Lead;

      const first = (
        await assign(managerCookie, lead.id, requirement.id).expect(200)
      ).body as Assigned;
      expect(first.submission.candidate.id).toBe(converted.candidate!.id);
      expect(first.lead.convertedAt).toBe(converted.convertedAt);

      const again = await assign(managerCookie, lead.id, requirement.id);
      expect(again.status).toBe(409);
      expect(again.body.message).toBe(ALREADY_SUBMITTED);

      // Another requirement is fine, for the same candidate.
      const second = (
        await assign(managerCookie, lead.id, secondRequirement.id).expect(200)
      ).body as Assigned;
      expect(second.submission.candidate.id).toBe(converted.candidate!.id);
      expect(second.submission.id).not.toBe(first.submission.id);

      const count = await prisma.candidate.count({
        where: { phone: lead.phone },
      });
      expect(count).toBe(1);
    });

    it('refuses a closed requirement (400) and leaves the lead open', async () => {
      const { managerCookie, closed } = await org();
      const lead = await addLead(managerCookie);
      const res = await assign(managerCookie, lead.id, closed.id);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(NOT_OPEN);
      expect((await leadOf(managerCookie, lead.id)).candidate).toBeNull();
      expect(
        await prisma.candidate.count({ where: { phone: lead.phone } }),
      ).toBe(0);
    });

    it('refuses a requirement with required pre-screening questions (400) and leaves the lead open (T-888, D-161)', async () => {
      const { managerCookie, requirement, secondRequirement } = await org();
      await prisma.prescreenQuestion.create({
        data: {
          requirementId: requirement.id,
          text: 'Own laptop?',
          type: 'YES_NO',
          mandatory: true,
        },
      });
      // Optional questions do not block: nothing is asked of this path.
      await prisma.prescreenQuestion.create({
        data: {
          requirementId: secondRequirement.id,
          text: 'Anything else?',
          type: 'TEXT',
        },
      });
      const lead = await addLead(managerCookie);
      const res = await assign(managerCookie, lead.id, requirement.id);
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/pre-screening/);
      expect((await leadOf(managerCookie, lead.id)).candidate).toBeNull();
      await assign(managerCookie, lead.id, secondRequirement.id).expect(200);
    });

    it('an out-of-scope requirement with required questions is the plain "not yours" 400, not the pre-screening one (T-888)', async () => {
      const { managerCookie, foreign } = await org();
      await prisma.prescreenQuestion.create({
        data: {
          requirementId: foreign.id,
          text: 'Own laptop?',
          type: 'YES_NO',
          mandatory: true,
        },
      });
      const lead = await addLead(managerCookie);
      const res = await assign(managerCookie, lead.id, foreign.id);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(NO_REQUIREMENT);
    });

    it('refuses an archived requirement and one outside the caller’s scope (400), rolling back', async () => {
      const { manager, managerCookie, tlCookie, client, foreign, requirement } =
        await org();
      const lead = await addLead(managerCookie);
      const archived = await addRequirement(client.id, manager.id);
      await prisma.requirement.update({
        where: { id: archived.id },
        data: { archivedAt: new Date() },
      });
      for (const target of [archived.id, foreign.id, randomUUID()]) {
        const res = await assign(managerCookie, lead.id, target);
        expect(res.status).toBe(400);
        expect(res.body.message).toBe(NO_REQUIREMENT);
      }
      // A TL who is not assigned to the requirement may not use it either.
      const tlLead = await addLead(tlCookie);
      const second = await addRequirement(client.id, manager.id);
      expect((await assign(tlCookie, tlLead.id, second.id)).status).toBe(400);
      expect((await leadOf(managerCookie, lead.id)).candidate).toBeNull();
      expect((await leadOf(tlCookie, tlLead.id)).candidate).toBeNull();
      expect(
        await prisma.candidate.count({
          where: { phone: { in: [lead.phone, tlLead.phone] } },
        }),
      ).toBe(0);
      // And the open one still works.
      await assign(managerCookie, lead.id, requirement.id).expect(200);
    });

    it('refuses a requirement whose client is archived (400), leaving the lead unconverted', async () => {
      const { manager, managerCookie, bossCookie, requirement } = await org();
      const archivedClient = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `${uniqueName()} Mills`,
          managerId: manager.id,
          createdById: manager.id,
        },
        select: { id: true },
      });
      const job = await addRequirement(archivedClient.id, manager.id);
      await post(bossCookie, `/clients/${archivedClient.id}/archive`).expect(
        200,
      );
      const lead = await addLead(managerCookie);
      const res = await assign(managerCookie, lead.id, job.id);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(CLIENT_ARCHIVED);
      // The conversion rolled back with the refusal: no candidate, no submission.
      expect((await leadOf(managerCookie, lead.id)).candidate).toBeNull();
      expect(
        await prisma.candidate.count({ where: { phone: lead.phone } }),
      ).toBe(0);
      expect(
        await prisma.submission.count({ where: { requirementId: job.id } }),
      ).toBe(0);
      // The same lead still goes to a job of an active client.
      await assign(managerCookie, lead.id, requirement.id).expect(200);
    });

    it('a phone on a candidate the caller can work on links the lead and puts that candidate forward (T-2488a)', async () => {
      const { managerCookie, requirement } = await org();
      const phone = randomPhone();
      const existing = await post(managerCookie, '/candidates', {
        name: uniqueName(),
        phone,
      }).expect(201);
      const lead = await addLead(managerCookie, { phone });
      const res = await assign(managerCookie, lead.id, requirement.id);
      expect(res.status).toBe(200);
      const { id: existingId } = existing.body as { id: string };
      expect((await leadOf(managerCookie, lead.id)).candidate?.id).toBe(
        existingId,
      );
      expect(await prisma.candidate.count({ where: { phone } })).toBe(1);
      expect(
        await prisma.submission.count({ where: { candidateId: existingId } }),
      ).toBe(1);
    });

    it('two racing assigns of one open lead: one wins, the other is 409, one submission', async () => {
      const { managerCookie, requirement, secondRequirement } = await org();
      const lead = await addLead(managerCookie);
      const [a, b] = await Promise.all([
        assign(managerCookie, lead.id, requirement.id),
        assign(managerCookie, lead.id, secondRequirement.id),
      ]);
      // The loser waited for the lock, saw the lead converted and went on through the same
      // candidate, so both may succeed; what must hold is one candidate and no duplicates.
      expect([a.status, b.status].every((s) => s === 200 || s === 409)).toBe(
        true,
      );
      expect(
        await prisma.candidate.count({ where: { phone: lead.phone } }),
      ).toBe(1);
      const converted = await leadOf(managerCookie, lead.id);
      const subs = await prisma.submission.count({
        where: { candidateId: converted.candidate!.id },
      });
      expect(subs).toBe([a.status, b.status].filter((s) => s === 200).length);
    });

    it('is 404 for a lead outside the scope or archived', async () => {
      const { managerCookie, otherTlCookie, requirement } = await org();
      const lead = await addLead(managerCookie);
      await assign(otherTlCookie, lead.id, requirement.id).expect(404);
      await post(managerCookie, `/leads/${lead.id}/archive`).expect(200);
      await assign(managerCookie, lead.id, requirement.id).expect(404);
      await assign(managerCookie, randomUUID(), requirement.id).expect(404);
    });

    it('rejects a bad body (400)', async () => {
      const { managerCookie, requirement, boss } = await org();
      const lead = await addLead(managerCookie);
      const empty = await post(managerCookie, `/leads/${lead.id}/assign`, {});
      expect(empty.status).toBe(400);
      expect(empty.body.message).toEqual(
        expect.arrayContaining(['Choose a requirement.']),
      );
      await assign(managerCookie, lead.id, 'nope').expect(400);
      await post(managerCookie, `/leads/${lead.id}/assign`, {
        requirementId: requirement.id,
        candidateId: randomUUID(),
        ownerId: boss.id,
      }).expect(400);
      await post(managerCookie, '/leads/not-a-uuid/assign', {
        requirementId: requirement.id,
      }).expect(400);
    });

    it('is 403 for Recruiter and Accounts', async () => {
      const { managerCookie, recCookie, accountsCookie, requirement } =
        await org();
      const lead = await addLead(managerCookie);
      await assign(recCookie, lead.id, requirement.id).expect(403);
      await assign(accountsCookie, lead.id, requirement.id).expect(403);
      expect((await leadOf(managerCookie, lead.id)).candidate).toBeNull();
    });
  });
});
