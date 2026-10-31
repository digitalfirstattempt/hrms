import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

const PHONE_TAKEN = 'Your data log already has this phone number.';

/** A random Indian mobile number in its stored form (10 digits). */
function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/** A name no other test uses, so searches only find this test's rows. */
function uniqueName(): string {
  return `Deepa ${randomUUID().slice(0, 8)}`;
}

type Entry = {
  id: string;
  name: string;
  phone: string;
  source: string;
  status: string;
  nextFollowUpOn: string | null;
  remark: string | null;
  owner: { id: string; role: string };
  archivedAt: string | null;
};

type EntryPage = {
  items: Entry[];
  total: number;
  page: number;
  pageSize: number;
};

// T-795 (D-TBD, F-038): the Team Lead data log.
describe('Data log (e2e)', () => {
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

  /** Adds a row through the API and returns the response body. */
  async function addRow(cookie: string, body: object = {}): Promise<Entry> {
    const res = await post(cookie, '/data-log', {
      name: uniqueName(),
      phone: randomPhone(),
      source: 'NAUKRI',
      ...body,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Entry;
  }

  /** Owner → two Managers, a TL under each, a second TL under the first, a recruiter and Accounts, signed in. */
  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const sameTeamTl = await createDeepa('TL', manager.id);
    const otherTl = await createDeepa('TL', otherManager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    return {
      tl,
      bossCookie: await sessionFor(boss),
      managerCookie: await sessionFor(manager),
      otherManagerCookie: await sessionFor(otherManager),
      tlCookie: await sessionFor(tl),
      sameTeamTlCookie: await sessionFor(sameTeamTl),
      otherTlCookie: await sessionFor(otherTl),
      recCookie: await sessionFor(rec),
      accountsCookie: await sessionFor(accounts),
    };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.dataLogEntry.deleteMany({
      where: { ownerId: { in: userIds } },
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

  describe('POST /data-log', () => {
    it('a TL adds a row they own; phone is normalised and status defaults to NEW (201)', async () => {
      const { tl, tlCookie } = await org();
      const phone = randomPhone();
      const res = await post(tlCookie, '/data-log', {
        name: '  Deepa  ',
        phone: `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`,
        source: 'LINKEDIN',
        nextFollowUpOn: '2026-11-10',
        remark: '  Call after 5 pm  ',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({
        name: 'Deepa',
        phone,
        source: 'LINKEDIN',
        status: 'NEW',
        nextFollowUpOn: '2026-11-10',
        remark: 'Call after 5 pm',
        owner: { id: tl.id, role: 'TL' },
        archivedAt: null,
      });
    });

    it('rejects a bad phone, a missing source, a bad date, a bad status and an owner in the body (400)', async () => {
      const { tlCookie, tl } = await org();
      const res = await post(tlCookie, '/data-log', {
        name: 'Deepa',
        phone: '12345',
        nextFollowUpOn: '2026-02-31',
        status: 'DONE',
        ownerId: tl.id,
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toEqual(
        expect.arrayContaining([
          'Enter a 10-digit mobile number, with or without +91.',
          'Choose where the person came from.',
          'Enter a real next follow-up date as YYYY-MM-DD.',
          'Choose a valid status.',
          'property ownerId should not exist',
        ]),
      );
    });

    it('refuses a phone already in the same TL’s log, archived rows too (409), but not another TL’s (201)', async () => {
      const { tlCookie, otherTlCookie, sameTeamTlCookie } = await org();
      const row = await addRow(tlCookie);
      const again = await post(tlCookie, '/data-log', {
        name: 'Deepa',
        phone: row.phone,
        source: 'APNA',
      });
      expect(again.status).toBe(409);
      expect(again.body.message).toBe(PHONE_TAKEN);

      await post(tlCookie, `/data-log/${row.id}/archive`).expect(200);
      const afterArchive = await post(tlCookie, '/data-log', {
        name: 'Deepa',
        phone: row.phone,
        source: 'APNA',
      });
      expect(afterArchive.status).toBe(409);

      for (const cookie of [otherTlCookie, sameTeamTlCookie]) {
        const other = await post(cookie, '/data-log', {
          name: 'Deepa',
          phone: row.phone,
          source: 'APNA',
        });
        expect(other.status, JSON.stringify(other.body)).toBe(201);
      }
    });

    it('needs the X-Requested-With header (403)', async () => {
      const { tlCookie } = await org();
      const res = await http()
        .post('/api/v1/data-log')
        .set('Cookie', tlCookie)
        .send({ name: 'Deepa', phone: randomPhone(), source: 'NAUKRI' });
      expect(res.status).toBe(403);
    });
  });

  describe('roles', () => {
    it('a Recruiter and Accounts get 403 on every route', async () => {
      const { tlCookie, recCookie, accountsCookie } = await org();
      const row = await addRow(tlCookie);
      for (const cookie of [recCookie, accountsCookie]) {
        expect((await get(cookie, '/data-log')).status).toBe(403);
        expect((await get(cookie, `/data-log/${row.id}`)).status).toBe(403);
        expect((await post(cookie, '/data-log', { name: 'x' })).status).toBe(
          403,
        );
        expect(
          (await patch(cookie, `/data-log/${row.id}`, { remark: 'x' })).status,
        ).toBe(403);
        expect((await post(cookie, `/data-log/${row.id}/archive`)).status).toBe(
          403,
        );
      }
    });

    it('a Manager and the Owner read but cannot write (403)', async () => {
      const { tlCookie, managerCookie, bossCookie } = await org();
      const row = await addRow(tlCookie);
      for (const cookie of [managerCookie, bossCookie]) {
        expect(
          (
            await post(cookie, '/data-log', {
              name: 'Deepa',
              phone: randomPhone(),
              source: 'NAUKRI',
            })
          ).status,
        ).toBe(403);
        expect(
          (await patch(cookie, `/data-log/${row.id}`, { remark: 'x' })).status,
        ).toBe(403);
        expect((await post(cookie, `/data-log/${row.id}/archive`)).status).toBe(
          403,
        );
      }
      const unchanged = await get(tlCookie, `/data-log/${row.id}`);
      expect(unchanged.body).toMatchObject({ remark: null, archivedAt: null });
    });
  });

  describe('data scope', () => {
    it('a TL sees only their own rows, not a teammate’s; the Manager chain and Owner see the team’s', async () => {
      const {
        tlCookie,
        sameTeamTlCookie,
        otherTlCookie,
        managerCookie,
        otherManagerCookie,
        bossCookie,
      } = await org();
      const marker = uniqueName();
      const mine = await addRow(tlCookie, { name: `${marker} mine` });
      const mate = await addRow(sameTeamTlCookie, { name: `${marker} mate` });
      const other = await addRow(otherTlCookie, { name: `${marker} other` });

      const ids = async (cookie: string) => {
        const res = await get(cookie, `/data-log?q=${marker}`);
        expect(res.status).toBe(200);
        return (res.body as EntryPage).items.map((e) => e.id).sort();
      };
      expect(await ids(tlCookie)).toEqual([mine.id]);
      expect(await ids(sameTeamTlCookie)).toEqual([mate.id]);
      expect(await ids(otherTlCookie)).toEqual([other.id]);
      expect(await ids(managerCookie)).toEqual([mine.id, mate.id].sort());
      expect(await ids(otherManagerCookie)).toEqual([other.id]);
      expect(await ids(bossCookie)).toEqual(
        [mine.id, mate.id, other.id].sort(),
      );

      // One row: out of scope is 404 for a TL, a Manager and the write routes alike.
      expect((await get(sameTeamTlCookie, `/data-log/${mine.id}`)).status).toBe(
        404,
      );
      expect(
        (await get(otherManagerCookie, `/data-log/${mine.id}`)).status,
      ).toBe(404);
      expect((await get(managerCookie, `/data-log/${mine.id}`)).status).toBe(
        200,
      );
      expect(
        (await patch(sameTeamTlCookie, `/data-log/${mine.id}`, { remark: 'x' }))
          .status,
      ).toBe(404);
      expect(
        (await post(sameTeamTlCookie, `/data-log/${mine.id}/archive`)).status,
      ).toBe(404);
    });
  });

  describe('GET /data-log', () => {
    it('searches, filters, pages newest first and hides archived rows', async () => {
      const { tlCookie } = await org();
      const marker = uniqueName();
      const a = await addRow(tlCookie, { name: `${marker} a`, source: 'APNA' });
      const b = await addRow(tlCookie, {
        name: `${marker} b`,
        source: 'APNA',
        status: 'CALLBACK',
        remark: `${marker} remark`,
      });
      const c = await addRow(tlCookie, {
        name: `${marker} c`,
        source: 'SHINE',
      });

      const list = async (query: string) =>
        (await get(tlCookie, `/data-log?${query}`)).body as EntryPage;

      expect((await list(`q=${marker}`)).items.map((e) => e.id)).toEqual([
        c.id,
        b.id,
        a.id,
      ]);
      expect(
        (await list(`q=${marker}&source=APNA`)).items.map((e) => e.id),
      ).toEqual([b.id, a.id]);
      expect(
        (await list(`q=${marker}&status=CALLBACK`)).items.map((e) => e.id),
      ).toEqual([b.id]);
      const byPhone = await list(`q=${a.phone.slice(0, 6)}`);
      expect(byPhone.items.map((e) => e.id)).toContain(a.id);

      const page2 = await list(`q=${marker}&page=2&pageSize=2`);
      expect(page2).toMatchObject({ total: 3, page: 2, pageSize: 2 });
      expect(page2.items.map((e) => e.id)).toEqual([a.id]);

      await post(tlCookie, `/data-log/${b.id}/archive`).expect(200);
      expect((await list(`q=${marker}`)).items.map((e) => e.id)).toEqual([
        c.id,
        a.id,
      ]);
    });

    it('rejects an unknown filter value and an unknown query field (400)', async () => {
      const { tlCookie } = await org();
      expect((await get(tlCookie, '/data-log?status=DONE')).status).toBe(400);
      expect((await get(tlCookie, '/data-log?source=TV')).status).toBe(400);
      expect((await get(tlCookie, '/data-log?ownerId=x')).status).toBe(400);
    });
  });

  describe('PATCH /data-log/:id', () => {
    it('edits fields, leaves omitted ones, and clears the follow-up and remark with null', async () => {
      const { tlCookie } = await org();
      const row = await addRow(tlCookie, {
        nextFollowUpOn: '2026-11-10',
        remark: 'first',
      });
      const edited = await patch(tlCookie, `/data-log/${row.id}`, {
        status: 'INTERESTED',
        remark: 'second',
      });
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect(edited.body).toMatchObject({
        name: row.name,
        phone: row.phone,
        status: 'INTERESTED',
        nextFollowUpOn: '2026-11-10',
        remark: 'second',
      });
      const cleared = await patch(tlCookie, `/data-log/${row.id}`, {
        nextFollowUpOn: null,
        remark: null,
      });
      expect(cleared.body).toMatchObject({
        nextFollowUpOn: null,
        remark: null,
      });
    });

    it('refuses null on a required column, and a phone another of the TL’s rows has (400, 409), but keeps its own phone', async () => {
      const { tlCookie } = await org();
      const one = await addRow(tlCookie);
      const two = await addRow(tlCookie);
      expect(
        (await patch(tlCookie, `/data-log/${one.id}`, { name: null })).status,
      ).toBe(400);
      expect(
        (await patch(tlCookie, `/data-log/${one.id}`, { status: null })).status,
      ).toBe(400);
      const taken = await patch(tlCookie, `/data-log/${one.id}`, {
        phone: two.phone,
      });
      expect(taken.status).toBe(409);
      expect(taken.body.message).toBe(PHONE_TAKEN);
      const same = await patch(tlCookie, `/data-log/${one.id}`, {
        phone: one.phone,
      });
      expect(same.status).toBe(200);
    });
  });

  describe('POST /data-log/:id/archive', () => {
    it('archives, keeps the row readable, blocks edits and a second archive (404)', async () => {
      const { tlCookie, managerCookie } = await org();
      const row = await addRow(tlCookie);
      const archived = await post(tlCookie, `/data-log/${row.id}/archive`);
      expect(archived.status).toBe(200);
      expect(archived.body.archivedAt).not.toBeNull();

      const read = await get(managerCookie, `/data-log/${row.id}`);
      expect(read.status).toBe(200);
      expect(read.body.archivedAt).toBe(archived.body.archivedAt);

      expect(
        (await patch(tlCookie, `/data-log/${row.id}`, { remark: 'x' })).status,
      ).toBe(404);
      expect((await post(tlCookie, `/data-log/${row.id}/archive`)).status).toBe(
        404,
      );
      const stored = await prisma.dataLogEntry.findUnique({
        where: { id: row.id },
      });
      expect(stored?.archivedAt?.toISOString()).toBe(archived.body.archivedAt);
    });
  });
});
