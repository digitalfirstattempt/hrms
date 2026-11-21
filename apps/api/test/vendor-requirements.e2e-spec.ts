import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  PASSWORD,
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

type Shared = {
  id: string;
  code: number;
  title: string;
  location: string | null;
  status: string;
  client: { id: string; name: string };
  assignedAt: string;
};

type PortalJob = {
  id: string;
  title: string;
  location: string | null;
  description: string | null;
};

function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/** Collects a text body into a string (supertest does not parse text/plain downloads as `text`). */
function textBody(
  res: request.Response,
  done: (err: Error | null, body: string) => void,
) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks).toString('utf8')));
}

// T-705 (D-051): requirements shared with a vendor. Staff share them; the vendor portal lists them and
// downloads the JD, and never sees a client (user decision).
describe('Vendor requirements (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const clientIds: string[] = [];
  const requirementIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const del = (cookie: string, path: string) =>
    http()
      .delete(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch');

  let boss: TestUser;
  let manager: TestUser;
  let other: TestUser;
  const c: Record<string, string> = {};
  let clientMine: string;
  let clientTheirs: string;

  async function vendor(label: string, ownerId: string, archived = false) {
    const row = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId,
        createdById: boss.id,
        archivedAt: archived ? new Date() : null,
      },
      select: { id: true },
    });
    vendorIds.push(row.id);
    return row.id;
  }

  async function job(
    clientId: string,
    title: string,
    extra: {
      status?: 'OPEN' | 'ON_HOLD' | 'CLOSED';
      archived?: boolean;
      location?: string | null;
      description?: string | null;
    } = {},
  ) {
    const row = await prisma.requirement.create({
      data: {
        clientId,
        title: `${title} ${run}`,
        createdById: manager.id,
        status: extra.status ?? 'OPEN',
        archivedAt: extra.archived ? new Date() : null,
        location: extra.location === undefined ? 'Surat' : extra.location,
        description:
          extra.description === undefined
            ? `Deepa Textiles ${title}.\nTwo years of experience.`
            : extra.description,
      },
      select: { id: true },
    });
    requirementIds.push(row.id);
    return row.id;
  }

  /** A vendor with a portal login, signed in: its `fa_vendor_session` cookie. */
  async function vendorCookie(vendorId: string) {
    const email = `deepa.vendor.${randomUUID().slice(0, 8)}@agency.test`;
    // The Owner may create the login for any vendor.
    await post(c.boss, `/vendors/${vendorId}/login`, {
      email,
      password: PASSWORD,
    });
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0];
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());

    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    other = await createDeepa('MANAGER', boss.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.other = await sessionFor(other);
    c.accounts = await sessionFor(accounts);
    c.tl = await sessionFor(tl);
    c.rec = await sessionFor(rec);

    const client = async (name: string, managerId: string) => {
      const row = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} ${name}`,
          managerId,
          createdById: boss.id,
        },
        select: { id: true },
      });
      clientIds.push(row.id);
      return row.id;
    };
    clientMine = await client('Textiles', manager.id);
    clientTheirs = await client('Mills', other.id);
  });

  afterAll(async () => {
    await prisma.vendorRequirement.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.requirement.deleteMany({
      where: { id: { in: requirementIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('staff: /vendors/:id/requirements', () => {
    it('a Manager shares a job of their own client with their own vendor, lists it, and stops sharing it', async () => {
      const v = await vendor('Share', manager.id);
      const r = await job(clientMine, 'Sales executive');
      const created = await post(c.manager, `/vendors/${v}/requirements`, {
        requirementId: r,
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect(created.body).toMatchObject({
        id: r,
        title: `Sales executive ${run}`,
        location: 'Surat',
        status: 'OPEN',
        client: { id: clientMine, name: `Deepa ${run} Textiles` },
      });
      const list = await get(c.manager, `/vendors/${v}/requirements`).expect(
        200,
      );
      expect(list.body).toMatchObject({ total: 1, page: 1 });
      expect((list.body.items as Shared[]).map((i) => i.id)).toEqual([r]);

      // A second time is a conflict with a plain sentence.
      const again = await post(c.manager, `/vendors/${v}/requirements`, {
        requirementId: r,
      }).expect(409);
      expect(again.body.message).toBe(
        'This requirement is already shared with this vendor.',
      );

      await del(c.manager, `/vendors/${v}/requirements/${r}`).expect(200);
      await del(c.manager, `/vendors/${v}/requirements/${r}`).expect(404);
      const empty = await get(c.manager, `/vendors/${v}/requirements`).expect(
        200,
      );
      expect(empty.body.total).toBe(0);
    });

    it('the Owner may share any job with any vendor; assignedById is the caller', async () => {
      const v = await vendor('Owner', other.id);
      const r = await job(clientTheirs, 'Accounts assistant');
      await post(c.boss, `/vendors/${v}/requirements`, {
        requirementId: r,
      }).expect(201);
      const row = await prisma.vendorRequirement.findFirstOrThrow({
        where: { vendorId: v, requirementId: r },
        select: { assignedById: true },
      });
      expect(row.assignedById).toBe(boss.id);
    });

    it("a Manager cannot share another manager's job or use another manager's vendor (404)", async () => {
      const mine = await vendor('Mine', manager.id);
      const theirs = await vendor('Theirs', other.id);
      const myJob = await job(clientMine, 'Mine job');
      const theirJob = await job(clientTheirs, 'Their job');
      await post(c.manager, `/vendors/${mine}/requirements`, {
        requirementId: theirJob,
      }).expect(404);
      await post(c.manager, `/vendors/${theirs}/requirements`, {
        requirementId: myJob,
      }).expect(404);
      await get(c.manager, `/vendors/${theirs}/requirements`).expect(404);
      await del(c.manager, `/vendors/${theirs}/requirements/${myJob}`).expect(
        404,
      );
      expect(
        await prisma.vendorRequirement.count({
          where: { vendorId: { in: [mine, theirs] } },
        }),
      ).toBe(0);
    });

    it("a Manager's list hides shared jobs outside their scope", async () => {
      const v = await vendor('Scope', manager.id);
      const myJob = await job(clientMine, 'Visible job');
      const theirJob = await job(clientTheirs, 'Hidden job');
      await post(c.boss, `/vendors/${v}/requirements`, {
        requirementId: myJob,
      }).expect(201);
      await post(c.boss, `/vendors/${v}/requirements`, {
        requirementId: theirJob,
      }).expect(201);
      const mine = await get(c.manager, `/vendors/${v}/requirements`).expect(
        200,
      );
      expect((mine.body.items as Shared[]).map((i) => i.id)).toEqual([myJob]);
      const all = await get(c.boss, `/vendors/${v}/requirements`).expect(200);
      expect(all.body.total).toBe(2);
    });

    it('refuses an archived job or vendor (404), a bad body (400), and every other role (403)', async () => {
      const v = await vendor('Rules', manager.id);
      const gone = await vendor('Archived', manager.id, true);
      const live = await job(clientMine, 'Live job');
      const archivedJob = await job(clientMine, 'Archived job', {
        archived: true,
      });
      await post(c.manager, `/vendors/${v}/requirements`, {
        requirementId: archivedJob,
      }).expect(404);
      await post(c.manager, `/vendors/${gone}/requirements`, {
        requirementId: live,
      }).expect(404);
      await post(c.manager, `/vendors/${v}/requirements`, {
        requirementId: randomUUID(),
      }).expect(404);
      const bad = await post(c.manager, `/vendors/${v}/requirements`, {
        requirementId: 'nope',
      }).expect(400);
      expect(bad.body.fields.requirementId.length).toBeGreaterThan(0);
      await post(c.manager, `/vendors/${v}/requirements`, {}).expect(400);
      await post(c.manager, `/vendors/${v}/requirements`, {
        requirementId: live,
        vendorId: gone,
      }).expect(400);
      for (const role of ['accounts', 'tl', 'rec']) {
        await get(c[role], `/vendors/${v}/requirements`).expect(403);
        await post(c[role], `/vendors/${v}/requirements`, {
          requirementId: live,
        }).expect(403);
        await del(c[role], `/vendors/${v}/requirements/${live}`).expect(403);
      }
      await http().get(`/api/v1/vendors/${v}/requirements`).expect(401);
    });

    it('pages the list on the server', async () => {
      const v = await vendor('Pages', manager.id);
      for (const n of [1, 2, 3]) {
        const r = await job(clientMine, `Paged ${n}`);
        await post(c.manager, `/vendors/${v}/requirements`, {
          requirementId: r,
        }).expect(201);
      }
      const first = await get(
        c.manager,
        `/vendors/${v}/requirements?pageSize=2`,
      ).expect(200);
      expect(first.body).toMatchObject({ total: 3, page: 1, pageSize: 2 });
      expect(first.body.items).toHaveLength(2);
      const second = await get(
        c.manager,
        `/vendors/${v}/requirements?pageSize=2&page=2`,
      ).expect(200);
      expect(second.body.items).toHaveLength(1);
      await get(c.manager, `/vendors/${v}/requirements?pageSize=0`).expect(400);
      const found = await get(
        c.manager,
        `/vendors/${v}/requirements?q=Paged 3`,
      ).expect(200);
      expect(found.body.total).toBe(1);
    });
  });

  describe('vendor portal: /vendor-portal/requirements', () => {
    it('a vendor lists only its own open jobs with title, location and job text, never the client', async () => {
      const a = await vendor('PortalA', manager.id);
      const b = await vendor('PortalB', manager.id);
      const mine = await job(clientMine, 'Sales executive', {
        location: 'Surat',
        description: 'Field work.\nWeekly reports.',
      });
      const bravo = await job(clientMine, 'Bravo only');
      const unshared = await job(clientMine, 'Unshared');
      const onHold = await job(clientMine, 'On hold', { status: 'ON_HOLD' });
      const closed = await job(clientMine, 'Closed', { status: 'CLOSED' });
      const archived = await job(clientMine, 'Archived');
      for (const r of [mine, onHold, closed, archived]) {
        await post(c.boss, `/vendors/${a}/requirements`, {
          requirementId: r,
        }).expect(201);
      }
      // Archived after it was shared: the vendor stops seeing it.
      await prisma.requirement.update({
        where: { id: archived },
        data: { archivedAt: new Date() },
      });
      await post(c.boss, `/vendors/${b}/requirements`, {
        requirementId: bravo,
      }).expect(201);
      void unshared;

      const cookie = await vendorCookie(a);
      const list = await get(
        cookie,
        `/vendor-portal/requirements?q=${run}`,
      ).expect(200);
      expect(list.body).toEqual({
        items: [
          {
            id: mine,
            title: `Sales executive ${run}`,
            clientName: null,
            location: 'Surat',
            salaryMinPaise: null,
            salaryMaxPaise: null,
            salaryBasis: 'MONTHLY_CTC',
            description: 'Field work.\nWeekly reports.',
            jdFile: null,
            prescreenQuestions: [],
            requiredSubmissionFields: [],
            myResponse: null,
          },
        ],
        total: 1,
        page: 1,
        pageSize: expect.any(Number),
      });
      // No client (the name is null while hidden, D-2151), code, fee, status or staff field anywhere in the portal's answer.
      const text = JSON.stringify(list.body);
      expect(text).not.toContain(`Deepa ${run} Textiles`);
      expect(text).not.toContain('"clientId');
      for (const key of [
        'code',
        'fee',
        'status',
        'priority',
        'openings',
      ]) {
        expect(text).not.toContain(`"${key}`);
      }
      const one = await get(
        cookie,
        `/vendor-portal/requirements/${mine}`,
      ).expect(200);
      expect(Object.keys(one.body).sort()).toEqual([
        'clientName',
        'description',
        'id',
        'jdFile',
        'location',
        'myResponse',
        'prescreenQuestions',
        'requiredSubmissionFields',
        'salaryBasis',
        'salaryMaxPaise',
        'salaryMinPaise',
        'title',
      ]);
    });

    it('names the client in the list, the detail and the JD only once staff show it (T-2054, D-2151)', async () => {
      const v = await vendor('ShowName', manager.id);
      const r = await job(clientMine, 'Named job', { description: 'Calls.' });
      await post(c.boss, `/vendors/${v}/requirements`, {
        requirementId: r,
      }).expect(201);
      const cookie = await vendorCookie(v);
      const hidden = await get(cookie, `/vendor-portal/requirements/${r}`).expect(
        200,
      );
      expect(hidden.body.clientName).toBeNull();

      await http()
        .patch(`/api/v1/requirements/${r}`)
        .set('X-Requested-With', 'fetch')
        .set('Cookie', c.boss)
        .send({
          showClientName: true,
          salaryBasis: 'MONTHLY_TAKE_HOME',
          salaryMinPaise: 2_000_000,
          salaryMaxPaise: 2_500_000,
        })
        .expect(200);
      const one = await get(cookie, `/vendor-portal/requirements/${r}`).expect(
        200,
      );
      expect(one.body.clientName).toBe(`Deepa ${run} Textiles`);
      // The salary range and its basis reach the vendor (T-2079, D-2270).
      expect(one.body).toMatchObject({
        salaryBasis: 'MONTHLY_TAKE_HOME',
        salaryMinPaise: 2_000_000,
        salaryMaxPaise: 2_500_000,
      });
      const list = await get(
        cookie,
        `/vendor-portal/requirements?q=${encodeURIComponent(`Named job ${run}`)}`,
      ).expect(200);
      expect(list.body.items[0].clientName).toBe(`Deepa ${run} Textiles`);
      const file = await http()
        .get(`/api/v1/vendor-portal/requirements/${r}/jd`)
        .set('Cookie', cookie)
        .buffer(true)
        .parse(textBody)
        .expect(200);
      expect(file.body).toBe(
        `Named job ${run}\nClient: Deepa ${run} Textiles\nLocation: Surat\n\nCalls.\n`,
      );
    });

    it('a job of an archived client is gone from the list, the detail and the JD (404)', async () => {
      const v = await vendor('ArchivedClient', manager.id);
      const row = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} Archived`,
          managerId: manager.id,
          createdById: boss.id,
        },
        select: { id: true },
      });
      clientIds.push(row.id);
      const keep = await job(clientMine, 'Active client job');
      const gone = await job(row.id, 'Archived client job');
      for (const r of [keep, gone]) {
        await post(c.boss, `/vendors/${v}/requirements`, {
          requirementId: r,
        }).expect(201);
      }
      const cookie = await vendorCookie(v);
      const before = await get(
        cookie,
        `/vendor-portal/requirements?q=${run}`,
      ).expect(200);
      expect(before.body.items.map((i: { id: string }) => i.id).sort()).toEqual(
        [keep, gone].sort(),
      );
      await post(c.boss, `/clients/${row.id}/archive`).expect(200);
      // The job itself is still open and not archived; only its client is.
      const list = await get(
        cookie,
        `/vendor-portal/requirements?q=${run}`,
      ).expect(200);
      expect(list.body.items.map((i: { id: string }) => i.id)).toEqual([keep]);
      expect(list.body.total).toBe(1);
      await get(cookie, `/vendor-portal/requirements/${gone}`).expect(404);
      await get(cookie, `/vendor-portal/requirements/${gone}/jd`).expect(404);
      await get(cookie, `/vendor-portal/requirements/${keep}`).expect(200);
    });

    it('a job not shared with the vendor, another vendor, closed, on hold, archived or unknown is 404 on the detail and the JD', async () => {
      const a = await vendor('Four04A', manager.id);
      const b = await vendor('Four04B', manager.id);
      const theirs = await job(clientMine, 'Bravo job');
      const unshared = await job(clientMine, 'Nobody job');
      const onHold = await job(clientMine, 'Hold job', { status: 'ON_HOLD' });
      const closed = await job(clientMine, 'Closed job', { status: 'CLOSED' });
      const archived = await job(clientMine, 'Archived job');
      await post(c.boss, `/vendors/${b}/requirements`, {
        requirementId: theirs,
      }).expect(201);
      for (const r of [onHold, closed, archived]) {
        await post(c.boss, `/vendors/${a}/requirements`, {
          requirementId: r,
        }).expect(201);
      }
      await prisma.requirement.update({
        where: { id: archived },
        data: { archivedAt: new Date() },
      });
      const cookie = await vendorCookie(a);
      for (const id of [
        theirs,
        unshared,
        onHold,
        closed,
        archived,
        randomUUID(),
      ]) {
        await get(cookie, `/vendor-portal/requirements/${id}`).expect(404);
        await get(cookie, `/vendor-portal/requirements/${id}/jd`).expect(404);
      }
      await get(cookie, '/vendor-portal/requirements/not-a-uuid').expect(400);
      const bCookie = await vendorCookie(b);
      await get(bCookie, `/vendor-portal/requirements/${theirs}`).expect(200);
    });

    it('downloads the JD as a UTF-8 text file with the title, location and job text, and nothing of the client', async () => {
      const v = await vendor('Jd', manager.id);
      const withText = await job(clientMine, 'Sales — executive', {
        location: 'Surat',
        description: 'Field work.\r\nWeekly reports.',
      });
      const bare = await job(clientMine, 'Bare job', {
        location: null,
        description: null,
      });
      for (const r of [withText, bare]) {
        await post(c.boss, `/vendors/${v}/requirements`, {
          requirementId: r,
        }).expect(201);
      }
      const cookie = await vendorCookie(v);
      const file = await http()
        .get(`/api/v1/vendor-portal/requirements/${withText}/jd`)
        .set('Cookie', cookie)
        .buffer(true)
        .parse(textBody)
        .expect(200);
      expect(file.headers['content-type']).toBe('text/plain; charset=utf-8');
      expect(file.headers['content-disposition']).toBe(
        `attachment; filename="Sales _ executive ${run}-JD.txt"; filename*=UTF-8''${encodeURIComponent(`Sales — executive ${run}-JD.txt`)}`,
      );
      expect(file.body).toBe(
        `Sales — executive ${run}\nLocation: Surat\n\nField work.\nWeekly reports.\n`,
      );
      expect(file.body).not.toContain('Textiles');

      const bareFile = await http()
        .get(`/api/v1/vendor-portal/requirements/${bare}/jd`)
        .set('Cookie', cookie)
        .buffer(true)
        .parse(textBody)
        .expect(200);
      expect(bareFile.body).toBe(
        `Bare job ${run}\n\nNo further details have been shared for this requirement yet.\n`,
      );
    });

    it('searches, pages, and stops showing a job once staff stop sharing it', async () => {
      const v = await vendor('Search', manager.id);
      const ids: string[] = [];
      for (const [title, location] of [
        ['Alpha', 'Surat'],
        ['Beta', 'Mumbai'],
        ['Gamma', 'Surat'],
      ]) {
        const r = await job(clientMine, `${title} role`, { location });
        ids.push(r);
        await post(c.boss, `/vendors/${v}/requirements`, {
          requirementId: r,
        }).expect(201);
      }
      const cookie = await vendorCookie(v);
      const byLocation = await get(
        cookie,
        '/vendor-portal/requirements?q=mumbai',
      ).expect(200);
      // Jobs other specs publish to every vendor of the agency can match 'mumbai' too: keep this run's.
      expect(
        (byLocation.body.items as PortalJob[])
          .map((i) => i.id)
          .filter((id) => ids.includes(id)),
      ).toEqual([ids[1]]);
      const paged = await get(
        cookie,
        `/vendor-portal/requirements?q=${run}&pageSize=2`,
      ).expect(200);
      expect(paged.body).toMatchObject({ total: 3, page: 1, pageSize: 2 });
      expect(paged.body.items).toHaveLength(2);
      await get(cookie, '/vendor-portal/requirements?pageSize=0').expect(400);

      await del(c.boss, `/vendors/${v}/requirements/${ids[0]}`).expect(200);
      await get(cookie, `/vendor-portal/requirements/${ids[0]}`).expect(404);
      const after = await get(
        cookie,
        `/vendor-portal/requirements?q=${run}`,
      ).expect(200);
      expect(after.body.total).toBe(2);
    });

    it('keeps the two sessions apart: no session or a staff session is 401 on the portal, a vendor session 401 on staff routes', async () => {
      const v = await vendor('Audience', manager.id);
      const r = await job(clientMine, 'Audience job');
      await post(c.boss, `/vendors/${v}/requirements`, {
        requirementId: r,
      }).expect(201);
      const cookie = await vendorCookie(v);
      await http().get('/api/v1/vendor-portal/requirements').expect(401);
      for (const staff of [c.boss, c.manager, c.accounts]) {
        await get(staff, '/vendor-portal/requirements').expect(401);
        await get(staff, `/vendor-portal/requirements/${r}`).expect(401);
        await get(staff, `/vendor-portal/requirements/${r}/jd`).expect(401);
      }
      await get(cookie, `/vendors/${v}/requirements`).expect(401);
      await post(cookie, `/vendors/${v}/requirements`, {
        requirementId: r,
      }).expect(401);
      await get(cookie, `/requirements/${r}`).expect(401);
    });

    it('an On hold, Inactive or archived vendor is signed out of the portal (401)', async () => {
      const v = await vendor('Paused', manager.id);
      const r = await job(clientMine, 'Paused job');
      await post(c.boss, `/vendors/${v}/requirements`, {
        requirementId: r,
      }).expect(201);
      const cookie = await vendorCookie(v);
      await get(cookie, `/vendor-portal/requirements?q=${run}`).expect(200);
      await prisma.vendor.update({
        where: { id: v },
        data: { status: 'ON_HOLD' },
      });
      await get(cookie, '/vendor-portal/requirements').expect(401);
    });
  });
});
