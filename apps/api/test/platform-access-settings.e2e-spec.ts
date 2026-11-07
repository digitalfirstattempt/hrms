import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { addDays } from './../src/subscriptions/subscription-rules.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

// T-1591 (D-823): the platform operator sets the grace and read-only lengths; the access state reads them.
describe('Platform access settings (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const agencyIds: string[] = [];
  let operator: TestUser;
  let operatorCookie: string;
  let owner: TestUser;
  let ownerCookie: string;
  let agencyId: string;

  const http = () => request(app.getHttpServer());
  const put = (cookie: string, body: object) =>
    http()
      .put('/api/v1/platform/access-settings')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const state = async () =>
    (
      await http()
        .get('/api/v1/subscription/access')
        .set('Cookie', ownerCookie)
        .expect(200)
    ).body as { state: string };

  const clear = () =>
    prisma.platformAccessSetting.deleteMany({
      where: { agencyId: PLATFORM_AGENCY_ID },
    });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    operator = await createDeepa('BOSS', null, { platformAdmin: true });
    operatorCookie = await sessionFor(operator);
    const agency = await prisma.agency.create({
      data: { name: `Deepa Lapsed ${run}` },
    });
    agencyId = agency.id;
    agencyIds.push(agency.id);
    owner = await createDeepa('BOSS', null, { agencyId });
    ownerCookie = await sessionFor(owner);
    await http()
      .get('/api/v1/subscription')
      .set('Cookie', ownerCookie)
      .expect(200);
    await prisma.agencySubscription.update({
      where: { agencyId },
      data: {
        status: 'EXPIRED',
        currentPeriodStart: addDays(new Date(), -70),
        currentPeriodEnd: addDays(new Date(), -10),
        graceUntil: null,
      },
    });
  });

  afterAll(async () => {
    await clear();
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
  });

  it('reads the defaults, and an agency Owner is refused', async () => {
    await clear();
    const res = await http()
      .get('/api/v1/platform/access-settings')
      .set('Cookie', operatorCookie)
      .expect(200);
    expect(res.body).toEqual({
      graceDays: 7,
      restrictedDays: 23,
      custom: false,
    });
    await http()
      .get('/api/v1/platform/access-settings')
      .set('Cookie', ownerCookie)
      .expect(403);
    await put(ownerCookie, { graceDays: 1, restrictedDays: 1 }).expect(403);
  });

  it('refuses lengths out of range or not whole', async () => {
    await put(operatorCookie, { graceDays: -1, restrictedDays: 5 }).expect(400);
    await put(operatorCookie, { graceDays: 91, restrictedDays: 5 }).expect(400);
    await put(operatorCookie, { graceDays: 5, restrictedDays: 181 }).expect(
      400,
    );
    await put(operatorCookie, { graceDays: 2.5, restrictedDays: 5 }).expect(
      400,
    );
    await put(operatorCookie, { graceDays: 5 }).expect(400);
  });

  it('a change moves an agency that lapsed 10 days ago between states', async () => {
    try {
      expect(await state()).toMatchObject({ state: 'RESTRICTED' });
      const saved = await put(operatorCookie, {
        graceDays: 30,
        restrictedDays: 5,
      }).expect(200);
      expect(saved.body).toEqual({
        graceDays: 30,
        restrictedDays: 5,
        custom: true,
      });
      expect(await state()).toMatchObject({ state: 'GRACE' });
      await put(operatorCookie, { graceDays: 3, restrictedDays: 2 }).expect(
        200,
      );
      expect(await state()).toMatchObject({ state: 'SUSPENDED' });
      await put(operatorCookie, { graceDays: 7, restrictedDays: 23 }).expect(
        200,
      );
      expect(await state()).toMatchObject({ state: 'RESTRICTED' });
    } finally {
      await clear();
    }
  });
});
