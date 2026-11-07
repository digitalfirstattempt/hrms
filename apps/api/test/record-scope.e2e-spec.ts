import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-865 (F-132, D-591): the Owner sets how far a TL or Recruiter sees other people's candidates.
describe('Record-level access scope (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const patch = (cookie: string, path: string, body: object) =>
    http()
      .patch(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function setup() {
    const branch = `Pune ${randomInt(0, 1_000_000)}`;
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const otherTl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const mate = await createDeepa('RECRUITER', tl.id);
    const far = await createDeepa('RECRUITER', otherTl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const candidate = (ownerId: string) =>
      prisma.candidate.create({
        data: { name: 'Deepa', phone: randomPhone(), ownerId },
      });
    const mine = await candidate(rec.id);
    const mates = await candidate(mate.id);
    const fars = await candidate(far.id);
    return {
      branch,
      boss,
      manager,
      tl,
      rec,
      mate,
      far,
      accounts,
      mine,
      mates,
      fars,
      cookie: {
        boss: await sessionFor(boss),
        manager: await sessionFor(manager),
        tl: await sessionFor(tl),
        rec: await sessionFor(rec),
        accounts: await sessionFor(accounts),
      },
    };
  }

  const status = async (cookie: string, candidateId: string) =>
    (await get(cookie, `/candidates/${candidateId}`)).status;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.recordScopeChange.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.userChange.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('defaults: a Recruiter sees their own, a TL their team', async () => {
    const t = await setup();
    expect(await status(t.cookie.rec, t.mine.id)).toBe(200);
    expect(await status(t.cookie.rec, t.mates.id)).toBe(404);
    expect(await status(t.cookie.tl, t.mates.id)).toBe(200);
    expect(await status(t.cookie.tl, t.fars.id)).toBe(404);
  });

  it('TEAM lets a Recruiter see the people who share their Team Lead, no further', async () => {
    const t = await setup();
    const res = await patch(
      t.cookie.boss,
      `/employees/${t.rec.id}/record-access`,
      {
        recordScope: 'TEAM',
        branch: null,
      },
    );
    expect(res.status).toBe(200);
    expect(res.body.recordScope).toBe('TEAM');
    expect(await status(t.cookie.rec, t.mates.id)).toBe(200);
    expect(await status(t.cookie.rec, t.fars.id)).toBe(404);
  });

  it('BRANCH shows everyone in the same branch, across teams', async () => {
    const t = await setup();
    for (const id of [t.rec.id, t.far.id]) {
      const res = await patch(t.cookie.boss, `/employees/${id}/record-access`, {
        recordScope: id === t.rec.id ? 'BRANCH' : null,
        branch: t.branch,
      });
      expect(res.status).toBe(200);
    }
    expect(await status(t.cookie.rec, t.fars.id)).toBe(200);
    expect(await status(t.cookie.rec, t.mates.id)).toBe(404);
    const list = await get(t.cookie.rec, '/candidates?pageSize=100');
    const ids = (list.body.items as { id: string }[]).map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining([t.mine.id, t.fars.id]));
    expect(ids).not.toContain(t.mates.id);
  });

  it('AGENCY shows every candidate; going back to null restores the default', async () => {
    const t = await setup();
    await patch(t.cookie.boss, `/employees/${t.rec.id}/record-access`, {
      recordScope: 'AGENCY',
      branch: null,
    }).expect(200);
    for (const c of [t.mine, t.mates, t.fars]) {
      expect(await status(t.cookie.rec, c.id)).toBe(200);
    }
    await patch(t.cookie.boss, `/employees/${t.rec.id}/record-access`, {
      recordScope: null,
      branch: null,
    }).expect(200);
    expect(await status(t.cookie.rec, t.fars.id)).toBe(404);
  });

  it('OWN narrows a Team Lead below their team', async () => {
    const t = await setup();
    await prisma.candidate.update({
      where: { id: t.mates.id },
      data: { ownerId: t.mate.id },
    });
    await patch(t.cookie.boss, `/employees/${t.tl.id}/record-access`, {
      recordScope: 'OWN',
      branch: null,
    }).expect(200);
    expect(await status(t.cookie.tl, t.mates.id)).toBe(404);
  });

  it('writes a change row with the before and after', async () => {
    const t = await setup();
    await patch(t.cookie.boss, `/employees/${t.rec.id}/record-access`, {
      recordScope: 'BRANCH',
      branch: t.branch,
    }).expect(200);
    await patch(t.cookie.boss, `/employees/${t.rec.id}/record-access`, {
      recordScope: 'BRANCH',
      branch: t.branch,
    }).expect(200);
    const rows = await prisma.recordScopeChange.findMany({
      where: { userId: t.rec.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      fromScope: null,
      toScope: 'BRANCH',
      toBranch: t.branch,
      changedById: t.boss.id,
    });
  });

  it('is refused for everyone but the Owner, and for the wrong target or input', async () => {
    const t = await setup();
    const body = { recordScope: 'AGENCY', branch: null };
    const path = `/employees/${t.rec.id}/record-access`;
    for (const c of [
      t.cookie.manager,
      t.cookie.tl,
      t.cookie.rec,
      t.cookie.accounts,
    ]) {
      expect((await patch(c, path, body)).status).toBe(403);
    }
    // Only a TL or Recruiter has a record scope.
    expect(
      (
        await patch(
          t.cookie.boss,
          `/employees/${t.manager.id}/record-access`,
          body,
        )
      ).status,
    ).toBe(400);
    // BRANCH needs a branch.
    expect(
      (
        await patch(t.cookie.boss, path, {
          recordScope: 'BRANCH',
          branch: null,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await patch(t.cookie.boss, path, {
          recordScope: 'EVERYONE',
          branch: null,
        })
      ).status,
    ).toBe(400);
    expect((await patch(t.cookie.boss, path, { branch: null })).status).toBe(
      400,
    );
    expect(
      (
        await patch(
          t.cookie.boss,
          `/employees/00000000-0000-4000-8000-000000000000/record-access`,
          body,
        )
      ).status,
    ).toBe(404);
  });

  it("only the Owner reads a person's record scope; the branch is in everyone's directory", async () => {
    const t = await setup();
    await patch(t.cookie.boss, `/employees/${t.rec.id}/record-access`, {
      recordScope: 'BRANCH',
      branch: t.branch,
    }).expect(200);
    const asOwner = await get(t.cookie.boss, `/employees/${t.rec.id}`);
    expect(asOwner.body).toMatchObject({
      recordScope: 'BRANCH',
      branch: t.branch,
    });
    const asManager = await get(t.cookie.manager, `/employees/${t.rec.id}`);
    expect(asManager.body.branch).toBe(t.branch);
    expect(asManager.body).not.toHaveProperty('recordScope');
  });

  it('a role change clears the record scope', async () => {
    const t = await setup();
    await patch(t.cookie.boss, `/employees/${t.rec.id}/record-access`, {
      recordScope: 'AGENCY',
      branch: null,
    }).expect(200);
    await patch(t.cookie.boss, `/employees/${t.rec.id}`, {
      role: 'TL',
      reportsToId: t.manager.id,
    }).expect(200);
    const row = await prisma.user.findUniqueOrThrow({
      where: { id: t.rec.id },
    });
    expect(row.recordScope).toBeNull();
    expect(
      await prisma.recordScopeChange.count({ where: { userId: t.rec.id } }),
    ).toBe(2);
  });

  it('does not change a Manager or Accounts', async () => {
    const t = await setup();
    // A stored scope on a role that has none is ignored.
    await prisma.user.update({
      where: { id: t.manager.id },
      data: { recordScope: 'AGENCY' },
    });
    expect(await status(t.cookie.manager, t.mates.id)).toBe(404);
  });
});
