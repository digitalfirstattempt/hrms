import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { DEFAULT_PAGE_SIZE, ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import type { OrgNode } from './../src/employees/dto/employee.response.js';
import { indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  PASSWORD,
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  leaveFields,
  testPasswordHash,
} from './helpers.js';

describe('Employees (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clientIds: string[] = [];
  const vendorIds: string[] = [];

  const http = () => request(app.getHttpServer());

  /** A body for `POST /employees`. */
  function newEmployee(role: Role, reportsToId: string | null) {
    return {
      name: 'Deepa',
      email: `Deepa+${randomUUID()}@Example.test`,
      password: PASSWORD,
      role,
      reportsToId,
      employeeType: 'FULL_TIME',
      paymentFrequency: 'MONTHLY',
    };
  }

  /** A Manager with two TLs, each with one recruiter, under a fresh Owner. */
  async function branch() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tlA = await createDeepa('TL', manager.id);
    const tlB = await createDeepa('TL', manager.id);
    const recA = await createDeepa('RECRUITER', tlA.id);
    const recB = await createDeepa('RECRUITER', tlB.id);
    return { boss, manager, tlA, tlB, recA, recB };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.clientChange.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.leaveRequest.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.loginWindow.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.attendanceDay.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.salaryChange.deleteMany({
      where: {
        OR: [{ userId: { in: userIds } }, { changedById: { in: userIds } }],
      },
    });
    await prisma.noticePeriodChange.deleteMany({
      where: {
        OR: [{ userId: { in: userIds } }, { changedById: { in: userIds } }],
      },
    });
    await prisma.userChange.deleteMany({
      where: {
        OR: [{ userId: { in: userIds } }, { changedById: { in: userIds } }],
      },
    });
    // Lowest rung first: reportsToId restricts deletes.
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('POST /employees', () => {
    it('a Manager creates a Recruiter under their TL (201)', async () => {
      const { manager, tlA } = await branch();
      const cookie = await sessionFor(manager);
      const body = newEmployee('RECRUITER', tlA.id);
      const res = await http()
        .post('/api/v1/employees')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ ...body, joiningDate: '2026-10-09', designation: 'Recruiter' })
        .expect(201);
      userIds.push(res.body.id);
      expect(res.body).toMatchObject({
        name: 'Deepa',
        email: body.email.toLowerCase(),
        role: 'RECRUITER',
        reportsTo: { id: tlA.id, role: 'TL' },
        joiningDate: '2026-10-09',
        designation: 'Recruiter',
        archivedAt: null,
      });
      expect(res.body).not.toHaveProperty('passwordHash');

      // The new person can sign in with the password they were given.
      await sessionFor({ ...res.body, email: body.email.toLowerCase() });
    });

    it.each<Role>(['RECRUITER', 'TL', 'ACCOUNTS'])(
      'a %s gets 403',
      async (role) => {
        const user = await createDeepa(role);
        const cookie = await sessionFor(user);
        await http()
          .post('/api/v1/employees')
          .set('Cookie', cookie)
          .set('X-Requested-With', 'fetch')
          .send(newEmployee('RECRUITER', null))
          .expect(403);
      },
    );

    it('a Manager cannot create another Manager (403)', async () => {
      const { boss, manager } = await branch();
      const cookie = await sessionFor(manager);
      const res = await http()
        .post('/api/v1/employees')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(newEmployee('MANAGER', boss.id))
        .expect(403);
      expect(res.body.message).toBe(
        'Managers can only add or edit team leads and recruiters.',
      );
    });

    it('an invalid reporting line is a 400 with a sentence', async () => {
      const { boss, manager } = await branch();
      const cookie = await sessionFor(boss);
      const res = await http()
        .post('/api/v1/employees')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(newEmployee('RECRUITER', manager.id))
        .expect(400);
      expect(res.body.message).toBe('A Recruiter must report to a Team Lead.');

      const archivedTl = await createDeepa('TL', manager.id);
      await prisma.user.update({
        where: { id: archivedTl.id },
        data: { archivedAt: new Date() },
      });
      const archived = await http()
        .post('/api/v1/employees')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(newEmployee('RECRUITER', archivedTl.id))
        .expect(400);
      expect(archived.body.message).toBe(
        'That reporting manager has been archived. Choose someone active.',
      );
    });

    it('a Manager cannot place someone under a TL outside their chain (400)', async () => {
      const mine = await branch();
      const other = await branch();
      const cookie = await sessionFor(mine.manager);
      await http()
        .post('/api/v1/employees')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(newEmployee('RECRUITER', other.tlA.id))
        .expect(400);
    });

    it('validates the body (400)', async () => {
      const { boss } = await branch();
      const cookie = await sessionFor(boss);
      const res = await http()
        .post('/api/v1/employees')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({
          ...newEmployee('MANAGER', boss.id),
          email: 'nope',
          password: 'x',
        })
        .expect(400);
      expect(res.body.message).toEqual(
        expect.arrayContaining([
          'Enter a valid email address.',
          'Use at least 8 characters for the password.',
        ]),
      );
    });

    it('a used email is a 409', async () => {
      const { boss, manager } = await branch();
      const body = newEmployee('TL', manager.id);
      const cookie = await sessionFor(boss);
      const first = await http()
        .post('/api/v1/employees')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body)
        .expect(201);
      userIds.push(first.body.id);
      await http()
        .post('/api/v1/employees')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body)
        .expect(409);
    });
  });

  describe('an email already a vendor portal login (T-706)', () => {
    /** A vendor under `ownerId` whose portal login uses `email`. */
    async function vendorLoginWith(ownerId: string, email: string) {
      const vendor = await prisma.vendor.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: '9876500000',
          ownerId,
          createdById: ownerId,
          logins: {
            create: {
              email,
              isMain: true,
              passwordHash: await testPasswordHash(),
              createdById: ownerId,
            },
          },
        },
        select: { id: true },
      });
      vendorIds.push(vendor.id);
    }

    it('create and edit are 409 for that email, in any letter case', async () => {
      const { boss, manager, recA } = await branch();
      const cookie = await sessionFor(boss);
      const email = `vendor+${randomUUID()}@agency.test`;
      await vendorLoginWith(manager.id, email);

      const body = {
        ...newEmployee('TL', manager.id),
        email: email.toUpperCase(),
      };
      const created = await http()
        .post('/api/v1/employees')
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body);
      expect(created.status).toBe(409);
      expect(created.body.message).toContain('vendor portal login');

      const edited = await http()
        .patch(`/api/v1/employees/${recA.id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ email: email.toUpperCase() });
      expect(edited.status).toBe(409);
      const stored = await prisma.user.findUniqueOrThrow({
        where: { id: recA.id },
        select: { email: true },
      });
      expect(stored.email).toBe(recA.email);
    });
  });

  describe('PATCH /employees/:id', () => {
    it('a Manager moves a recruiter between two of their TLs (200)', async () => {
      const { manager, tlB, recA } = await branch();
      const cookie = await sessionFor(manager);
      const res = await http()
        .patch(`/api/v1/employees/${recA.id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ reportsToId: tlB.id })
        .expect(200);
      expect(res.body.reportsTo).toEqual({
        id: tlB.id,
        name: 'Deepa',
        role: 'TL',
      });
    });

    it('a Manager editing someone outside their chain gets 404', async () => {
      const mine = await branch();
      const other = await branch();
      const cookie = await sessionFor(mine.manager);
      for (const target of [other.recA, other.tlA, other.manager, mine.boss]) {
        await http()
          .patch(`/api/v1/employees/${target.id}`)
          .set('Cookie', cookie)
          .set('X-Requested-With', 'fetch')
          .send({ designation: 'Deepa' })
          .expect(404);
      }
    });

    it('a Manager cannot move themselves (404) or promote above TL (403)', async () => {
      const { boss, manager, recA } = await branch();
      const cookie = await sessionFor(manager);
      await http()
        .patch(`/api/v1/employees/${manager.id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ reportsToId: boss.id })
        .expect(404);
      await http()
        .patch(`/api/v1/employees/${recA.id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ role: 'MANAGER', reportsToId: boss.id })
        .expect(403);
    });

    it('a Recruiter gets 403', async () => {
      const { recA, recB } = await branch();
      const cookie = await sessionFor(recA);
      await http()
        .patch(`/api/v1/employees/${recB.id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ designation: 'Deepa' })
        .expect(403);
    });

    it('rejects null for a required field (400)', async () => {
      const { boss, recA } = await branch();
      const cookie = await sessionFor(boss);
      await http()
        .patch(`/api/v1/employees/${recA.id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ name: null })
        .expect(400);
    });
  });

  describe('POST /employees/:id/archive', () => {
    it('archives someone without reports; they can no longer sign in', async () => {
      const { manager, tlA, recA } = await branch();
      const cookie = await sessionFor(manager);
      await http()
        .post(`/api/v1/employees/${tlA.id}/archive`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .expect(400);
      const res = await http()
        .post(`/api/v1/employees/${recA.id}/archive`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .expect(200);
      expect(res.body.archivedAt).not.toBeNull();
      await http()
        .post('/api/v1/auth/login')
        .set('X-Requested-With', 'fetch')
        .send({ email: recA.email, password: PASSWORD })
        .expect(401);
    });

    it("lists archived people only with archived=true, within the caller's edit scope (T-451)", async () => {
      const one = await branch();
      const other = await branch();
      for (const person of [one.recA, other.recA]) {
        await prisma.user.update({
          where: { id: person.id },
          data: { archivedAt: new Date() },
        });
      }
      const list = async (user: TestUser, archived: boolean) => {
        const res = await http()
          .get(`/api/v1/employees?archived=${archived}&pageSize=100`)
          .set('Cookie', await sessionFor(user))
          .expect(200);
        return (res.body.items as { id: string }[]).map((e) => e.id);
      };

      // A Manager sees their own archived recruiter, not the other branch's; the active list hides it.
      const managerArchived = await list(one.manager, true);
      expect(managerArchived).toContain(one.recA.id);
      expect(managerArchived).not.toContain(other.recA.id);
      expect(await list(one.manager, false)).not.toContain(one.recA.id);
      // The Owner sees every archived person in their reach; a TL and a Recruiter none.
      expect(await list(one.boss, true)).toContain(one.recA.id);
      expect(await list(one.tlA, true)).toEqual([]);
      expect(await list(one.recB, true)).toEqual([]);
      await http()
        .get('/api/v1/employees?archived=maybe')
        .set('Cookie', await sessionFor(one.boss))
        .expect(400);
    });
  });

  describe('owners of active clients and vendors (T-711)', () => {
    const SENTENCE =
      "Give this person's clients and vendors to someone else first, then try again.";

    /** A client managed by `manager`, created directly in the database. */
    async function seedClient(manager: TestUser, archived = false) {
      const client = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
          managerId: manager.id,
          createdById: manager.id,
          ...(archived ? { archivedAt: new Date() } : {}),
        },
        select: { id: true },
      });
      clientIds.push(client.id);
      return client;
    }

    /** A vendor owned by `owner`, created directly in the database. */
    async function seedVendor(owner: TestUser, archived = false) {
      const vendor = await prisma.vendor.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: `6${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`,
          ownerId: owner.id,
          createdById: owner.id,
          ...(archived ? { archivedAt: new Date() } : {}),
        },
        select: { id: true },
      });
      vendorIds.push(vendor.id);
      return vendor;
    }

    const archive = (cookie: string, id: string) =>
      http()
        .post(`/api/v1/employees/${id}/archive`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch');
    const patch = (cookie: string, id: string, body: object) =>
      http()
        .patch(`/api/v1/employees/${id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body);

    it('archive is refused while the Manager manages an active client, and nothing changes', async () => {
      const boss = await createDeepa('BOSS');
      const manager = await createDeepa('MANAGER', boss.id);
      await seedClient(manager);
      const res = await archive(await sessionFor(boss), manager.id);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(SENTENCE);
      const row = await prisma.user.findUniqueOrThrow({
        where: { id: manager.id },
        select: { archivedAt: true },
      });
      expect(row.archivedAt).toBeNull();
      expect(
        await prisma.userChange.count({
          where: { userId: manager.id, kind: 'ARCHIVE' },
        }),
      ).toBe(0);
    });

    it('archive is refused while the Manager owns an active vendor', async () => {
      const boss = await createDeepa('BOSS');
      const manager = await createDeepa('MANAGER', boss.id);
      await seedVendor(manager);
      const res = await archive(await sessionFor(boss), manager.id);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(SENTENCE);
    });

    it('a role change is refused while the Manager owns an active client or vendor', async () => {
      const boss = await createDeepa('BOSS');
      const withClient = await createDeepa('MANAGER', boss.id);
      const withVendor = await createDeepa('MANAGER', boss.id);
      await seedClient(withClient);
      await seedVendor(withVendor);
      const cookie = await sessionFor(boss);
      const other = await createDeepa('MANAGER', boss.id);
      for (const person of [withClient, withVendor]) {
        const res = await patch(cookie, person.id, {
          role: 'ACCOUNTS',
          reportsToId: other.id,
        });
        expect(res.status).toBe(400);
        expect(res.body.message).toBe(SENTENCE);
        const row = await prisma.user.findUniqueOrThrow({
          where: { id: person.id },
          select: { role: true },
        });
        expect(row.role).toBe('MANAGER');
      }
      expect(
        await prisma.userChange.count({
          where: { userId: { in: [withClient.id, withVendor.id] } },
        }),
      ).toBe(0);
    });

    it('a profile edit is still allowed for an owner of clients and vendors', async () => {
      const boss = await createDeepa('BOSS');
      const manager = await createDeepa('MANAGER', boss.id);
      await seedClient(manager);
      await seedVendor(manager);
      const res = await patch(await sessionFor(boss), manager.id, {
        designation: 'Deepa lead',
      });
      expect(res.status).toBe(200);
      expect(res.body.designation).toBe('Deepa lead');
    });

    it('archive and a role change go through once the clients and vendors are archived or moved', async () => {
      const boss = await createDeepa('BOSS');
      const archivedOnly = await createDeepa('MANAGER', boss.id);
      const moved = await createDeepa('MANAGER', boss.id);
      const target = await createDeepa('MANAGER', boss.id);
      await seedClient(archivedOnly, true);
      await seedVendor(archivedOnly, true);
      const client = await seedClient(moved);
      const vendor = await seedVendor(moved);
      const cookie = await sessionFor(boss);

      expect((await archive(cookie, archivedOnly.id)).status).toBe(200);

      expect((await archive(cookie, moved.id)).status).toBe(400);
      await prisma.client.update({
        where: { id: client.id },
        data: { managerId: target.id },
      });
      expect((await archive(cookie, moved.id)).status).toBe(400);
      await prisma.vendor.update({
        where: { id: vendor.id },
        data: { ownerId: target.id },
      });
      const res = await archive(cookie, moved.id);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.archivedAt).not.toBeNull();
    });

    it('a promotion to Owner keeps the Manager eligible, so it is allowed with active clients and vendors', async () => {
      const boss = await createDeepa('BOSS');
      const manager = await createDeepa('MANAGER', boss.id);
      await seedClient(manager);
      await seedVendor(manager);
      const res = await patch(await sessionFor(boss), manager.id, {
        role: 'BOSS',
        reportsToId: null,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.role).toBe('BOSS');
    });

    it('a role change goes through once the Manager owns nothing active', async () => {
      const boss = await createDeepa('BOSS');
      const manager = await createDeepa('MANAGER', boss.id);
      const other = await createDeepa('MANAGER', boss.id);
      await seedClient(manager, true);
      const res = await patch(await sessionFor(boss), manager.id, {
        role: 'ACCOUNTS',
        reportsToId: other.id,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.role).toBe('ACCOUNTS');
    });
  });

  describe('Change log (T-414, D-060)', () => {
    const patch = (cookie: string, id: string, body: object) =>
      http()
        .patch(`/api/v1/employees/${id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body);

    const log = (userId: string) =>
      prisma.userChange.findMany({
        where: { userId },
        orderBy: [{ createdAt: 'asc' }, { kind: 'asc' }],
        select: {
          kind: true,
          fromRole: true,
          toRole: true,
          fromReportsToId: true,
          toReportsToId: true,
          changedById: true,
          createdAt: true,
        },
      });

    it('a role change writes one ROLE row and, as the line moves with it, one REPORTING_LINE row', async () => {
      const { boss, manager } = await branch();
      const spare = await createDeepa('TL', manager.id);
      const cookie = await sessionFor(boss);
      const before = Date.now();
      await patch(cookie, spare.id, {
        role: 'MANAGER',
        reportsToId: boss.id,
      }).expect(200);
      const rows = await log(spare.id);
      expect(rows).toEqual([
        {
          kind: 'ROLE',
          fromRole: 'TL',
          toRole: 'MANAGER',
          fromReportsToId: null,
          toReportsToId: null,
          changedById: boss.id,
          createdAt: expect.any(Date),
        },
        {
          kind: 'REPORTING_LINE',
          fromRole: null,
          toRole: null,
          fromReportsToId: manager.id,
          toReportsToId: boss.id,
          changedById: boss.id,
          createdAt: expect.any(Date),
        },
      ]);
      for (const row of rows) {
        expect(row.createdAt.getTime()).toBeGreaterThanOrEqual(before - 5000);
      }
    });

    it('a manager move writes one REPORTING_LINE row, from the old line to the new one', async () => {
      const { manager, tlA, tlB, recA } = await branch();
      const cookie = await sessionFor(manager);
      await patch(cookie, recA.id, { reportsToId: tlB.id }).expect(200);
      expect(await log(recA.id)).toEqual([
        {
          kind: 'REPORTING_LINE',
          fromRole: null,
          toRole: null,
          fromReportsToId: tlA.id,
          toReportsToId: tlB.id,
          changedById: manager.id,
          createdAt: expect.any(Date),
        },
      ]);
      await patch(cookie, recA.id, { reportsToId: tlA.id }).expect(200);
      const rows = await log(recA.id);
      expect(rows.map((r) => [r.fromReportsToId, r.toReportsToId])).toEqual([
        [tlA.id, tlB.id],
        [tlB.id, tlA.id],
      ]);
    });

    it('an archive writes one ARCHIVE row', async () => {
      const { manager, recA } = await branch();
      const cookie = await sessionFor(manager);
      await http()
        .post(`/api/v1/employees/${recA.id}/archive`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .expect(200);
      expect(await log(recA.id)).toEqual([
        {
          kind: 'ARCHIVE',
          fromRole: null,
          toRole: null,
          fromReportsToId: null,
          toReportsToId: null,
          changedById: manager.id,
          createdAt: expect.any(Date),
        },
      ]);
      // Archived: a second archive is a 404 and writes nothing.
      await http()
        .post(`/api/v1/employees/${recA.id}/archive`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .expect(404);
      expect(await log(recA.id)).toHaveLength(1);
    });

    it('writes nothing for an edit that leaves role, line and archive alone, or that fails', async () => {
      const { boss, manager, tlA, recA } = await branch();
      const cookie = await sessionFor(manager);
      // A profile edit, and "moving" to the line they already have.
      await patch(cookie, recA.id, { designation: 'Deepa' }).expect(200);
      await patch(cookie, recA.id, { reportsToId: tlA.id }).expect(200);
      // Refused: a Recruiter must report to a TL; a Manager may not promote above TL.
      await patch(cookie, recA.id, { reportsToId: manager.id }).expect(400);
      await patch(cookie, recA.id, {
        role: 'MANAGER',
        reportsToId: boss.id,
      }).expect(403);
      // Refused archive: still has reports.
      await http()
        .post(`/api/v1/employees/${tlA.id}/archive`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .expect(400);
      expect(await log(recA.id)).toEqual([]);
      expect(await log(tlA.id)).toEqual([]);
    });
  });

  describe('GET /employees/:id/changes (T-450, D-060)', () => {
    const get = (cookie: string, path: string) =>
      http().get(`/api/v1${path}`).set('Cookie', cookie);
    const write = (cookie: string, method: 'patch' | 'post', path: string) =>
      http()
        [method](`/api/v1${path}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch');

    /** A person with a line move, then a role change (ROLE + REPORTING_LINE), then an archive. */
    async function history() {
      const boss = await createDeepa('BOSS', null, { name: 'Deepa Owner' });
      const manager = await createDeepa('MANAGER', boss.id, {
        name: 'Deepa Manager',
      });
      const tlA = await createDeepa('TL', manager.id, { name: 'Deepa Lead A' });
      const tlB = await createDeepa('TL', manager.id, { name: 'Deepa Lead B' });
      const rec = await createDeepa('RECRUITER', tlA.id);
      const bossCookie = await sessionFor(boss);
      const managerCookie = await sessionFor(manager);
      await write(bossCookie, 'patch', `/employees/${rec.id}`)
        .send({ reportsToId: tlB.id })
        .expect(200);
      await write(managerCookie, 'patch', `/employees/${rec.id}`)
        .send({ role: 'TL', reportsToId: manager.id })
        .expect(200);
      await write(bossCookie, 'post', `/employees/${rec.id}/archive`).expect(
        200,
      );
      return { boss, manager, tlA, tlB, rec, bossCookie, managerCookie };
    }

    it('the Owner reads the role, line and archive rows, newest first, with names', async () => {
      const { boss, manager, tlA, tlB, rec, bossCookie } = await history();
      const res = await get(bossCookie, `/employees/${rec.id}/changes`).expect(
        200,
      );
      const person = (u: TestUser, name: string, role: Role) => ({
        id: u.id,
        name,
        role,
      });
      const owner = person(boss, 'Deepa Owner', 'BOSS');
      const lead = person(manager, 'Deepa Manager', 'MANAGER');
      expect(res.body).toMatchObject({
        total: 4,
        page: 1,
        pageSize: DEFAULT_PAGE_SIZE,
      });
      expect(res.body.items).toEqual([
        {
          id: expect.any(String),
          kind: 'ARCHIVE',
          fromRole: null,
          toRole: null,
          fromReportsTo: null,
          toReportsTo: null,
          changedBy: owner,
          createdAt: expect.any(String),
        },
        // One edit writes both rows at the same instant: ROLE comes first.
        {
          id: expect.any(String),
          kind: 'ROLE',
          fromRole: 'RECRUITER',
          toRole: 'TL',
          fromReportsTo: null,
          toReportsTo: null,
          changedBy: lead,
          createdAt: expect.any(String),
        },
        {
          id: expect.any(String),
          kind: 'REPORTING_LINE',
          fromRole: null,
          toRole: null,
          fromReportsTo: person(tlB, 'Deepa Lead B', 'TL'),
          toReportsTo: lead,
          changedBy: lead,
          createdAt: expect.any(String),
        },
        {
          id: expect.any(String),
          kind: 'REPORTING_LINE',
          fromRole: null,
          toRole: null,
          fromReportsTo: person(tlA, 'Deepa Lead A', 'TL'),
          toReportsTo: person(tlB, 'Deepa Lead B', 'TL'),
          changedBy: owner,
          createdAt: expect.any(String),
        },
      ]);
      const times = res.body.items.map((i: { createdAt: string }) =>
        Date.parse(i.createdAt),
      );
      expect(times).toEqual([...times].sort((a, b) => b - a));

      const second = await get(
        bossCookie,
        `/employees/${rec.id}/changes?page=2&pageSize=3`,
      ).expect(200);
      expect(second.body).toMatchObject({ total: 4, page: 2, pageSize: 3 });
      expect(second.body.items).toEqual([res.body.items[3]]);
    });

    it('a person with no changes has an empty page', async () => {
      const { boss, recA } = await branch();
      const res = await get(
        await sessionFor(boss),
        `/employees/${recA.id}/changes`,
      ).expect(200);
      expect(res.body).toMatchObject({ items: [], total: 0 });
    });

    it('a Manager reads their own chain, archived people too, and nobody else (404)', async () => {
      const { manager, rec, managerCookie, boss } = await history();
      await get(managerCookie, `/employees/${rec.id}/changes`).expect(200);
      const other = await branch();
      // Another Manager's people, their own log, a fellow Manager and the Owner are out of scope.
      for (const id of [other.recA.id, other.manager.id, manager.id, boss.id]) {
        await get(managerCookie, `/employees/${id}/changes`).expect(404);
      }
      await get(
        await sessionFor(other.manager),
        `/employees/${rec.id}/changes`,
      ).expect(404);
    });

    it('a Recruiter, a TL and Accounts get 403', async () => {
      const { boss, manager, tlA, recA } = await branch();
      const accounts = await createDeepa('ACCOUNTS', manager.id);
      for (const user of [recA, tlA, accounts]) {
        await get(
          await sessionFor(user),
          `/employees/${recA.id}/changes`,
        ).expect(403);
      }
      // The Owner can read the same person, so the 403 is the role, not the row.
      await get(await sessionFor(boss), `/employees/${recA.id}/changes`).expect(
        200,
      );
    });

    it('400 for a bad id or page size, 404 for an unknown id', async () => {
      const { boss } = await branch();
      const cookie = await sessionFor(boss);
      await get(cookie, '/employees/not-a-uuid/changes').expect(400);
      await get(cookie, `/employees/${boss.id}/changes?pageSize=0`).expect(400);
      await get(cookie, `/employees/${randomUUID()}/changes`).expect(404);
    });
  });

  describe('reads', () => {
    it('lists a page with search, total and page size', async () => {
      const tag = `deepa-${randomUUID()}`;
      const { recA } = await branch();
      for (let i = 0; i < 3; i++)
        await createDeepa('ACCOUNTS', null, { designation: tag });
      const cookie = await sessionFor(recA);

      const first = await http()
        .get('/api/v1/employees')
        .query({ q: tag.toUpperCase(), pageSize: 2 })
        .set('Cookie', cookie)
        .expect(200);
      expect(first.body).toMatchObject({ total: 3, page: 1, pageSize: 2 });
      expect(first.body.items).toHaveLength(2);

      const second = await http()
        .get('/api/v1/employees')
        .query({ q: tag, pageSize: 2, page: 2 })
        .set('Cookie', cookie)
        .expect(200);
      expect(second.body.items).toHaveLength(1);

      await http()
        .get('/api/v1/employees')
        .query({ pageSize: 1000 })
        .set('Cookie', cookie)
        .expect(400);
    });

    it('the org tree nests the branch under its Owner', async () => {
      const { boss, manager, tlA, tlB, recA, recB } = await branch();
      const cookie = await sessionFor(recA);
      const res = await http()
        .get('/api/v1/employees/org-tree')
        .set('Cookie', cookie)
        .expect(200);
      const root = (res.body as OrgNode[]).find((n) => n.id === boss.id);
      const ids = (nodes: OrgNode[]): unknown =>
        nodes.map((n) => ({ [n.id]: ids(n.reports) }));
      expect(ids([root!])).toEqual([
        {
          [boss.id]: [
            {
              [manager.id]: expect.arrayContaining([
                { [tlA.id]: [{ [recA.id]: [] }] },
                { [tlB.id]: [{ [recB.id]: [] }] },
              ]),
            },
          ],
        },
      ]);
    });

    it('GET /employees/:id returns one person; unknown is 404', async () => {
      const { recA, tlA } = await branch();
      const cookie = await sessionFor(recA);
      const res = await http()
        .get(`/api/v1/employees/${tlA.id}`)
        .set('Cookie', cookie)
        .expect(200);
      expect(res.body).toMatchObject({ id: tlA.id, role: 'TL' });
      await http()
        .get(`/api/v1/employees/${randomUUID()}`)
        .set('Cookie', cookie)
        .expect(404);
    });

    it('an archived person by id is 404 for a Recruiter, TL and Accounts; the Owner and the Manager of their chain read them (T-416, D-061)', async () => {
      const mine = await branch();
      const other = await branch();
      const accounts = await createDeepa('ACCOUNTS', mine.manager.id);
      await prisma.user.update({
        where: { id: mine.recB.id },
        data: { archivedAt: new Date() },
      });
      const get = async (who: TestUser, id: string, status: number) =>
        http()
          .get(`/api/v1/employees/${id}`)
          .set('Cookie', await sessionFor(who))
          .expect(status);
      for (const who of [mine.recA, mine.tlA, mine.tlB, accounts]) {
        await get(who, mine.recB.id, 404);
      }
      const asOwner = await get(mine.boss, mine.recB.id, 200);
      expect(asOwner.body).toMatchObject({ id: mine.recB.id });
      expect(asOwner.body.archivedAt).not.toBeNull();
      await get(mine.manager, mine.recB.id, 200);
      // A Manager outside the chain gets the same 404 as for an unknown id.
      await get(other.manager, mine.recB.id, 404);
      // Active people are unchanged: readable by every role.
      await get(mine.recA, mine.recA.id, 200);
      await get(accounts, other.recA.id, 200);
    });
  });

  describe('Salary (T-406)', () => {
    const setSalary = (cookie: string, id: string, body: object) =>
      http()
        .patch(`/api/v1/employees/${id}/salary`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body);

    it("a Manager's GET /employees/:id has no salary field; Accounts sees it", async () => {
      const { boss, manager, recA } = await branch();
      const accounts = await createDeepa('ACCOUNTS', manager.id);
      await setSalary(await sessionFor(boss), recA.id, {
        salaryPaise: 3_500_000,
      }).expect(200);

      const managerCookie = await sessionFor(manager);
      const accountsCookie = await sessionFor(accounts);
      const asManager = await http()
        .get(`/api/v1/employees/${recA.id}`)
        .set('Cookie', managerCookie)
        .expect(200);
      expect(asManager.body).toMatchObject({ id: recA.id });
      expect(asManager.body).not.toHaveProperty('salaryPaise');

      const asAccounts = await http()
        .get(`/api/v1/employees/${recA.id}`)
        .set('Cookie', accountsCookie)
        .expect(200);
      expect(asAccounts.body).toMatchObject({
        id: recA.id,
        salaryPaise: 3_500_000,
      });
    });

    it('the directory and write responses follow the same columns per role', async () => {
      const { boss, manager, tlA, recA } = await branch();
      await setSalary(await sessionFor(boss), recA.id, {
        salaryPaise: 3_500_000,
      }).expect(200);
      const managerCookie = await sessionFor(manager);
      const bossCookie = await sessionFor(boss);

      const list = await http()
        .get('/api/v1/employees')
        .query({ pageSize: 100 })
        .set('Cookie', managerCookie)
        .expect(200);
      for (const item of list.body.items as object[]) {
        expect(item).not.toHaveProperty('salaryPaise');
      }

      const edited = await http()
        .patch(`/api/v1/employees/${tlA.id}`)
        .set('Cookie', managerCookie)
        .set('X-Requested-With', 'fetch')
        .send({ designation: 'Team lead' })
        .expect(200);
      expect(edited.body).not.toHaveProperty('salaryPaise');

      const bossList = await http()
        .get('/api/v1/employees')
        .query({ q: recA.email })
        .set('Cookie', bossCookie)
        .expect(200);
      expect(bossList.body.items).toEqual([
        expect.objectContaining({ id: recA.id, salaryPaise: 3_500_000 }),
      ]);
    });

    it('Accounts sets and clears a salary, and each change is logged', async () => {
      const { manager, recA } = await branch();
      const accounts = await createDeepa('ACCOUNTS', manager.id);
      const cookie = await sessionFor(accounts);
      const res = await setSalary(cookie, recA.id, {
        salaryPaise: 2_500_050,
      }).expect(200);
      expect(res.body).toMatchObject({ id: recA.id, salaryPaise: 2_500_050 });
      await setSalary(cookie, recA.id, { salaryPaise: null }).expect(200);

      const log = await prisma.salaryChange.findMany({
        where: { userId: recA.id },
        orderBy: { createdAt: 'asc' },
        select: { fromPaise: true, toPaise: true, changedById: true },
      });
      expect(log).toEqual([
        { fromPaise: null, toPaise: 2_500_050, changedById: accounts.id },
        { fromPaise: 2_500_050, toPaise: null, changedById: accounts.id },
      ]);
    });

    describe('who Accounts may target (T-111, D-073)', () => {
      const KEY = 'salary.accountsMayTarget';
      const setRule = async (owner: TestUser, value: string) =>
        http()
          .put(`/api/v1/settings/app/${KEY}`)
          .set('Cookie', await sessionFor(owner))
          .set('X-Requested-With', 'fetch')
          .send({ value })
          .expect(200);
      const changeRows = () =>
        prisma.appSettingChange.count({ where: { settingKey: KEY } });

      afterEach(async () => {
        await prisma.appSettingChange.deleteMany({
          where: { settingKey: KEY },
        });
        await prisma.appSetting.deleteMany({ where: { key: KEY } });
      });

      it("by default Accounts get 403 on the Owner's and a Manager's salary, 200 on a Team Lead's", async () => {
        const { boss, manager, tlA } = await branch();
        const cookie = await sessionFor(await createDeepa('ACCOUNTS', boss.id));
        await setSalary(cookie, boss.id, { salaryPaise: 100 }).expect(403);
        await setSalary(cookie, manager.id, { salaryPaise: 100 }).expect(403);
        await setSalary(cookie, tlA.id, { salaryPaise: 100 }).expect(200);
        const rows = await prisma.user.findMany({
          where: { id: { in: [boss.id, manager.id] } },
          select: { salaryPaise: true },
        });
        expect(rows).toEqual([{ salaryPaise: null }, { salaryPaise: null }]);
      });

      it('the Owner changing the rule changes the outcome and writes one change row', async () => {
        const { boss, manager } = await branch();
        const cookie = await sessionFor(await createDeepa('ACCOUNTS', boss.id));
        await setSalary(cookie, manager.id, { salaryPaise: 100 }).expect(403);

        await setRule(boss, 'all');
        expect(await changeRows()).toBe(1);
        await setSalary(cookie, manager.id, { salaryPaise: 100 }).expect(200);

        await setRule(boss, 'none');
        expect(await changeRows()).toBe(2);
        await setSalary(cookie, manager.id, { salaryPaise: 200 }).expect(403);
      });

      it('GET /employees/salary-rule shows the rule to the Owner and Accounts, 403 to others', async () => {
        const { boss, manager } = await branch();
        const read = async (user: TestUser) =>
          http()
            .get('/api/v1/employees/salary-rule')
            .set('Cookie', await sessionFor(user));
        const accounts = await createDeepa('ACCOUNTS', boss.id);
        expect((await read(accounts)).body).toEqual({
          accountsMayTarget: 'belowManager',
        });
        await setRule(boss, 'none');
        expect((await read(boss)).body).toEqual({ accountsMayTarget: 'none' });
        await read(manager).then((r) => expect(r.status).toBe(403));
      });
    });

    it.each<Role>(['MANAGER', 'TL', 'RECRUITER'])(
      'a %s gets 403 on PATCH /employees/:id/salary',
      async (role) => {
        const { recA } = await branch();
        const user = await createDeepa(role);
        await setSalary(await sessionFor(user), recA.id, {
          salaryPaise: 100,
        }).expect(403);
      },
    );

    it('a Manager cannot set a salary through PATCH /employees/:id (400)', async () => {
      const { manager, recA } = await branch();
      const cookie = await sessionFor(manager);
      await http()
        .patch(`/api/v1/employees/${recA.id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({ salaryPaise: 100 })
        .expect(400);
      const row = await prisma.user.findUniqueOrThrow({
        where: { id: recA.id },
        select: { salaryPaise: true },
      });
      expect(row.salaryPaise).toBeNull();
    });

    it.each([
      [{}],
      [{ salaryPaise: -1 }],
      [{ salaryPaise: 10.5 }],
      [{ salaryPaise: '3500000' }],
      [{ salaryPaise: 2_000_000_001 }],
    ])('rejects a bad amount %j (400)', async (body) => {
      const { boss, recA } = await branch();
      await setSalary(await sessionFor(boss), recA.id, body).expect(400);
    });

    it('Accounts cannot set their own salary (400); unknown or archived is 404', async () => {
      const { manager, recA } = await branch();
      const accounts = await createDeepa('ACCOUNTS', manager.id);
      const cookie = await sessionFor(accounts);
      await setSalary(cookie, accounts.id, { salaryPaise: 100 }).expect(400);
      await setSalary(cookie, randomUUID(), { salaryPaise: 100 }).expect(404);
      await prisma.user.update({
        where: { id: recA.id },
        data: { archivedAt: new Date() },
      });
      await setSalary(cookie, recA.id, { salaryPaise: 100 }).expect(404);
    });
  });

  describe('Shift (T-106)', () => {
    const patch = (cookie: string, id: string, body: object) =>
      http()
        .patch(`/api/v1/employees/${id}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body);

    it('a Manager sets a TL shift; the directory shows it; nulls clear it', async () => {
      const { manager, tlA } = await branch();
      const cookie = await sessionFor(manager);
      const res = await patch(cookie, tlA.id, {
        shiftStart: '22:00',
        shiftEnd: '06:00',
      }).expect(200);
      expect(res.body).toMatchObject({
        shiftStart: '22:00',
        shiftEnd: '06:00',
      });
      const row = await prisma.user.findUniqueOrThrow({
        where: { id: tlA.id },
        select: { shiftStartMinute: true, shiftEndMinute: true },
      });
      expect(row).toEqual({ shiftStartMinute: 1320, shiftEndMinute: 360 });

      const list = await http()
        .get('/api/v1/employees')
        .query({ q: tlA.email })
        .set('Cookie', cookie)
        .expect(200);
      expect(list.body.items[0]).toMatchObject({
        id: tlA.id,
        shiftStart: '22:00',
        shiftEnd: '06:00',
      });

      const cleared = await patch(cookie, tlA.id, {
        shiftStart: null,
        shiftEnd: null,
      }).expect(200);
      expect(cleared.body).toMatchObject({ shiftStart: null, shiftEnd: null });
    });

    it('the Owner creates someone with a shift', async () => {
      const { boss, tlA } = await branch();
      const res = await http()
        .post('/api/v1/employees')
        .set('Cookie', await sessionFor(boss))
        .set('X-Requested-With', 'fetch')
        .send({
          ...newEmployee('RECRUITER', tlA.id),
          shiftStart: '09:30',
          shiftEnd: '18:30',
        })
        .expect(201);
      userIds.push(res.body.id);
      expect(res.body).toMatchObject({
        shiftStart: '09:30',
        shiftEnd: '18:30',
      });
    });

    it.each([
      [{ shiftStart: '9:30', shiftEnd: '18:00' }],
      [{ shiftStart: '09:30', shiftEnd: '24:00' }],
      [{ shiftStart: '09:30' }],
      [{ shiftStart: '09:30', shiftEnd: null }],
      [{ shiftStart: '09:30', shiftEnd: '09:30' }],
    ])('rejects a bad shift %j (400)', async (body) => {
      const { boss, recA } = await branch();
      await patch(await sessionFor(boss), recA.id, body).expect(400);
    });

    it('a Manager cannot set a shift outside their chain (404)', async () => {
      const { manager } = await branch();
      const other = await branch();
      await patch(await sessionFor(manager), other.recA.id, {
        shiftStart: '10:00',
        shiftEnd: '18:00',
      }).expect(404);
    });
  });

  describe('live attendance status (T-417, F-049)', () => {
    const post = (cookie: string, path: string) =>
      http()
        .post(`/api/v1${path}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send({});

    /** `attendanceStatus` of `person` as `caller` sees the directory (searched by their unique email). */
    async function statusSeenBy(caller: TestUser, person: TestUser) {
      const res = await http()
        .get('/api/v1/employees')
        .query({ q: person.email })
        .set('Cookie', await sessionFor(caller))
        .expect(200);
      expect(res.body.items).toHaveLength(1);
      return res.body.items[0].attendanceStatus as string | null;
    }

    it('shows Checked in for someone who checked in today, then Checked out (acceptance)', async () => {
      const { manager, tlA, recA } = await branch();
      expect(await statusSeenBy(tlA, recA)).toBe('NOT_CHECKED_IN');
      // Signing in checks them in (T-818).
      await sessionFor(recA);
      expect(await statusSeenBy(tlA, recA)).toBe('CHECKED_IN');
      expect(await statusSeenBy(manager, recA)).toBe('CHECKED_IN');
      expect(await statusSeenBy(recA, recA)).toBe('CHECKED_IN');
      await post(await sessionFor(recA), '/attendance/check-out').expect(200);
      expect(await statusSeenBy(tlA, recA)).toBe('CHECKED_OUT');
    });

    it('shows On leave for approved leave today, not for pending leave (acceptance)', async () => {
      const { tlA, recA, recB } = await branch();
      const today = toDbDate(indiaDay(new Date()));
      await prisma.leaveRequest.createMany({
        data: [
          {
            userId: recA.id,
            startDate: today,
            endDate: today,
            ...(await leaveFields(
              prisma,
              indiaDay(new Date()),
              indiaDay(new Date()),
            )),
            reason: 'Family function',
            status: 'APPROVED',
          },
          {
            userId: recB.id,
            startDate: today,
            endDate: today,
            ...(await leaveFields(
              prisma,
              indiaDay(new Date()),
              indiaDay(new Date()),
            )),
            reason: 'Doctor',
            status: 'PENDING',
          },
        ],
      });
      expect(await statusSeenBy(tlA, recA)).toBe('ON_LEAVE');
      // recB reports to the other TL, so the Owner reads it.
      const boss = await createDeepa('BOSS');
      expect(await statusSeenBy(boss, recB)).toBe('NOT_CHECKED_IN');
    });

    it('a check-in wins over approved leave on the same day', async () => {
      const { manager, tlA, recA } = await branch();
      const today = toDbDate(indiaDay(new Date()));
      await prisma.leaveRequest.create({
        data: {
          userId: recA.id,
          startDate: today,
          endDate: today,
          ...(await leaveFields(
            prisma,
            indiaDay(new Date()),
            indiaDay(new Date()),
          )),
          reason: 'Family function',
          status: 'APPROVED',
        },
      });
      // A whole day of leave blocks sign-in unless a login window covers it (T-2330).
      await prisma.loginWindow.create({
        data: {
          userId: recA.id,
          startDate: today,
          endDate: today,
          reason: 'Urgent month-end work',
          grantedById: manager.id,
        },
      });
      // Signing in on a whole day of leave does not check in (T-818); the button does.
      const cookie = await sessionFor(recA);
      expect(await statusSeenBy(tlA, recA)).toBe('ON_LEAVE');
      await post(cookie, '/attendance/check-in').expect(200);
      expect(await statusSeenBy(tlA, recA)).toBe('CHECKED_IN');
    });

    it("is null for people outside the caller's attendance scope", async () => {
      const { manager, tlA, tlB, recA, recB } = await branch();
      await sessionFor(recB); // signing in checks them in (T-818)
      // A recruiter reads only their own; a TL not the other team's; a Manager their whole chain.
      expect(await statusSeenBy(recA, recB)).toBeNull();
      expect(await statusSeenBy(tlA, recB)).toBeNull();
      expect(await statusSeenBy(tlA, tlB)).toBeNull();
      expect(await statusSeenBy(manager, recB)).toBe('CHECKED_IN');
      const other = await branch();
      expect(await statusSeenBy(manager, other.recA)).toBeNull();
    });
  });
});
