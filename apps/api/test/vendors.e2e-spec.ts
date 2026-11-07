import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  changeBehindLock,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/** A random Indian mobile number in its stored form (10 digits). */
function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/** A name no other test uses, so searches only find this test's vendors. */
function uniqueName(): string {
  return `Deepa Staffing ${randomUUID().slice(0, 8)}`;
}

type Vendor = {
  id: string;
  code: number;
  name: string;
  city: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string | null;
  gstin: string | null;
  payoutTerms: string | null;
  status: string;
  owner: { id: string; role: string };
  candidatesCount: number;
  login: { email: string } | null;
  archivedAt: string | null;
};

// T-307 (D-040): vendors, the partner agencies; each candidate shows the vendor that submitted it.
describe('Vendors (e2e)', () => {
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

  function patch(cookie: string, path: string, body: object) {
    return http()
      .patch(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  }

  /** Adds a vendor through the API and returns the response body. */
  async function addVendor(cookie: string, body: object = {}): Promise<Vendor> {
    const res = await post(cookie, '/vendors', {
      name: uniqueName(),
      city: 'Pune',
      contactName: 'Deepa',
      contactPhone: randomPhone(),
      ...body,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Vendor;
  }

  /** Owner → two Managers, a TL, a recruiter and Accounts, signed in. */
  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    return {
      boss,
      manager,
      otherManager,
      bossCookie: await sessionFor(boss),
      managerCookie: await sessionFor(manager),
      otherManagerCookie: await sessionFor(otherManager),
      tlCookie: await sessionFor(tl),
      recCookie: await sessionFor(rec),
      accountsCookie: await sessionFor(accounts),
    };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const vendors = await prisma.vendor.findMany({
      where: { createdById: { in: userIds } },
      select: { id: true },
    });
    const vendorIds = vendors.map((v) => v.id);
    await prisma.candidate.deleteMany({
      where: {
        OR: [{ vendorId: { in: vendorIds } }, { ownerId: { in: userIds } }],
      },
    });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    // Lowest rung first: reportsToId restricts deletes.
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('POST /vendors', () => {
    it('a Manager adds a vendor they manage; phone, email and GSTIN are normalised (201)', async () => {
      const { manager, managerCookie } = await org();
      const phone = randomPhone();
      const res = await post(managerCookie, '/vendors', {
        name: '  Deepa Staffing  ',
        city: ' Pune ',
        contactName: 'Deepa',
        contactPhone: `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`,
        contactEmail: ' Contact@Agency.TEST ',
        gstin: '27aapfu0939f1zv',
        payoutTerms: '8.33% of CTC, 30 days after joining',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({
        name: 'Deepa Staffing',
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: phone,
        contactEmail: 'contact@agency.test',
        gstin: '27AAPFU0939F1ZV',
        payoutTerms: '8.33% of CTC, 30 days after joining',
        status: 'ACTIVE',
        owner: { id: manager.id, role: 'MANAGER' },
        candidatesCount: 0,
        login: null,
        archivedAt: null,
      });
      expect(res.body.code).toEqual(expect.any(Number));
    });

    it('the Owner manages a vendor themselves unless they name a Manager', async () => {
      const { boss, manager, bossCookie } = await org();
      const own = await addVendor(bossCookie);
      expect(own.owner.id).toBe(boss.id);
      const given = await addVendor(bossCookie, { ownerId: manager.id });
      expect(given.owner.id).toBe(manager.id);
    });

    it('rejects missing fields, a bad phone, a bad GSTIN, a null status and unknown fields (400)', async () => {
      const { managerCookie } = await org();
      const res = await post(managerCookie, '/vendors', {
        name: '',
        contactPhone: '12345',
        gstin: 'nope',
        status: null,
        passwordHash: 'x',
      });
      expect(res.status).toBe(400);
      const messages = JSON.stringify(res.body.message);
      expect(messages).toContain('Enter the agency name.');
      expect(messages).toContain('Enter the city.');
      expect(messages).toContain('Enter the contact person.');
      expect(messages).toContain('10-digit mobile number');
      expect(messages).toContain('GSTIN');
      expect(messages).toContain('Choose active, on hold or inactive.');
      expect(messages).toContain('property passwordHash should not exist');
    });

    it('a Manager naming another manager gets 403; the Owner naming a non-manager gets 400', async () => {
      const { otherManager, managerCookie, bossCookie, boss } = await org();
      const forbidden = await post(managerCookie, '/vendors', {
        name: uniqueName(),
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: otherManager.id,
      });
      expect(forbidden.status).toBe(403);
      const tl = await createDeepa('TL', boss.id);
      const bad = await post(bossCookie, '/vendors', {
        name: uniqueName(),
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: tl.id,
      });
      expect(bad.status).toBe(400);
      expect(bad.body.message).toBe(
        'Choose an active manager or the Owner to manage this vendor.',
      );
    });

    it('a TL, a Recruiter and Accounts get 403 on writes', async () => {
      const { tlCookie, recCookie, accountsCookie } = await org();
      for (const cookie of [tlCookie, recCookie, accountsCookie]) {
        const res = await post(cookie, '/vendors', {
          name: uniqueName(),
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: randomPhone(),
        });
        expect(res.status).toBe(403);
      }
    });
  });

  describe('reads and scope', () => {
    it('a Manager lists and reads only their own vendors; another manager gets 404', async () => {
      const { managerCookie, otherManagerCookie, bossCookie } = await org();
      const mine = await addVendor(managerCookie);
      const theirs = await addVendor(otherManagerCookie);

      const list = await get(managerCookie, `/vendors?q=${mine.name}`);
      expect(list.status).toBe(200);
      expect(list.body.items.map((v: Vendor) => v.id)).toEqual([mine.id]);
      const none = await get(managerCookie, `/vendors?q=${theirs.name}`);
      expect(none.body.total).toBe(0);

      expect((await get(managerCookie, `/vendors/${mine.id}`)).status).toBe(
        200,
      );
      expect((await get(managerCookie, `/vendors/${theirs.id}`)).status).toBe(
        404,
      );
      expect((await get(bossCookie, `/vendors/${theirs.id}`)).status).toBe(200);
    });

    it('Accounts reads every vendor but cannot change one; a TL and a Recruiter get 403', async () => {
      const { managerCookie, accountsCookie, tlCookie, recCookie } =
        await org();
      const vendor = await addVendor(managerCookie);
      const list = await get(accountsCookie, `/vendors?q=${vendor.name}`);
      expect(list.status).toBe(200);
      expect(list.body.total).toBe(1);
      expect((await get(accountsCookie, `/vendors/${vendor.id}`)).status).toBe(
        200,
      );
      for (const [method, path] of [
        ['patch', `/vendors/${vendor.id}`],
        ['post', `/vendors/${vendor.id}/archive`],
        ['post', `/vendors/${vendor.id}/login`],
        ['post', `/vendors/${vendor.id}/login/reset`],
      ] as const) {
        const res = await (method === 'patch'
          ? patch(accountsCookie, path, { city: 'Delhi' })
          : post(accountsCookie, path, {}));
        expect(res.status, `${method} ${path}`).toBe(403);
      }
      for (const cookie of [tlCookie, recCookie]) {
        expect((await get(cookie, '/vendors')).status).toBe(403);
        expect((await get(cookie, `/vendors/${vendor.id}`)).status).toBe(403);
      }
    });

    it('is paginated and filters by status and by code, phone digits and GSTIN in q', async () => {
      const { managerCookie } = await org();
      const tag = randomUUID().slice(0, 8);
      const phone = randomPhone();
      const a = await addVendor(managerCookie, {
        name: `Deepa ${tag} A`,
        contactPhone: phone,
        gstin: '27AAPFU0939F1ZV',
      });
      await addVendor(managerCookie, {
        name: `Deepa ${tag} B`,
        status: 'ON_HOLD',
      });
      await addVendor(managerCookie, { name: `Deepa ${tag} C` });

      const page = await get(
        managerCookie,
        `/vendors?q=${tag}&pageSize=2&page=2`,
      );
      expect(page.body).toMatchObject({ total: 3, page: 2, pageSize: 2 });
      expect(page.body.items).toHaveLength(1);

      const hold = await get(managerCookie, `/vendors?q=${tag}&status=ON_HOLD`);
      expect(hold.body.total).toBe(1);

      const byCode = await get(
        managerCookie,
        `/vendors?q=VEN-${String(a.code).padStart(4, '0')}`,
      );
      expect(byCode.body.items.map((v: Vendor) => v.id)).toEqual([a.id]);

      const byPhone = await get(
        managerCookie,
        `/vendors?q=${encodeURIComponent(`+91 ${phone.slice(0, 5)}-${phone.slice(5)}`)}`,
      );
      expect(byPhone.body.items.map((v: Vendor) => v.id)).toEqual([a.id]);

      const byGstin = await get(managerCookie, '/vendors?q=27aapfu0939');
      expect(byGstin.body.items.map((v: Vendor) => v.id)).toContain(a.id);

      expect((await get(managerCookie, '/vendors?pageSize=1000')).status).toBe(
        400,
      );
    });
  });

  describe('PATCH and archive', () => {
    it('edits a vendor, clears an optional field, and refuses null on a required one', async () => {
      const { managerCookie } = await org();
      const vendor = await addVendor(managerCookie, {
        payoutTerms: '7% of CTC',
      });
      const res = await patch(managerCookie, `/vendors/${vendor.id}`, {
        city: 'Delhi',
        status: 'ON_HOLD',
        payoutTerms: '',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        city: 'Delhi',
        status: 'ON_HOLD',
        payoutTerms: null,
      });
      const bad = await patch(managerCookie, `/vendors/${vendor.id}`, {
        name: null,
      });
      expect(bad.status).toBe(400);
    });

    it('only the Owner may give a vendor to another manager', async () => {
      const { manager, otherManager, managerCookie, bossCookie } = await org();
      const vendor = await addVendor(managerCookie);
      const refused = await patch(managerCookie, `/vendors/${vendor.id}`, {
        ownerId: otherManager.id,
      });
      expect(refused.status).toBe(403);
      const moved = await patch(bossCookie, `/vendors/${vendor.id}`, {
        ownerId: otherManager.id,
      });
      expect(moved.status).toBe(200);
      expect(moved.body.owner.id).toBe(otherManager.id);
      // The old manager no longer sees it.
      expect(manager.id).not.toBe(otherManager.id);
      expect((await get(managerCookie, `/vendors/${vendor.id}`)).status).toBe(
        404,
      );
    });

    it("a Manager's edit that waits behind the Owner's reassignment is a 409, not a write-back (T-714)", async () => {
      const { manager, otherManager, managerCookie } = await org();
      const vendor = await addVendor(managerCookie);
      const res = await changeBehindLock(
        prisma,
        'vendors',
        vendor.id,
        (tx) =>
          tx.vendor.update({
            where: { id: vendor.id },
            data: { ownerId: otherManager.id },
          }),
        () =>
          patch(managerCookie, `/vendors/${vendor.id}`, {
            ownerId: manager.id,
            city: 'Overwrite',
          }),
      );
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.message).toBe(
        'This vendor was changed by someone else. Reload and try again.',
      );
      const after = await prisma.vendor.findUniqueOrThrow({
        where: { id: vendor.id },
        select: { ownerId: true, city: true },
      });
      expect(after).toEqual({ ownerId: otherManager.id, city: 'Pune' });
    });

    it('a vendor archived while an edit waits is a 404', async () => {
      const { managerCookie } = await org();
      const vendor = await addVendor(managerCookie);
      const res = await changeBehindLock(
        prisma,
        'vendors',
        vendor.id,
        (tx) =>
          tx.vendor.update({
            where: { id: vendor.id },
            data: { archivedAt: new Date() },
          }),
        () => patch(managerCookie, `/vendors/${vendor.id}`, { city: 'X' }),
      );
      expect(res.status, JSON.stringify(res.body)).toBe(404);
    });

    it('an archive that waits behind another archive is a 404 and keeps the first time', async () => {
      const { managerCookie } = await org();
      const vendor = await addVendor(managerCookie);
      const first = new Date('2026-10-01T10:00:00.000Z');
      const res = await changeBehindLock(
        prisma,
        'vendors',
        vendor.id,
        (tx) =>
          tx.vendor.update({
            where: { id: vendor.id },
            data: { archivedAt: first },
          }),
        () => post(managerCookie, `/vendors/${vendor.id}/archive`),
      );
      expect(res.status, JSON.stringify(res.body)).toBe(404);
      const stored = await prisma.vendor.findUniqueOrThrow({
        where: { id: vendor.id },
        select: { archivedAt: true },
      });
      expect(stored.archivedAt).toEqual(first);
    });

    it('another manager gets 404 on edit and archive', async () => {
      const { managerCookie, otherManagerCookie } = await org();
      const vendor = await addVendor(managerCookie);
      expect(
        (
          await patch(otherManagerCookie, `/vendors/${vendor.id}`, {
            city: 'X',
          })
        ).status,
      ).toBe(404);
      expect(
        (await post(otherManagerCookie, `/vendors/${vendor.id}/archive`))
          .status,
      ).toBe(404);
    });

    it('archives a vendor: hidden from the list, readable by id, no more edits', async () => {
      const { managerCookie } = await org();
      const vendor = await addVendor(managerCookie);
      const res = await post(managerCookie, `/vendors/${vendor.id}/archive`);
      expect(res.status).toBe(200);
      expect(res.body.archivedAt).toEqual(expect.any(String));
      const list = await get(managerCookie, `/vendors?q=${vendor.name}`);
      expect(list.body.total).toBe(0);
      expect((await get(managerCookie, `/vendors/${vendor.id}`)).status).toBe(
        200,
      );
      expect(
        (await patch(managerCookie, `/vendors/${vendor.id}`, { city: 'X' }))
          .status,
      ).toBe(404);
    });
  });

  describe('portal login (staff side)', () => {
    it('creates one login per vendor and resets its password; the hash is never returned', async () => {
      const { managerCookie } = await org();
      const vendor = await addVendor(managerCookie);
      const email = `Deepa+${randomUUID()}@Agency.test`;
      const res = await post(managerCookie, `/vendors/${vendor.id}/login`, {
        email,
        password: 'first-password',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.login).toMatchObject({ email: email.toLowerCase() });
      expect(JSON.stringify(res.body)).not.toContain('passwordHash');
      expect(JSON.stringify(res.body)).not.toContain('first-password');

      const again = await post(managerCookie, `/vendors/${vendor.id}/login`, {
        email: `x+${randomUUID()}@agency.test`,
        password: 'another-password',
      });
      expect(again.status).toBe(409);
      expect(again.body.message).toBe(
        'This vendor already has a portal login.',
      );

      const reset = await post(
        managerCookie,
        `/vendors/${vendor.id}/login/reset`,
        {
          password: 'second-password',
        },
      );
      expect(reset.status).toBe(200);
      const stored = await prisma.vendorUser.findUniqueOrThrow({
        where: { vendorId: vendor.id },
        select: { passwordHash: true },
      });
      expect(stored.passwordHash).toMatch(/^\$argon2id\$/);
    });

    it('refuses an email another vendor already uses, a short password and a reset with no login', async () => {
      const { managerCookie, manager } = await org();
      const first = await addVendor(managerCookie);
      const second = await addVendor(managerCookie);
      const email = `deepa+${randomUUID()}@agency.test`;
      await post(managerCookie, `/vendors/${first.id}/login`, {
        email,
        password: 'first-password',
      }).expect(201);
      const taken = await post(managerCookie, `/vendors/${second.id}/login`, {
        email: email.toUpperCase(),
        password: 'second-password',
      });
      expect(taken.status).toBe(409);
      expect(taken.body.message).toBe(
        'Another vendor already signs in with this email.',
      );
      // A staff email is never a vendor login (T-706): no login shared between the two principals.
      const staff = await post(managerCookie, `/vendors/${second.id}/login`, {
        email: manager.email.toUpperCase(),
        password: 'second-password',
      });
      expect(staff.status).toBe(409);
      expect(staff.body.message).toContain('belongs to a staff member');
      const short = await post(managerCookie, `/vendors/${second.id}/login`, {
        email: `deepa+${randomUUID()}@agency.test`,
        password: 'short',
      });
      expect(short.status).toBe(400);
      const none = await post(
        managerCookie,
        `/vendors/${second.id}/login/reset`,
        {
          password: 'second-password',
        },
      );
      expect(none.status).toBe(404);
    });

    it("another manager's vendor and an archived vendor get 404", async () => {
      const { managerCookie, otherManagerCookie } = await org();
      const vendor = await addVendor(managerCookie);
      const body = {
        email: `deepa+${randomUUID()}@agency.test`,
        password: 'first-password',
      };
      expect(
        (await post(otherManagerCookie, `/vendors/${vendor.id}/login`, body))
          .status,
      ).toBe(404);
      await post(managerCookie, `/vendors/${vendor.id}/archive`).expect(200);
      expect(
        (await post(managerCookie, `/vendors/${vendor.id}/login`, body)).status,
      ).toBe(404);
    });
  });

  describe('candidates show their vendor', () => {
    it('the candidate list and detail name the vendor that submitted them; others show null', async () => {
      const { manager, managerCookie } = await org();
      const vendor = await addVendor(managerCookie);
      const submitted = await prisma.candidate.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa',
          phone: randomPhone(),
          ownerId: manager.id,
          vendorId: vendor.id,
          vendorConsentAt: new Date(),
        },
        select: { id: true },
      });
      const own = await post(managerCookie, '/candidates', {
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        phone: randomPhone(),
      });
      expect(own.status).toBe(201);
      expect(own.body.vendor).toBeNull();

      const detail = await get(managerCookie, `/candidates/${submitted.id}`);
      expect(detail.status).toBe(200);
      expect(detail.body.vendor).toEqual({
        id: vendor.id,
        code: vendor.code,
        name: vendor.name,
      });

      const list = await get(managerCookie, '/candidates?pageSize=100');
      const row = list.body.items.find(
        (c: { id: string }) => c.id === submitted.id,
      );
      expect(row.vendor).toMatchObject({ id: vendor.id, name: vendor.name });

      const count = await get(managerCookie, `/vendors/${vendor.id}`);
      expect(count.body.candidatesCount).toBe(1);
    });

    it('staff leave a remark for the vendor on a vendor candidate only', async () => {
      const { manager, managerCookie } = await org();
      const vendor = await addVendor(managerCookie);
      const submitted = await prisma.candidate.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa',
          phone: randomPhone(),
          ownerId: manager.id,
          vendorId: vendor.id,
          vendorConsentAt: new Date(),
        },
        select: { id: true },
      });
      const set = await patch(managerCookie, `/candidates/${submitted.id}`, {
        vendorRemark: '  Round 1 on Monday  ',
      });
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      expect(set.body.vendorRemark).toBe('Round 1 on Monday');
      const cleared = await patch(
        managerCookie,
        `/candidates/${submitted.id}`,
        {
          vendorRemark: '',
        },
      );
      expect(cleared.body.vendorRemark).toBeNull();

      const staffOwn = await post(managerCookie, '/candidates', {
        name: 'Deepa',
        phone: randomPhone(),
      });
      const refused = await patch(
        managerCookie,
        `/candidates/${staffOwn.body.id}`,
        {
          vendorRemark: 'Hello',
        },
      );
      expect(refused.status).toBe(400);
    });
  });
});
