import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  logInterested,
} from './helpers.js';

function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-837 (F-104, D-234 to D-236): a requirement made through the API is reviewed before release. The
// Owner or the client's Manager decides, never the person who submitted it (except the Owner); an
// unapproved requirement cannot be published to vendors or take a submission.
describe('Requirement approval (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const clientIds: string[] = [];
  const requirementIds: string[] = [];
  const candidateIds: string[] = [];
  const c: Record<string, string> = {};
  let boss: TestUser;
  let manager: TestUser;
  let other: TestUser;
  let tl: TestUser;
  let clientId: string;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function make(cookie: string, title: string) {
    const res = await post(cookie, '/requirements', {
      clientId,
      title: `${title} ${run}`,
      openings: 1,
    }).expect(201);
    requirementIds.push(res.body.id);
    return res.body.id as string;
  }

  const notices = (userId: string, kind: string) =>
    prisma.notification.findMany({ where: { userId, kind: kind as never } });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    other = await createDeepa('MANAGER', boss.id);
    tl = await createDeepa('TL', manager.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.other = await sessionFor(other);
    c.tl = await sessionFor(tl);
    const client = await prisma.client.create({
      data: {
        // A requirement needs an approved client (T-2052, D-2171).
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} Textiles`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientId = client.id;
    clientIds.push(clientId);
  });

  afterAll(async () => {
    await prisma.submissionStageChange.deleteMany({
      where: { submission: { requirementId: { in: requirementIds } } },
    });
    await prisma.submission.deleteMany({
      where: { requirementId: { in: requirementIds } },
    });
    await prisma.candidateContact.deleteMany({
      where: { candidate: { id: { in: candidateIds } } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirementApprovalChange.deleteMany({
      where: { requirementId: { in: requirementIds } },
    });
    await prisma.requirementVendorPublicationChange.deleteMany({
      where: { requirementId: { in: requirementIds } },
    });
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
  });

  it('a new requirement starts not submitted and cannot be published or take a submission', async () => {
    const id = await make(c.manager, 'Gate');
    const read = await get(c.manager, `/requirements/${id}`).expect(200);
    expect(read.body.approvalStatus).toBe('NOT_SUBMITTED');
    await post(c.manager, `/requirements/${id}/vendor-publication`, {
      published: true,
    }).expect(409);
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: randomPhone(),
        ownerId: boss.id,
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    await logInterested(prisma, candidate.id);
    const refused = await post(c.boss, '/submissions', {
      candidateId: candidate.id,
      requirementId: id,
    }).expect(400);
    expect(refused.body.message).toMatch(/not approved/);
  });

  it('submit, approve by the Owner: audit rows, notices, then publish and submissions work', async () => {
    const id = await make(c.manager, 'Flow');
    const submitted = await post(
      c.manager,
      `/requirements/${id}/submit-for-approval`,
    ).expect(200);
    expect(submitted.body.approvalStatus).toBe('PENDING');
    // Again: not submittable while pending.
    await post(c.manager, `/requirements/${id}/submit-for-approval`).expect(
      409,
    );
    // The Owner is told; the submitter, who is also the client's Manager, is not.
    expect(
      (await notices(boss.id, 'REQUIREMENT_APPROVAL_ASKED')).length,
    ).toBeGreaterThan(0);
    expect(
      await notices(manager.id, 'REQUIREMENT_APPROVAL_ASKED'),
    ).toHaveLength(0);
    // The submitter cannot decide their own request.
    await post(c.manager, `/requirements/${id}/approve`).expect(403);
    await post(c.manager, `/requirements/${id}/reject`, {
      reason: 'Mine.',
    }).expect(403);
    const approved = await post(c.boss, `/requirements/${id}/approve`).expect(
      200,
    );
    expect(approved.body.approvalStatus).toBe('APPROVED');
    expect(
      await notices(manager.id, 'REQUIREMENT_APPROVAL_DECIDED'),
    ).toHaveLength(1);
    // A second decision: no longer pending.
    await post(c.boss, `/requirements/${id}/approve`).expect(409);
    const log = await prisma.requirementApprovalChange.findMany({
      where: { requirementId: id },
      orderBy: { createdAt: 'asc' },
    });
    expect(log.map((l) => [l.fromStatus, l.toStatus, l.changedById])).toEqual([
      ['NOT_SUBMITTED', 'PENDING', manager.id],
      ['PENDING', 'APPROVED', boss.id],
    ]);
    await post(c.manager, `/requirements/${id}/vendor-publication`, {
      published: true,
    }).expect(200);
    await post(c.manager, `/requirements/${id}/vendor-publication`, {
      published: false,
    }).expect(200);
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: randomPhone(),
        ownerId: boss.id,
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    await logInterested(prisma, candidate.id);
    await post(c.boss, '/submissions', {
      candidateId: candidate.id,
      requirementId: id,
    }).expect(201);
  });

  it('the Owner submits and the client Manager decides; rejecting needs a reason and the submitter can fix and resubmit', async () => {
    const id = await make(c.boss, 'Owner made');
    await post(c.boss, `/requirements/${id}/submit-for-approval`).expect(200);
    expect(
      await notices(manager.id, 'REQUIREMENT_APPROVAL_ASKED'),
    ).not.toHaveLength(0);
    // Another Manager does not manage this client: 404, never a decision.
    await post(c.other, `/requirements/${id}/approve`).expect(404);
    await post(c.manager, `/requirements/${id}/reject`, {}).expect(400);
    await post(c.manager, `/requirements/${id}/reject`, {
      reason: '   ',
    }).expect(400);
    const rejected = await post(c.manager, `/requirements/${id}/reject`, {
      reason: 'Fee is missing.',
    }).expect(200);
    expect(rejected.body.approvalStatus).toBe('REJECTED');
    expect(rejected.body.approvalNote).toBe('Fee is missing.');
    const told = await notices(boss.id, 'REQUIREMENT_APPROVAL_DECIDED');
    expect(told.some((n) => n.message.includes('Fee is missing.'))).toBe(true);
    await post(c.boss, `/requirements/${id}/vendor-publication`, {
      published: true,
    }).expect(409);
    const again = await post(
      c.boss,
      `/requirements/${id}/submit-for-approval`,
    ).expect(200);
    expect(again.body.approvalNote).toBeNull();
    // The Owner may approve their own request.
    await post(c.boss, `/requirements/${id}/approve`).expect(200);
  });

  it('filters the list by approval status and refuses a role without access', async () => {
    const id = await make(c.manager, 'Filter');
    await post(c.manager, `/requirements/${id}/submit-for-approval`).expect(
      200,
    );
    const pending = await get(
      c.boss,
      '/requirements?approval=PENDING&pageSize=100',
    ).expect(200);
    expect((pending.body.items as { id: string }[]).map((i) => i.id)).toContain(
      id,
    );
    expect(
      (pending.body.items as { approvalStatus: string }[]).every(
        (i) => i.approvalStatus === 'PENDING',
      ),
    ).toBe(true);
    await get(c.boss, '/requirements?approval=NOPE').expect(400);
    await post(c.tl, `/requirements/${id}/submit-for-approval`).expect(403);
    await post(c.tl, `/requirements/${id}/approve`).expect(403);
    await post(c.tl, `/requirements/${id}/reject`, { reason: 'x' }).expect(403);
  });

  it('a requirement made before approval existed (database default) stays released', async () => {
    const row = await prisma.requirement.create({
      data: { clientId, title: `Old ${run}`, createdById: manager.id },
      select: { id: true, approvalStatus: true },
    });
    requirementIds.push(row.id);
    expect(row.approvalStatus).toBe('APPROVED');
  });
});
