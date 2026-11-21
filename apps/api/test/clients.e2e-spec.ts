import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import {
  CLIENT_NOT_APPROVED_FOR_REQUIREMENT,
  ROLES,
  type Role,
} from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  changeBehindLock,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

describe('Clients (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());

  /**
   * `get(...)` and `send(...)` resolve to `{ expect }`, used as `.then((r) => r.expect(200))`.
   * They sign in before building the request, because supertest starts listening when a
   * request is built, and wrap it because a supertest request is itself a thenable.
   */
  type Pending = { expect: (status: number) => request.Test };
  const pending = (test: request.Test): Pending => ({
    expect: (status) => test.expect(status),
  });

  async function get(user: TestUser, path: string): Promise<Pending> {
    const cookie = await sessionFor(user);
    return pending(http().get(`/api/v1${path}`).set('Cookie', cookie));
  }

  async function send(
    user: TestUser,
    method: 'post' | 'patch' | 'put',
    path: string,
    body?: object,
  ): Promise<Pending> {
    const cookie = await sessionFor(user);
    return pending(
      http()
        [method](`/api/v1${path}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body),
    );
  }

  /** An Owner, two Managers, a TL under the first, and an Accounts user. */
  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    return { boss, manager, otherManager, tl, accounts };
  }

  /** A unique client name, so a test's search only finds its own rows. */
  const uniqueName = () => `Deepa Textiles ${randomUUID().slice(0, 8)}`;

  /** A client run by `manager`, created directly in the database. */
  async function seedClient(
    manager: TestUser,
    name = uniqueName(),
    extra: {
      status?: 'ACTIVE' | 'ON_HOLD' | 'CLOSED';
      city?: string;
      serviceType?: 'RECRUITMENT' | 'PAYROLL_STAFFING' | 'BOTH';
    } = {},
  ) {
    return prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name,
        managerId: manager.id,
        createdById: manager.id,
        ...extra,
      },
      select: { id: true, code: true, name: true },
    });
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    await prisma.permissionOverride.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirement.deleteMany({ where: { client: owned } });
    await prisma.clientChange.deleteMany({ where: { client: owned } });
    await prisma.clientApprovalChange.deleteMany({ where: { client: owned } });
    await prisma.clientFeeEdit.deleteMany({ where: { client: owned } });
    await prisma.clientContact.deleteMany({ where: { client: owned } });
    await prisma.client.deleteMany({ where: owned });
    // Lowest rung first: reportsToId restricts deletes.
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('GET /clients', () => {
    it('the Owner and Accounts see every client; a Manager only their own', async () => {
      const { boss, manager, otherManager, accounts } = await org();
      const tag = randomUUID().slice(0, 8);
      const mine = await seedClient(manager, `Deepa Mills ${tag}`);
      const theirs = await seedClient(otherManager, `Deepa Foods ${tag}`);

      for (const user of [boss, accounts]) {
        const res = await get(user, `/clients?q=${tag}`).then((r) =>
          r.expect(200),
        );
        expect(res.body.total).toBe(2);
        expect(res.body.items.map((c: { id: string }) => c.id).sort()).toEqual(
          [mine.id, theirs.id].sort(),
        );
      }

      const res = await get(manager, `/clients?q=${tag}`).then((r) =>
        r.expect(200),
      );
      expect(res.body).toMatchObject({
        total: 1,
        page: 1,
        items: [
          { id: mine.id, manager: { id: manager.id }, primaryContact: null },
        ],
      });
    });

    it('searches by code, filters by status, sorts and pages', async () => {
      const { boss, manager } = await org();
      const tag = randomUUID().slice(0, 8);
      const a = await seedClient(manager, `Deepa A ${tag}`, { city: 'Pune' });
      const b = await seedClient(manager, `Deepa B ${tag}`, {
        status: 'ON_HOLD',
      });

      const byCode = await get(
        boss,
        `/clients?q=CLI-${String(a.code).padStart(4, '0')}`,
      ).then((r) => r.expect(200));
      expect(byCode.body.items.map((c: { id: string }) => c.id)).toContain(
        a.id,
      );

      const onHold = await get(boss, `/clients?q=${tag}&status=ON_HOLD`).then(
        (r) => r.expect(200),
      );
      expect(onHold.body.items.map((c: { id: string }) => c.id)).toEqual([
        b.id,
      ]);

      const page2 = await get(
        boss,
        `/clients?q=${tag}&sort=-name&pageSize=1&page=2`,
      ).then((r) => r.expect(200));
      expect(page2.body).toMatchObject({
        total: 2,
        page: 2,
        pageSize: 1,
        items: [{ id: a.id }],
      });
    });

    it("filters by service type, inside the caller's scope (T-892)", async () => {
      const { boss, manager, otherManager } = await org();
      const tag = randomUUID().slice(0, 8);
      const rec = await seedClient(manager, `Deepa R ${tag}`);
      const pay = await seedClient(manager, `Deepa P ${tag}`, {
        serviceType: 'PAYROLL_STAFFING',
      });
      const both = await seedClient(otherManager, `Deepa B ${tag}`, {
        serviceType: 'BOTH',
      });
      const ids = async (user: TestUser, type: string) =>
        (
          await get(user, `/clients?q=${tag}&serviceType=${type}`).then((r) =>
            r.expect(200),
          )
        ).body.items.map((c: { id: string }) => c.id);
      // A new row defaults to Recruitment.
      expect(await ids(boss, 'RECRUITMENT')).toEqual([rec.id]);
      expect(await ids(boss, 'PAYROLL_STAFFING')).toEqual([pay.id]);
      expect(await ids(boss, 'BOTH')).toEqual([both.id]);
      // A Manager never sees another manager's client through the filter.
      expect(await ids(manager, 'BOTH')).toEqual([]);
      expect(await ids(manager, 'PAYROLL_STAFFING')).toEqual([pay.id]);
    });

    it.each([
      'pageSize=0',
      'pageSize=1000',
      'sort=passwordHash',
      'status=OPEN',
      'serviceType=STAFFING',
      'managerId=nope',
    ])('rejects ?%s (400)', async (query) => {
      const { boss } = await org();
      await get(boss, `/clients?${query}`).then((r) => r.expect(400));
    });

    it('a Recruiter gets 403', async () => {
      const user = await createDeepa('RECRUITER');
      await get(user, '/clients').then((r) => r.expect(403));
    });
  });

  describe('a TL (T-207)', () => {
    it("lists and views their Manager's clients and contacts, not another Manager's", async () => {
      const { manager, otherManager, tl } = await org();
      const tag = randomUUID().slice(0, 8);
      const mine = await seedClient(manager, `Deepa Mills ${tag}`);
      const theirs = await seedClient(otherManager, `Deepa Foods ${tag}`);
      await prisma.clientContact.create({
        data: { clientId: mine.id, name: 'Deepa', isPrimary: true },
      });

      const list = await get(tl, `/clients?q=${tag}`).then((r) =>
        r.expect(200),
      );
      expect(list.body).toMatchObject({
        total: 1,
        items: [{ id: mine.id, manager: { id: manager.id } }],
      });
      await get(tl, `/clients/${mine.id}`).then((r) => r.expect(200));
      const contacts = await get(tl, `/clients/${mine.id}/contacts`).then((r) =>
        r.expect(200),
      );
      expect(contacts.body.total).toBe(1);

      await get(tl, `/clients/${theirs.id}`).then((r) => r.expect(404));
      await get(tl, `/clients/${theirs.id}/contacts`).then((r) =>
        r.expect(404),
      );
    });

    it('is read-only: every write is a 403', async () => {
      const { manager, tl } = await org();
      const mine = await seedClient(manager);
      const contact = await prisma.clientContact.create({
        data: { clientId: mine.id, name: 'Deepa' },
        select: { id: true },
      });
      const contacts = `/clients/${mine.id}/contacts`;
      await send(tl, 'post', '/clients', { name: uniqueName() }).then((r) =>
        r.expect(403),
      );
      await send(tl, 'patch', `/clients/${mine.id}`, { name: 'Deepa' }).then(
        (r) => r.expect(403),
      );
      await send(tl, 'post', `/clients/${mine.id}/archive`).then((r) =>
        r.expect(403),
      );
      await send(tl, 'post', contacts, { name: 'Deepa' }).then((r) =>
        r.expect(403),
      );
      await send(tl, 'patch', `${contacts}/${contact.id}`, {
        name: 'Deepa',
      }).then((r) => r.expect(403));
      await send(tl, 'post', `${contacts}/${contact.id}/archive`).then((r) =>
        r.expect(403),
      );
      const stored = await prisma.client.findUniqueOrThrow({
        where: { id: mine.id },
        select: { name: true, archivedAt: true },
      });
      expect(stored).toEqual({ name: mine.name, archivedAt: null });
    });
  });

  describe('GET /clients/:id', () => {
    it("a Manager gets 404 for another manager's client; Accounts reads it", async () => {
      const { manager, otherManager, accounts } = await org();
      const theirs = await seedClient(otherManager);
      await get(manager, `/clients/${theirs.id}`).then((r) => r.expect(404));
      const res = await get(accounts, `/clients/${theirs.id}`).then((r) =>
        r.expect(200),
      );
      expect(res.body).toMatchObject({ id: theirs.id, name: theirs.name });
    });

    it('rejects an id that is not a UUID (400)', async () => {
      const { boss } = await org();
      await get(boss, '/clients/42').then((r) => r.expect(400));
    });
  });

  describe('POST /clients', () => {
    it('the Owner creates a client for a Manager (201)', async () => {
      const { boss, manager } = await org();
      const name = uniqueName();
      const res = await send(boss, 'post', '/clients', {
        name: `  ${name}  `,
        managerId: manager.id,
        industry: 'BFSI',
        gstin: '27aapfu0939f1zv',
        city: 'Pune',
        state: 'Maharashtra',
        billingDays: 90,
        feeModel: 'PER_SELECTION',
        feePaise: 2500000,
        targetJoinings: 10,
        closingDate: '2027-03-31',
      }).then((r) => r.expect(201));
      expect(res.body).toMatchObject({
        name,
        status: 'ON_HOLD',
        gstin: '27AAPFU0939F1ZV',
        billingDays: 90,
        feeModel: 'PER_SELECTION',
        feePaise: 2500000,
        closingDate: '2027-03-31',
        manager: { id: manager.id, name: 'Deepa' },
        primaryContact: null,
        archivedAt: null,
      });
      expect(typeof res.body.code).toBe('number');
      const stored = await prisma.client.findUniqueOrThrow({
        where: { id: res.body.id },
        select: { createdById: true },
      });
      expect(stored.createdById).toBe(boss.id);
    });

    it('stores the service type; it defaults to Recruitment and rejects an unknown value (T-892)', async () => {
      const { boss, manager } = await org();
      const KEY = 'clients.allowBothServiceType';
      // Off by default: the Both type is refused until the Owner turns it on (T-1642).
      await send(boss, 'post', '/clients', {
        name: uniqueName(),
        managerId: manager.id,
        serviceType: 'BOTH',
      }).then((r) => r.expect(400));
      await send(boss, 'put', `/settings/app/${KEY}`, { value: true }).then(
        (r) => r.expect(200),
      );
      let made;
      try {
        made = await send(boss, 'post', '/clients', {
          name: uniqueName(),
          managerId: manager.id,
          serviceType: 'BOTH',
        }).then((r) => r.expect(201));
      } finally {
        await prisma.appSetting.deleteMany({ where: { key: KEY } });
        await prisma.appSettingChange.deleteMany({
          where: { settingKey: KEY, changedById: boss.id },
        });
      }
      expect(made.body.serviceType).toBe('BOTH');
      // A client already on Both may be saved again with Both after the setting is off.
      await send(boss, 'patch', `/clients/${made.body.id}`, {
        serviceType: 'BOTH',
        city: 'Pune',
      }).then((r) => r.expect(200));
      await send(boss, 'patch', `/clients/${made.body.id}`, {
        serviceType: 'RECRUITMENT',
      }).then((r) => r.expect(200));
      await send(boss, 'patch', `/clients/${made.body.id}`, {
        serviceType: 'BOTH',
      }).then((r) => r.expect(400));
      const plain = await send(manager, 'post', '/clients', {
        name: uniqueName(),
      }).then((r) => r.expect(201));
      expect(plain.body.serviceType).toBe('RECRUITMENT');
      for (const serviceType of ['STAFFING', null, '']) {
        await send(manager, 'post', '/clients', {
          name: uniqueName(),
          serviceType,
        }).then((r) => r.expect(400));
      }
    });

    it('a Manager creates a client they run (201)', async () => {
      const { manager } = await org();
      const res = await send(manager, 'post', '/clients', {
        name: uniqueName(),
      }).then((r) => r.expect(201));
      expect(res.body).toMatchObject({
        manager: { id: manager.id },
        feeModel: 'PER_JOINING',
      });
    });

    it('a Manager cannot give a client to another manager (403)', async () => {
      const { manager, otherManager } = await org();
      const res = await send(manager, 'post', '/clients', {
        name: uniqueName(),
        managerId: otherManager.id,
      }).then((r) => r.expect(403));
      expect(res.body.message).toBe(
        'Only the Owner can give a client to another manager.',
      );
    });

    it('the Owner creates a client managed by themselves (201)', async () => {
      const { boss } = await org();
      const named = await send(boss, 'post', '/clients', {
        name: uniqueName(),
        managerId: boss.id,
      }).then((r) => r.expect(201));
      expect(named.body.manager.id).toBe(boss.id);
      const omitted = await send(boss, 'post', '/clients', {
        name: uniqueName(),
      }).then((r) => r.expect(201));
      expect(omitted.body.manager.id).toBe(boss.id);
    });

    it('the manager must be an active Manager or the Owner (400)', async () => {
      const { boss, tl } = await org();
      const archived = await createDeepa('MANAGER', boss.id);
      await prisma.user.update({
        where: { id: archived.id },
        data: { archivedAt: new Date() },
      });
      for (const managerId of [tl.id, archived.id]) {
        const res = await send(boss, 'post', '/clients', {
          name: uniqueName(),
          managerId,
        }).then((r) => r.expect(400));
        expect(res.body.message).toBe(
          'Choose an active manager or the Owner to run this client.',
        );
      }
    });

    it.each([
      { name: '   ' },
      { name: 'Deepa', gstin: '27AAPFU0939F1Z' },
      { name: 'Deepa', feePaise: -1 },
      { name: 'Deepa', feePaise: 12.5 },
      { name: 'Deepa', closingDate: '2027-02-30' },
      { name: 'Deepa', status: null },
      { name: 'Deepa', createdById: randomUUID() },
    ])('rejects invalid input %o (400)', async (body) => {
      const { manager } = await org();
      await send(manager, 'post', '/clients', body).then((r) => r.expect(400));
    });

    it('names each failed property next to its sentence (`fields`), and keeps `message` flat (T-019)', async () => {
      const { manager } = await org();
      const res = await send(manager, 'post', '/clients', {
        name: '   ',
        gstin: '27AAPFU0939F1Z',
      }).then((r) => r.expect(400));
      const body = res.body as {
        message: string[];
        fields: Record<string, string[]>;
      };
      expect(Object.keys(body.fields).sort()).toEqual(['gstin', 'name']);
      expect(body.message).toEqual(Object.values(body.fields).flat());
    });

    it.each<Role>(['ACCOUNTS', 'TL', 'RECRUITER'])(
      'a %s gets 403',
      async (role) => {
        const user = await createDeepa(role);
        await send(user, 'post', '/clients', { name: uniqueName() }).then((r) =>
          r.expect(403),
        );
      },
    );

    it('needs X-Requested-With (403)', async () => {
      const { manager } = await org();
      const cookie = await sessionFor(manager);
      await http()
        .post('/api/v1/clients')
        .set('Cookie', cookie)
        .send({ name: uniqueName() })
        .expect(403);
    });
  });

  describe('PATCH /clients/:id', () => {
    it('a Manager edits and clears fields on their own client (200)', async () => {
      const { manager } = await org();
      const client = await seedClient(manager, uniqueName(), { city: 'Pune' });
      const res = await send(manager, 'patch', `/clients/${client.id}`, {
        status: 'ON_HOLD',
        city: '',
        feePaise: 100000,
      }).then((r) => r.expect(200));
      expect(res.body).toMatchObject({
        id: client.id,
        name: client.name,
        status: 'ON_HOLD',
        city: null,
        feePaise: null,
      });
    });

    it("a Manager's new fee waits as a pending revision, the Owner's applies at once (T-1040)", async () => {
      const { boss, manager } = await org();
      const client = await seedClient(manager, uniqueName());
      const asked = await send(manager, 'patch', `/clients/${client.id}`, {
        feePaise: 150000,
        city: 'Pune',
      }).then((r) => r.expect(200));
      expect(asked.body).toMatchObject({ city: 'Pune', feePaise: null });
      const pending = await prisma.clientFeeRevision.findMany({
        where: { clientId: client.id, status: 'PENDING' },
      });
      expect(pending).toHaveLength(1);
      expect(pending[0].feePaise).toBe(150000);
      expect(pending[0].requestedById).toBe(manager.id);
      // A second ask while one waits is refused.
      await send(manager, 'patch', `/clients/${client.id}`, {
        feePaise: 160000,
      }).then((r) => r.expect(409));
      // The same fee again is no change, so no request.
      await send(manager, 'patch', `/clients/${client.id}`, {
        city: 'Delhi',
      }).then((r) => r.expect(200));

      // The refused ask rolled back the other fields too.
      const kept = await prisma.client.findUniqueOrThrow({
        where: { id: client.id },
        select: { city: true },
      });
      expect(kept.city).toBe('Delhi');
      await send(manager, 'patch', `/clients/${client.id}`, {
        feePaise: 160000,
        city: 'Goa',
      }).then((r) => r.expect(409));
      expect(
        (
          await prisma.client.findUniqueOrThrow({
            where: { id: client.id },
            select: { city: true },
          })
        ).city,
      ).toBe('Delhi');

      const direct = await send(boss, 'patch', `/clients/${client.id}`, {
        feePaise: 200000,
      }).then((r) => r.expect(200));
      expect(direct.body.feePaise).toBe(200000);
      // The Owner's change settled the open request, so it can't revert the fee.
      expect(
        await prisma.clientFeeRevision.count({
          where: { clientId: client.id, status: 'PENDING' },
        }),
      ).toBe(0);
      await send(
        boss,
        'post',
        `/clients/${client.id}/fee-revisions/${pending[0].id}/approve`,
        {},
      ).then((r) => r.expect(409));
      expect(
        await prisma.clientFeeRevision.count({
          where: { clientId: client.id, status: 'APPROVED', feePaise: 200000 },
        }),
      ).toBe(1);
    });

    it("a Manager's pending fee revision starts from the terms in force today, not a lagging row (T-1040)", async () => {
      const { boss, manager } = await org();
      const client = await seedClient(manager, uniqueName());
      const today = indiaDay(new Date());
      const base = {
        clientId: client.id,
        status: 'APPROVED' as const,
        requestedById: boss.id,
        decidedById: boss.id,
        decidedAt: new Date(),
        reason: 'seed',
      };
      await prisma.clientFeeRevision.createMany({
        data: [
          {
            ...base,
            model: 'FLAT',
            effectiveFrom: new Date(`${addDays(today, -5)}T00:00:00.000Z`),
          },
          {
            ...base,
            model: 'RETAINER',
            feePaise: 5000000,
            effectiveFrom: new Date(`${today}T00:00:00.000Z`),
          },
        ],
      });
      await send(manager, 'patch', `/clients/${client.id}`, {
        feePaise: 150000,
      }).then((r) => r.expect(200));
      const pending = await prisma.clientFeeRevision.findFirstOrThrow({
        where: { clientId: client.id, status: 'PENDING' },
      });
      expect(pending.model).toBe('RETAINER');
      expect(pending.feePaise).toBe(150000);
    });

    it('changes the service type, leaves it alone when absent, and is scoped (T-892)', async () => {
      const { manager, otherManager, accounts } = await org();
      const client = await seedClient(manager);
      const path = `/clients/${client.id}`;
      const res = await send(manager, 'patch', path, {
        serviceType: 'PAYROLL_STAFFING',
      }).then((r) => r.expect(200));
      expect(res.body.serviceType).toBe('PAYROLL_STAFFING');
      const kept = await send(manager, 'patch', path, { city: 'Pune' }).then(
        (r) => r.expect(200),
      );
      expect(kept.body.serviceType).toBe('PAYROLL_STAFFING');
      await send(manager, 'patch', path, { serviceType: 'NOPE' }).then((r) =>
        r.expect(400),
      );
      await send(otherManager, 'patch', path, { serviceType: 'BOTH' }).then(
        (r) => r.expect(404),
      );
      await send(accounts, 'patch', path, { serviceType: 'BOTH' }).then((r) =>
        r.expect(403),
      );
    });

    it('a client holds several locations; they list, search by city, replace and clear (T-2051)', async () => {
      const { manager, otherManager } = await org();
      const tag = randomUUID().slice(0, 8);
      const city = `Nashik${tag}`;
      const made = await send(manager, 'post', '/clients', {
        name: uniqueName(),
        city: 'Pune',
        state: 'Maharashtra',
        locations: [
          { city: 'Pune', state: 'Maharashtra', address: 'Hinjewadi Phase 1' },
          { city, state: 'Maharashtra' },
          { city: 'Bengaluru', state: 'Karnataka', address: null },
          // The same city and state twice is kept once.
          { city: 'pune', state: 'maharashtra' },
        ],
      }).then((r) => r.expect(201));
      expect(made.body.city).toBe('Pune');
      expect(made.body.locations).toEqual([
        { city: 'Bengaluru', state: 'Karnataka', address: null },
        { city, state: 'Maharashtra', address: null },
        { city: 'Pune', state: 'Maharashtra', address: 'Hinjewadi Phase 1' },
      ]);

      // The city search finds the client by any location, and only in scope.
      const found = await get(manager, `/clients?q=${city}`).then((r) =>
        r.expect(200),
      );
      expect(found.body.items.map((c: { id: string }) => c.id)).toEqual([
        made.body.id,
      ]);
      expect(found.body.items[0].locations).toHaveLength(3);
      const other = await get(otherManager, `/clients?q=${city}`).then((r) =>
        r.expect(200),
      );
      expect(other.body.total).toBe(0);

      const path = `/clients/${made.body.id}`;
      // An edit that leaves the list out keeps it; a list replaces it; an empty list clears it.
      const kept = await send(manager, 'patch', path, {
        industry: 'BFSI',
      }).then((r) => r.expect(200));
      expect(kept.body.locations).toHaveLength(3);
      const replaced = await send(manager, 'patch', path, {
        locations: [{ city: 'Mumbai' }],
      }).then((r) => r.expect(200));
      expect(replaced.body.locations).toEqual([
        { city: 'Mumbai', state: null, address: null },
      ]);
      const none = await get(manager, `/clients?q=${city}`).then((r) =>
        r.expect(200),
      );
      expect(none.body.total).toBe(0);
      const cleared = await send(manager, 'patch', path, {
        locations: [],
      }).then((r) => r.expect(200));
      expect(cleared.body.locations).toEqual([]);

      const bad = await send(manager, 'patch', path, {
        locations: [{ city: ' ' }],
      }).then((r) => r.expect(400));
      expect(bad.body.fields).toHaveProperty(['locations.0.city']);
    });

    it('a sourcing fee is flat or a percent, never both; a switch is logged; a TL sees neither (T-2053)', async () => {
      const { manager } = await org();
      const made = await send(manager, 'post', '/clients', {
        name: uniqueName(),
        sourcingFeeBasisPoints: 750,
      }).then((r) => r.expect(201));
      expect(made.body).toMatchObject({
        sourcingFeePaise: null,
        sourcingFeeBasisPoints: 750,
      });
      const path = `/clients/${made.body.id}`;
      // Both at once, or one beside the stored other, is refused.
      await send(manager, 'post', '/clients', {
        name: uniqueName(),
        sourcingFeePaise: 100,
        sourcingFeeBasisPoints: 100,
      }).then((r) => r.expect(400));
      const clash = await send(manager, 'patch', path, {
        sourcingFeePaise: 250000,
      }).then((r) => r.expect(400));
      expect(clash.body.message).toBe(
        'Set the sourcing fee as an amount or a percentage, not both.',
      );
      for (const bad of [0, 10001, 2.5]) {
        await send(manager, 'patch', path, {
          sourcingFeeBasisPoints: bad,
        }).then((r) => r.expect(400));
      }
      const flat = await send(manager, 'patch', path, {
        sourcingFeePaise: 250000,
        sourcingFeeBasisPoints: null,
      }).then((r) => r.expect(200));
      expect(flat.body).toMatchObject({
        sourcingFeePaise: 250000,
        sourcingFeeBasisPoints: null,
      });
      const edits = await get(manager, `${path}/fee-edits`).then((r) =>
        r.expect(200),
      );
      expect(edits.body.items[0]).toMatchObject({
        fromSourcingFeePaise: null,
        toSourcingFeePaise: 250000,
        fromSourcingFeeBasisPoints: 750,
        toSourcingFeeBasisPoints: null,
      });
      const commercial = await get(manager, `${path}/commercial-edits`).then(
        (r) => r.expect(200),
      );
      expect(
        commercial.body.items.map((e: { field: string }) => e.field),
      ).toEqual(
        expect.arrayContaining(['sourcingFeePaise', 'sourcingFeeBasisPoints']),
      );
      const tl = await createDeepa('TL', manager.id);
      await send(manager, 'patch', path, {
        sourcingFeePaise: null,
        sourcingFeeBasisPoints: 500,
      }).then((r) => r.expect(200));
      const tlView = await get(tl, path).then((r) => r.expect(200));
      expect(tlView.body.sourcingFeeBasisPoints).toBeNull();
    });

    it('a percent sourcing fee has its own basis, apart from the fee basis; it is logged and refused without a percent (T-2312)', async () => {
      const { manager } = await org();
      // No sourcing basis on a new client: it follows the fee basis, nothing is set.
      const made = await send(manager, 'post', '/clients', {
        name: uniqueName(),
        feeCtcBasis: 'MONTHLY_CTC',
        sourcingFeeBasisPoints: 500,
      }).then((r) => r.expect(201));
      expect(made.body).toMatchObject({
        feeCtcBasis: 'MONTHLY_CTC',
        sourcingFeeCtcBasis: null,
      });
      const path = `/clients/${made.body.id}`;
      // A sourcing basis with no percent sourcing fee is refused, on create and on edit.
      const message =
        'Set a percentage sourcing fee before choosing what it is a share of.';
      const noPercent = await send(manager, 'post', '/clients', {
        name: uniqueName(),
        sourcingFeePaise: 100,
        sourcingFeeCtcBasis: 'TAKE_HOME',
      }).then((r) => r.expect(400));
      expect(noPercent.body.message).toBe(message);
      await send(manager, 'patch', path, {
        sourcingFeeBasisPoints: null,
        sourcingFeePaise: 100,
        sourcingFeeCtcBasis: 'TAKE_HOME',
      }).then((r) => r.expect(400));
      await send(manager, 'patch', path, {
        sourcingFeeCtcBasis: 'WEEKLY',
      }).then((r) => r.expect(400));
      // Setting it changes the sourcing basis only; the fee basis stays.
      const set = await send(manager, 'patch', path, {
        sourcingFeeCtcBasis: 'TAKE_HOME',
      }).then((r) => r.expect(200));
      expect(set.body).toMatchObject({
        feeCtcBasis: 'MONTHLY_CTC',
        sourcingFeeCtcBasis: 'TAKE_HOME',
      });
      // Changing the fee basis leaves the sourcing basis alone.
      const moved = await send(manager, 'patch', path, {
        feeCtcBasis: null,
      }).then((r) => r.expect(200));
      expect(moved.body).toMatchObject({
        feeCtcBasis: null,
        sourcingFeeCtcBasis: 'TAKE_HOME',
      });
      const edits = await get(manager, `${path}/fee-edits`).then((r) =>
        r.expect(200),
      );
      const log = edits.body.items.find(
        (e: { fromSourcingFeeCtcBasis: string | null }) =>
          e.fromSourcingFeeCtcBasis === null,
      );
      expect(log).toMatchObject({
        fromSourcingFeeCtcBasis: null,
        toSourcingFeeCtcBasis: 'TAKE_HOME',
        fromFeeCtcBasis: 'MONTHLY_CTC',
        toFeeCtcBasis: 'MONTHLY_CTC',
      });
      // Clearing the basis returns to the fee basis.
      const cleared = await send(manager, 'patch', path, {
        sourcingFeeCtcBasis: null,
      }).then((r) => r.expect(200));
      expect(cleared.body.sourcingFeeCtcBasis).toBeNull();
    });

    it('stores the CTC fee basis and the one-time sourcing fee apart from the fee (T-1642)', async () => {
      const { manager } = await org();
      const made = await send(manager, 'post', '/clients', {
        name: uniqueName(),
        feePaise: 500000,
        feeCtcBasis: 'TAKE_HOME',
        sourcingFeePaise: 250000,
      }).then((r) => r.expect(201));
      expect(made.body).toMatchObject({
        feePaise: 500000,
        feeCtcBasis: 'TAKE_HOME',
        sourcingFeePaise: 250000,
      });
      const cleared = await send(manager, 'patch', `/clients/${made.body.id}`, {
        feeCtcBasis: 'MONTHLY_CTC',
        sourcingFeePaise: null,
      }).then((r) => r.expect(200));
      expect(cleared.body).toMatchObject({
        feePaise: 500000,
        feeCtcBasis: 'MONTHLY_CTC',
        sourcingFeePaise: null,
      });
      // The edit above left one history row with before, after and who (T-1721).
      const edits = await get(
        manager,
        `/clients/${made.body.id}/fee-edits`,
      ).then((r) => r.expect(200));
      expect(edits.body.total).toBe(1);
      expect(edits.body.items[0]).toMatchObject({
        fromSourcingFeePaise: 250000,
        toSourcingFeePaise: null,
        fromFeeCtcBasis: 'TAKE_HOME',
        toFeeCtcBasis: 'MONTHLY_CTC',
        reason: null,
        changedBy: { id: manager.id },
      });
      // A reason travels with the edit; an edit that changes neither column writes no row.
      await send(manager, 'patch', `/clients/${made.body.id}`, {
        sourcingFeePaise: 300000,
        feeChangeReason: '  Renegotiated at renewal  ',
      }).then((r) => r.expect(200));
      await send(manager, 'patch', `/clients/${made.body.id}`, {
        sourcingFeePaise: 300000,
        city: 'Pune',
      }).then((r) => r.expect(200));
      const after = await get(
        manager,
        `/clients/${made.body.id}/fee-edits`,
      ).then((r) => r.expect(200));
      expect(after.body.total).toBe(2);
      expect(after.body.items[0]).toMatchObject({
        fromSourcingFeePaise: null,
        toSourcingFeePaise: 300000,
        reason: 'Renegotiated at renewal',
      });
      // Read scope: another Manager 404, a Recruiter 403.
      const { otherManager, tl } = await org();
      await get(otherManager, `/clients/${made.body.id}/fee-edits`).then((r) =>
        r.expect(404),
      );
      const recruiter = await createDeepa('RECRUITER', tl.id);
      await get(recruiter, `/clients/${made.body.id}/fee-edits`).then((r) =>
        r.expect(403),
      );
      // Client revenue is for management and finance (Excel FLOW-016): Owner, Manager, Accounts read the history
      // with before and after values, a TL does not even though they may view the client.
      const { boss, accounts } = await org();
      for (const reader of [boss, accounts]) {
        const res = await get(
          reader,
          `/clients/${made.body.id}/fee-edits`,
        ).then((r) => r.expect(200));
        expect(res.body.total).toBe(2);
      }
      const tlRes = await get(tl, `/clients/${made.body.id}/fee-edits`).then(
        (r) => r.expect(403),
      );
      expect(JSON.stringify(tlRes.body)).not.toMatch(/SourcingFeePaise/);
      // The fee columns on the client record itself follow the same list (T-1762): a TL gets null for all
      // three, in the list and on the single record; Owner, Accounts and the Manager still read them.
      const ownTl = await createDeepa('TL', manager.id);
      const tlOne = await get(ownTl, `/clients/${made.body.id}`).then((r) =>
        r.expect(200),
      );
      expect(tlOne.body).toMatchObject({
        feePaise: null,
        sourcingFeePaise: null,
        feeCtcBasis: null,
      });
      const tlList = await get(ownTl, '/clients?pageSize=100').then((r) =>
        r.expect(200),
      );
      expect(tlList.body.items.length).toBeGreaterThan(0);
      for (const row of tlList.body.items) {
        expect(row.feePaise).toBeNull();
        expect(row.sourcingFeePaise).toBeNull();
        expect(row.feeCtcBasis).toBeNull();
      }
      for (const reader of [boss, accounts, manager]) {
        const one = await get(reader, `/clients/${made.body.id}`).then((r) =>
          r.expect(200),
        );
        expect(one.body).toMatchObject({
          feePaise: 500000,
          sourcingFeePaise: 300000,
          feeCtcBasis: 'MONTHLY_CTC',
        });
      }
      // A grant of clients.view never opens it: the role decides, not the permission.
      await prisma.permissionOverride.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          userId: recruiter.id,
          module: 'clients',
          action: 'view',
          effect: 'GRANT',
          updatedById: boss.id,
        },
      });
      const grantedEdits = await get(
        recruiter,
        `/clients/${made.body.id}/fee-edits`,
      ).then((r) => r.expect(403));
      expect(JSON.stringify(grantedEdits.body)).not.toMatch(/SourcingFeePaise/);
      // The reason is optional for now (Owner decision pending, T-1760): none, or blank, is stored as null.
      await send(manager, 'patch', `/clients/${made.body.id}`, {
        sourcingFeePaise: 310000,
        feeChangeReason: '   ',
      }).then((r) => r.expect(200));
      const latest = await get(
        manager,
        `/clients/${made.body.id}/fee-edits`,
      ).then((r) => r.expect(200));
      expect(latest.body.items[0]).toMatchObject({
        toSourcingFeePaise: 310000,
        reason: null,
      });
      for (const body of [
        { feeCtcBasis: 'WEEKLY' },
        { sourcingFeePaise: -1 },
        { sourcingFeePaise: 1.5 },
      ]) {
        await send(manager, 'patch', `/clients/${made.body.id}`, body).then(
          (r) => r.expect(400),
        );
      }
    });

    it('null fails on a required field (400)', async () => {
      const { manager } = await org();
      const client = await seedClient(manager);
      for (const body of [
        { name: null },
        { managerId: null },
        { serviceType: null },
      ]) {
        await send(manager, 'patch', `/clients/${client.id}`, body).then((r) =>
          r.expect(400),
        );
      }
    });

    it('names who archived it to every reader; an active client has no one (T-461)', async () => {
      const { boss, manager, tl, accounts } = await org();
      const client = await seedClient(manager);
      const active = await get(manager, `/clients/${client.id}`).then((r) =>
        r.expect(200),
      );
      expect(active.body.archivedBy).toBeNull();
      await send(boss, 'post', `/clients/${client.id}/archive`).then((r) =>
        r.expect(200),
      );
      for (const reader of [boss, manager, tl, accounts]) {
        const res = await get(reader, `/clients/${client.id}`).then((r) =>
          r.expect(200),
        );
        expect(res.body.archivedBy).toEqual({ id: boss.id, name: 'Deepa' });
      }
    });

    it('two archives at once: one wins and is recorded, the other is a 404', async () => {
      const { boss, manager } = await org();
      const client = await seedClient(manager);
      const results = await Promise.all(
        [boss, manager].map(async (user) =>
          http()
            .post(`/api/v1/clients/${client.id}/archive`)
            .set('Cookie', await sessionFor(user))
            .set('X-Requested-With', 'fetch'),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([200, 404]);
      const winner = results.find((r) => r.status === 200);
      const stored = await prisma.client.findUniqueOrThrow({
        where: { id: client.id },
        select: { archivedById: true },
      });
      expect(stored.archivedById).toBe(winner?.body.archivedBy.id);
    });

    it("a Manager gets 404 on another manager's client; Accounts 403", async () => {
      const { manager, otherManager, accounts } = await org();
      const theirs = await seedClient(otherManager);
      await send(manager, 'patch', `/clients/${theirs.id}`, {
        name: 'Deepa',
      }).then((r) => r.expect(404));
      await send(accounts, 'patch', `/clients/${theirs.id}`, {
        name: 'Deepa',
      }).then((r) => r.expect(403));
    });

    it('the Owner takes over a client, then hands it to a Manager', async () => {
      const { boss, manager } = await org();
      const client = await seedClient(manager);
      const taken = await send(boss, 'patch', `/clients/${client.id}`, {
        managerId: boss.id,
      }).then((r) => r.expect(200));
      expect(taken.body.manager.id).toBe(boss.id);
      await get(manager, `/clients/${client.id}`).then((r) => r.expect(404));
      const back = await send(boss, 'patch', `/clients/${client.id}`, {
        managerId: manager.id,
      }).then((r) => r.expect(200));
      expect(back.body.manager.id).toBe(manager.id);
    });

    it('the Owner moves a client to another manager', async () => {
      const { boss, manager, otherManager } = await org();
      const client = await seedClient(manager);
      const res = await send(boss, 'patch', `/clients/${client.id}`, {
        managerId: otherManager.id,
      }).then((r) => r.expect(200));
      expect(res.body.manager.id).toBe(otherManager.id);
      await get(manager, `/clients/${client.id}`).then((r) => r.expect(404));
      await get(otherManager, `/clients/${client.id}`).then((r) =>
        r.expect(200),
      );
    });

    it('a Manager cannot move their client to another manager (403)', async () => {
      const { manager, otherManager } = await org();
      const client = await seedClient(manager);
      await send(manager, 'patch', `/clients/${client.id}`, {
        managerId: otherManager.id,
      }).then((r) => r.expect(403));
    });

    it("a Manager's edit that waits behind the Owner's reassignment is a 409, not a write-back (T-714)", async () => {
      const { boss, manager, otherManager } = await org();
      const client = await seedClient(manager);
      const cookie = await sessionFor(manager);
      // The Manager's PATCH passes the scope check, then waits on the row lock while the Owner's
      // reassignment (and its log row) commits; it must not write the manager it read back.
      const res = await changeBehindLock(
        prisma,
        'clients',
        client.id,
        async (tx) => {
          await tx.client.update({
            where: { id: client.id },
            data: { managerId: otherManager.id },
          });
          await tx.clientChange.create({
            data: {
              clientId: client.id,
              fromManagerId: manager.id,
              toManagerId: otherManager.id,
              fromStatus: 'ACTIVE',
              toStatus: 'ACTIVE',
              changedById: boss.id,
            },
          });
        },
        () =>
          http()
            .patch(`/api/v1/clients/${client.id}`)
            .set('Cookie', cookie)
            .set('X-Requested-With', 'fetch')
            .send({ managerId: manager.id, name: 'Deepa Overwrite' }),
      );
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.message).toBe(
        'This client was changed by someone else. Reload and try again.',
      );
      const after = await prisma.client.findUniqueOrThrow({
        where: { id: client.id },
        select: { managerId: true, name: true },
      });
      expect(after.managerId).toBe(otherManager.id);
      expect(after.name).toBe(client.name);
      // Only the Owner's reassignment is logged; the refused edit wrote nothing.
      expect(
        await prisma.clientChange.count({ where: { clientId: client.id } }),
      ).toBe(1);
      // Once the Owner's change has landed, the Manager no longer sees the client at all.
      await send(manager, 'patch', `/clients/${client.id}`, {
        name: 'Deepa Again',
      }).then((r) => r.expect(404));
    });

    it('a Manager edit racing the Owner reassignment never leaves the client with the Manager (T-714)', async () => {
      const { boss, manager, otherManager } = await org();
      const client = await seedClient(manager);
      const managerCookie = await sessionFor(manager);
      const bossCookie = await sessionFor(boss);
      const patch = (cookie: string, body: object) =>
        http()
          .patch(`/api/v1/clients/${client.id}`)
          .set('Cookie', cookie)
          .set('X-Requested-With', 'fetch')
          .send(body);
      const [mine, owners] = await Promise.all([
        patch(managerCookie, { managerId: manager.id, city: 'Pune' }),
        patch(bossCookie, { managerId: otherManager.id }),
      ]);
      // Either order is fine for the Manager (done first, or turned away after), never a
      // silent write-back.
      expect([200, 404, 409]).toContain(mine.status);
      expect(owners.status).toBe(200);
      const after = await prisma.client.findUniqueOrThrow({
        where: { id: client.id },
        select: { managerId: true, city: true },
      });
      expect(after.managerId).toBe(otherManager.id);
      // A 200 means the Manager's edit ran first and stuck; a refusal wrote nothing.
      expect(after.city).toBe(mine.status === 200 ? 'Pune' : null);
    });
  });

  describe('POST /clients/:id/archive', () => {
    it('archives a client: hidden from the list, still readable, no more edits', async () => {
      const { manager } = await org();
      const client = await seedClient(manager);
      const res = await send(
        manager,
        'post',
        `/clients/${client.id}/archive`,
      ).then((r) => r.expect(200));
      expect(res.body.archivedAt).toEqual(expect.any(String));
      // Who archived it is the caller (T-461, D-068).
      expect(res.body.archivedBy).toEqual({ id: manager.id, name: 'Deepa' });

      const list = await get(manager, `/clients?q=${client.name}`).then((r) =>
        r.expect(200),
      );
      expect(list.body.total).toBe(0);
      await get(manager, `/clients/${client.id}`).then((r) => r.expect(200));
      await send(manager, 'post', `/clients/${client.id}/archive`).then((r) =>
        r.expect(404),
      );
      // A refused second archive leaves the first one's time and person.
      const stored = await prisma.client.findUniqueOrThrow({
        where: { id: client.id },
        select: { archivedAt: true, archivedById: true },
      });
      expect(stored).toEqual({
        archivedAt: new Date(res.body.archivedAt),
        archivedById: manager.id,
      });
      await send(manager, 'patch', `/clients/${client.id}`, {
        name: 'Deepa',
      }).then((r) => r.expect(404));
    });

    it("a Manager gets 404 on another manager's client; Accounts 403", async () => {
      const { manager, otherManager, accounts } = await org();
      const theirs = await seedClient(otherManager);
      await send(manager, 'post', `/clients/${theirs.id}/archive`).then((r) =>
        r.expect(404),
      );
      await send(accounts, 'post', `/clients/${theirs.id}/archive`).then((r) =>
        r.expect(403),
      );
    });
  });

  describe('GET /clients/:id/changes (T-208, D-062)', () => {
    /** The change rows straight from the database, oldest first. */
    const rows = (clientId: string) =>
      prisma.clientChange.findMany({
        where: { clientId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });

    it('writes the first row when the client is created, by the caller', async () => {
      const { boss, manager } = await org();
      const res = await send(boss, 'post', '/clients', {
        name: uniqueName(),
        managerId: manager.id,
      }).then((r) => r.expect(201));
      expect(await rows(res.body.id)).toMatchObject([
        {
          fromManagerId: null,
          toManagerId: manager.id,
          fromStatus: null,
          toStatus: 'ON_HOLD',
          changedById: boss.id,
        },
      ]);
      const log = await get(boss, `/clients/${res.body.id}/changes`).then((r) =>
        r.expect(200),
      );
      expect(log.body).toMatchObject({ total: 1, page: 1 });
      expect(log.body.items[0]).toMatchObject({
        fromManager: null,
        toManager: { id: manager.id, name: 'Deepa' },
        fromStatus: null,
        toStatus: 'ON_HOLD',
        changedBy: { id: boss.id },
      });
    });

    it('a change of manager or status is one row with who, when, from and to; other edits write none', async () => {
      const { boss, manager, otherManager } = await org();
      const created = await send(manager, 'post', '/clients', {
        name: uniqueName(),
      }).then((r) => r.expect(201));
      const path = `/clients/${created.body.id}`;

      await send(manager, 'patch', path, { status: 'CLOSED' }).then((r) =>
        r.expect(200),
      );
      // A name edit and a status sent as it already is change neither.
      await send(manager, 'patch', path, {
        name: uniqueName(),
        status: 'CLOSED',
        city: 'Pune',
      }).then((r) => r.expect(200));
      await send(boss, 'patch', path, {
        managerId: otherManager.id,
        status: 'ON_HOLD',
      }).then((r) => r.expect(200));

      expect(await rows(created.body.id)).toMatchObject([
        { fromManagerId: null, toManagerId: manager.id, toStatus: 'ON_HOLD' },
        {
          fromManagerId: manager.id,
          toManagerId: manager.id,
          fromStatus: 'ON_HOLD',
          toStatus: 'CLOSED',
          changedById: manager.id,
        },
        {
          fromManagerId: manager.id,
          toManagerId: otherManager.id,
          fromStatus: 'CLOSED',
          toStatus: 'ON_HOLD',
          changedById: boss.id,
        },
      ]);

      const log = await get(boss, `${path}/changes`).then((r) => r.expect(200));
      expect(log.body.total).toBe(3);
      // Newest first.
      expect(log.body.items[0]).toMatchObject({
        fromManager: { id: manager.id },
        toManager: { id: otherManager.id },
        fromStatus: 'CLOSED',
        toStatus: 'ON_HOLD',
        changedBy: { id: boss.id },
      });
      expect(log.body.items[2].fromManager).toBeNull();
      const second = await get(boss, `${path}/changes?page=2&pageSize=2`).then(
        (r) => r.expect(200),
      );
      expect(second.body).toMatchObject({ total: 3, page: 2, pageSize: 2 });
      expect(second.body.items).toHaveLength(1);
    });

    it('a refused edit writes no row', async () => {
      const { manager, otherManager } = await org();
      const created = await send(manager, 'post', '/clients', {
        name: uniqueName(),
      }).then((r) => r.expect(201));
      const path = `/clients/${created.body.id}`;
      // 403 (a Manager naming another manager) and 400 (a bad status) both leave the log alone.
      await send(manager, 'patch', path, { managerId: otherManager.id }).then(
        (r) => r.expect(403),
      );
      await send(manager, 'patch', path, { status: 'GONE' }).then((r) =>
        r.expect(400),
      );
      expect(await rows(created.body.id)).toHaveLength(1);
    });

    it('stays readable after the client is archived; archiving is no manager or status change', async () => {
      const { manager } = await org();
      const created = await send(manager, 'post', '/clients', {
        name: uniqueName(),
      }).then((r) => r.expect(201));
      await send(manager, 'post', `/clients/${created.body.id}/archive`).then(
        (r) => r.expect(200),
      );
      const log = await get(
        manager,
        `/clients/${created.body.id}/changes`,
      ).then((r) => r.expect(200));
      expect(log.body.total).toBe(1);
    });

    it('follows the client scope and roles: TL and Accounts read, another Manager 404, Recruiter 403', async () => {
      const { boss, manager, otherManager, tl, accounts } = await org();
      const recruiter = await createDeepa('RECRUITER', tl.id);
      const created = await send(manager, 'post', '/clients', {
        name: uniqueName(),
      }).then((r) => r.expect(201));
      const path = `/clients/${created.body.id}/changes`;
      for (const reader of [boss, manager, tl, accounts]) {
        const res = await get(reader, path).then((r) => r.expect(200));
        expect(res.body.total).toBe(1);
      }
      await get(otherManager, path).then((r) => r.expect(404));
      await get(recruiter, path).then((r) => r.expect(403));
      await get(manager, `/clients/${randomUUID()}/changes`).then((r) =>
        r.expect(404),
      );
      await get(manager, '/clients/not-a-uuid/changes').then((r) =>
        r.expect(400),
      );
      await get(manager, `${path}?pageSize=0`).then((r) => r.expect(400));
    });

    it("an Owner's status edit behind a manager reassignment is a 200 and logs its own from and to (T-462)", async () => {
      const { boss, manager, otherManager } = await org();
      const created = await send(boss, 'post', '/clients', {
        name: uniqueName(),
        managerId: manager.id,
      }).then((r) => r.expect(201));
      const cookie = await sessionFor(boss);
      // The status-only PATCH passes the scope check (manager = `manager`), then waits on the row
      // lock while a reassignment and its log row commit. It names no manager, so it must not
      // refuse (409) and must log the manager it found under the lock.
      const res = await changeBehindLock(
        prisma,
        'clients',
        created.body.id,
        async (tx) => {
          await tx.client.update({
            where: { id: created.body.id },
            data: { managerId: otherManager.id },
          });
          await tx.clientChange.create({
            data: {
              clientId: created.body.id,
              fromManagerId: manager.id,
              toManagerId: otherManager.id,
              fromStatus: 'ON_HOLD',
              toStatus: 'ON_HOLD',
              changedById: boss.id,
            },
          });
        },
        () =>
          http()
            .patch(`/api/v1/clients/${created.body.id}`)
            .set('Cookie', cookie)
            .set('X-Requested-With', 'fetch')
            .send({ status: 'CLOSED' }),
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.status).toBe('CLOSED');
      expect(res.body.manager.id).toBe(otherManager.id);
      const [first, reassigned, edited, ...rest] = await rows(created.body.id);
      expect(rest).toHaveLength(0);
      expect(first).toMatchObject({ fromManagerId: null });
      expect(reassigned).toMatchObject({
        fromManagerId: manager.id,
        toManagerId: otherManager.id,
      });
      // The second edit starts where the first ended.
      expect(edited).toMatchObject({
        fromManagerId: otherManager.id,
        toManagerId: otherManager.id,
        fromStatus: 'ON_HOLD',
        toStatus: 'CLOSED',
        changedById: boss.id,
      });
    });

    it("an Owner's edit that names a manager behind a reassignment is a 409 (T-462)", async () => {
      const { boss, manager, otherManager } = await org();
      const created = await send(boss, 'post', '/clients', {
        name: uniqueName(),
        managerId: manager.id,
      }).then((r) => r.expect(201));
      const cookie = await sessionFor(boss);
      const res = await changeBehindLock(
        prisma,
        'clients',
        created.body.id,
        async (tx) => {
          await tx.client.update({
            where: { id: created.body.id },
            data: { managerId: otherManager.id },
          });
        },
        () =>
          http()
            .patch(`/api/v1/clients/${created.body.id}`)
            .set('Cookie', cookie)
            .set('X-Requested-With', 'fetch')
            .send({ managerId: manager.id, status: 'CLOSED' }),
      );
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      const after = await prisma.client.findUniqueOrThrow({
        where: { id: created.body.id },
        select: { managerId: true, status: true },
      });
      expect(after).toEqual({ managerId: otherManager.id, status: 'ON_HOLD' });
    });

    it('two edits at once each log their own from and to', async () => {
      const { boss, manager, otherManager } = await org();
      const created = await send(boss, 'post', '/clients', {
        name: uniqueName(),
        managerId: manager.id,
      }).then((r) => r.expect(201));
      const path = `/clients/${created.body.id}`;
      // Owner edits only conflict when both name a manager, and here only one does; both pass.
      const [a, b] = await Promise.all([
        send(boss, 'patch', path, { status: 'CLOSED' }),
        send(boss, 'patch', path, { managerId: otherManager.id }),
      ]);
      await Promise.all([a.expect(200), b.expect(200)]);
      const [, ...edits] = await rows(created.body.id);
      expect(edits).toHaveLength(2);
      // Whichever edit won the lock ran first; the second starts where the first ended.
      const first = edits.find(
        (e) => e.fromStatus === 'ON_HOLD' && e.fromManagerId === manager.id,
      )!;
      const second = edits.find((e) => e !== first)!;
      expect(second.fromStatus).toBe(first.toStatus);
      expect(second.fromManagerId).toBe(first.toManagerId);
      expect(second).toMatchObject({
        toStatus: 'CLOSED',
        toManagerId: otherManager.id,
      });
    });
  });

  describe('contract dates (T-773, D-113)', () => {
    const rows = (clientId: string) =>
      prisma.clientChange.findMany({
        where: { clientId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
    const day = (value: string | null) =>
      value ? new Date(`${value}T00:00:00.000Z`) : null;
    /** An India day `offset` days from today, `YYYY-MM-DD`. */
    const inDays = (offset: number) => addDays(indiaDay(new Date()), offset);

    it('are saved on create and edit, and read back as business dates', async () => {
      const { manager } = await org();
      const created = await send(manager, 'post', '/clients', {
        name: uniqueName(),
        contractStartsOn: '2026-04-01',
        contractEndsOn: '2027-03-31',
      }).then((r) => r.expect(201));
      expect(created.body).toMatchObject({
        contractStartsOn: '2026-04-01',
        contractEndsOn: '2027-03-31',
        contractEndsInDays: null,
      });
      // The stored value is a calendar day, not an instant: no shift by the India offset.
      const stored = await prisma.client.findUniqueOrThrow({
        where: { id: created.body.id },
        select: { contractStartsOn: true, contractEndsOn: true },
      });
      expect(stored).toEqual({
        contractStartsOn: day('2026-04-01'),
        contractEndsOn: day('2027-03-31'),
      });

      // A date left out stays; `null` clears.
      const kept = await send(manager, 'patch', `/clients/${created.body.id}`, {
        city: 'Pune',
      }).then((r) => r.expect(200));
      expect(kept.body).toMatchObject({
        contractStartsOn: '2026-04-01',
        contractEndsOn: '2027-03-31',
      });
      const cleared = await send(
        manager,
        'patch',
        `/clients/${created.body.id}`,
        { contractStartsOn: null },
      ).then((r) => r.expect(200));
      expect(cleared.body).toMatchObject({
        contractStartsOn: null,
        contractEndsOn: '2027-03-31',
      });
    });

    it('refuse an end before the start, and a date that is not a real day', async () => {
      const { manager } = await org();
      const refused = await send(manager, 'post', '/clients', {
        name: uniqueName(),
        contractStartsOn: '2026-12-01',
        contractEndsOn: '2026-11-30',
      }).then((r) => r.expect(400));
      expect(refused.body.message).toBe(
        'The contract end date cannot be before its start date.',
      );
      // The same day is fine.
      await send(manager, 'post', '/clients', {
        name: uniqueName(),
        contractStartsOn: '2026-12-01',
        contractEndsOn: '2026-12-01',
      }).then((r) => r.expect(201));

      const bad = await send(manager, 'post', '/clients', {
        name: uniqueName(),
        contractEndsOn: '2027-02-30',
      }).then((r) => r.expect(400));
      expect(bad.body.fields).toHaveProperty('contractEndsOn');
      await send(manager, 'post', '/clients', {
        name: uniqueName(),
        contractStartsOn: '01/04/2026',
      }).then((r) => r.expect(400));
    });

    it('an edit that names one date is checked against the stored other, and a refusal writes nothing', async () => {
      const { manager } = await org();
      const created = await send(manager, 'post', '/clients', {
        name: uniqueName(),
        contractStartsOn: '2026-12-01',
        contractEndsOn: '2027-03-31',
      }).then((r) => r.expect(201));
      const path = `/clients/${created.body.id}`;
      await send(manager, 'patch', path, {
        contractEndsOn: '2026-11-30',
      }).then((r) => r.expect(400));
      await send(manager, 'patch', path, {
        contractStartsOn: '2027-04-01',
      }).then((r) => r.expect(400));
      expect(await rows(created.body.id)).toHaveLength(1);
      const after = await get(manager, path).then((r) => r.expect(200));
      expect(after.body).toMatchObject({
        contractStartsOn: '2026-12-01',
        contractEndsOn: '2027-03-31',
      });
      // Moving both together is fine.
      await send(manager, 'patch', path, {
        contractStartsOn: '2027-04-01',
        contractEndsOn: '2028-03-31',
      }).then((r) => r.expect(200));
    });

    it('the database refuses an end before the start even past the API (CHECK)', async () => {
      const { manager } = await org();
      const client = await seedClient(manager);
      await expect(
        prisma.client.update({
          where: { id: client.id },
          data: {
            contractStartsOn: day('2026-12-01'),
            contractEndsOn: day('2026-11-30'),
          },
        }),
      ).rejects.toThrow();
    });

    it('a change is one row with who, from and to; an unchanged date writes none', async () => {
      const { boss, manager } = await org();
      const created = await send(manager, 'post', '/clients', {
        name: uniqueName(),
        contractStartsOn: '2026-04-01',
        contractEndsOn: '2027-03-31',
      }).then((r) => r.expect(201));
      const path = `/clients/${created.body.id}`;
      // Sent as it already is: no row.
      await send(manager, 'patch', path, {
        contractEndsOn: '2027-03-31',
      }).then((r) => r.expect(200));
      await send(boss, 'patch', path, {
        contractEndsOn: '2027-09-30',
      }).then((r) => r.expect(200));
      await send(manager, 'patch', path, {
        contractStartsOn: null,
        contractEndsOn: null,
      }).then((r) => r.expect(200));

      expect(await rows(created.body.id)).toMatchObject([
        {
          fromManagerId: null,
          toManagerId: manager.id,
          fromContractStartsOn: null,
          toContractStartsOn: day('2026-04-01'),
          fromContractEndsOn: null,
          toContractEndsOn: day('2027-03-31'),
          changedById: manager.id,
        },
        {
          fromManagerId: manager.id,
          toManagerId: manager.id,
          fromStatus: 'ON_HOLD',
          toStatus: 'ON_HOLD',
          fromContractStartsOn: day('2026-04-01'),
          toContractStartsOn: day('2026-04-01'),
          fromContractEndsOn: day('2027-03-31'),
          toContractEndsOn: day('2027-09-30'),
          changedById: boss.id,
        },
        {
          fromContractStartsOn: day('2026-04-01'),
          toContractStartsOn: null,
          fromContractEndsOn: day('2027-09-30'),
          toContractEndsOn: null,
          changedById: manager.id,
        },
      ]);
      const log = await get(manager, `${path}/changes`).then((r) =>
        r.expect(200),
      );
      expect(log.body.items[1]).toMatchObject({
        fromContractEndsOn: '2027-03-31',
        toContractEndsOn: '2027-09-30',
        changedBy: { id: boss.id },
      });
    });

    it('a manager and a date edited at once are one row', async () => {
      const { boss, manager, otherManager } = await org();
      const created = await send(manager, 'post', '/clients', {
        name: uniqueName(),
      }).then((r) => r.expect(201));
      await send(boss, 'patch', `/clients/${created.body.id}`, {
        managerId: otherManager.id,
        contractEndsOn: '2027-03-31',
      }).then((r) => r.expect(200));
      expect(await rows(created.body.id)).toHaveLength(2);
    });

    it('contractEndsInDays is set from today to 7 days away (6 yes, 8 no) and read by every client role', async () => {
      const { manager, tl, accounts, boss } = await org();
      // One tag in every name, so the list below finds only this test's clients among the shared rows.
      const tag = randomUUID().slice(0, 8);
      const withEnd = async (
        offset: number | null,
        extra: { status?: 'CLOSED' | 'ON_HOLD' } = {},
      ) => {
        const created = await send(manager, 'post', '/clients', {
          name: `Deepa Contract ${tag} ${randomUUID().slice(0, 4)}`,
          ...(offset === null ? {} : { contractEndsOn: inDays(offset) }),
          ...extra,
        }).then((r) => r.expect(201));
        return created.body as {
          id: string;
          contractEndsInDays: number | null;
        };
      };
      const six = await withEnd(6);
      const eight = await withEnd(8);
      const seven = await withEnd(7);
      const today = await withEnd(0);
      const over = await withEnd(-1);
      const none = await withEnd(null);
      const closed = await withEnd(3, { status: 'CLOSED' });
      const onHold = await withEnd(3, { status: 'ON_HOLD' });
      expect(
        [six, eight, seven, today, over, none, closed, onHold].map(
          (c) => c.contractEndsInDays,
        ),
      ).toEqual([6, null, 7, 0, null, null, null, 3]);

      const archived = await withEnd(2);
      await send(manager, 'post', `/clients/${archived.id}/archive`).then((r) =>
        r.expect(200),
      );

      // The list, the single read and every role that may read clients agree.
      for (const user of [manager, boss, accounts]) {
        const list = await get(user, `/clients?pageSize=100&q=${tag}`).then(
          (r) => r.expect(200),
        );
        const byId = new Map(
          (
            list.body.items as {
              id: string;
              contractEndsInDays: number | null;
            }[]
          ).map((c) => [c.id, c.contractEndsInDays]),
        );
        expect(byId.get(six.id)).toBe(6);
        expect(byId.get(eight.id)).toBeNull();
      }
      const detail = await get(tl, `/clients/${six.id}`);
      // A TL under this manager reads their manager's clients.
      expect((await detail.expect(200)).body.contractEndsInDays).toBe(6);
      const archivedRead = await get(manager, `/clients/${archived.id}`).then(
        (r) => r.expect(200),
      );
      expect(archivedRead.body.contractEndsInDays).toBeNull();
    });

    it("the Owner's contract alert days move the chip and the dashboard alert, one audit row per change (T-791)", async () => {
      const { manager, boss } = await org();
      const KEY = 'clients.contractAlertDays';
      const tag = randomUUID().slice(0, 8);
      const created = await send(manager, 'post', '/clients', {
        name: `Deepa Alert ${tag}`,
        contractEndsOn: inDays(20),
      }).then((r) => r.expect(201));
      const set = (user: typeof boss, value: number) =>
        send(user, 'put', `/settings/app/${KEY}`, { value });
      const days = async () =>
        (
          await get(manager, `/clients/${created.body.id}`).then((r) =>
            r.expect(200),
          )
        ).body.contractEndsInDays as number | null;
      const withinDays = async () =>
        (await get(manager, '/dashboard').then((r) => r.expect(200))).body
          .contractsEnding.withinDays as number;
      try {
        expect(created.body.contractEndsInDays).toBeNull();
        // Only the Owner writes it, and a value outside 1 to 90 is refused.
        await set(manager, 30).then((r) => r.expect(403));
        await set(boss, 0).then((r) => r.expect(400));
        await set(boss, 91).then((r) => r.expect(400));
        expect(
          await prisma.appSettingChange.count({ where: { settingKey: KEY } }),
        ).toBe(0);

        await set(boss, 30).then((r) => r.expect(200));
        expect(await days()).toBe(20);
        expect(await withinDays()).toBe(30);
        const list = await get(manager, `/clients?pageSize=100&q=${tag}`).then(
          (r) => r.expect(200),
        );
        expect(list.body.items[0].contractEndsInDays).toBe(20);

        await set(boss, 5).then((r) => r.expect(200));
        expect(await days()).toBeNull();
        expect(await withinDays()).toBe(5);
        expect(
          await prisma.appSettingChange.findMany({
            where: { settingKey: KEY },
            orderBy: { createdAt: 'asc' },
            select: { fromValue: true, toValue: true, changedById: true },
          }),
        ).toEqual([
          { fromValue: 7, toValue: 30, changedById: boss.id },
          { fromValue: 30, toValue: 5, changedById: boss.id },
        ]);
      } finally {
        await prisma.appSetting.deleteMany({ where: { key: KEY } });
        await prisma.appSettingChange.deleteMany({
          where: { settingKey: KEY, changedById: boss.id },
        });
      }
      expect(await days()).toBeNull();
      expect(await withinDays()).toBe(7);
    });
  });
  describe('/clients/:clientId/contacts', () => {
    it('keeps one primary contact and shows it on the client', async () => {
      const { manager, accounts } = await org();
      const client = await seedClient(manager);
      const path = `/clients/${client.id}/contacts`;
      const first = await send(manager, 'post', path, {
        name: 'Deepa',
        email: 'Deepa@Example.test',
        isPrimary: true,
      }).then((r) => r.expect(201));
      expect(first.body).toMatchObject({
        clientId: client.id,
        email: 'Deepa@Example.test',
        isPrimary: true,
      });
      const second = await send(manager, 'post', path, {
        name: 'Deepa K',
        phone: '+91 98765 43210',
        isPrimary: true,
      }).then((r) => r.expect(201));

      const list = await get(accounts, path).then((r) => r.expect(200));
      expect(list.body).toMatchObject({
        total: 2,
        items: [
          { id: second.body.id, isPrimary: true },
          { id: first.body.id, isPrimary: false },
        ],
      });
      const detail = await get(manager, `/clients/${client.id}`).then((r) =>
        r.expect(200),
      );
      expect(detail.body.primaryContact).toEqual({
        id: second.body.id,
        name: 'Deepa K',
        email: null,
        phone: '+91 98765 43210',
      });

      await send(manager, 'patch', `${path}/${first.body.id}`, {
        isPrimary: true,
        designation: 'HR Manager',
      }).then((r) => r.expect(200));
      const after = await get(manager, path).then((r) => r.expect(200));
      expect(after.body.items[0]).toMatchObject({
        id: first.body.id,
        isPrimary: true,
        designation: 'HR Manager',
      });
      expect(after.body.items[1]).toMatchObject({ isPrimary: false });

      const archived = await send(
        manager,
        'post',
        `${path}/${first.body.id}/archive`,
      ).then((r) => r.expect(200));
      expect(archived.body).toMatchObject({
        isPrimary: false,
        archivedAt: expect.any(String),
        archivedBy: { id: manager.id, name: 'Deepa' },
      });
      expect(
        await prisma.clientContact.findUniqueOrThrow({
          where: { id: first.body.id },
          select: { archivedById: true },
        }),
      ).toEqual({ archivedById: manager.id });
      const left = await get(manager, path).then((r) => r.expect(200));
      expect(left.body.total).toBe(1);
    });

    it('keeps a function and escalation level per contact and orders the matrix (T-834)', async () => {
      const { manager, accounts } = await org();
      const client = await seedClient(manager);
      const path = `/clients/${client.id}/contacts`;
      const plain = await send(manager, 'post', path, { name: 'Deepa' }).then(
        (r) => r.expect(201),
      );
      expect(plain.body).toMatchObject({
        function: 'OTHER',
        escalationLevel: 1,
      });
      const fin2 = await send(manager, 'post', path, {
        name: 'Deepa B',
        function: 'FINANCE',
        escalationLevel: 2,
      }).then((r) => r.expect(201));
      const hr3 = await send(manager, 'post', path, {
        name: 'Deepa C',
        function: 'HR',
        escalationLevel: 3,
      }).then((r) => r.expect(201));
      const hr1 = await send(manager, 'post', path, {
        name: 'Deepa D',
        function: 'HR',
        escalationLevel: 1,
      }).then((r) => r.expect(201));
      // Two contacts may share a function and level (D-229).
      await send(manager, 'post', path, {
        name: 'Deepa A',
        function: 'HR',
        escalationLevel: 1,
      }).then((r) => r.expect(201));

      const matrix = await get(accounts, `${path}?order=escalation`).then((r) =>
        r.expect(200),
      );
      expect(matrix.body.items.map((c: { name: string }) => c.name)).toEqual([
        'Deepa A',
        'Deepa D',
        'Deepa C',
        'Deepa B',
        'Deepa',
      ]);
      expect(matrix.body.items[2].id).toBe(hr3.body.id);
      expect(matrix.body.items[1].id).toBe(hr1.body.id);

      const moved = await send(manager, 'patch', `${path}/${fin2.body.id}`, {
        escalationLevel: 1,
      }).then((r) => r.expect(200));
      expect(moved.body).toMatchObject({
        function: 'FINANCE',
        escalationLevel: 1,
      });
      for (const bad of [
        { escalationLevel: 0 },
        { escalationLevel: 4 },
        { escalationLevel: 1.5 },
        { escalationLevel: null },
        { function: 'BOSS' },
        { function: null },
      ]) {
        await send(manager, 'patch', `${path}/${fin2.body.id}`, bad).then((r) =>
          r.expect(400),
        );
      }
      await get(manager, `${path}?order=nope`).then((r) => r.expect(400));
    });

    it('rejects invalid input (400)', async () => {
      const { manager } = await org();
      const client = await seedClient(manager);
      const path = `/clients/${client.id}/contacts`;
      for (const body of [
        { name: '' },
        { name: 'Deepa', email: 'not-an-email' },
        { name: 'Deepa', phone: 'call me' },
        { name: 'Deepa', isPrimary: 'yes' },
      ]) {
        await send(manager, 'post', path, body).then((r) => r.expect(400));
      }
    });

    it("a Manager gets 404 on another manager's client; Accounts cannot write", async () => {
      const { manager, otherManager, accounts } = await org();
      const theirs = await seedClient(otherManager);
      const contact = await prisma.clientContact.create({
        data: { clientId: theirs.id, name: 'Deepa' },
        select: { id: true },
      });
      const path = `/clients/${theirs.id}/contacts`;
      await get(manager, path).then((r) => r.expect(404));
      await send(manager, 'post', path, { name: 'Deepa' }).then((r) =>
        r.expect(404),
      );
      await send(manager, 'patch', `${path}/${contact.id}`, {
        name: 'Deepa',
      }).then((r) => r.expect(404));
      await send(accounts, 'post', path, { name: 'Deepa' }).then((r) =>
        r.expect(403),
      );
      await send(accounts, 'post', `${path}/${contact.id}/archive`).then((r) =>
        r.expect(403),
      );
    });

    it('a contact id under another client is a 404', async () => {
      const { manager } = await org();
      const a = await seedClient(manager);
      const b = await seedClient(manager);
      const contact = await prisma.clientContact.create({
        data: { clientId: a.id, name: 'Deepa' },
        select: { id: true },
      });
      await send(manager, 'patch', `/clients/${b.id}/contacts/${contact.id}`, {
        name: 'Deepa',
      }).then((r) => r.expect(404));
    });

    // T-714: the lock on the client row and the partial unique index (D-012).
    describe('one primary at a time under concurrent writes', () => {
      /** The client's active primary contacts, from the database. */
      const primaries = (clientId: string) =>
        prisma.clientContact.findMany({
          where: { clientId, isPrimary: true, archivedAt: null },
          select: { id: true },
        });

      it('two make-primary creates at once leave exactly one primary', async () => {
        const { manager } = await org();
        const client = await seedClient(manager);
        const path = `/clients/${client.id}/contacts`;
        const cookie = await sessionFor(manager);
        const results = await Promise.all(
          ['Deepa A', 'Deepa B', 'Deepa C', 'Deepa D'].map((name) =>
            http()
              .post(`/api/v1${path}`)
              .set('Cookie', cookie)
              .set('X-Requested-With', 'fetch')
              .send({ name, isPrimary: true }),
          ),
        );
        expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201]);
        expect(await primaries(client.id)).toHaveLength(1);
        const list = await get(manager, path).then((r) => r.expect(200));
        expect(list.body.total).toBe(4);
        expect(
          list.body.items.filter((c: { isPrimary: boolean }) => c.isPrimary),
        ).toHaveLength(1);
      });

      it('two make-primary edits at once leave exactly one primary', async () => {
        const { manager } = await org();
        const client = await seedClient(manager);
        const contacts = await Promise.all(
          ['Deepa A', 'Deepa B', 'Deepa C'].map((name) =>
            prisma.clientContact.create({
              data: { clientId: client.id, name },
              select: { id: true },
            }),
          ),
        );
        const cookie = await sessionFor(manager);
        const results = await Promise.all(
          contacts.map((c) =>
            http()
              .patch(`/api/v1/clients/${client.id}/contacts/${c.id}`)
              .set('Cookie', cookie)
              .set('X-Requested-With', 'fetch')
              .send({ isPrimary: true }),
          ),
        );
        expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
        expect(await primaries(client.id)).toHaveLength(1);
      });

      it('a contact archived before a make-primary edit lands is a 404, never an archived primary', async () => {
        const { manager } = await org();
        const client = await seedClient(manager);
        const contact = await prisma.clientContact.create({
          data: { clientId: client.id, name: 'Deepa' },
          select: { id: true },
        });
        const cookie = await sessionFor(manager);
        const res = await changeBehindLock(
          prisma,
          'clients',
          client.id,
          (tx) =>
            tx.clientContact.update({
              where: { id: contact.id },
              data: { archivedAt: new Date() },
            }),
          () =>
            http()
              .patch(`/api/v1/clients/${client.id}/contacts/${contact.id}`)
              .set('Cookie', cookie)
              .set('X-Requested-With', 'fetch')
              .send({ isPrimary: true }),
        );
        expect(res.status, JSON.stringify(res.body)).toBe(404);
        const after = await prisma.clientContact.findUniqueOrThrow({
          where: { id: contact.id },
          select: { isPrimary: true, archivedAt: true },
        });
        expect(after.isPrimary).toBe(false);
        expect(after.archivedAt).not.toBeNull();
      });

      it('the database refuses a second active primary but not an archived one', async () => {
        const { manager } = await org();
        const client = await seedClient(manager);
        await prisma.clientContact.create({
          data: { clientId: client.id, name: 'Deepa', isPrimary: true },
        });
        await expect(
          prisma.clientContact.create({
            data: { clientId: client.id, name: 'Deepa K', isPrimary: true },
          }),
        ).rejects.toMatchObject({ code: 'P2002' });
        // An archived primary and any number of non-primary contacts sit beside it.
        await prisma.clientContact.create({
          data: {
            clientId: client.id,
            name: 'Deepa old',
            isPrimary: true,
            archivedAt: new Date(),
          },
        });
        await prisma.clientContact.create({
          data: { clientId: client.id, name: 'Deepa N' },
        });
        expect(await primaries(client.id)).toHaveLength(1);
      });
    });
  });

  describe('approval (T-831, F-098, D-222 to D-224)', () => {
    it('a new client is PENDING and the approval filter finds it', async () => {
      const { boss, manager } = await org();
      const res = await send(manager, 'post', '/clients', {
        name: uniqueName(),
      }).then((r) => r.expect(201));
      expect(res.body).toMatchObject({
        approvalStatus: 'PENDING',
        approvalDecidedBy: null,
        approvalDecidedAt: null,
        approvalReason: null,
      });
      const list = await get(
        boss,
        `/clients?approvalStatus=PENDING&q=${res.body.name}`,
      ).then((r) => r.expect(200));
      expect(list.body.total).toBe(1);
      const none = await get(
        boss,
        `/clients?approvalStatus=APPROVED&q=${res.body.name}`,
      ).then((r) => r.expect(200));
      expect(none.body.total).toBe(0);
    });

    it("the Owner and the client's Manager approve; the trail records who and when", async () => {
      const { boss, manager } = await org();
      const client = await seedClient(manager);
      const res = await send(
        manager,
        'post',
        `/clients/${client.id}/approval`,
        {
          decision: 'APPROVED',
        },
      ).then((r) => r.expect(200));
      expect(res.body).toMatchObject({
        approvalStatus: 'APPROVED',
        approvalDecidedBy: { id: manager.id },
        approvalReason: null,
      });
      expect(res.body.approvalDecidedAt).toEqual(expect.any(String));
      await send(boss, 'post', `/clients/${client.id}/approval`, {
        decision: 'REJECTED',
        reason: 'GSTIN does not match.',
      }).then((r) => r.expect(200));
      const log = await get(
        boss,
        `/clients/${client.id}/approval-changes`,
      ).then((r) => r.expect(200));
      expect(log.body.total).toBe(2);
      expect(log.body.items[0]).toMatchObject({
        fromStatus: 'APPROVED',
        toStatus: 'REJECTED',
        reason: 'GSTIN does not match.',
        changedBy: { id: boss.id },
      });
      expect(log.body.items[1]).toMatchObject({
        fromStatus: 'PENDING',
        toStatus: 'APPROVED',
        reason: null,
      });
    });

    it('a rejection needs a reason; the same status twice is 409', async () => {
      const { manager } = await org();
      const client = await seedClient(manager);
      await send(manager, 'post', `/clients/${client.id}/approval`, {
        decision: 'REJECTED',
        reason: '  ',
      }).then((r) => r.expect(400));
      await send(manager, 'post', `/clients/${client.id}/approval`, {
        decision: 'PENDING',
      }).then((r) => r.expect(400));
      await send(manager, 'post', `/clients/${client.id}/approval`, {
        decision: 'APPROVED',
      }).then((r) => r.expect(200));
      await send(manager, 'post', `/clients/${client.id}/approval`, {
        decision: 'APPROVED',
      }).then((r) => r.expect(409));
    });

    it('another Manager gets 404; TL and Accounts get 403', async () => {
      const { manager, otherManager, tl, accounts } = await org();
      const client = await seedClient(manager);
      await send(otherManager, 'post', `/clients/${client.id}/approval`, {
        decision: 'APPROVED',
      }).then((r) => r.expect(404));
      for (const user of [tl, accounts]) {
        await send(user, 'post', `/clients/${client.id}/approval`, {
          decision: 'APPROVED',
        }).then((r) => r.expect(403));
      }
      await get(otherManager, `/clients/${client.id}/approval-changes`).then(
        (r) => r.expect(404),
      );
      await get(accounts, `/clients/${client.id}/approval-changes`).then((r) =>
        r.expect(200),
      );
      const row = await prisma.client.findUniqueOrThrow({
        where: { id: client.id },
      });
      expect(row.approvalStatus).toBe('PENDING');
    });

    it('two decisions at once leave one winner and one trail row each', async () => {
      const { boss, manager } = await org();
      const client = await seedClient(manager);
      const calls = await Promise.all([
        send(boss, 'post', `/clients/${client.id}/approval`, {
          decision: 'APPROVED',
        }).then((r) => r.expect(200).catch(() => null)),
        send(manager, 'post', `/clients/${client.id}/approval`, {
          decision: 'APPROVED',
        }).then((r) => r.expect(200).catch(() => null)),
      ]);
      expect(calls.filter(Boolean)).toHaveLength(1);
      expect(
        await prisma.clientApprovalChange.count({
          where: { clientId: client.id },
        }),
      ).toBe(1);
    });

    describe('approval gate (T-2052, D-2171, Excel FLOW-004)', () => {
      it('a new client is On hold until approved, gets no requirement, and its first approval activates it', async () => {
        const { manager } = await org();
        await send(manager, 'post', '/clients', {
          name: uniqueName(),
          status: 'ACTIVE',
        }).then((r) => r.expect(409));
        const made = await send(manager, 'post', '/clients', {
          name: uniqueName(),
        }).then((r) => r.expect(201));
        expect(made.body).toMatchObject({
          status: 'ON_HOLD',
          approvalStatus: 'PENDING',
        });
        const requirement = {
          clientId: made.body.id,
          title: 'Deepa role',
          openings: 1,
        };
        const refused = await send(
          manager,
          'post',
          '/requirements',
          requirement,
        ).then((r) => r.expect(409));
        expect(refused.body.message).toBe(CLIENT_NOT_APPROVED_FOR_REQUIREMENT);

        const approved = await send(
          manager,
          'post',
          `/clients/${made.body.id}/approval`,
          { decision: 'APPROVED' },
        ).then((r) => r.expect(200));
        expect(approved.body).toMatchObject({
          status: 'ACTIVE',
          approvalStatus: 'APPROVED',
        });
        const changes = await get(
          manager,
          `/clients/${made.body.id}/changes`,
        ).then((r) => r.expect(200));
        expect(changes.body.items[0]).toMatchObject({
          fromStatus: 'ON_HOLD',
          toStatus: 'ACTIVE',
        });
        await send(manager, 'post', '/requirements', requirement).then((r) =>
          r.expect(201),
        );
      });

      it('a commercial change returns an approved client to pending with the diff on its trail; re-approval keeps the status', async () => {
        const { boss, manager, tl } = await org();
        const client = await seedClient(manager, uniqueName(), {
          status: 'ON_HOLD',
        });
        await prisma.client.update({
          where: { id: client.id },
          data: { approvalStatus: 'APPROVED', feePaise: 1000000 },
        });
        const path = `/clients/${client.id}`;
        // A change that is not commercial leaves the approval alone.
        await send(boss, 'patch', path, { industry: 'Textiles' }).then((r) =>
          r.expect(200),
        );
        const edited = await send(boss, 'patch', path, {
          feePaise: 1500000,
          creditDays: 45,
        }).then((r) => r.expect(200));
        expect(edited.body.approvalStatus).toBe('PENDING');
        await send(manager, 'post', '/requirements', {
          clientId: client.id,
          title: 'Deepa role',
          openings: 1,
        }).then((r) => r.expect(409));

        const trail = await get(boss, `${path}/approval-changes`).then((r) =>
          r.expect(200),
        );
        expect(trail.body.total).toBe(1);
        expect(trail.body.items[0]).toMatchObject({
          fromStatus: 'APPROVED',
          toStatus: 'PENDING',
          changedBy: { id: boss.id },
        });
        expect(trail.body.items[0].changes).toEqual(
          expect.arrayContaining([
            { field: 'feePaise', fromValue: '1000000', toValue: '1500000' },
            { field: 'creditDays', fromValue: null, toValue: '45' },
          ]),
        );
        // The diff holds client rates: a TL reads the trail without it (FLOW-016).
        const tlTrail = await get(tl, `${path}/approval-changes`).then((r) =>
          r.expect(200),
        );
        expect(tlTrail.body.items[0].changes).toEqual([]);

        // A second edit while pending writes no second trail row.
        await send(boss, 'patch', path, { creditDays: 60 }).then((r) =>
          r.expect(200),
        );
        const again = await get(boss, `${path}/approval-changes`).then((r) =>
          r.expect(200),
        );
        expect(again.body.total).toBe(1);

        const reapproved = await send(boss, 'post', `${path}/approval`, {
          decision: 'APPROVED',
        }).then((r) => r.expect(200));
        expect(reapproved.body).toMatchObject({
          approvalStatus: 'APPROVED',
          status: 'ON_HOLD',
        });
      });

      it('new commercial terms on the commercial-terms route also return the client to pending', async () => {
        const { boss, manager } = await org();
        const client = await seedClient(manager);
        await prisma.client.update({
          where: { id: client.id },
          data: { approvalStatus: 'APPROVED' },
        });
        await send(boss, 'put', `/clients/${client.id}/commercial-terms`, {
          model: 'PERCENT_OF_CTC',
          feeBasisPoints: 833,
        }).then((r) => r.expect(200));
        const row = await prisma.client.findUniqueOrThrow({
          where: { id: client.id },
        });
        expect(row).toMatchObject({
          approvalStatus: 'PENDING',
          approvalDecidedAt: null,
          status: 'ACTIVE',
        });
        const trail = await get(
          boss,
          `/clients/${client.id}/approval-changes`,
        ).then((r) => r.expect(200));
        expect(
          trail.body.items[0].changes.map((c: { field: string }) => c.field),
        ).toEqual(
          expect.arrayContaining(['commercialModel', 'feeBasisPoints']),
        );
      });
    });

    it('the database refuses a PENDING row with a decision and a rejection without a reason', async () => {
      const { manager } = await org();
      const client = await seedClient(manager);
      await expect(
        prisma.client.update({
          where: { id: client.id },
          data: { approvalDecidedAt: new Date() },
        }),
      ).rejects.toBeDefined();
      await expect(
        prisma.client.update({
          where: { id: client.id },
          data: { approvalStatus: 'REJECTED' },
        }),
      ).rejects.toBeDefined();
    });
  });
});
