import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Stage } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/**
 * Candidate list filters (T-2048, ORG-028): stage, client, vendor and recruiter each narrow `GET /candidates`, always
 * inside the caller's candidate scope.
 */
describe('Candidate list filters (e2e, T-2048)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const vendorIds: string[] = [];
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.requirementAssignment.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { managerId: { in: userIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  function list(cookie: string, query: string) {
    return http()
      .get(`/api/v1/candidates?pageSize=100&${query}`)
      .set('Cookie', cookie);
  }

  async function ids(cookie: string, query: string): Promise<string[]> {
    const res = await list(cookie, query);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return (res.body.items as { id: string }[]).map((c) => c.id).sort();
  }

  async function client(managerId: string, createdById: string) {
    return prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)} Foods`,
        managerId,
        createdById,
      },
      select: { id: true },
    });
  }

  async function job(clientId: string, createdById: string) {
    return prisma.requirement.create({
      data: { clientId, title: `Telecaller ${randomUUID()}`, createdById },
      select: { id: true },
    });
  }

  async function candidate(ownerId: string, vendorId?: string) {
    return prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        phone: randomPhone(),
        ownerId,
        ...(vendorId ? { vendorId, vendorConsentAt: new Date() } : {}),
      },
      select: { id: true },
    });
  }

  async function submit(
    candidateId: string,
    requirementId: string,
    ownerId: string,
    stage: Stage,
  ) {
    await prisma.submission.create({
      data: { candidateId, requirementId, ownerId, stage },
    });
  }

  /**
   * An Owner, a Manager with two clients, a TL and two of their Recruiters. Recruiter A owns three candidates: one
   * at Interview with client 1, one at Screening with client 2 and one a vendor sent; Recruiter B owns one, at
   * Interview with client 1.
   */
  async function setup() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recA = await createDeepa('RECRUITER', tl.id);
    const recB = await createDeepa('RECRUITER', tl.id);
    const c1 = await client(manager.id, boss.id);
    const c2 = await client(manager.id, boss.id);
    const job1 = await job(c1.id, manager.id);
    const job2 = await job(c2.id, manager.id);
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    vendorIds.push(vendor.id);
    const interviewing = await candidate(recA.id);
    const screening = await candidate(recA.id);
    const fromVendor = await candidate(recA.id, vendor.id);
    const otherRecs = await candidate(recB.id);
    await submit(interviewing.id, job1.id, recA.id, 'INTERVIEW_SCHEDULED');
    await submit(screening.id, job2.id, recA.id, 'SCREENING');
    await submit(otherRecs.id, job1.id, recB.id, 'INTERVIEW_SCHEDULED');
    return {
      boss,
      manager,
      recA,
      recB,
      c1,
      c2,
      vendor,
      interviewing: interviewing.id,
      screening: screening.id,
      fromVendor: fromVendor.id,
      otherRecs: otherRecs.id,
      managerCookie: await sessionFor(manager),
      tlCookie: await sessionFor(tl),
      recACookie: await sessionFor(recA),
    };
  }

  it('narrows by stage, client, both at once, vendor and recruiter', async () => {
    const s = await setup();
    const sorted = (...v: string[]) => [...v].sort();
    expect(await ids(s.managerCookie, `clientId=${s.c1.id}`)).toEqual(
      sorted(s.interviewing, s.otherRecs),
    );
    expect(await ids(s.managerCookie, `clientId=${s.c2.id}`)).toEqual([
      s.screening,
    ]);
    expect(
      await ids(
        s.managerCookie,
        `clientId=${s.c2.id}&stage=INTERVIEW_SCHEDULED`,
      ),
    ).toEqual([]);
    expect(
      await ids(
        s.tlCookie,
        `clientId=${s.c1.id}&stage=INTERVIEW_SCHEDULED&ownerId=${s.recA.id}`,
      ),
    ).toEqual([s.interviewing]);
    expect(await ids(s.tlCookie, `vendorId=${s.vendor.id}`)).toEqual([
      s.fromVendor,
    ]);
    expect(await ids(s.tlCookie, `ownerId=${s.recB.id}`)).toEqual([
      s.otherRecs,
    ]);
    // A dropped job's archived submission no longer counts.
    await prisma.submission.updateMany({
      where: { candidateId: s.screening },
      data: { archivedAt: new Date() },
    });
    expect(await ids(s.managerCookie, `clientId=${s.c2.id}`)).toEqual([]);
  });

  it('never widens a Recruiter’s scope: another recruiter, their client or their stage gives only own rows', async () => {
    const s = await setup();
    expect(await ids(s.recACookie, `ownerId=${s.recB.id}`)).toEqual([]);
    expect(await ids(s.recACookie, `clientId=${s.c1.id}`)).toEqual([
      s.interviewing,
    ]);
    expect(await ids(s.recACookie, 'stage=INTERVIEW_SCHEDULED')).not.toContain(
      s.otherRecs,
    );
  });

  it('refuses a stage, client or vendor that is not valid (400)', async () => {
    const s = await setup();
    await list(s.managerCookie, 'stage=HIRED').expect(400);
    await list(s.managerCookie, 'clientId=nope').expect(400);
    await list(s.managerCookie, 'vendorId=nope').expect(400);
  });
});
