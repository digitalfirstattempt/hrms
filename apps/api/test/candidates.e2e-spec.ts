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

const PHONE_TAKEN = 'A candidate with this phone number already exists.';
const EMAIL_TAKEN = 'A candidate with this email already exists.';

/** A random Indian mobile number in its stored form (10 digits). */
function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/** The same number as a person might type it. */
function typed(phone: string): string {
  return `+91 ${phone.slice(0, 5)}-${phone.slice(5)}`;
}

/** A name no other test uses, so searches only find this test's candidates. */
function uniqueName(): string {
  return `Deepa ${randomUUID().slice(0, 8)}`;
}

// T-302 (D-025): candidate database API with search and duplicate check.
describe('Candidates (e2e)', () => {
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

  /** Adds a candidate through the API and returns the response body. */
  async function addCandidate(cookie: string, body: object = {}) {
    const res = await post(cookie, '/candidates', {
      name: uniqueName(),
      phone: randomPhone(),
      ...body,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as {
      id: string;
      code: number;
      name: string;
      phone: string;
    };
  }

  /** A TL with two recruiters, signed in. */
  async function team() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const otherRec = await createDeepa('RECRUITER', manager.id);
    return {
      boss,
      manager,
      tl,
      rec,
      otherRec,
      bossCookie: await sessionFor(boss),
      tlCookie: await sessionFor(tl),
      recCookie: await sessionFor(rec),
      otherCookie: await sessionFor(otherRec),
    };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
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

  describe('POST /candidates', () => {
    it('a recruiter adds a candidate they own; phone and email are normalised (201)', async () => {
      const { rec, recCookie } = await team();
      const phone = randomPhone();
      const name = uniqueName();
      const res = await post(recCookie, '/candidates', {
        name: `  ${name} `,
        phone: typed(phone),
        email: `  ${name.replace(' ', '.')}@Example.TEST `,
        currentCompany: 'Acme BPO',
        experienceMonths: 18,
        currentCtcPaise: 30_000_000,
        expectedCtcPaise: 36_000_000,
        noticePeriodDays: 30,
        currentLocation: 'Pune',
        education: 'B.Com',
        ownsTwoWheeler: true,
        notes: '',
      }).expect(201);
      expect(res.body).toEqual({
        id: expect.any(String),
        code: expect.any(Number),
        name,
        phone,
        email: `${name.replace(' ', '.')}@example.test`.toLowerCase(),
        currentCompany: 'Acme BPO',
        experienceMonths: 18,
        currentCtcPaise: 30_000_000,
        expectedCtcPaise: 36_000_000,
        noticePeriodDays: 30,
        currentLocation: 'Pune',
        education: 'B.Com',
        skills: null,
        ownsTwoWheeler: true,
        notes: null,
        dateOfBirth: null,
        gender: null,
        sector: null,
        source: null,
        cvSharedWith: null,
        customFields: {},
        vendor: null,
        vendorRecruiter: null,
        vendorRemark: null,
        vendorSeat: null,
        resume: null,
        owner: { id: rec.id, name: 'Deepa' },
        createdAt: expect.any(String),
        archivedAt: null,
      });
    });

    it('a duplicate phone number is rejected with a clear error (409), whoever owns the first', async () => {
      const { recCookie, otherCookie } = await team();
      const first = await addCandidate(recCookie);

      // Same number typed another way, by the same recruiter.
      const again = await post(recCookie, '/candidates', {
        name: uniqueName(),
        phone: `0${first.phone}`,
      }).expect(409);
      expect(again.body.message).toBe(PHONE_TAKEN);

      // A recruiter who can't see the first candidate is refused too.
      const other = await post(otherCookie, '/candidates', {
        name: uniqueName(),
        phone: typed(first.phone),
      }).expect(409);
      expect(other.body.message).toBe(PHONE_TAKEN);

      expect(
        await prisma.candidate.count({ where: { phone: first.phone } }),
      ).toBe(1);
    });

    it('an email that differs only by case is a duplicate (409)', async () => {
      const { recCookie } = await team();
      const email = `deepa+${randomUUID()}@example.test`;
      await addCandidate(recCookie, { email });
      const res = await post(recCookie, '/candidates', {
        name: uniqueName(),
        phone: randomPhone(),
        email: email.toUpperCase(),
      }).expect(409);
      expect(res.body.message).toBe(EMAIL_TAKEN);
    });

    it("an archived candidate's phone stays taken (409)", async () => {
      const { recCookie } = await team();
      const first = await addCandidate(recCookie);
      await post(recCookie, `/candidates/${first.id}/archive`).expect(200);
      const res = await post(recCookie, '/candidates', {
        name: uniqueName(),
        phone: first.phone,
      }).expect(409);
      expect(res.body.message).toBe(PHONE_TAKEN);
    });

    it('rejects a phone that is not a mobile number, a missing name and an owner (400)', async () => {
      const { recCookie, otherRec } = await team();
      const badPhone = await post(recCookie, '/candidates', {
        name: 'Deepa',
        phone: '12345',
      }).expect(400);
      expect(badPhone.body.message).toContain(
        'Enter a 10-digit mobile number, with or without +91.',
      );
      const noName = await post(recCookie, '/candidates', {
        name: '  ',
        phone: randomPhone(),
      }).expect(400);
      expect(noName.body.message).toContain('Enter the full name.');
      await post(recCookie, '/candidates', {
        name: 'Deepa',
        phone: randomPhone(),
        ownerId: otherRec.id,
      }).expect(400);
      await post(recCookie, '/candidates', {
        name: 'Deepa',
        phone: randomPhone(),
        currentCtcPaise: -1,
      }).expect(400);
    });

    it('Accounts cannot add or list candidates (403)', async () => {
      const accounts = await createDeepa('ACCOUNTS');
      const cookie = await sessionFor(accounts);
      await post(cookie, '/candidates', {
        name: 'Deepa',
        phone: randomPhone(),
      }).expect(403);
      await get(cookie, '/candidates').expect(403);
      await get(cookie, `/candidates/duplicates?phone=${randomPhone()}`).expect(
        403,
      );
    });
  });

  describe('GET /candidates', () => {
    it('lists only candidates in scope, newest first, paginated', async () => {
      const { rec, recCookie, tlCookie, otherCookie, bossCookie } =
        await team();
      const older = await addCandidate(recCookie);
      const newer = await addCandidate(recCookie);
      await addCandidate(otherCookie);

      const mine = await get(
        recCookie,
        `/candidates?ownerId=${rec.id}&pageSize=1`,
      ).expect(200);
      expect(mine.body).toMatchObject({ total: 2, page: 1, pageSize: 1 });
      expect(mine.body.items.map((c: { id: string }) => c.id)).toEqual([
        newer.id,
      ]);

      const all = await get(recCookie, '/candidates?pageSize=100').expect(200);
      expect(all.body.total).toBe(2);
      expect(all.body.items.map((c: { id: string }) => c.id)).toEqual([
        newer.id,
        older.id,
      ]);

      // The TL sees their recruiter's candidates; the Owner sees them too.
      const tl = await get(tlCookie, `/candidates?ownerId=${rec.id}`).expect(
        200,
      );
      expect(tl.body.total).toBe(2);
      const boss = await get(
        bossCookie,
        `/candidates?ownerId=${rec.id}`,
      ).expect(200);
      expect(boss.body.total).toBe(2);

      // The other recruiter sees none of them.
      const other = await get(
        otherCookie,
        `/candidates?ownerId=${rec.id}`,
      ).expect(200);
      expect(other.body.total).toBe(0);
    });

    it('searches by name, phone digits, email and code', async () => {
      const { recCookie } = await team();
      const email = `deepa+${randomUUID()}@example.test`;
      const target = await addCandidate(recCookie, { email });
      await addCandidate(recCookie);

      const ids = async (q: string) => {
        const res = await get(
          recCookie,
          `/candidates?q=${encodeURIComponent(q)}`,
        ).expect(200);
        return res.body.items.map((c: { id: string }) => c.id) as string[];
      };
      expect(await ids(target.name.toUpperCase())).toEqual([target.id]);
      expect(await ids(typed(target.phone))).toEqual([target.id]);
      expect(await ids(target.phone.slice(3))).toEqual([target.id]);
      expect(await ids(email)).toEqual([target.id]);
      expect(await ids(`CAND-${String(target.code).padStart(4, '0')}`)).toEqual(
        [target.id],
      );
    });

    it('filters by location and notice period', async () => {
      const { rec, recCookie } = await team();
      const pune = await addCandidate(recCookie, {
        currentLocation: 'Pune',
        noticePeriodDays: 0,
      });
      await addCandidate(recCookie, {
        currentLocation: 'Pune',
        noticePeriodDays: 60,
      });
      await addCandidate(recCookie, { currentLocation: 'Nagpur' });

      const res = await get(
        recCookie,
        `/candidates?ownerId=${rec.id}&location=pune&maxNoticePeriodDays=30`,
      ).expect(200);
      expect(res.body.items.map((c: { id: string }) => c.id)).toEqual([
        pune.id,
      ]);
    });

    it('rejects a bad filter (400)', async () => {
      const { recCookie } = await team();
      await get(recCookie, '/candidates?maxNoticePeriodDays=-1').expect(400);
      await get(recCookie, '/candidates?ownerId=deepa').expect(400);
      await get(recCookie, '/candidates?pageSize=1000').expect(400);
    });
  });

  describe('GET /candidates/:id', () => {
    it('returns a candidate in scope (200) and 404 outside it', async () => {
      const { recCookie, tlCookie, otherCookie } = await team();
      const candidate = await addCandidate(recCookie);
      const res = await get(tlCookie, `/candidates/${candidate.id}`).expect(
        200,
      );
      expect(res.body).toMatchObject({
        id: candidate.id,
        phone: candidate.phone,
      });
      await get(otherCookie, `/candidates/${candidate.id}`).expect(404);
      await get(recCookie, '/candidates/not-a-uuid').expect(400);
    });
  });

  describe('GET /candidates/duplicates', () => {
    it('lists a match in scope and only flags one outside it', async () => {
      const { recCookie, otherCookie } = await team();
      const email = `deepa+${randomUUID()}@example.test`;
      const candidate = await addCandidate(recCookie, { email });

      const mine = await get(
        recCookie,
        `/candidates/duplicates?phone=${encodeURIComponent(typed(candidate.phone))}`,
      ).expect(200);
      expect(mine.body).toEqual({
        phoneTaken: true,
        emailTaken: false,
        matches: [
          {
            id: candidate.id,
            code: candidate.code,
            name: candidate.name,
            phone: candidate.phone,
            email,
            archivedAt: null,
          },
        ],
      });

      const other = await get(
        otherCookie,
        `/candidates/duplicates?email=${encodeURIComponent(email.toUpperCase())}&phone=${randomPhone()}`,
      ).expect(200);
      expect(other.body).toEqual({
        phoneTaken: false,
        emailTaken: true,
        matches: [],
      });
    });

    it('needs a valid phone or email (400)', async () => {
      const { recCookie } = await team();
      const none = await get(recCookie, '/candidates/duplicates').expect(400);
      expect(none.body.message).toContain(
        'Enter a phone number or an email to check.',
      );
      await get(recCookie, '/candidates/duplicates?phone=123').expect(400);
      await get(recCookie, '/candidates/duplicates?email=deepa').expect(400);
    });
  });

  describe('PATCH /candidates/:id', () => {
    it('edits a candidate; keeping its own phone is not a duplicate (200)', async () => {
      const { recCookie } = await team();
      const candidate = await addCandidate(recCookie, { notes: 'Call back' });
      const res = await patch(recCookie, `/candidates/${candidate.id}`, {
        phone: typed(candidate.phone),
        noticePeriodDays: 15,
        notes: null,
      }).expect(200);
      expect(res.body).toMatchObject({
        phone: candidate.phone,
        noticePeriodDays: 15,
        notes: null,
        name: candidate.name,
      });
    });

    it("refuses another candidate's phone (409) and a null name (400)", async () => {
      const { recCookie, otherCookie } = await team();
      const candidate = await addCandidate(recCookie);
      const taken = await addCandidate(otherCookie);
      const res = await patch(recCookie, `/candidates/${candidate.id}`, {
        phone: taken.phone,
      }).expect(409);
      expect(res.body.message).toBe(PHONE_TAKEN);
      await patch(recCookie, `/candidates/${candidate.id}`, {
        name: null,
      }).expect(400);
    });

    it('is 404 outside the scope', async () => {
      const { recCookie, otherCookie } = await team();
      const candidate = await addCandidate(recCookie);
      await patch(otherCookie, `/candidates/${candidate.id}`, {
        notes: 'Deepa',
      }).expect(404);
    });
  });

  describe('POST /candidates/:id/archive', () => {
    it('archives: hidden from the list, still readable, no more edits', async () => {
      const { rec, recCookie, otherCookie } = await team();
      const candidate = await addCandidate(recCookie);
      await post(otherCookie, `/candidates/${candidate.id}/archive`).expect(
        404,
      );
      const res = await post(
        recCookie,
        `/candidates/${candidate.id}/archive`,
      ).expect(200);
      expect(res.body.archivedAt).toEqual(expect.any(String));

      const list = await get(recCookie, `/candidates?ownerId=${rec.id}`).expect(
        200,
      );
      expect(list.body.total).toBe(0);
      await get(recCookie, `/candidates/${candidate.id}`).expect(200);
      await patch(recCookie, `/candidates/${candidate.id}`, {
        notes: 'Deepa',
      }).expect(404);
      await post(recCookie, `/candidates/${candidate.id}/archive`).expect(404);
    });

    it('an archive that waits behind another archive is a 404 and keeps the first time', async () => {
      const { recCookie } = await team();
      const candidate = await addCandidate(recCookie);
      const first = new Date('2026-10-01T10:00:00.000Z');
      const res = await changeBehindLock(
        prisma,
        'candidates',
        candidate.id,
        (tx) =>
          tx.candidate.update({
            where: { id: candidate.id },
            data: { archivedAt: first },
          }),
        () => post(recCookie, `/candidates/${candidate.id}/archive`),
      );
      expect(res.status, JSON.stringify(res.body)).toBe(404);
      const stored = await prisma.candidate.findUniqueOrThrow({
        where: { id: candidate.id },
        select: { archivedAt: true },
      });
      expect(stored.archivedAt).toEqual(first);
    });
  });

  describe('an edit that waits behind an archive', () => {
    it('is a 404 and writes nothing to the archived record', async () => {
      const { recCookie } = await team();
      const candidate = await addCandidate(recCookie);
      const first = new Date('2026-10-01T10:00:00.000Z');
      const res = await changeBehindLock(
        prisma,
        'candidates',
        candidate.id,
        (tx) =>
          tx.candidate.update({
            where: { id: candidate.id },
            data: { archivedAt: first },
          }),
        () =>
          patch(recCookie, `/candidates/${candidate.id}`, {
            notes: 'Written after the archive',
          }),
      );
      expect(res.status, JSON.stringify(res.body)).toBe(404);
      const stored = await prisma.candidate.findUniqueOrThrow({
        where: { id: candidate.id },
        select: { archivedAt: true, notes: true },
      });
      expect(stored.archivedAt).toEqual(first);
      expect(stored.notes).not.toBe('Written after the archive');
    });
  });

  // T-036 (D-025): the database holds the stored phone form too, so a write that skips the API
  // (a script, a later module) can't store a free-form number.
  describe('database CHECK candidates_phone_mobile', () => {
    async function insert(phone: string) {
      const owner = await createDeepa('RECRUITER');
      return prisma.candidate.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa',
          phone,
          ownerId: owner.id,
        },
        select: { id: true },
      });
    }

    it('rejects a phone typed with +91 and spaces', async () => {
      await expect(insert('+91 98765 43210')).rejects.toThrow(
        /candidates_phone_mobile/,
      );
    });

    it('rejects a bad first digit, the wrong length and free text', async () => {
      for (const phone of [
        '5987654321',
        '987654321',
        '98765432100',
        'call me',
      ]) {
        await expect(insert(phone)).rejects.toThrow(/candidates_phone_mobile/);
      }
    });

    it('rejects an edit to a free-form phone', async () => {
      const candidate = await insert(randomPhone());
      await expect(
        prisma.candidate.update({
          where: { id: candidate.id },
          data: { phone: '098765-43210' },
        }),
      ).rejects.toThrow(/candidates_phone_mobile/);
    });

    it('accepts the stored 10-digit form', async () => {
      const phone = randomPhone();
      const candidate = await insert(phone);
      await expect(
        prisma.candidate.findUniqueOrThrow({
          where: { id: candidate.id },
          select: { phone: true },
        }),
      ).resolves.toEqual({ phone });
    });
  });
});
