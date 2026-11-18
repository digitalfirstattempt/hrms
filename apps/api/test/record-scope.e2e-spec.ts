import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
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
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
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
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa',
          phone: randomPhone(),
          ownerId,
        },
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

  // T-1915 (add-on NEW-049): the scope reaches the pipeline too (`submissionScope`), not only the candidate list.
  it('the record scope also opens and closes other people\'s submissions', async () => {
    const t = await setup();
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Mills ${randomInt(0, 1_000_000)}`,
        managerId: t.manager.id,
        createdById: t.boss.id,
      },
      select: { id: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: 'Telecaller',
        createdById: t.manager.id,
        status: 'OPEN',
      },
      select: { id: true },
    });
    const submission = (candidateId: string, ownerId: string) =>
      prisma.submission.create({
        data: { candidateId, requirementId: requirement.id, ownerId },
        select: { id: true },
      });
    const mine = await submission(t.mine.id, t.rec.id);
    const fars = await submission(t.fars.id, t.far.id);
    /** The ids the Recruiter's pipeline list gives for the far recruiter's candidate. */
    const listed = async () => {
      const res = await get(
        t.cookie.rec,
        `/submissions?candidateId=${t.fars.id}&pageSize=100`,
      ).expect(200);
      return (res.body.items as { id: string }[]).map((s) => s.id);
    };
    try {
      // Default (own): another team's submission is out of reach.
      await get(t.cookie.rec, `/submissions/${fars.id}`).expect(404);
      expect(await listed()).toEqual([]);
      await get(t.cookie.rec, `/submissions/${mine.id}`).expect(200);

      // BRANCH: the far recruiter shares the branch, so their submission opens.
      for (const id of [t.rec.id, t.far.id]) {
        await patch(t.cookie.boss, `/employees/${id}/record-access`, {
          recordScope: id === t.rec.id ? 'BRANCH' : null,
          branch: t.branch,
        }).expect(200);
      }
      await get(t.cookie.rec, `/submissions/${fars.id}`).expect(200);
      expect(await listed()).toEqual([fars.id]);

      // Back to the default: closed again.
      await patch(t.cookie.boss, `/employees/${t.rec.id}/record-access`, {
        recordScope: null,
        branch: null,
      }).expect(200);
      await get(t.cookie.rec, `/submissions/${fars.id}`).expect(404);
      expect(await listed()).toEqual([]);
    } finally {
      await prisma.submission.deleteMany({
        where: { requirementId: requirement.id },
      });
      await prisma.requirement.delete({ where: { id: requirement.id } });
      await prisma.client.delete({ where: { id: client.id } });
    }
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

  it('matches a branch ignoring case and spacing, and stores one spelling', async () => {
    const t = await setup();
    const path = (id: string) => `/employees/${id}/record-access`;
    await patch(t.cookie.boss, path(t.rec.id), {
      recordScope: 'BRANCH',
      branch: `  ${t.branch}  `,
    }).expect(200);
    const odd = ` ${t.branch.toUpperCase().replace(' ', '    ')} `;
    const res = await patch(t.cookie.boss, path(t.far.id), {
      recordScope: null,
      branch: odd,
    });
    expect(res.status).toBe(200);
    // Trimmed and collapsed, and the first spelling wins.
    expect(res.body.branch).toBe(t.branch);
    expect(await status(t.cookie.rec, t.fars.id)).toBe(200);
    expect(await status(t.cookie.rec, t.mates.id)).toBe(404);
    // A raw case variant stored by hand still matches (the filter is case-insensitive).
    await prisma.user.update({
      where: { id: t.far.id },
      data: { branch: t.branch.toLowerCase() },
    });
    expect(await status(t.cookie.rec, t.fars.id)).toBe(200);
    // LIKE wildcards in a branch are plain characters.
    await patch(t.cookie.boss, path(t.rec.id), {
      recordScope: 'BRANCH',
      branch: 'P_%',
    }).expect(200);
    expect(await status(t.cookie.rec, t.fars.id)).toBe(404);
  });

  it('refuses a branch for a role with no record scope, and clears it on a role change', async () => {
    const t = await setup();
    for (const body of [
      { recordScope: null, branch: 'Pune' },
      { recordScope: 'AGENCY', branch: null },
    ]) {
      expect(
        (
          await patch(
            t.cookie.boss,
            `/employees/${t.manager.id}/record-access`,
            body,
          )
        ).status,
      ).toBe(400);
    }
    expect(
      (
        await patch(
          t.cookie.boss,
          `/employees/${t.accounts.id}/record-access`,
          { recordScope: null, branch: t.branch },
        )
      ).status,
    ).toBe(400);
    // Clearing nothing on a Manager is fine.
    await patch(t.cookie.boss, `/employees/${t.manager.id}/record-access`, {
      recordScope: null,
      branch: null,
    }).expect(200);

    await patch(t.cookie.boss, `/employees/${t.rec.id}/record-access`, {
      recordScope: 'BRANCH',
      branch: t.branch,
    }).expect(200);
    await patch(t.cookie.boss, `/employees/${t.rec.id}`, {
      role: 'ACCOUNTS',
      reportsToId: t.manager.id,
    }).expect(200);
    const row = await prisma.user.findUniqueOrThrow({
      where: { id: t.rec.id },
    });
    expect(row.recordScope).toBeNull();
    expect(row.branch).toBeNull();
    const last = await prisma.recordScopeChange.findFirstOrThrow({
      where: { userId: t.rec.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(last).toMatchObject({
      fromScope: 'BRANCH',
      toScope: null,
      fromBranch: t.branch,
      toBranch: null,
    });
  });

  it('a branch on a role that has no record scope is refused by the database too', async () => {
    const t = await setup();
    await expect(
      prisma.user.update({
        where: { id: t.manager.id },
        data: { branch: 'Pune' },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.user.update({
        where: { id: t.rec.id },
        data: { branch: ' Pune  East ' },
      }),
    ).rejects.toThrow();
  });

  it("TEAM for a Recruiter is the people who share their Team Lead: the Team Lead's own records are not in it", async () => {
    const t = await setup();
    const tls = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: randomPhone(),
        ownerId: t.tl.id,
      },
    });
    await patch(t.cookie.boss, `/employees/${t.rec.id}/record-access`, {
      recordScope: 'TEAM',
      branch: null,
    }).expect(200);
    expect(await status(t.cookie.rec, t.mates.id)).toBe(200);
    expect(await status(t.cookie.rec, tls.id)).toBe(404);
    // The Team Lead still sees their own.
    expect(await status(t.cookie.tl, tls.id)).toBe(200);
  });

  it('a wider record scope reads more but does not write more', async () => {
    const t = await setup();
    await patch(t.cookie.boss, `/employees/${t.rec.id}/record-access`, {
      recordScope: 'AGENCY',
      branch: null,
    }).expect(200);
    // Read: every candidate.
    expect(await status(t.cookie.rec, t.fars.id)).toBe(200);
    // Write: only the default reach (own), through every candidate write path.
    expect(
      (
        await patch(t.cookie.rec, `/candidates/${t.fars.id}`, {
          name: 'Deepa Two',
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await post(t.cookie.rec, `/candidates/${t.fars.id}/notes`, {
          body: 'Hello',
        })
      ).status,
    ).toBe(404);
    expect(
      (await post(t.cookie.rec, `/candidates/${t.fars.id}/archive`)).status,
    ).toBe(404);
    expect(
      (
        await post(t.cookie.rec, `/submissions`, {
          candidateId: t.fars.id,
          requirementId: '00000000-0000-4000-8000-000000000000',
        })
      ).status,
    ).toBe(400);
    const untouched = await prisma.candidate.findUniqueOrThrow({
      where: { id: t.fars.id },
    });
    expect(untouched.name).toBe('Deepa');
    expect(untouched.archivedAt).toBeNull();
    // Their own candidate is editable as before.
    expect(
      (
        await patch(t.cookie.rec, `/candidates/${t.mine.id}`, {
          name: 'Deepa Two',
        })
      ).status,
    ).toBe(200);
    // A Team Lead at AGENCY keeps team-only writes.
    await patch(t.cookie.boss, `/employees/${t.tl.id}/record-access`, {
      recordScope: 'AGENCY',
      branch: null,
    }).expect(200);
    expect(await status(t.cookie.tl, t.fars.id)).toBe(200);
    expect(
      (
        await patch(t.cookie.tl, `/candidates/${t.fars.id}`, {
          name: 'Deepa Two',
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await patch(t.cookie.tl, `/candidates/${t.mates.id}`, {
          name: 'Deepa Two',
        })
      ).status,
    ).toBe(200);
  });
});
