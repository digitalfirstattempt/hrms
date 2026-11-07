import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { CANDIDATE_NOTE_MAX, ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-793 (F-030), T-809 (F-028): notes on a candidate, for everyone who can see it, in their data scope.
describe('Candidate notes (e2e)', () => {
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

  async function team() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const otherTl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const otherRec = await createDeepa('RECRUITER', otherTl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: randomPhone(),
        ownerId: rec.id,
      },
    });
    return {
      boss,
      manager,
      tl,
      otherTl,
      rec,
      otherRec,
      accounts,
      candidate,
      cookie: {
        boss: await sessionFor(boss),
        manager: await sessionFor(manager),
        tl: await sessionFor(tl),
        otherTl: await sessionFor(otherTl),
        rec: await sessionFor(rec),
        otherRec: await sessionFor(otherRec),
        accounts: await sessionFor(accounts),
      },
    };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.candidateNote.deleteMany({
      where: { author: { id: { in: userIds } } },
    });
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

  it('a recruiter adds a note on their own candidate and sees it, newest first, with who and when', async () => {
    const { rec, tl, candidate, cookie } = await team();
    const path = `/candidates/${candidate.id}/notes`;
    const first = await post(cookie.rec, path, {
      body: '  Called, no answer.  ',
    });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({
      body: 'Called, no answer.',
      author: { id: rec.id, name: rec.name },
    });
    expect(new Date(first.body.createdAt).getTime()).toBeGreaterThan(0);
    expect(Object.keys(first.body).sort()).toEqual([
      'author',
      'body',
      'createdAt',
      'id',
    ]);
    const second = await post(cookie.tl, path, { body: 'Will call back.' });
    expect(second.status).toBe(201);
    expect(second.body.author.id).toBe(tl.id);

    const list = await get(cookie.rec, path);
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(2);
    expect(list.body.items.map((n: { body: string }) => n.body)).toEqual([
      'Will call back.',
      'Called, no answer.',
    ]);
  });

  it('an author sent in the body is refused, never trusted (400)', async () => {
    const { tl, candidate, cookie } = await team();
    const res = await post(cookie.rec, `/candidates/${candidate.id}/notes`, {
      body: 'x',
      authorId: tl.id,
    });
    expect(res.status).toBe(400);
  });

  it('rejects an empty or too long note (400)', async () => {
    const { candidate, cookie } = await team();
    const path = `/candidates/${candidate.id}/notes`;
    const empty = await post(cookie.rec, path, { body: '   ' });
    expect(empty.status).toBe(400);
    expect(empty.body.fields.body).toEqual(['Write the note.']);
    const long = await post(cookie.rec, path, {
      body: 'a'.repeat(CANDIDATE_NOTE_MAX + 1),
    });
    expect(long.status).toBe(400);
    const max = await post(cookie.rec, path, {
      body: 'a'.repeat(CANDIDATE_NOTE_MAX),
    });
    expect(max.status).toBe(201);
  });

  it("another recruiter's candidate is 404 for read and write; a TL outside the team too", async () => {
    const { candidate, cookie } = await team();
    const path = `/candidates/${candidate.id}/notes`;
    for (const who of ['otherRec', 'otherTl'] as const) {
      expect((await get(cookie[who], path)).status).toBe(404);
      expect((await post(cookie[who], path, { body: 'x' })).status).toBe(404);
    }
    expect(
      await prisma.candidateNote.count({
        where: { candidateId: candidate.id },
      }),
    ).toBe(0);
  });

  it('the recruiter’s team lead can read and add notes', async () => {
    const { candidate, cookie } = await team();
    const path = `/candidates/${candidate.id}/notes`;
    expect((await post(cookie.tl, path, { body: 'From the TL.' })).status).toBe(
      201,
    );
    expect((await get(cookie.tl, path)).body.total).toBe(1);
  });

  it('the Owner and the Manager of a candidate they can see read and add notes; Accounts gets 403', async () => {
    const { manager, candidate, cookie } = await team();
    const path = `/candidates/${candidate.id}/notes`;
    // The Manager sees a candidate through a submission on one of their clients, the Owner sees all.
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa Textiles',
        managerId: manager.id,
        createdById: manager.id,
      },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: 'Telecaller',
        createdById: manager.id,
      },
    });
    await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: requirement.id,
        ownerId: candidate.ownerId,
      },
    });
    for (const who of ['boss', 'manager'] as const) {
      expect(
        (await post(cookie[who], path, { body: `From ${who}.` })).status,
      ).toBe(201);
      expect((await get(cookie[who], path)).status).toBe(200);
    }
    expect((await get(cookie.rec, path)).body.total).toBe(2);
    expect((await get(cookie.accounts, path)).status).toBe(403);
    expect((await post(cookie.accounts, path, { body: 'x' })).status).toBe(403);
    await prisma.submission.deleteMany({
      where: { candidateId: candidate.id },
    });
    await prisma.requirement.delete({ where: { id: requirement.id } });
    await prisma.client.delete({ where: { id: client.id } });
  });

  it('a Manager with no link to the candidate gets 404', async () => {
    const { candidate, cookie } = await team();
    const stranger = await createDeepa('MANAGER');
    const strangerCookie = await sessionFor(stranger);
    const path = `/candidates/${candidate.id}/notes`;
    expect((await get(strangerCookie, path)).status).toBe(404);
    expect((await post(strangerCookie, path, { body: 'x' })).status).toBe(404);
    expect((await get(cookie.rec, path)).body.total).toBe(0);
  });

  describe('archiving', () => {
    it('the author archives their note: it leaves the list and the total, and the row keeps who and when', async () => {
      const { rec, candidate, cookie } = await team();
      const path = `/candidates/${candidate.id}/notes`;
      const keep = await post(cookie.rec, path, { body: 'Keep.' });
      const drop = await post(cookie.rec, path, { body: 'Drop.' });
      const res = await post(cookie.rec, `${path}/${drop.body.id}/archive`);
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(drop.body.id);
      const list = await get(cookie.rec, path);
      expect(list.body.total).toBe(1);
      expect(list.body.items.map((n: { id: string }) => n.id)).toEqual([
        keep.body.id,
      ]);
      const row = await prisma.candidateNote.findUniqueOrThrow({
        where: { id: drop.body.id },
      });
      expect(row.archivedById).toBe(rec.id);
      expect(row.archivedAt).not.toBeNull();
      expect(row.body).toBe('Drop.');
    });

    it('is refused for someone else’s note, the TL and the Owner included (403), and the note stays', async () => {
      const { candidate, cookie } = await team();
      const path = `/candidates/${candidate.id}/notes`;
      const note = await post(cookie.rec, path, { body: 'Mine.' });
      for (const who of ['tl', 'boss'] as const) {
        const res = await post(cookie[who], `${path}/${note.body.id}/archive`);
        expect(res.status).toBe(403);
      }
      expect((await get(cookie.rec, path)).body.total).toBe(1);
    });

    it('an archived or unknown note is 404, a note of another candidate too, a malformed id 400', async () => {
      const { rec, candidate, cookie } = await team();
      const path = `/candidates/${candidate.id}/notes`;
      const note = await post(cookie.rec, path, { body: 'Once.' });
      await post(cookie.rec, `${path}/${note.body.id}/archive`).expect(200);
      expect(
        (await post(cookie.rec, `${path}/${note.body.id}/archive`)).status,
      ).toBe(404);
      const missing = '00000000-0000-4000-8000-000000000000';
      expect(
        (await post(cookie.rec, `${path}/${missing}/archive`)).status,
      ).toBe(404);
      const other = await prisma.candidate.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa',
          phone: randomPhone(),
          ownerId: rec.id,
        },
      });
      const foreign = await post(cookie.rec, `/candidates/${other.id}/notes`, {
        body: 'Elsewhere.',
      });
      expect(
        (await post(cookie.rec, `${path}/${foreign.body.id}/archive`)).status,
      ).toBe(404);
      expect((await post(cookie.rec, `${path}/nope/archive`)).status).toBe(400);
    });

    it('is 404 outside the caller’s scope and for an archived candidate, and Accounts gets 403', async () => {
      const { candidate, cookie } = await team();
      const path = `/candidates/${candidate.id}/notes`;
      const note = await post(cookie.rec, path, { body: 'Mine.' });
      const url = `${path}/${note.body.id}/archive`;
      expect((await post(cookie.otherRec, url)).status).toBe(404);
      expect((await post(cookie.accounts, url)).status).toBe(403);
      await prisma.candidate.update({
        where: { id: candidate.id },
        data: { archivedAt: new Date() },
      });
      expect((await post(cookie.rec, url)).status).toBe(404);
      expect((await get(cookie.rec, path)).body.total).toBe(1);
    });
  });

  it('an unknown candidate id is 404 and a malformed one 400', async () => {
    const { cookie } = await team();
    const missing = '00000000-0000-4000-8000-000000000000';
    expect((await get(cookie.rec, `/candidates/${missing}/notes`)).status).toBe(
      404,
    );
    expect((await get(cookie.rec, '/candidates/nope/notes')).status).toBe(400);
  });

  it('an archived candidate keeps its notes readable but takes no new ones (404)', async () => {
    const { candidate, cookie } = await team();
    const path = `/candidates/${candidate.id}/notes`;
    await post(cookie.rec, path, { body: 'Before archive.' });
    await prisma.candidate.update({
      where: { id: candidate.id },
      data: { archivedAt: new Date() },
    });
    expect((await get(cookie.rec, path)).body.total).toBe(1);
    expect((await post(cookie.rec, path, { body: 'After.' })).status).toBe(404);
  });

  it('pages the list on the server', async () => {
    const { candidate, cookie } = await team();
    const path = `/candidates/${candidate.id}/notes`;
    for (const body of ['one', 'two', 'three']) {
      expect((await post(cookie.rec, path, { body })).status).toBe(201);
    }
    const page = await get(cookie.rec, `${path}?page=2&pageSize=2`);
    expect(page.body).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(page.body.items).toHaveLength(1);
  });
});
