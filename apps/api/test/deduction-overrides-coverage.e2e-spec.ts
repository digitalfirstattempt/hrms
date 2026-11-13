import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencyPayroll,
  deleteOwnAgency,
  sessionFor,
  useOwnAgency,
  userIds,
} from './helpers.js';

type Method = 'get' | 'post' | 'patch';

describe('Deduction overrides: branches (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let otherAgencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let accounts: TestUser;
  let otherPerson: TestUser;
  let a: TestUser;
  let b: TestUser;
  let archivedPerson: TestUser;
  let pf: string;
  let flat: string;
  let archivedComponent: string;
  let otherComponent: string;

  const http = () => request(app.getHttpServer());
  const call = (method: Method, path: string) =>
    http()[method](`/api/v1${path}`);
  const as = async (user: TestUser) => ({
    Cookie: await sessionFor(user),
    'X-Requested-With': 'fetch',
  });

  async function makeComponent(
    forAgency: string,
    name: string,
    data: { kind: 'PERCENT_OF_GROSS' | 'FLAT_PAISE'; value: number },
    archived = false,
  ) {
    const row = await prisma.deductionComponent.create({
      data: {
        agencyId: forAgency,
        name,
        ...data,
        createdById: boss.id,
        archivedAt: archived ? new Date() : null,
      },
      select: { id: true },
    });
    return row.id;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
    const other = await prisma.agency.create({
      data: { name: 'Deepa Other Staffing' },
      select: { id: true },
    });
    otherAgencyId = other.id;

    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    a = await createDeepa('RECRUITER', tl.id);
    b = await createDeepa('RECRUITER', tl.id);
    archivedPerson = await createDeepa('RECRUITER', tl.id, {
      archivedAt: new Date(),
    });
    otherPerson = await createDeepa('RECRUITER', null, {
      agencyId: otherAgencyId,
    });
    pf = await makeComponent(agencyId, 'Deepa PF', {
      kind: 'PERCENT_OF_GROSS',
      value: 1200,
    });
    flat = await makeComponent(agencyId, 'Deepa flat', {
      kind: 'FLAT_PAISE',
      value: 20_000,
    });
    archivedComponent = await makeComponent(
      agencyId,
      'Deepa old',
      { kind: 'FLAT_PAISE', value: 100 },
      true,
    );
    otherComponent = await makeComponent(otherAgencyId, 'Deepa other', {
      kind: 'FLAT_PAISE',
      value: 100,
    });
  });

  afterAll(async () => {
    for (const id of [agencyId, otherAgencyId]) {
      await deleteAgencyPayroll(prisma, id);
    }
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.delete({ where: { id: otherAgencyId } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  describe('roles', () => {
    const routes: [Method, string, object?][] = [
      ['get', '/deduction-overrides'],
      ['get', '/deduction-overrides/changes'],
      ['post', '/deduction-overrides', { exempt: true }],
      ['patch', `/deduction-overrides/${randomUUID()}`, { exempt: true }],
      ['post', `/deduction-overrides/${randomUUID()}/archive`],
    ];

    it('has no session (401) on every route', async () => {
      for (const [method, path, body] of routes) {
        const res = await call(method, path)
          .set('X-Requested-With', 'fetch')
          .send(body);
        expect(res.status, `${method} ${path}`).toBe(401);
      }
    });

    it.each<[string, () => TestUser]>([
      ['Manager', () => manager],
      ['TL', () => tl],
      ['Recruiter', () => recruiter],
      ['Accounts', () => accounts],
    ])('refuses a %s on every route (403)', async (_, who) => {
      for (const [method, path, body] of routes) {
        const res = await call(method, path)
          .set(await as(who()))
          .send(body);
        expect(res.status, `${method} ${path}`).toBe(403);
        expect(res.body.message).toBe('You do not have permission to do this.');
      }
    });
  });

  describe('create', () => {
    const base = () => ({ userId: a.id, componentId: pf });
    it.each<[string, () => object, string]>([
      [
        'no person',
        () => ({ componentId: pf, exempt: true }),
        'Choose a person.',
      ],
      [
        'no deduction',
        () => ({ userId: a.id, exempt: true }),
        'Choose a deduction.',
      ],
      ['no exempt flag', () => base(), 'Exempt must be true or false.'],
      [
        'bad kind',
        () => ({ ...base(), exempt: false, kind: 'X' }),
        'Choose a valid kind.',
      ],
      [
        'fractional value',
        () => ({ ...base(), exempt: false, kind: 'FLAT_PAISE', value: 1.5 }),
        'The value must be a whole number.',
      ],
      [
        'zero value',
        () => ({ ...base(), exempt: false, kind: 'FLAT_PAISE', value: 0 }),
        'The value must be more than 0.',
      ],
      [
        'huge value',
        () => ({
          ...base(),
          exempt: false,
          kind: 'FLAT_PAISE',
          value: 2_000_000_000_000,
        }),
        'The value is too large.',
      ],
      [
        'fractional cap',
        () => ({
          ...base(),
          exempt: false,
          kind: 'PERCENT_OF_GROSS',
          value: 100,
          capPaise: 1.5,
        }),
        'The cap must be a whole number of paise.',
      ],
      [
        'zero cap',
        () => ({
          ...base(),
          exempt: false,
          kind: 'PERCENT_OF_GROSS',
          value: 100,
          capPaise: 0,
        }),
        'The cap must be more than 0.',
      ],
      [
        'exempt with a kind',
        () => ({ ...base(), exempt: true, kind: 'FLAT_PAISE' }),
        'An exempt person has no rate.',
      ],
      [
        'exempt with a value',
        () => ({ ...base(), exempt: true, value: 5 }),
        'An exempt person has no rate.',
      ],
      [
        'exempt with a cap',
        () => ({ ...base(), exempt: true, capPaise: 5 }),
        'An exempt person has no rate.',
      ],
      [
        'rate without kind',
        () => ({ ...base(), exempt: false, value: 5 }),
        'Enter the rate this person pays instead.',
      ],
      [
        'rate without value',
        () => ({ ...base(), exempt: false, kind: 'FLAT_PAISE' }),
        'Enter the rate this person pays instead.',
      ],
      [
        'over 100 percent',
        () => ({
          ...base(),
          exempt: false,
          kind: 'PERCENT_OF_GROSS',
          value: 10_001,
        }),
        'A percentage can be at most 100%.',
      ],
      [
        'a cap on a flat amount',
        () => ({
          ...base(),
          exempt: false,
          kind: 'FLAT_PAISE',
          value: 100,
          capPaise: 50,
        }),
        'A cap only applies to a percentage.',
      ],
    ])('rejects %s (400)', async (_, body, message) => {
      const res = await call('post', '/deduction-overrides')
        .set(await as(boss))
        .send(body());
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body.message)).toContain(message);
      expect(
        await prisma.deductionOverride.count({
          where: { createdById: boss.id },
        }),
      ).toBe(0);
    });

    it.each<[string, () => { userId: string; componentId: string }, string]>([
      [
        'a person of another agency',
        () => ({ userId: otherPerson.id, componentId: pf }),
        'This person was not found.',
      ],
      [
        'an archived person',
        () => ({ userId: archivedPerson.id, componentId: pf }),
        'This person was not found.',
      ],
      [
        'an unknown person',
        () => ({ userId: randomUUID(), componentId: pf }),
        'This person was not found.',
      ],
      [
        'a deduction of another agency',
        () => ({ userId: a.id, componentId: otherComponent }),
        'This deduction was not found.',
      ],
      [
        'an archived deduction',
        () => ({ userId: a.id, componentId: archivedComponent }),
        'This deduction was not found.',
      ],
    ])('answers 404 for %s', async (_, ids, message) => {
      const res = await call('post', '/deduction-overrides')
        .set(await as(boss))
        .send({ ...ids(), exempt: true });
      expect(res.status).toBe(404);
      expect(res.body.message).toBe(message);
    });

    it('creates an exempt exception and its audit row; a second one for the pair is 409', async () => {
      const res = await call('post', '/deduction-overrides')
        .set(await as(boss))
        .send({ userId: a.id, componentId: pf, exempt: true });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        exempt: true,
        kind: null,
        value: null,
        capPaise: null,
        user: { id: a.id, name: 'Deepa' },
        component: { id: pf, name: 'Deepa PF' },
      });
      const changes = await prisma.deductionOverrideChange.findMany({
        where: { overrideId: res.body.id },
      });
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({
        action: 'CREATED',
        fromValue: null,
        changedById: boss.id,
        toValue: { exempt: true, kind: null, value: null, capPaise: null },
      });

      const dup = await call('post', '/deduction-overrides')
        .set(await as(boss))
        .send({ userId: a.id, componentId: pf, exempt: true });
      expect(dup.status).toBe(409);
      expect(dup.body.message).toBe(
        'This person already has an exception for this deduction.',
      );
      expect(
        await prisma.deductionOverride.count({
          where: { userId: a.id, componentId: pf },
        }),
      ).toBe(1);
    });

    it('creates a percent exception with a cap, and a flat one with a null cap', async () => {
      const pct = await call('post', '/deduction-overrides')
        .set(await as(boss))
        .send({
          userId: b.id,
          componentId: pf,
          exempt: false,
          kind: 'PERCENT_OF_GROSS',
          value: 500,
          capPaise: 150_000,
        });
      expect(pct.status).toBe(201);
      expect(pct.body).toMatchObject({
        exempt: false,
        kind: 'PERCENT_OF_GROSS',
        value: 500,
        capPaise: 150_000,
      });
      const fl = await call('post', '/deduction-overrides')
        .set(await as(boss))
        .send({
          userId: b.id,
          componentId: flat,
          exempt: false,
          kind: 'FLAT_PAISE',
          value: 7_500,
          capPaise: null,
        });
      expect(fl.status).toBe(201);
      expect(fl.body).toMatchObject({ kind: 'FLAT_PAISE', capPaise: null });
    });
  });

  describe('update, list, changes and archive', () => {
    let overrideId: string;
    let exemptId: string;

    beforeAll(async () => {
      const rows = await prisma.deductionOverride.findMany({
        where: { userId: { in: [a.id, b.id] }, componentId: pf },
        select: { id: true, userId: true },
      });
      overrideId = rows.find((r) => r.userId === b.id)!.id;
      exemptId = rows.find((r) => r.userId === a.id)!.id;
    });

    const patch = async (id: string, body: object) =>
      call('patch', `/deduction-overrides/${id}`)
        .set(await as(boss))
        .send(body);

    it('answers 400 on a bad body, a bad id, and a combination that does not fit', async () => {
      expect((await patch(overrideId, { value: 0 })).status).toBe(400);
      expect((await patch(overrideId, { kind: 'NOPE' })).status).toBe(400);
      expect((await patch(overrideId, { userId: a.id })).status).toBe(400);
      expect((await patch('not-a-uuid', { exempt: true })).status).toBe(400);
      const over = await patch(overrideId, { value: 20_000 });
      expect(over.status).toBe(400);
      expect(over.body.message).toBe('A percentage can be at most 100%.');
      const flatCap = await patch(overrideId, {
        kind: 'FLAT_PAISE',
        value: 100,
      });
      expect(flatCap.status).toBe(400);
      expect(flatCap.body.message).toBe('A cap only applies to a percentage.');
      const needsRate = await patch(exemptId, { exempt: false });
      expect(needsRate.status).toBe(400);
      expect(needsRate.body.message).toBe(
        'Enter the rate this person pays instead.',
      );
    });

    it('answers 404 for an unknown exception', async () => {
      const res = await patch(randomUUID(), { exempt: true });
      expect(res.status).toBe(404);
      expect(res.body.message).toBe('This exception was not found.');
    });

    it('an edit that changes nothing writes nothing', async () => {
      const before = await prisma.deductionOverrideChange.count({
        where: { overrideId },
      });
      const res = await patch(overrideId, {});
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ value: 500, capPaise: 150_000 });
      const same = await patch(overrideId, { value: 500 });
      expect(same.status).toBe(200);
      expect(
        await prisma.deductionOverrideChange.count({ where: { overrideId } }),
      ).toBe(before);
    });

    it('changes the value, drops the cap with null, clears the rate when made exempt, and takes a rate again', async () => {
      const res = await patch(overrideId, { value: 600, capPaise: null });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ value: 600, capPaise: null });
      const kept = await patch(overrideId, { capPaise: 99_000 });
      expect(kept.body).toMatchObject({ value: 600, capPaise: 99_000 });

      const exempt = await patch(overrideId, {
        exempt: true,
        kind: 'FLAT_PAISE',
        value: 9,
      });
      expect(exempt.status).toBe(200);
      expect(exempt.body).toMatchObject({
        exempt: true,
        kind: null,
        value: null,
        capPaise: null,
      });
      const back = await patch(overrideId, {
        exempt: false,
        kind: 'FLAT_PAISE',
        value: 3_000,
      });
      expect(back.status).toBe(200);
      expect(back.body).toMatchObject({
        exempt: false,
        kind: 'FLAT_PAISE',
        value: 3_000,
        capPaise: null,
      });
      const log = await prisma.deductionOverrideChange.findMany({
        where: { overrideId, action: 'UPDATED' },
        orderBy: { createdAt: 'asc' },
      });
      expect(log).toHaveLength(4);
      expect(log[0]).toMatchObject({
        changedById: boss.id,
        fromValue: { value: 500, capPaise: 150_000 },
        toValue: { value: 600, capPaise: null },
      });
    });

    it('lists live exceptions of one person, paginated, and rejects bad queries', async () => {
      const mine = await call('get', `/deduction-overrides?userId=${b.id}`).set(
        await as(boss),
      );
      expect(mine.status).toBe(200);
      expect(mine.body.total).toBe(2);
      expect(
        mine.body.items.map((i: { user: { id: string } }) => i.user.id),
      ).toEqual([b.id, b.id]);

      const page = await call(
        'get',
        `/deduction-overrides?userId=${b.id}&page=2&pageSize=1`,
      ).set(await as(boss));
      expect(page.body).toMatchObject({ total: 2, page: 2, pageSize: 1 });
      expect(page.body.items).toHaveLength(1);

      const none = await call(
        'get',
        `/deduction-overrides?userId=${randomUUID()}`,
      ).set(await as(boss));
      expect(none.body).toMatchObject({ items: [], total: 0 });

      const all = await call('get', '/deduction-overrides').set(await as(boss));
      expect(all.status).toBe(200);
      expect(all.body.total).toBeGreaterThanOrEqual(3);

      expect(
        (
          await call('get', '/deduction-overrides?userId=nope').set(
            await as(boss),
          )
        ).status,
      ).toBe(400);
      expect(
        (
          await call('get', '/deduction-overrides?pageSize=0').set(
            await as(boss),
          )
        ).status,
      ).toBe(400);
    });

    it('lists the change log with from and to', async () => {
      const res = await call(
        'get',
        '/deduction-overrides/changes?pageSize=100',
      ).set(await as(boss));
      expect(res.status).toBe(200);
      const mine = res.body.items.filter(
        (i: { user: { id: string } }) => i.user.id === b.id,
      );
      const created = mine.find(
        (i: { action: string; component: { name: string } }) =>
          i.action === 'CREATED' && i.component.name === 'Deepa PF',
      );
      expect(created).toMatchObject({
        from: null,
        to: { exempt: false, kind: 'PERCENT_OF_GROSS', value: 500 },
        changedBy: { id: boss.id },
        component: { name: 'Deepa PF' },
      });
      const updated = mine.find(
        (i: { action: string }) => i.action === 'UPDATED',
      );
      expect(updated.from).not.toBeNull();
      const paged = await call(
        'get',
        '/deduction-overrides/changes?page=1&pageSize=1',
      ).set(await as(boss));
      expect(paged.body.items).toHaveLength(1);
      expect(paged.body.pageSize).toBe(1);
    });

    it('fills the defaults when an audit row lacks keys', async () => {
      const bare = await prisma.deductionOverrideChange.create({
        data: {
          overrideId,
          action: 'UPDATED',
          fromValue: {},
          toValue: {},
          changedById: boss.id,
        },
      });
      const res = await call(
        'get',
        '/deduction-overrides/changes?pageSize=100',
      ).set(await as(boss));
      const row = res.body.items.find((i: { id: string }) => i.id === bare.id);
      const empty = { exempt: false, kind: null, value: null, capPaise: null };
      expect(row.from).toEqual(empty);
      expect(row.to).toEqual(empty);
    });

    it('archives an exception once; the second try and an unknown id are 404', async () => {
      const res = await call(
        'post',
        `/deduction-overrides/${exemptId}/archive`,
      ).set(await as(boss));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: exemptId, exempt: true });
      expect(
        (
          await prisma.deductionOverride.findUniqueOrThrow({
            where: { id: exemptId },
          })
        ).archivedAt,
      ).not.toBeNull();
      const log = await prisma.deductionOverrideChange.findFirstOrThrow({
        where: { overrideId: exemptId, action: 'ARCHIVED' },
      });
      expect(log.changedById).toBe(boss.id);
      expect(log.fromValue).toEqual(log.toValue);

      const again = await call(
        'post',
        `/deduction-overrides/${exemptId}/archive`,
      ).set(await as(boss));
      expect(again.status).toBe(404);
      expect(again.body.message).toBe('This exception was not found.');
      expect((await patch(exemptId, { exempt: true })).status).toBe(404);
      const unknown = await call(
        'post',
        `/deduction-overrides/${randomUUID()}/archive`,
      ).set(await as(boss));
      expect(unknown.status).toBe(404);
      const badId = await call('post', '/deduction-overrides/nope/archive').set(
        await as(boss),
      );
      expect(badId.status).toBe(400);

      const reuse = await call('post', '/deduction-overrides')
        .set(await as(boss))
        .send({ userId: a.id, componentId: pf, exempt: true });
      expect(reuse.status).toBe(201);
    });
  });
});
