import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { indiaDay, toDbDate } from './../src/common/date-only.js';
import type { MyVendorsResponse } from './../src/dashboard/dto/my-vendors.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/**
 * The Recruiter dashboard's partner card (T-1795, Excel ORG-009): the vendors mapped to a Recruiter (`vendors.recruiterId`,
 * T-2046) and their own vendor-wise submissions, interviews, selections and joinings. Every number is own scope only.
 */
describe('Dashboard my vendors (e2e, T-1795, T-2046)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  const vendorIds: string[] = [];
  let boss: TestUser;
  let manager: TestUser;
  let me: TestUser;
  let other: TestUser;
  let clientId: string;
  let requirementId: string;
  let sharedOnlyId: string;
  let mappedIdleId: string;
  let archivedMappedId: string;
  let vendorId: string;

  async function get(user: TestUser) {
    return request(app.getHttpServer())
      .get('/api/v1/dashboard/my-vendors')
      .set('Cookie', await sessionFor(user));
  }

  async function vendor(
    label: string,
    extra: { recruiterId?: string; archivedAt?: Date } = {},
  ) {
    const v = await prisma.vendor.create({
      data: {
        ...extra,
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: '9876543210',
        ownerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    vendorIds.push(v.id);
    return v.id;
  }

  async function submit(
    owner: TestUser,
    vid: string | null,
    stage: 'INTERESTED' | 'SELECTED' | 'JOINED',
    interviews: ('SCHEDULED' | 'CANCELLED')[] = [],
  ) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} candidate`,
        phone: `9${Math.floor(Math.random() * 1e9)
          .toString()
          .padStart(9, '0')}`,
        ownerId: owner.id,
        vendorId: vid,
        vendorConsentAt: vid ? new Date() : null,
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    // One live submission per candidate and job: use a requirement per call.
    const req = await prisma.requirement.create({
      data: {
        clientId,
        title: `Deepa ${run} job`,
        openings: 3,
        createdById: manager.id,
      },
      select: { id: true },
    });
    await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: req.id,
        ownerId: owner.id,
        stage,
        ...(stage === 'JOINED' && {
          joining: {
            create: {
              joiningDate: toDbDate(indiaDay(new Date())),
              createdById: boss.id,
            },
          },
        }),
        interviews: {
          create: interviews.map((status, i) => ({
            round: i + 1,
            scheduledAt: new Date(),
            status,
            createdById: boss.id,
          })),
        },
      },
    });
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    me = await createDeepa('RECRUITER', manager.id);
    other = await createDeepa('RECRUITER', manager.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} Textiles`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientId = client.id;
    const requirement = await prisma.requirement.create({
      data: {
        clientId,
        title: `Deepa ${run} shared`,
        openings: 3,
        createdById: manager.id,
      },
      select: { id: true },
    });
    requirementId = requirement.id;
    vendorId = await vendor('Sourcing', { recruiterId: me.id });
    sharedOnlyId = await vendor('Shared only');
    mappedIdleId = await vendor('Mapped idle', { recruiterId: me.id });
    archivedMappedId = await vendor('Archived', {
      recruiterId: me.id,
      archivedAt: new Date(),
    });
    await prisma.requirementAssignment.create({
      data: { requirementId, userId: me.id, assignedById: manager.id },
    });
    await prisma.vendorRequirement.create({
      data: { vendorId: sharedOnlyId, requirementId, assignedById: manager.id },
    });
    // My submissions of the first vendor's candidates, and noise that must not count.
    await submit(me, vendorId, 'INTERESTED', ['SCHEDULED', 'CANCELLED']);
    await submit(me, vendorId, 'SELECTED', ['SCHEDULED']);
    await submit(me, vendorId, 'JOINED', ['SCHEDULED']);
    await submit(other, vendorId, 'JOINED', ['SCHEDULED']);
    await submit(me, null, 'JOINED', ['SCHEDULED']);
  });

  afterAll(async () => {
    const own = { submission: { candidateId: { in: candidateIds } } };
    await prisma.interviewChange.deleteMany({ where: { interview: own } });
    await prisma.interview.deleteMany({ where: own });
    await prisma.joining.deleteMany({ where: own });
    await prisma.submissionStageChange.deleteMany({ where: own });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.vendorRequirement.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.requirementAssignmentChange.deleteMany({
      where: { userId: me.id },
    });
    await prisma.requirementAssignment.deleteMany({ where: { userId: me.id } });
    await prisma.requirement.deleteMany({ where: { clientId } });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.client.deleteMany({ where: { id: clientId } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('lists the vendors mapped to the recruiter with own vendor-wise counts', async () => {
    const res = await get(me);
    expect(res.status).toBe(200);
    const body = res.body as MyVendorsResponse;
    expect(body.truncated).toBe(false);
    const ours = body.items.filter((i) => vendorIds.includes(i.vendorId));
    expect(ours.map((i) => i.vendorId).sort()).toEqual(
      [vendorId, mappedIdleId].sort(),
    );
    expect(ours.find((i) => i.vendorId === vendorId)).toMatchObject({
      submissions: 3,
      interviews: 3,
      selections: 2,
      joinings: 1,
    });
    // Mapped but nothing submitted: still listed, zero.
    expect(ours.find((i) => i.vendorId === mappedIdleId)).toMatchObject({
      submissions: 0,
      interviews: 0,
      selections: 0,
      joinings: 0,
    });
    // Shared on the recruiter's job but not mapped, and mapped but archived: not listed.
    expect(ours.find((i) => i.vendorId === sharedOnlyId)).toBeUndefined();
    expect(ours.find((i) => i.vendorId === archivedMappedId)).toBeUndefined();
  });

  it('counts equal the candidate list filtered to that vendor, own records only', async () => {
    const body = (await get(me)).body as MyVendorsResponse;
    const row = body.items.find((i) => i.vendorId === vendorId)!;
    const own = await prisma.submission.count({
      where: {
        ownerId: me.id,
        archivedAt: null,
        candidate: { vendorId, archivedAt: null },
        requirement: { archivedAt: null },
      },
    });
    expect(row.submissions).toBe(own);
  });

  it('does not show a vendor mapped to someone else, even with own submissions of its candidates', async () => {
    const res = await get(other);
    expect(res.status).toBe(200);
    const body = res.body as MyVendorsResponse;
    expect(body.items.filter((i) => vendorIds.includes(i.vendorId))).toEqual(
      [],
    );
  });

  it('follows a re-mapping at once', async () => {
    await prisma.vendor.update({
      where: { id: mappedIdleId },
      data: { recruiterId: other.id },
    });
    const mine = (await get(me)).body as MyVendorsResponse;
    const theirs = (await get(other)).body as MyVendorsResponse;
    expect(mine.items.some((i) => i.vendorId === mappedIdleId)).toBe(false);
    expect(theirs.items.some((i) => i.vendorId === mappedIdleId)).toBe(true);
  });

  it('is refused to every role but a Recruiter', async () => {
    for (const user of [boss, manager]) {
      expect((await get(user)).status).toBe(403);
    }
  });
});
