import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/** Candidate date-range filter on the added date, India days, both ends inclusive (T-2335, ORG-028). */
describe('Candidate created-date filter (e2e, T-2335)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  async function team() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const other = await createDeepa('RECRUITER', tl.id);
    return { rec, other, cookie: await sessionFor(rec) };
  }

  /** One candidate for `ownerId`, added at `createdAt`. */
  async function added(ownerId: string, createdAt: string) {
    const c = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: randomPhone(),
        ownerId,
        createdAt: new Date(createdAt),
      },
      select: { id: true },
    });
    return c.id;
  }

  const list = (cookie: string, query: string) =>
    http().get(`/api/v1/candidates?${query}`).set('Cookie', cookie);

  async function ids(cookie: string, query: string): Promise<string[]> {
    const res = await list(cookie, `pageSize=100&${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return (res.body.items as { id: string }[]).map((c) => c.id).sort();
  }

  it('filters by from, to and both, India days inclusive', async () => {
    const { rec, cookie } = await team();
    // 2026-03-09 18:29Z is 23:59 IST on the 9th; 18:30Z is 00:00 IST on the 10th.
    const lateNinth = await added(rec.id, '2026-03-09T18:29:59.000Z');
    const earlyTenth = await added(rec.id, '2026-03-09T18:30:00.000Z');
    const lateTenth = await added(rec.id, '2026-03-10T18:29:59.000Z');
    const earlyEleventh = await added(rec.id, '2026-03-10T18:30:00.000Z');
    const range = 'createdFrom=2026-03-10&createdTo=2026-03-10';

    expect(await ids(cookie, range)).toEqual([earlyTenth, lateTenth].sort());
    expect(await ids(cookie, 'createdFrom=2026-03-10')).toEqual(
      [earlyTenth, lateTenth, earlyEleventh].sort(),
    );
    expect(await ids(cookie, 'createdTo=2026-03-09')).toEqual([lateNinth]);
    expect(
      await ids(cookie, 'createdFrom=2026-03-09&createdTo=2026-03-11'),
    ).toEqual([lateNinth, earlyTenth, lateTenth, earlyEleventh].sort());
  });

  it('keeps page and total right under the filter, and the scope applied', async () => {
    const { rec, other, cookie } = await team();
    const mine = [
      await added(rec.id, '2026-04-10T05:00:00.000Z'),
      await added(rec.id, '2026-04-11T05:00:00.000Z'),
      await added(rec.id, '2026-04-12T05:00:00.000Z'),
    ];
    await added(rec.id, '2026-05-01T05:00:00.000Z');
    // Another recruiter's candidate in the same dates is outside this recruiter's scope.
    await added(other.id, '2026-04-11T05:00:00.000Z');
    const range = 'createdFrom=2026-04-10&createdTo=2026-04-12';

    const first = await list(cookie, `${range}&pageSize=2&page=1`).expect(200);
    expect(first.body.total).toBe(3);
    expect(first.body.items).toHaveLength(2);
    const second = await list(cookie, `${range}&pageSize=2&page=2`).expect(200);
    expect(second.body.total).toBe(3);
    expect(second.body.items).toHaveLength(1);
    expect(await ids(cookie, range)).toEqual([...mine].sort());
  });

  it('refuses from after to, and a malformed or impossible date (400)', async () => {
    const { cookie } = await team();
    const res = await list(
      cookie,
      'createdFrom=2026-04-12&createdTo=2026-04-10',
    ).expect(400);
    expect(JSON.stringify(res.body)).toContain('cannot be after');
    for (const query of [
      'createdFrom=12-04-2026',
      'createdTo=2026-4-1',
      'createdFrom=2026-02-30',
      'createdTo=soon',
    ]) {
      await list(cookie, query).expect(400);
    }
  });
});
