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

const LEAD_PHONE_TAKEN = 'A lead with this phone number already exists.';
const ALREADY_CONVERTED =
  'This lead is already a candidate. Edit the candidate instead.';
const CANDIDATE_DUPLICATE =
  'A candidate with this phone number or email already exists.';

/** A random Indian mobile number in its stored form (10 digits). */
function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/** A name no other test uses, so searches only find this test's leads. */
function uniqueName(): string {
  return `Deepa ${randomUUID().slice(0, 8)}`;
}

type Lead = {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  source: string;
  owner: { id: string };
  candidate: { id: string; code: number } | null;
  convertedAt: string | null;
  convertedBy: { id: string } | null;
  archivedAt: string | null;
};

// T-306 (D-031): leads and sourcing inbox; a lead can be converted into a candidate.
describe('Leads (e2e)', () => {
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

  /** Adds a lead through the API and returns the response body. */
  async function addLead(cookie: string, body: object = {}): Promise<Lead> {
    const res = await post(cookie, '/leads', {
      name: uniqueName(),
      phone: randomPhone(),
      source: 'NAUKRI',
      ...body,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Lead;
  }

  /** Owner → Manager → two TLs, a recruiter and Accounts, signed in. */
  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const otherTl = await createDeepa('TL', otherManager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    return {
      boss,
      manager,
      tl,
      bossCookie: await sessionFor(boss),
      managerCookie: await sessionFor(manager),
      otherManagerCookie: await sessionFor(otherManager),
      tlCookie: await sessionFor(tl),
      otherTlCookie: await sessionFor(otherTl),
      recCookie: await sessionFor(rec),
      accountsCookie: await sessionFor(accounts),
    };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    // Leads point at candidates and users, candidates at users: delete in that order.
    await prisma.lead.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    // Lowest rung first: reportsToId restricts deletes.
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('POST /leads', () => {
    it('a TL adds a lead they own; phone and email are normalised (201)', async () => {
      const { tl, tlCookie } = await org();
      const phone = randomPhone();
      const res = await post(tlCookie, '/leads', {
        name: '  Deepa  ',
        phone: `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`,
        email: ' Deepa@Example.TEST ',
        source: 'LINKEDIN',
        skills: 'Field sales, BFSI',
        experienceMonths: 30,
        location: 'Pune',
        notes: '',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({
        name: 'Deepa',
        phone,
        email: 'deepa@example.test',
        source: 'LINKEDIN',
        skills: 'Field sales, BFSI',
        experienceMonths: 30,
        location: 'Pune',
        notes: null,
        owner: { id: tl.id, role: 'TL' },
        candidate: null,
        convertedAt: null,
        convertedBy: null,
        archivedAt: null,
      });
    });

    it('rejects a bad phone, a missing source and an owner in the body (400)', async () => {
      const { tlCookie, boss } = await org();
      const res = await post(tlCookie, '/leads', {
        name: 'Deepa',
        phone: '12345',
        ownerId: boss.id,
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toEqual(
        expect.arrayContaining([
          'Enter a 10-digit mobile number, with or without +91.',
          'Choose where the lead came from.',
          'property ownerId should not exist',
        ]),
      );
    });

    it('refuses a phone another lead has, even one the caller cannot see (409)', async () => {
      const { tlCookie, otherTlCookie } = await org();
      const lead = await addLead(tlCookie);
      const res = await post(otherTlCookie, '/leads', {
        name: 'Deepa',
        phone: lead.phone,
        source: 'OTHER',
      });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(LEAD_PHONE_TAKEN);
    });

    it('is closed to recruiters and Accounts (403)', async () => {
      const { recCookie, accountsCookie } = await org();
      const body = { name: 'Deepa', phone: randomPhone(), source: 'OTHER' };
      expect((await post(recCookie, '/leads', body)).status).toBe(403);
      expect((await post(accountsCookie, '/leads', body)).status).toBe(403);
      expect((await get(recCookie, '/leads')).status).toBe(403);
    });
  });

  describe('GET /leads', () => {
    it('follows the reporting line: the TL, their Manager and the Owner, not another line', async () => {
      const o = await org();
      const name = uniqueName();
      const lead = await addLead(o.tlCookie, { name });
      const ids = async (cookie: string) =>
        (
          (await get(cookie, `/leads?q=${encodeURIComponent(name)}`)).body
            .items as Lead[]
        ).map((l) => l.id);
      expect(await ids(o.tlCookie)).toEqual([lead.id]);
      expect(await ids(o.managerCookie)).toEqual([lead.id]);
      expect(await ids(o.bossCookie)).toEqual([lead.id]);
      expect(await ids(o.otherTlCookie)).toEqual([]);
      expect(await ids(o.otherManagerCookie)).toEqual([]);
      expect((await get(o.otherTlCookie, `/leads/${lead.id}`)).status).toBe(
        404,
      );
    });

    it('filters by source, status and phone digits, and pages', async () => {
      const { tlCookie } = await org();
      const skills = `Skill ${randomUUID().slice(0, 8)}`;
      const naukri = await addLead(tlCookie, { skills, source: 'NAUKRI' });
      const referral = await addLead(tlCookie, { skills, source: 'REFERRAL' });
      expect(
        (await post(tlCookie, `/leads/${referral.id}/convert`)).status,
      ).toBe(200);

      const list = async (query: string) =>
        (await get(tlCookie, `/leads?q=${encodeURIComponent(skills)}${query}`))
          .body as { items: Lead[]; total: number };
      expect((await list('')).total).toBe(2);
      expect((await list('&source=NAUKRI')).items.map((l) => l.id)).toEqual([
        naukri.id,
      ]);
      expect((await list('&status=OPEN')).items.map((l) => l.id)).toEqual([
        naukri.id,
      ]);
      expect((await list('&status=CONVERTED')).items.map((l) => l.id)).toEqual([
        referral.id,
      ]);
      const page = await list('&pageSize=1&page=2');
      expect(page).toMatchObject({ total: 2, page: 2, pageSize: 1 });
      expect(page.items).toHaveLength(1);

      const byPhone = await get(
        tlCookie,
        `/leads?q=${encodeURIComponent(`+91 ${naukri.phone}`)}`,
      );
      expect((byPhone.body.items as Lead[]).map((l) => l.id)).toEqual([
        naukri.id,
      ]);
    });

    it('rejects an unknown status or source (400)', async () => {
      const { tlCookie } = await org();
      expect((await get(tlCookie, '/leads?status=DONE')).status).toBe(400);
      expect((await get(tlCookie, '/leads?source=TV')).status).toBe(400);
    });
  });

  describe('PATCH /leads/:id', () => {
    it('edits an open lead, and null clears optional fields but not required ones', async () => {
      const { tlCookie } = await org();
      const lead = await addLead(tlCookie, { location: 'Pune' });
      const res = await patch(tlCookie, `/leads/${lead.id}`, {
        location: null,
        source: 'WALK_IN',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({ location: null, source: 'WALK_IN' });
      expect(
        (await patch(tlCookie, `/leads/${lead.id}`, { name: null })).status,
      ).toBe(400);
    });

    it('is 404 outside the scope and 409 once converted', async () => {
      const { tlCookie, otherTlCookie } = await org();
      const lead = await addLead(tlCookie);
      expect(
        (await patch(otherTlCookie, `/leads/${lead.id}`, { notes: 'x' }))
          .status,
      ).toBe(404);
      await post(tlCookie, `/leads/${lead.id}/convert`).expect(200);
      const res = await patch(tlCookie, `/leads/${lead.id}`, { notes: 'x' });
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(ALREADY_CONVERTED);
    });
  });

  describe('POST /leads/:id/archive', () => {
    it('hides the lead from the list and stops writes (404)', async () => {
      const { tlCookie, otherTlCookie } = await org();
      const name = uniqueName();
      const lead = await addLead(tlCookie, { name });
      expect(
        (await post(otherTlCookie, `/leads/${lead.id}/archive`)).status,
      ).toBe(404);
      const res = await post(tlCookie, `/leads/${lead.id}/archive`);
      expect(res.status).toBe(200);
      expect(res.body.archivedAt).not.toBeNull();
      const list = await get(tlCookie, `/leads?q=${encodeURIComponent(name)}`);
      expect(list.body.total).toBe(0);
      expect((await get(tlCookie, `/leads/${lead.id}`)).status).toBe(200);
      expect((await post(tlCookie, `/leads/${lead.id}/convert`)).status).toBe(
        404,
      );
    });

    it('an archive that waits behind another archive is a 404 and keeps the first time', async () => {
      const { tlCookie } = await org();
      const lead = await addLead(tlCookie);
      const first = new Date('2026-10-01T10:00:00.000Z');
      const res = await changeBehindLock(
        prisma,
        'leads',
        lead.id,
        (tx) =>
          tx.lead.update({
            where: { id: lead.id },
            data: { archivedAt: first },
          }),
        () => post(tlCookie, `/leads/${lead.id}/archive`),
      );
      expect(res.status, JSON.stringify(res.body)).toBe(404);
      const stored = await prisma.lead.findUniqueOrThrow({
        where: { id: lead.id },
        select: { archivedAt: true },
      });
      expect(stored.archivedAt).toEqual(first);
    });
  });

  describe('POST /leads/:id/convert', () => {
    it('turns a lead into a candidate the caller owns (acceptance)', async () => {
      const { manager, tlCookie, managerCookie } = await org();
      const lead = await addLead(tlCookie, {
        email: 'Deepa.Lead@Example.test',
        skills: 'Collections',
        experienceMonths: 12,
        location: 'Noida',
        notes: 'Call after 5 PM.',
      });
      const res = await post(managerCookie, `/leads/${lead.id}/convert`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const converted = res.body as Lead;
      expect(converted.candidate).not.toBeNull();
      expect(converted.convertedAt).not.toBeNull();
      expect(converted.convertedBy?.id).toBe(manager.id);

      const candidate = await get(
        managerCookie,
        `/candidates/${converted.candidate!.id}`,
      );
      expect(candidate.status).toBe(200);
      expect(candidate.body).toMatchObject({
        code: converted.candidate!.code,
        name: lead.name,
        phone: lead.phone,
        email: 'deepa.lead@example.test',
        experienceMonths: 12,
        currentLocation: 'Noida',
        notes: 'Skills: Collections\n\nCall after 5 PM.',
        owner: { id: manager.id },
      });

      const again = await post(managerCookie, `/leads/${lead.id}/convert`);
      expect(again.status).toBe(409);
      expect(again.body.message).toBe(ALREADY_CONVERTED);
    });

    it('links a lead whose phone is already a candidate the caller may edit, without a second candidate (T-2488)', async () => {
      const { tlCookie } = await org();
      const phone = randomPhone();
      const lead = await addLead(tlCookie, { phone });
      const existing = await post(tlCookie, '/candidates', {
        name: 'Deepa',
        phone,
      }).expect(201);
      const before = await prisma.candidate.count({ where: { phone } });

      const res = await post(tlCookie, `/leads/${lead.id}/convert`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.candidate.id).toBe(existing.body.id);
      expect(res.body.convertedAt).not.toBeNull();
      expect(await prisma.candidate.count({ where: { phone } })).toBe(before);
    });

    it('refuses a lead whose phone is an archived candidate, and writes nothing (409, T-2488)', async () => {
      const { tlCookie } = await org();
      const phone = randomPhone();
      const lead = await addLead(tlCookie, { phone });
      const existing = await post(tlCookie, '/candidates', {
        name: 'Deepa',
        phone,
      }).expect(201);
      await prisma.candidate.update({
        where: { id: existing.body.id as string },
        data: { archivedAt: new Date() },
      });
      const before = await prisma.candidate.count({ where: { phone } });

      const res = await post(tlCookie, `/leads/${lead.id}/convert`);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(CANDIDATE_DUPLICATE);
      expect(await prisma.candidate.count({ where: { phone } })).toBe(before);
      const after = await get(tlCookie, `/leads/${lead.id}`);
      expect(after.body).toMatchObject({ candidate: null, convertedAt: null });
    });

    it('is 404 outside the scope, 403 for recruiters and 400 for a bad id', async () => {
      const { tlCookie, otherTlCookie, recCookie } = await org();
      const lead = await addLead(tlCookie);
      expect(
        (await post(otherTlCookie, `/leads/${lead.id}/convert`)).status,
      ).toBe(404);
      expect((await post(recCookie, `/leads/${lead.id}/convert`)).status).toBe(
        403,
      );
      expect((await post(tlCookie, '/leads/not-a-uuid/convert')).status).toBe(
        400,
      );
    });
  });
});
