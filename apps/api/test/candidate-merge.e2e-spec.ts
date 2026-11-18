import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { hashPassword } from './../src/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-841 (F-108): merge a duplicate candidate into another. Owner and Managers, in their data scope; the
// duplicate's rows move, it is archived, nothing is deleted and one row records who, why and what moved.
describe('Candidate merge (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const vendorIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function team() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: boss.id,
      },
    });
    const jobs = [];
    for (const title of ['Telecaller', 'Sales executive', 'Cashier']) {
      jobs.push(
        await prisma.requirement.create({
          data: {
            clientId: client.id,
            title: `${title} ${randomUUID().slice(0, 8)}`,
            createdById: manager.id,
          },
        }),
      );
    }
    return {
      boss,
      manager,
      otherManager,
      tl,
      rec,
      accounts,
      jobs,
      cookie: {
        boss: await sessionFor(boss),
        manager: await sessionFor(manager),
        otherManager: await sessionFor(otherManager),
        tl: await sessionFor(tl),
        rec: await sessionFor(rec),
        accounts: await sessionFor(accounts),
      },
    };
  }

  const candidate = (ownerId: string, extra: object = {}) =>
    prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: randomPhone(),
        ownerId,
        ...extra,
      },
    });

  const submit = (
    candidateId: string,
    requirementId: string,
    ownerId: string,
  ) =>
    prisma.submission.create({
      data: {
        candidateId,
        requirementId,
        ownerId,
        stageChanges: {
          create: { toStage: 'INTERESTED', changedById: ownerId },
        },
      },
    });

  async function vendor(ownerId: string, createdById: string) {
    const row = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId,
        createdById,
      },
      select: { id: true },
    });
    vendorIds.push(row.id);
    return row.id;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.candidateMerge.deleteMany({
      where: { mergedById: { in: userIds } },
    });
    await prisma.candidateNote.deleteMany({
      where: { candidate: { ownerId: { in: userIds } } },
    });
    await prisma.candidateConsentEvent.deleteMany({ where: mine });
    await prisma.candidatePrivacyRequest.deleteMany({ where: mine });
    await prisma.candidateContact.deleteMany({ where: mine });
    await prisma.task.deleteMany({ where: mine });
    await prisma.vendorTicket.deleteMany({ where: mine });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.jobApplication.deleteMany({ where: mine });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { createdById: { in: userIds } } });
    // Lowest rung first: reportsToId restricts deletes.
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('moves everything linked to the duplicate, archives it, and logs the merge', async () => {
    const t = await team();
    const keep = await candidate(t.manager.id);
    const dupe = await candidate(t.manager.id, { name: 'Deepa Duplicate' });
    const kept = await submit(keep.id, t.jobs[0].id, t.rec.id);
    const moving = await submit(dupe.id, t.jobs[1].id, t.rec.id);
    // Both on job 0, the duplicate's is archived: it stays behind with the duplicate.
    const stays = await submit(dupe.id, t.jobs[0].id, t.rec.id);
    await prisma.submission.update({
      where: { id: stays.id },
      data: { archivedAt: new Date() },
    });
    await prisma.candidateNote.create({
      data: { candidateId: dupe.id, authorId: t.rec.id, body: 'Call after 5.' },
    });
    await prisma.candidateContact.create({
      data: {
        candidateId: dupe.id,
        contactedById: t.rec.id,
        channel: 'CALL',
        outcome: 'INTERESTED',
      },
    });
    await prisma.candidateConsentEvent.create({
      data: {
        candidateId: dupe.id,
        purpose: 'PROCESSING',
        status: 'GRANTED',
        source: 'VERBAL',
        recordedById: t.rec.id,
      },
    });
    await prisma.task.create({
      data: {
        kind: 'FOLLOW_UP',
        title: 'Follow up',
        dueDate: new Date('2026-12-01'),
        assigneeId: t.rec.id,
        createdById: t.rec.id,
        candidateId: dupe.id,
      },
    });
    // A public job form converted into the duplicate (T-1712, T-2096).
    const application = await prisma.jobApplication.create({
      data: {
        requirementId: t.jobs[1].id,
        name: 'Deepa Duplicate',
        phone: randomPhone(),
        candidateId: dupe.id,
        convertedAt: new Date(),
        convertedById: t.rec.id,
      },
    });

    const preview = await get(
      t.cookie.manager,
      `/candidates/${keep.id}/merge-preview?loserId=${dupe.id}`,
    );
    expect(preview.status).toBe(200);
    expect(preview.body.blockers).toEqual([]);
    expect(preview.body.counts).toMatchObject({
      submissions: 1,
      notes: 1,
      contacts: 1,
      consentEvents: 1,
      tasks: 1,
      jobApplications: 1,
    });

    const res = await post(t.cookie.manager, `/candidates/${keep.id}/merge`, {
      loserId: dupe.id,
      reason: '  Same person, two numbers.  ',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      reason: 'Same person, two numbers.',
      survivor: { id: keep.id },
      loser: { id: dupe.id },
      mergedBy: { id: t.manager.id },
      adoptedVendor: false,
    });
    expect(res.body.counts).toMatchObject({
      submissions: 1,
      notes: 1,
      contacts: 1,
      consentEvents: 1,
      tasks: 1,
      jobApplications: 1,
    });
    expect(
      await prisma.jobApplication.findUniqueOrThrow({
        where: { id: application.id },
      }),
    ).toMatchObject({ candidateId: keep.id });

    expect(
      await prisma.submission.findUniqueOrThrow({ where: { id: moving.id } }),
    ).toMatchObject({ candidateId: keep.id });
    expect(
      await prisma.submission.findUniqueOrThrow({ where: { id: stays.id } }),
    ).toMatchObject({ candidateId: dupe.id });
    expect(
      await prisma.submission.findUniqueOrThrow({ where: { id: kept.id } }),
    ).toMatchObject({ candidateId: keep.id });
    // The stage history moves with the submission.
    expect(
      await prisma.submissionStageChange.count({
        where: { submissionId: moving.id },
      }),
    ).toBe(1);
    for (const model of [
      prisma.candidateContact,
      prisma.candidateConsentEvent,
      prisma.task,
    ]) {
      expect(
        await (model as typeof prisma.task).count({
          where: { candidateId: dupe.id },
        }),
      ).toBe(0);
    }
    // The duplicate's note moved; the merge added one of its own to the survivor.
    const notes = await prisma.candidateNote.findMany({
      where: { candidateId: keep.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(notes.map((n) => n.body)).toEqual([
      'Call after 5.',
      expect.stringContaining('Merged CAND-'),
    ]);

    // Archived, never deleted; its phone stays taken.
    const loser = await prisma.candidate.findUniqueOrThrow({
      where: { id: dupe.id },
    });
    expect(loser.archivedAt).not.toBeNull();
    expect(loser.phone).toMatch(/^\d{10}$/);
    const merge = await prisma.candidateMerge.findUniqueOrThrow({
      where: { loserId: dupe.id },
    });
    expect(merge.moved).toMatchObject({ submissions: [moving.id] });

    const list = await get(t.cookie.manager, `/candidates/${dupe.id}/merges`);
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0]).toMatchObject({ id: res.body.id });
    const survivorList = await get(
      t.cookie.boss,
      `/candidates/${keep.id}/merges`,
    );
    expect(survivorList.body.total).toBe(1);

    // The Owner's Audit Center shows it.
    const audit = await get(
      t.cookie.boss,
      `/audit-events?actorId=${t.manager.id}&area=PIPELINE`,
    );
    expect(audit.status).toBe(200);
    expect(audit.body.items[0]).toMatchObject({
      action: 'Candidate records merged',
      detail: 'Same person, two numbers.',
    });

    // The same duplicate cannot be merged twice.
    const again = await post(t.cookie.manager, `/candidates/${keep.id}/merge`, {
      loserId: dupe.id,
      reason: 'Again',
    });
    expect(again.status).toBe(409);
  });

  it('the Owner merges, and the survivor takes the duplicate vendor when it has none', async () => {
    const t = await team();
    const keep = await candidate(t.rec.id);
    const vendorId = await vendor(t.manager.id, t.boss.id);
    const dupe = await candidate(t.rec.id, {
      vendorId,
      vendorConsentAt: new Date(),
      vendorRemark: 'Strong profile',
    });
    const ticket = await prisma.vendorTicket.create({
      data: {
        vendorId,
        kind: 'SUBMISSION',
        candidateId: dupe.id,
        subject: 'Status?',
        description: 'Where is this candidate?',
      },
    });
    const res = await post(t.cookie.boss, `/candidates/${keep.id}/merge`, {
      loserId: dupe.id,
      reason: 'Vendor sent the same person.',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ adoptedVendor: true });
    expect(res.body.counts.vendorTickets).toBe(1);
    expect(
      await prisma.vendorTicket.findUniqueOrThrow({ where: { id: ticket.id } }),
    ).toMatchObject({ candidateId: keep.id });
    expect(
      await prisma.candidate.findUniqueOrThrow({ where: { id: keep.id } }),
    ).toMatchObject({ vendorId, vendorRemark: 'Strong profile' });
  });

  it('the survivor keeps the seat that submitted the duplicate, so the seat still sees its candidate (T-886)', async () => {
    const t = await team();
    const keep = await candidate(t.rec.id);
    const vendorId = await vendor(t.manager.id, t.boss.id);
    const main = await prisma.vendorUser.create({
      data: {
        vendorId,
        email: `main+${randomUUID()}@agency.test`,
        isMain: true,
        passwordHash: await hashPassword('vendor-pass-1234'),
        createdById: t.boss.id,
      },
      select: { id: true },
    });
    const seat = await prisma.vendorUser.create({
      data: {
        vendorId,
        email: `seat+${randomUUID()}@agency.test`,
        name: 'Deepa Seat',
        passwordHash: await hashPassword('vendor-pass-1234'),
        createdByVendorUserId: main.id,
      },
      select: { id: true },
    });
    const dupe = await candidate(t.rec.id, {
      vendorId,
      vendorConsentAt: new Date(),
      submittedByVendorUserId: seat.id,
    });
    const res = await post(t.cookie.boss, `/candidates/${keep.id}/merge`, {
      loserId: dupe.id,
      reason: 'Seat sent the same person.',
    });
    expect(res.status).toBe(201);
    expect(
      await prisma.candidate.findUniqueOrThrow({ where: { id: keep.id } }),
    ).toMatchObject({ vendorId, submittedByVendorUserId: seat.id });
  });

  it('the survivor takes the duplicate vendor, so the vendor portal lists the moved submissions and not the archived duplicate', async () => {
    const t = await team();
    const keep = await candidate(t.rec.id);
    const email = `vendor+${randomUUID()}@agency.test`;
    const row = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: t.manager.id,
        createdById: t.boss.id,
        logins: {
          create: {
            email,
            isMain: true,
            passwordHash: await hashPassword('vendor-pass-1234'),
            createdById: t.boss.id,
          },
        },
      },
      select: { id: true },
    });
    vendorIds.push(row.id);
    const dupe = await candidate(t.rec.id, {
      vendorId: row.id,
      vendorConsentAt: new Date(),
    });
    await submit(dupe.id, t.jobs[0].id, t.rec.id);
    const login = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: 'vendor-pass-1234' });
    expect(login.status).toBe(200);
    const cookie = (login.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0];
    const portal = () =>
      get(cookie, '/vendor-portal/submissions').then((r) => r.body.items);
    expect(await portal()).toHaveLength(1);

    const res = await post(t.cookie.boss, `/candidates/${keep.id}/merge`, {
      loserId: dupe.id,
      reason: 'Vendor sent the same person.',
    });
    expect(res.status).toBe(201);
    expect(res.body.adoptedVendor).toBe(true);
    // The submission now belongs to the survivor, which carries the vendor; the archived duplicate is not listed.
    const after = await portal();
    expect(after).toHaveLength(1);
    expect(
      await prisma.submission.count({ where: { candidateId: keep.id } }),
    ).toBe(1);
    expect(
      await prisma.candidate.findUniqueOrThrow({ where: { id: dupe.id } }),
    ).toMatchObject({ vendorId: row.id });
  });

  it('a Manager neither adopts nor counts a custom field hidden from the Manager role (T-990)', async () => {
    const t = await team();
    const field = await prisma.candidateField.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        label: `Deepa hidden ${randomUUID().slice(0, 8)}`,
        type: 'TEXT',
        hiddenFromRoles: ['MANAGER'],
      },
    });
    try {
      const keep = await candidate(t.manager.id);
      const dupe = await candidate(t.manager.id, {
        customFields: { [field.id]: 'secret' },
      });
      const preview = await get(
        t.cookie.manager,
        `/candidates/${keep.id}/merge-preview?loserId=${dupe.id}`,
      ).expect(200);
      expect(preview.body.adoptsCustomFields).toBe(0);
      const ownerPreview = await get(
        t.cookie.boss,
        `/candidates/${keep.id}/merge-preview?loserId=${dupe.id}`,
      ).expect(200);
      expect(ownerPreview.body.adoptsCustomFields).toBe(1);
      await post(t.cookie.manager, `/candidates/${keep.id}/merge`, {
        loserId: dupe.id,
        reason: 'Same person, two entries',
      }).expect(201);
      const merged = await prisma.candidate.findUniqueOrThrow({
        where: { id: keep.id },
        select: { customFields: true },
      });
      expect(merged.customFields).not.toHaveProperty(field.id);
    } finally {
      await prisma.candidateField.delete({ where: { id: field.id } });
    }
  });

  it('refuses other roles with 403 and a Manager outside their scope with 404', async () => {
    const t = await team();
    const a = await candidate(t.rec.id);
    const b = await candidate(t.rec.id);
    const body = { loserId: b.id, reason: 'Duplicate' };
    for (const who of ['tl', 'rec', 'accounts'] as const) {
      expect(
        (await post(t.cookie[who], `/candidates/${a.id}/merge`, body)).status,
      ).toBe(403);
      expect(
        (
          await get(
            t.cookie[who],
            `/candidates/${a.id}/merge-preview?loserId=${b.id}`,
          )
        ).status,
      ).toBe(403);
      expect(
        (await get(t.cookie[who], `/candidates/${a.id}/merges`)).status,
      ).toBe(403);
    }
    // otherManager has no link to these candidates, nor a submission on them.
    expect(
      (await post(t.cookie.otherManager, `/candidates/${a.id}/merge`, body))
        .status,
    ).toBe(404);
    expect(
      (
        await get(
          t.cookie.otherManager,
          `/candidates/${a.id}/merge-preview?loserId=${b.id}`,
        )
      ).status,
    ).toBe(404);
    expect(
      (await get(t.cookie.otherManager, `/candidates/${a.id}/merges`)).status,
    ).toBe(404);
    // One of the two out of scope is enough.
    const mine = await candidate(t.otherManager.id);
    expect(
      (await post(t.cookie.otherManager, `/candidates/${mine.id}/merge`, body))
        .status,
    ).toBe(404);
    expect(
      await prisma.candidate.count({ where: { id: b.id, archivedAt: null } }),
    ).toBe(1);
  });

  it('validates the body', async () => {
    const t = await team();
    const a = await candidate(t.manager.id);
    const path = `/candidates/${a.id}/merge`;
    const noReason = await post(t.cookie.manager, path, {
      loserId: randomUUID(),
    });
    expect(noReason.status).toBe(400);
    expect(noReason.body.fields.reason).toBeDefined();
    const badId = await post(t.cookie.manager, path, {
      loserId: 'x',
      reason: 'r',
    });
    expect(badId.status).toBe(400);
    expect(badId.body.fields.loserId).toBeDefined();
    const long = await post(t.cookie.manager, path, {
      loserId: randomUUID(),
      reason: 'x'.repeat(501),
    });
    expect(long.status).toBe(400);
    const same = await post(t.cookie.manager, path, {
      loserId: a.id,
      reason: 'r',
    });
    expect(same.status).toBe(400);
    const missing = await post(t.cookie.manager, path, {
      loserId: randomUUID(),
      reason: 'r',
    });
    expect(missing.status).toBe(404);
    const extra = await post(t.cookie.manager, path, {
      loserId: randomUUID(),
      reason: 'r',
      survivorId: a.id,
    });
    expect(extra.status).toBe(400);
  });

  it('refuses a merge that would break a rule, and changes nothing', async () => {
    const t = await team();
    const keep = await candidate(t.manager.id);
    const body = (loserId: string) => ({ loserId, reason: 'Duplicate' });
    const path = `/candidates/${keep.id}/merge`;
    const untouched = async (id: string) =>
      expect(
        await prisma.candidate.count({ where: { id, archivedAt: null } }),
      ).toBe(1);

    // Live submissions for the same job.
    const clash = await candidate(t.manager.id);
    await submit(keep.id, t.jobs[0].id, t.rec.id);
    await submit(clash.id, t.jobs[0].id, t.rec.id);
    await submit(clash.id, t.jobs[1].id, t.rec.id);
    const r1 = await post(t.cookie.manager, path, body(clash.id));
    expect(r1.status).toBe(409);
    expect(r1.body.message).toMatch(/same job|already on/);
    await untouched(clash.id);
    expect(
      await prisma.submission.count({ where: { candidateId: clash.id } }),
    ).toBe(2);
    const preview = await get(
      t.cookie.manager,
      `/candidates/${keep.id}/merge-preview?loserId=${clash.id}`,
    );
    expect(preview.body.blockers).toHaveLength(1);

    // Different vendors.
    const keepV = await candidate(t.manager.id, {
      vendorId: await vendor(t.manager.id, t.boss.id),
      vendorConsentAt: new Date(),
    });
    const dupeV = await candidate(t.manager.id, {
      vendorId: await vendor(t.manager.id, t.boss.id),
      vendorConsentAt: new Date(),
    });
    const r2 = await post(
      t.cookie.manager,
      `/candidates/${keepV.id}/merge`,
      body(dupeV.id),
    );
    expect(r2.status).toBe(409);
    expect(r2.body.message).toMatch(/different vendors/);
    await untouched(dupeV.id);

    // An open privacy request.
    const priv = await candidate(t.manager.id);
    await prisma.candidatePrivacyRequest.create({
      data: {
        candidateId: priv.id,
        kind: 'ACCESS',
        requestedById: t.manager.id,
        dueAt: new Date(Date.now() + 86_400_000),
      },
    });
    const r3 = await post(t.cookie.manager, path, body(priv.id));
    expect(r3.status).toBe(409);
    expect(r3.body.message).toMatch(/privacy request/);

    // An archived record, and an erased one.
    const archived = await candidate(t.manager.id, { archivedAt: new Date() });
    expect((await post(t.cookie.manager, path, body(archived.id))).status).toBe(
      409,
    );
    const erased = await candidate(t.manager.id, {
      archivedAt: new Date(),
      erasedAt: new Date(),
    });
    const r4 = await post(t.cookie.manager, path, body(erased.id));
    expect(r4.status).toBe(409);
    expect(
      await prisma.candidateMerge.count({ where: { survivorId: keep.id } }),
    ).toBe(0);
  });

  it('two merges of the same duplicate at once: one wins', async () => {
    const t = await team();
    const a = await candidate(t.manager.id);
    const b = await candidate(t.manager.id);
    const dupe = await candidate(t.manager.id);
    const [x, y] = await Promise.all([
      post(t.cookie.manager, `/candidates/${a.id}/merge`, {
        loserId: dupe.id,
        reason: 'One',
      }),
      post(t.cookie.manager, `/candidates/${b.id}/merge`, {
        loserId: dupe.id,
        reason: 'Two',
      }),
    ]);
    expect([x.status, y.status].sort()).toEqual([201, 409]);
    expect(
      await prisma.candidateMerge.count({ where: { loserId: dupe.id } }),
    ).toBe(1);
  });
});
