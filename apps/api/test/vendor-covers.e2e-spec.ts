import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { VendorCoversService } from './../src/vendors/vendor-covers.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

/**
 * Vendor recruiter cover (T-2315, D-22315, Excel FLOW-052). Acceptance: a vendor cover swaps the vendor's recruiter on
 * its dates and back the day after, audited and told; one live cover per vendor; Owner and Manager (in scope) only.
 */
describe('Vendor covers (e2e, T-2315)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let covers: VendorCoversService;
  const vendorIds: string[] = [];
  const http = () => request(app.getHttpServer());
  const today = () => indiaDay(new Date());
  const day = (n: number) => new Date(Date.now() + n * 86_400_000);
  const phone = () =>
    `9${Math.floor(Math.random() * 1e9)
      .toString()
      .padStart(9, '0')}`;

  /** An Owner, two Managers, a TL and two Recruiters; one vendor owned by `manager`, mapped to `away`. */
  async function setup() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const other = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const away = await createDeepa('RECRUITER', tl.id);
    const cover = await createDeepa('RECRUITER', tl.id);
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa Staffing',
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: phone(),
        ownerId: manager.id,
        recruiterId: away.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    vendorIds.push(vendor.id);
    return {
      boss,
      manager,
      other,
      tl,
      away,
      cover,
      vendorId: vendor.id,
      cookie: await sessionFor(manager),
    };
  }

  const post = (cookie: string, url: string, body: object = {}) =>
    http()
      .post(`/api/v1${url}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  const recruiterOf = async (vendorId: string) =>
    (
      await prisma.vendor.findUniqueOrThrow({
        where: { id: vendorId },
        select: { recruiterId: true },
      })
    ).recruiterId;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    covers = app.get(VendorCoversService);
  });

  afterAll(async () => {
    const where = { vendorId: { in: vendorIds } };
    await prisma.vendorCover.deleteMany({ where });
    await prisma.vendorRecruiterChange.deleteMany({ where });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('a cover starting today swaps the recruiter at once and back the day after its end date, audited and told', async () => {
    const s = await setup();
    const res = await post(s.cookie, `/vendors/${s.vendorId}/covers`, {
      toUserId: s.cover.id,
      startsOn: today(),
      endsOn: addDays(today(), 2),
    }).expect(201);
    expect(res.body).toMatchObject({
      status: 'ACTIVE',
      fromUser: { id: s.away.id },
      toUser: { id: s.cover.id },
    });
    expect(await recruiterOf(s.vendorId)).toBe(s.cover.id);

    await covers.processDue(day(2));
    expect(await recruiterOf(s.vendorId)).toBe(s.cover.id);
    await covers.processDue(day(3));
    expect(await recruiterOf(s.vendorId)).toBe(s.away.id);
    const cover = await prisma.vendorCover.findFirstOrThrow({
      where: { vendorId: s.vendorId },
    });
    expect(cover.status).toBe('ENDED');

    const changes = await prisma.vendorRecruiterChange.findMany({
      where: { vendorId: s.vendorId },
      orderBy: { createdAt: 'asc' },
    });
    expect(
      changes.map((c) => `${c.fromRecruiterId}>${c.toRecruiterId}`),
    ).toEqual([`${s.away.id}>${s.cover.id}`, `${s.cover.id}>${s.away.id}`]);
    expect(changes.every((c) => c.changedById === s.manager.id)).toBe(true);

    const notices = await prisma.notification.findMany({
      where: { kind: 'VENDOR_COVER', documentKey: { startsWith: `vendor-cover:${cover.id}:` } },
      select: { userId: true, documentKey: true },
    });
    expect(notices.map((n) => `${n.documentKey}=${n.userId}`).sort()).toEqual(
      [
        `vendor-cover:${cover.id}:started=${s.cover.id}`,
        `vendor-cover:${cover.id}:started=${s.away.id}`,
        `vendor-cover:${cover.id}:ended=${s.cover.id}`,
        `vendor-cover:${cover.id}:ended=${s.away.id}`,
      ].sort(),
    );
  });

  it('a later cover waits, starts on its date, and the Owner or either recruiter ends it early', async () => {
    const s = await setup();
    const res = await post(s.cookie, `/vendors/${s.vendorId}/covers`, {
      toUserId: s.cover.id,
      startsOn: addDays(today(), 2),
      endsOn: addDays(today(), 6),
    }).expect(201);
    expect(res.body.status).toBe('PENDING');
    expect(await recruiterOf(s.vendorId)).toBe(s.away.id);
    await covers.processDue(day(2));
    expect(await recruiterOf(s.vendorId)).toBe(s.cover.id);
    const list = await http()
      .get(`/api/v1/vendors/${s.vendorId}/covers`)
      .set('Cookie', s.cookie)
      .expect(200);
    expect(list.body.items.map((c: { status: string }) => c.status)).toEqual([
      'ACTIVE',
    ]);
    // A recruiter not on the cover cannot end it; the covered recruiter can.
    const stranger = await createDeepa('RECRUITER', s.tl.id);
    await post(
      await sessionFor(stranger),
      `/vendors/${s.vendorId}/covers/${res.body.id}/cancel`,
    ).expect(404);
    const done = await post(
      await sessionFor(s.away),
      `/vendors/${s.vendorId}/covers/${res.body.id}/cancel`,
    ).expect(200);
    expect(done.body.status).toBe('CANCELLED');
    expect(await recruiterOf(s.vendorId)).toBe(s.away.id);
    await post(
      await sessionFor(s.boss),
      `/vendors/${s.vendorId}/covers/${res.body.id}/cancel`,
    ).expect(409);
  });

  it('a cover is cancelled at start when the vendor was re-mapped meanwhile, and nobody is told', async () => {
    const s = await setup();
    const res = await post(s.cookie, `/vendors/${s.vendorId}/covers`, {
      toUserId: s.cover.id,
      startsOn: addDays(today(), 1),
      endsOn: addDays(today(), 2),
    }).expect(201);
    const third = await createDeepa('RECRUITER', s.tl.id);
    await prisma.vendor.update({
      where: { id: s.vendorId },
      data: { recruiterId: third.id },
    });
    await covers.processDue(day(1));
    expect(await recruiterOf(s.vendorId)).toBe(third.id);
    const cover = await prisma.vendorCover.findUniqueOrThrow({
      where: { id: res.body.id },
    });
    expect(cover.status).toBe('CANCELLED');
    expect(
      await prisma.notification.count({
        where: {
          kind: 'VENDOR_COVER',
          documentKey: { startsWith: `vendor-cover:${cover.id}:` },
        },
      }),
    ).toBe(0);
  });

  it('refuses bad dates, the mapped recruiter, a non-recruiter, a second cover, and out-of-scope callers', async () => {
    const s = await setup();
    const url = `/vendors/${s.vendorId}/covers`;
    await post(s.cookie, url, {
      toUserId: s.cover.id,
      startsOn: addDays(today(), -1),
      endsOn: today(),
    }).expect(400);
    await post(s.cookie, url, {
      toUserId: s.cover.id,
      startsOn: addDays(today(), 3),
      endsOn: addDays(today(), 1),
    }).expect(400);
    await post(s.cookie, url, {
      toUserId: s.away.id,
      startsOn: today(),
      endsOn: today(),
    }).expect(400);
    await post(s.cookie, url, {
      toUserId: s.tl.id,
      startsOn: today(),
      endsOn: today(),
    }).expect(400);
    const body = {
      toUserId: s.cover.id,
      startsOn: addDays(today(), 1),
      endsOn: addDays(today(), 2),
    };
    await post(s.cookie, url, body).expect(201);
    await post(s.cookie, url, body).expect(409);
    await post(await sessionFor(s.tl), url, body).expect(403);
    await post(await sessionFor(s.away), url, body).expect(403);
    // Another Manager may not set up a cover on a vendor they do not own.
    await post(await sessionFor(s.other), url, body).expect(404);
    await http()
      .get(`/api/v1/vendors/${s.vendorId}/covers`)
      .set('Cookie', await sessionFor(s.tl))
      .expect(403);
  });
});
