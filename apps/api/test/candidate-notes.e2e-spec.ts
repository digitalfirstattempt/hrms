import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { CANDIDATE_NOTE_MAX, ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-793 (F-030): notes on a candidate, for Team Leads and Recruiters in their data scope.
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
      data: { name: 'Deepa', phone: randomPhone(), ownerId: rec.id },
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

  it('Owner, Manager and Accounts get 403 on read and write', async () => {
    const { candidate, cookie } = await team();
    const path = `/candidates/${candidate.id}/notes`;
    for (const who of ['boss', 'manager', 'accounts'] as const) {
      expect((await get(cookie[who], path)).status).toBe(403);
      expect((await post(cookie[who], path, { body: 'x' })).status).toBe(403);
    }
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
