import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ASSET_TYPES, ROLES, canManageAssets, type Role } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

// T-774 (F-053, D-105): company assets. The Owner and Managers add assets and assign or take them
// back (a Manager only for people in their chain); an employee reads their own list; an asset has
// one open assignment at a time, also under concurrent requests.
describe('Employee assets (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let otherRecruiter: TestUser;
  let outsideRecruiter: TestUser;
  let accounts: TestUser;
  let cookies: Record<Role, string>;
  let outsideCookie: string;
  const run = randomUUID().slice(0, 8).toUpperCase();
  let seq = 0;
  /** A tag no other run or spec file uses. */
  const tag = () => `T774-${run}-${++seq}`;
  const createdAssetIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);

  async function addAsset(
    cookie = cookies.BOSS,
    body: Record<string, unknown> = {},
  ) {
    const res = await post(cookie, '/assets', {
      type: 'LAPTOP',
      tag: tag(),
      serial: 'SN-Deepa-1',
      ...body,
    }).expect(201);
    const created = res.body as { id: string; tag: string };
    createdAssetIds.push(created.id);
    return created;
  }

  const assign = (
    cookie: string,
    employeeId: string,
    assetId: string,
    extra: object = {},
  ) => post(cookie, `/employees/${employeeId}/assets`, { assetId, ...extra });
  const takeBack = (
    cookie: string,
    employeeId: string,
    assignmentId: string,
    body: object = {},
  ) =>
    post(
      cookie,
      `/employees/${employeeId}/assets/${assignmentId}/return`,
      body,
    );

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    tl = await createDeepa('TL', manager.id);
    const outsideTl = await createDeepa('TL', otherManager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    otherRecruiter = await createDeepa('RECRUITER', tl.id);
    outsideRecruiter = await createDeepa('RECRUITER', outsideTl.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    cookies = {
      BOSS: await sessionFor(boss),
      MANAGER: await sessionFor(manager),
      TL: await sessionFor(tl),
      RECRUITER: await sessionFor(recruiter),
      ACCOUNTS: await sessionFor(accounts),
    };
    outsideCookie = await sessionFor(outsideRecruiter);
  });

  afterAll(async () => {
    await prisma.assetAssignment.deleteMany({
      where: { assetId: { in: createdAssetIds } },
    });
    await prisma.asset.deleteMany({ where: { id: { in: createdAssetIds } } });
    // Lowest rung first: reportsToId restricts deletes.
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('assigning a laptop to Deepa shows it on her profile; a second assignment is refused until it is returned', async () => {
    const laptop = await addAsset(cookies.MANAGER);
    const today = indiaDay(new Date());

    const first = await assign(cookies.MANAGER, recruiter.id, laptop.id).expect(
      201,
    );
    expect(first.body).toEqual({
      id: expect.any(String),
      asset: {
        id: laptop.id,
        type: 'LAPTOP',
        tag: laptop.tag,
        serial: 'SN-Deepa-1',
      },
      fromDate: today,
      returnedOn: null,
      assignedAt: expect.any(String),
      assignedBy: { id: manager.id, name: 'Deepa' },
      returnedAt: null,
      returnedBy: null,
    });

    // Her profile lists it, to the Manager and to Deepa herself.
    for (const cookie of [cookies.MANAGER, cookies.BOSS, cookies.RECRUITER]) {
      const page = await get(
        cookie,
        `/employees/${recruiter.id}/assets`,
      ).expect(200);
      expect(page.body).toMatchObject({ total: 1, page: 1 });
      expect(page.body.items[0].id).toBe(first.body.id);
    }

    // The asset list says who holds it.
    const stock = await get(
      cookies.BOSS,
      `/assets?q=${laptop.tag}&available=false`,
    ).expect(200);
    expect(stock.body.items).toHaveLength(1);
    expect(stock.body.items[0].holder).toEqual({
      id: recruiter.id,
      name: 'Deepa',
    });
    const free = await get(
      cookies.BOSS,
      `/assets?q=${laptop.tag}&available=true`,
    ).expect(200);
    expect(free.body.total).toBe(0);

    // A second assignment, to the same person or another, is a 409 with a clear sentence.
    for (const person of [recruiter, otherRecruiter]) {
      const refused = await assign(cookies.BOSS, person.id, laptop.id).expect(
        409,
      );
      expect(refused.body.message).toBe(
        'This asset is already assigned to Deepa. Take it back before you assign it again.',
      );
    }
    expect(
      await prisma.assetAssignment.count({
        where: { assetId: laptop.id, returnedOn: null },
      }),
    ).toBe(1);

    // Taken back: who and when are recorded, the history stays, and it can go to someone else.
    const back = await takeBack(
      cookies.MANAGER,
      recruiter.id,
      first.body.id,
    ).expect(200);
    expect(back.body).toMatchObject({
      returnedOn: today,
      returnedAt: expect.any(String),
      returnedBy: { id: manager.id, name: 'Deepa' },
    });
    const second = await assign(
      cookies.BOSS,
      otherRecruiter.id,
      laptop.id,
    ).expect(201);
    const history = await get(
      cookies.BOSS,
      `/employees/${recruiter.id}/assets`,
    ).expect(200);
    expect(history.body.items.map((i: { id: string }) => i.id)).toEqual([
      first.body.id,
    ]);
    expect(history.body.items[0].returnedOn).toBe(today);
    await takeBack(cookies.BOSS, otherRecruiter.id, second.body.id).expect(200);
  });

  it('two assignments of one asset at once: one wins, the other is a 409', async () => {
    const laptop = await addAsset();
    const results = await Promise.all([
      assign(cookies.BOSS, recruiter.id, laptop.id),
      assign(cookies.BOSS, otherRecruiter.id, laptop.id),
      assign(cookies.MANAGER, recruiter.id, laptop.id),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(
      await prisma.assetAssignment.count({
        where: { assetId: laptop.id, returnedOn: null },
      }),
    ).toBe(1);
  });

  it('the database refuses a second open assignment and a return before the start', async () => {
    const laptop = await addAsset();
    await assign(cookies.BOSS, recruiter.id, laptop.id).expect(201);
    await expect(
      prisma.assetAssignment.create({
        data: {
          assetId: laptop.id,
          userId: otherRecruiter.id,
          fromDate: new Date('2026-01-01'),
          assignedById: boss.id,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    const open = await prisma.assetAssignment.findFirstOrThrow({
      where: { assetId: laptop.id, returnedOn: null },
    });
    await expect(
      prisma.assetAssignment.update({
        where: { id: open.id },
        data: {
          returnedOn: new Date('2000-01-01'),
          returnedById: boss.id,
          returnedAt: new Date(),
        },
      }),
    ).rejects.toThrow();
    // A return with no "who" is refused too.
    await expect(
      prisma.assetAssignment.update({
        where: { id: open.id },
        data: { returnedOn: new Date(), returnedAt: new Date() },
      }),
    ).rejects.toThrow();
  });

  describe('roles', () => {
    it.each(ROLES)(
      '%s: the asset list and adding an asset follow ASSET_ROLES',
      async (role) => {
        const cookie = cookies[role];
        const allowed = canManageAssets(role);
        await get(cookie, '/assets').expect(allowed ? 200 : 403);
        const res = await post(cookie, '/assets', {
          type: 'MOBILE',
          tag: tag(),
        });
        expect(res.status).toBe(allowed ? 201 : 403);
        if (allowed) createdAssetIds.push((res.body as { id: string }).id);
      },
    );

    it.each(ROLES)(
      '%s: assigning to someone is 403 unless Owner or Manager',
      async (role) => {
        const laptop = await addAsset();
        const res = await assign(cookies[role], recruiter.id, laptop.id);
        if (canManageAssets(role)) {
          // The Owner always; a Manager for their own chain (the recruiter is in it).
          expect(res.status).toBe(201);
        } else {
          expect(res.status).toBe(403);
          expect(
            await prisma.assetAssignment.count({
              where: { assetId: laptop.id },
            }),
          ).toBe(0);
        }
      },
    );

    it("reading a person's assets: Owner and Manager anyone in reach, everyone their own, others 403", async () => {
      await get(cookies.BOSS, `/employees/${recruiter.id}/assets`).expect(200);
      await get(cookies.MANAGER, `/employees/${recruiter.id}/assets`).expect(
        200,
      );
      await get(cookies.RECRUITER, `/employees/${recruiter.id}/assets`).expect(
        200,
      );
      await get(cookies.MANAGER, `/employees/${manager.id}/assets`).expect(200);
      await get(cookies.TL, `/employees/${tl.id}/assets`).expect(200);
      await get(cookies.ACCOUNTS, `/employees/${accounts.id}/assets`).expect(
        200,
      );
      for (const role of ['TL', 'RECRUITER', 'ACCOUNTS'] as const) {
        const res = await get(
          cookies[role],
          `/employees/${otherRecruiter.id}/assets`,
        ).expect(403);
        expect(res.body.message).toBe(
          "You do not have permission to see this person's assets.",
        );
      }
      // Another person's id is not looked up for a caller with no access: unknown ids give 403 too.
      await get(cookies.RECRUITER, `/employees/${randomUUID()}/assets`).expect(
        403,
      );
      await get(cookies.BOSS, `/employees/${randomUUID()}/assets`).expect(404);
    });
  });

  describe('data scope', () => {
    it("a Manager can't read, assign to or take back from a person outside their chain, or themself (404)", async () => {
      const laptop = await addAsset();
      await get(
        cookies.MANAGER,
        `/employees/${outsideRecruiter.id}/assets`,
      ).expect(404);
      await assign(cookies.MANAGER, outsideRecruiter.id, laptop.id).expect(404);
      await assign(cookies.MANAGER, otherManager.id, laptop.id).expect(404);
      await assign(cookies.MANAGER, manager.id, laptop.id).expect(404);

      // The Owner can; the Manager then can't take it back.
      const given = await assign(
        cookies.BOSS,
        outsideRecruiter.id,
        laptop.id,
      ).expect(201);
      await takeBack(
        cookies.MANAGER,
        outsideRecruiter.id,
        given.body.id,
      ).expect(404);
      // The person reads their own, and a Manager of that chain reads theirs.
      await get(
        outsideCookie,
        `/employees/${outsideRecruiter.id}/assets`,
      ).expect(200);
      await takeBack(cookies.BOSS, outsideRecruiter.id, given.body.id).expect(
        200,
      );
    });

    it('an assignment is taken back through its own person only, and an unknown one is a 404', async () => {
      const laptop = await addAsset();
      const given = await assign(cookies.BOSS, recruiter.id, laptop.id).expect(
        201,
      );
      await takeBack(cookies.BOSS, otherRecruiter.id, given.body.id).expect(
        404,
      );
      await takeBack(cookies.BOSS, recruiter.id, randomUUID()).expect(404);
      await takeBack(cookies.BOSS, recruiter.id, given.body.id).expect(200);
    });

    it('an archived person gets no new asset, but their asset can be taken back', async () => {
      const leaver = await createDeepa('RECRUITER', tl.id);
      const laptop = await addAsset();
      const given = await assign(cookies.BOSS, leaver.id, laptop.id).expect(
        201,
      );
      await prisma.user.update({
        where: { id: leaver.id },
        data: { archivedAt: new Date() },
      });
      const another = await addAsset();
      await assign(cookies.BOSS, leaver.id, another.id).expect(404);
      await takeBack(cookies.MANAGER, leaver.id, given.body.id).expect(200);
      // It is free again.
      await assign(cookies.BOSS, recruiter.id, laptop.id).expect(201);
    });
  });

  describe('validation', () => {
    it('adds an asset: tag upper-cased and unique among live assets, type and lengths checked', async () => {
      const created = await post(cookies.BOSS, '/assets', {
        type: 'HEADSET',
        tag: `  t774-${run}-lower  `,
        serial: '  ',
        notes: ' boxed ',
      }).expect(201);
      createdAssetIds.push(created.body.id);
      expect(created.body).toMatchObject({
        type: 'HEADSET',
        tag: `T774-${run}-LOWER`,
        serial: null,
        notes: 'boxed',
        holder: null,
      });
      const dup = await post(cookies.MANAGER, '/assets', {
        type: 'HEADSET',
        tag: `t774-${run}-Lower`,
      }).expect(409);
      expect(dup.body.message).toBe('An asset with this tag already exists.');

      const bad = await post(cookies.BOSS, '/assets', {
        type: 'CAR',
        tag: '',
        serial: 'x'.repeat(81),
      }).expect(400);
      expect(bad.body.fields).toMatchObject({
        type: ['Choose what kind of asset this is.'],
        tag: ['Enter the asset tag.'],
        serial: ['The serial number can be at most 80 characters.'],
      });
      expect(ASSET_TYPES).toContain('LAPTOP');
    });

    it('two adds of one tag at once: one is created, the other 409', async () => {
      const t = tag();
      const results = await Promise.all([
        post(cookies.BOSS, '/assets', { type: 'LAPTOP', tag: t }),
        post(cookies.MANAGER, '/assets', { type: 'LAPTOP', tag: t }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      for (const r of results) {
        if (r.status === 201) createdAssetIds.push(r.body.id);
      }
    });

    it('assign: asset id, dates, and an unknown or archived asset', async () => {
      const laptop = await addAsset();
      const today = indiaDay(new Date());
      await assign(cookies.BOSS, recruiter.id, 'nope').expect(400);
      const future = await assign(cookies.BOSS, recruiter.id, laptop.id, {
        fromDate: addDays(today, 1),
      }).expect(400);
      expect(future.body.message).toBe(
        "The assigned date can't be in the future.",
      );
      await assign(cookies.BOSS, recruiter.id, laptop.id, {
        fromDate: '2026-02-31',
      }).expect(400);
      await assign(cookies.BOSS, recruiter.id, randomUUID()).expect(404);

      const past = await assign(cookies.BOSS, recruiter.id, laptop.id, {
        fromDate: addDays(today, -10),
      }).expect(201);
      expect(past.body.fromDate).toBe(addDays(today, -10));

      // Returned before it began, in the future, or in a bad form: 400. Then fine.
      const early = await takeBack(cookies.BOSS, recruiter.id, past.body.id, {
        returnedOn: addDays(today, -11),
      }).expect(400);
      expect(early.body.message).toMatch(
        /^The return date can't be before it was assigned \(/,
      );
      await takeBack(cookies.BOSS, recruiter.id, past.body.id, {
        returnedOn: addDays(today, 1),
      }).expect(400);
      await takeBack(cookies.BOSS, recruiter.id, past.body.id, {
        returnedOn: 'today',
      }).expect(400);
      const done = await takeBack(cookies.BOSS, recruiter.id, past.body.id, {
        returnedOn: addDays(today, -10),
      }).expect(200);
      expect(done.body.returnedOn).toBe(addDays(today, -10));
      const again = await takeBack(
        cookies.BOSS,
        recruiter.id,
        past.body.id,
      ).expect(409);
      expect(again.body.message).toBe('This asset was already taken back.');
    });

    it('archive: refused while held, then hides the asset, frees its tag and blocks assignment', async () => {
      const laptop = await addAsset();
      const given = await assign(cookies.BOSS, recruiter.id, laptop.id).expect(
        201,
      );
      const held = await post(
        cookies.MANAGER,
        `/assets/${laptop.id}/archive`,
      ).expect(409);
      expect(held.body.message).toBe(
        'Take this asset back from the person who holds it before you archive it.',
      );
      await takeBack(cookies.BOSS, recruiter.id, given.body.id).expect(200);

      await post(cookies.RECRUITER, `/assets/${laptop.id}/archive`).expect(403);
      await post(cookies.MANAGER, `/assets/${laptop.id}/archive`).expect(204);
      await post(cookies.MANAGER, `/assets/${laptop.id}/archive`).expect(404);
      const row = await prisma.asset.findUniqueOrThrow({
        where: { id: laptop.id },
      });
      expect(row.archivedAt).not.toBeNull();
      expect(row.archivedById).toBe(manager.id);

      const listed = await get(cookies.BOSS, `/assets?q=${laptop.tag}`).expect(
        200,
      );
      expect(listed.body.total).toBe(0);
      await assign(cookies.BOSS, recruiter.id, laptop.id).expect(404);
      // The tag is free for a new asset; the archived one keeps its history.
      await addAsset(cookies.BOSS, { tag: laptop.tag });
      const history = await get(
        cookies.BOSS,
        `/employees/${recruiter.id}/assets?q=${laptop.tag}`,
      ).expect(200);
      expect(history.body.total).toBe(1);
    });

    it('the asset list filters by type and pages on the server', async () => {
      await addAsset(cookies.BOSS, { type: 'MONITOR' });
      const monitors = await get(
        cookies.BOSS,
        '/assets?type=MONITOR&pageSize=1',
      ).expect(200);
      expect(monitors.body.pageSize).toBe(1);
      expect(monitors.body.items.length).toBeLessThanOrEqual(1);
      expect(monitors.body.total).toBeGreaterThanOrEqual(1);
      await get(cookies.BOSS, '/assets?type=CAR').expect(400);
      await get(cookies.BOSS, '/assets?available=maybe').expect(400);
    });
  });
});
