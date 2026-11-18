import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { hashPassword } from './../src/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  logInterested,
  sessionFor,
  userIds,
} from './helpers.js';

function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-996 (F-108, D-411): the Owner undoes a candidate merge. The duplicate's moved rows go back, it is restored, the
// survivor gives back what it adopted; refused (409) when either record or a moved row changed after the merge.
describe('Candidate merge undo (e2e)', () => {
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
      rec,
      jobs,
      cookie: {
        boss: await sessionFor(boss),
        manager: await sessionFor(manager),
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

  const snapshot = (id: string) =>
    prisma.candidate.findUniqueOrThrow({
      where: { id },
      select: {
        code: true,
        name: true,
        phone: true,
        notes: true,
        archivedAt: true,
        erasedAt: true,
        vendorId: true,
        vendorConsentAt: true,
        vendorRemark: true,
        submittedByVendorUserId: true,
        customFields: true,
      },
    });

  /** A survivor and a duplicate with something of every kind to move, merged by the Manager. */
  async function mergedPair() {
    const t = await team();
    const vendorRow = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: t.manager.id,
        createdById: t.boss.id,
      },
      select: { id: true },
    });
    vendorIds.push(vendorRow.id);
    const main = await prisma.vendorUser.create({
      data: {
        vendorId: vendorRow.id,
        email: `main+${randomUUID()}@agency.test`,
        isMain: true,
        passwordHash: await hashPassword('vendor-pass-1234'),
        createdById: t.boss.id,
      },
      select: { id: true },
    });
    const keep = await candidate(t.rec.id, {
      notes: 'Keeper profile text',
      customFields: { own: 'kept', shared: 'survivor value' },
    });
    const dupe = await candidate(t.rec.id, {
      name: 'Deepa Duplicate',
      vendorId: vendorRow.id,
      vendorConsentAt: new Date('2026-10-01T05:00:00.000Z'),
      vendorRemark: 'Strong profile',
      submittedByVendorUserId: main.id,
      customFields: { shared: 'duplicate value', extra: 'only on duplicate' },
    });
    const keptSubmission = await submit(keep.id, t.jobs[0].id, t.rec.id);
    const movingSubmission = await submit(dupe.id, t.jobs[1].id, t.rec.id);
    const note = await prisma.candidateNote.create({
      data: { candidateId: dupe.id, authorId: t.rec.id, body: 'Call after 5.' },
    });
    const contact = await prisma.candidateContact.create({
      data: {
        candidateId: dupe.id,
        contactedById: t.rec.id,
        channel: 'CALL',
        outcome: 'INTERESTED',
      },
    });
    const consent = await prisma.candidateConsentEvent.create({
      data: {
        candidateId: dupe.id,
        purpose: 'PROCESSING',
        status: 'GRANTED',
        source: 'VERBAL',
        recordedById: t.rec.id,
      },
    });
    const task = await prisma.task.create({
      data: {
        kind: 'FOLLOW_UP',
        title: 'Follow up',
        dueDate: new Date('2026-12-01'),
        assigneeId: t.rec.id,
        createdById: t.rec.id,
        candidateId: dupe.id,
      },
    });
    const ticket = await prisma.vendorTicket.create({
      data: {
        vendorId: vendorRow.id,
        kind: 'SUBMISSION',
        candidateId: dupe.id,
        subject: 'Status?',
        description: 'Where is this candidate?',
      },
    });
    // A public job form converted into the duplicate (T-1712); the merge moves it too (T-2096).
    const application = await prisma.jobApplication.create({
      data: {
        requirementId: t.jobs[2].id,
        name: 'Deepa Duplicate',
        phone: randomPhone(),
        candidateId: dupe.id,
        convertedAt: new Date(),
        convertedById: t.rec.id,
      },
    });
    const before = {
      keep: await snapshot(keep.id),
      dupe: await snapshot(dupe.id),
    };
    const merged = await post(
      t.cookie.manager,
      `/candidates/${keep.id}/merge`,
      {
        loserId: dupe.id,
        reason: 'Same person, two numbers.',
      },
    );
    expect(merged.status).toBe(201);
    return {
      t,
      keep,
      dupe,
      before,
      mergeId: merged.body.id as string,
      rows: {
        submission: movingSubmission,
        keptSubmission,
        note,
        contact,
        consent,
        task,
        ticket,
        application,
      },
    };
  }

  const undo = (
    cookie: string,
    candidateId: string,
    mergeId: string,
    reason = 'Wrong pair.',
  ) =>
    post(cookie, `/candidates/${candidateId}/merges/${mergeId}/undo`, {
      reason,
    });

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

  it('restores both records exactly as before for an untouched merge', async () => {
    const { t, keep, dupe, before, mergeId, rows } = await mergedPair();
    const merged = await prisma.candidate.findUniqueOrThrow({
      where: { id: keep.id },
      select: { vendorId: true, customFields: true },
    });
    expect(merged.vendorId).not.toBeNull();
    expect(merged.customFields).toMatchObject({ extra: 'only on duplicate' });
    const appOwner = async () =>
      (
        await prisma.jobApplication.findUniqueOrThrow({
          where: { id: rows.application.id },
        })
      ).candidateId;
    expect(await appOwner()).toBe(keep.id);

    // A note added to the survivor after the merge are the survivor's own: they stay.
    const later = await prisma.candidateNote.create({
      data: {
        candidateId: keep.id,
        authorId: t.rec.id,
        body: 'Added after the merge.',
      },
    });

    const res = await undo(
      t.cookie.boss,
      keep.id,
      mergeId,
      'Two different people.',
    );
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      id: mergeId,
      undoneReason: 'Two different people.',
      undoneBy: { id: t.boss.id },
    });
    expect(typeof res.body.undoneAt).toBe('string');

    expect(await snapshot(keep.id)).toEqual(before.keep);
    expect(await snapshot(dupe.id)).toEqual(before.dupe);
    const owner = async (
      kind:
        | 'submission'
        | 'candidateNote'
        | 'candidateContact'
        | 'candidateConsentEvent'
        | 'task'
        | 'vendorTicket',
      id: string,
    ) => {
      const model = prisma[kind] as unknown as {
        findUniqueOrThrow: (a: object) => Promise<{ candidateId: string }>;
      };
      return (await model.findUniqueOrThrow({ where: { id } })).candidateId;
    };
    expect(await owner('submission', rows.submission.id)).toBe(dupe.id);
    expect(await owner('candidateNote', rows.note.id)).toBe(dupe.id);
    expect(await owner('candidateContact', rows.contact.id)).toBe(dupe.id);
    expect(await owner('candidateConsentEvent', rows.consent.id)).toBe(dupe.id);
    expect(await owner('task', rows.task.id)).toBe(dupe.id);
    expect(await owner('vendorTicket', rows.ticket.id)).toBe(dupe.id);
    expect(await appOwner()).toBe(dupe.id);
    // The survivor's own rows, and what it gained after the merge, stay with it.
    expect(await owner('submission', rows.keptSubmission.id)).toBe(keep.id);
    expect(await owner('candidateNote', later.id)).toBe(keep.id);

    // The history keeps both events, and the survivor's notes say what happened.
    const merges = await get(t.cookie.boss, `/candidates/${dupe.id}/merges`);
    expect(merges.body.items).toHaveLength(1);
    expect(merges.body.items[0]).toMatchObject({
      id: mergeId,
      undoneReason: 'Two different people.',
    });
    const notes = await prisma.candidateNote.findMany({
      where: {
        candidateId: keep.id,
        body: { startsWith: 'Undid the merge of' },
      },
    });
    expect(notes).toHaveLength(1);
    const audit = await get(
      t.cookie.boss,
      `/audit-events?area=PIPELINE&q=${encodeURIComponent('Candidate merge undone')}`,
    );
    expect(audit.status).toBe(200);
    expect(
      audit.body.items.some(
        (e: { id: string }) => e.id === `candidate-merge-undo:${mergeId}`,
      ),
    ).toBe(true);

    // The duplicate is free to be merged again, now that the first merge stands undone.
    const again = await post(t.cookie.boss, `/candidates/${keep.id}/merge`, {
      loserId: dupe.id,
      reason: 'It was the same person after all.',
    });
    expect(again.status).toBe(201);
    expect(again.body.id).not.toBe(mergeId);
  });

  it('is for the Owner only, and the merge must involve the candidate in the URL', async () => {
    const { t, keep, dupe, mergeId } = await mergedPair();
    for (const role of ['manager', 'tl', 'rec', 'accounts'] as const) {
      const res = await undo(t.cookie[role], keep.id, mergeId);
      expect(res.status).toBe(403);
    }
    const stranger = await candidate(t.rec.id);
    expect((await undo(t.cookie.boss, stranger.id, mergeId)).status).toBe(404);
    expect((await undo(t.cookie.boss, keep.id, randomUUID())).status).toBe(404);
    expect((await undo(t.cookie.boss, keep.id, 'not-a-uuid')).status).toBe(400);
    const noReason = await post(
      t.cookie.boss,
      `/candidates/${keep.id}/merges/${mergeId}/undo`,
      {},
    );
    expect(noReason.status).toBe(400);
    expect(
      (await prisma.candidate.findUniqueOrThrow({ where: { id: dupe.id } }))
        .archivedAt,
    ).not.toBeNull();

    // Either record of the merge may be named; the duplicate's side works too.
    expect((await undo(t.cookie.boss, dupe.id, mergeId)).status).toBe(201);
  });

  it('refuses a second undo of the same merge', async () => {
    const { t, keep, mergeId } = await mergedPair();
    expect((await undo(t.cookie.boss, keep.id, mergeId)).status).toBe(201);
    const second = await undo(t.cookie.boss, keep.id, mergeId);
    expect(second.status).toBe(409);
    expect(second.body.message).toBe('This merge was already undone.');
  });

  it('two undos at once: one wins', async () => {
    const { t, keep, mergeId } = await mergedPair();
    const [x, y] = await Promise.all([
      undo(t.cookie.boss, keep.id, mergeId),
      undo(t.cookie.boss, keep.id, mergeId),
    ]);
    expect([x.status, y.status].sort()).toEqual([201, 409]);
  });

  describe('refuses with 409 and changes nothing when something changed after the merge', () => {
    async function expectRefused(
      pair: Awaited<ReturnType<typeof mergedPair>>,
      message: RegExp,
    ) {
      const { t, keep, dupe, mergeId } = pair;
      const afterKeep = await snapshot(keep.id);
      const afterDupe = await snapshot(dupe.id);
      const res = await undo(t.cookie.boss, keep.id, mergeId);
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(message);
      expect(await snapshot(keep.id)).toEqual(afterKeep);
      expect(await snapshot(dupe.id)).toEqual(afterDupe);
      expect(
        await prisma.submission.count({
          where: { candidateId: keep.id },
        }),
      ).toBeGreaterThanOrEqual(2);
      const row = await prisma.candidateMerge.findUniqueOrThrow({
        where: { id: mergeId },
      });
      expect(row.undoneAt).toBeNull();
    }

    it('a moved submission moved stage', async () => {
      const pair = await mergedPair();
      await prisma.submission.update({
        where: { id: pair.rows.submission.id },
        data: { stage: 'SCREENING' },
      });
      await expectRefused(
        pair,
        /Submissions moved by the merge changed afterwards/,
      );
    });

    it('a moved note was archived', async () => {
      const pair = await mergedPair();
      await prisma.candidateNote.update({
        where: { id: pair.rows.note.id },
        data: { archivedAt: new Date(), archivedById: pair.t.rec.id },
      });
      await expectRefused(pair, /Notes moved by the merge changed afterwards/);
    });

    it('a moved task was edited', async () => {
      const pair = await mergedPair();
      await prisma.task.update({
        where: { id: pair.rows.task.id },
        data: { title: 'Follow up again' },
      });
      await expectRefused(
        pair,
        /Follow-ups moved by the merge changed afterwards/,
      );
    });

    it('a moved contact is gone', async () => {
      const pair = await mergedPair();
      await prisma.candidateContact.delete({
        where: { id: pair.rows.contact.id },
      });
      await expectRefused(
        pair,
        /Re-engagement contacts moved by the merge changed afterwards/,
      );
    });

    it('a moved row was handed to a third record', async () => {
      const pair = await mergedPair();
      const third = await candidate(pair.t.rec.id);
      await prisma.vendorTicket.update({
        where: { id: pair.rows.ticket.id },
        data: { candidateId: third.id },
      });
      await expectRefused(
        pair,
        /Vendor tickets moved by the merge changed afterwards/,
      );
    });

    it('a moved job application was handed to a third record (T-2096)', async () => {
      const pair = await mergedPair();
      const third = await candidate(pair.t.rec.id);
      await prisma.jobApplication.update({
        where: { id: pair.rows.application.id },
        data: { candidateId: third.id },
      });
      await expectRefused(
        pair,
        /Job applications moved by the merge changed afterwards/,
      );
    });

    it('the survivor was edited', async () => {
      const pair = await mergedPair();
      await prisma.candidate.update({
        where: { id: pair.keep.id },
        data: { notes: 'Edited after the merge.' },
      });
      await expectRefused(pair, /was changed after the merge/);
    });

    it('the duplicate was edited', async () => {
      const pair = await mergedPair();
      await prisma.candidate.update({
        where: { id: pair.dupe.id },
        data: { name: 'Deepa Renamed' },
      });
      await expectRefused(pair, /was changed after the merge/);
    });

    it('the duplicate was restored by hand', async () => {
      const pair = await mergedPair();
      await prisma.candidate.update({
        where: { id: pair.dupe.id },
        data: { archivedAt: null },
      });
      await expectRefused(
        pair,
        /was changed after the merge|no longer archived/,
      );
    });
  });

  it('refuses a merge made before undo existed', async () => {
    const { t, keep, dupe, mergeId } = await mergedPair();
    await prisma.$executeRaw`UPDATE "candidate_merges" SET "moved" = "moved" - 'undo' WHERE "id" = ${mergeId}`;
    const res = await undo(t.cookie.boss, keep.id, mergeId);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(
      'This merge was made before undo existed, so it cannot be undone here.',
    );
    expect(
      (await prisma.candidate.findUniqueOrThrow({ where: { id: dupe.id } }))
        .archivedAt,
    ).not.toBeNull();
  });

  it('refuses a merge whose survivor was merged into a third record', async () => {
    const { t, keep, mergeId } = await mergedPair();
    const third = await candidate(t.rec.id);
    const next = await post(t.cookie.boss, `/candidates/${third.id}/merge`, {
      loserId: keep.id,
      reason: 'Folded again.',
    });
    expect(next.status).toBe(201);
    const res = await undo(t.cookie.boss, keep.id, mergeId);
    expect(res.status).toBe(409);
  });

  it('refuses an erased survivor, and erasure strips what the merge kept of the survivor', async () => {
    const { t, keep, dupe, mergeId } = await mergedPair();
    const asked = await post(
      t.cookie.rec,
      `/candidates/${keep.id}/privacy-requests`,
      { kind: 'ERASURE' },
    );
    expect(asked.status).toBe(201);
    const done = await post(
      t.cookie.boss,
      `/privacy/requests/${asked.body.id}/complete`,
      { note: 'Confirmed by phone' },
    );
    expect(done.status).toBe(200);

    const row = await prisma.candidateMerge.findUniqueOrThrow({
      where: { id: mergeId },
    });
    const moved = row.moved as {
      customFields?: unknown;
      undo?: { settledAt?: string; survivorBefore?: unknown };
    };
    expect(moved.customFields).toBeUndefined();
    expect(moved.undo?.survivorBefore).toBeUndefined();
    expect(typeof moved.undo?.settledAt).toBe('string');

    const res = await undo(t.cookie.boss, keep.id, mergeId);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(
      'A candidate whose data was erased cannot be restored.',
    );
    expect(
      (await prisma.candidate.findUniqueOrThrow({ where: { id: dupe.id } }))
        .archivedAt,
    ).not.toBeNull();
  });

  it('refuses an erased duplicate', async () => {
    const { t, keep, dupe, mergeId } = await mergedPair();
    await prisma.candidate.update({
      where: { id: dupe.id },
      data: { erasedAt: new Date() },
    });
    const res = await undo(t.cookie.boss, keep.id, mergeId);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(
      'A candidate whose data was erased cannot be restored.',
    );
  });

  it('keeps a submission made through the API after the merge on the survivor', async () => {
    const { t, keep, dupe, before, mergeId, rows } = await mergedPair();
    await logInterested(prisma, keep.id);
    const made = await post(t.cookie.manager, '/submissions', {
      candidateId: keep.id,
      requirementId: t.jobs[2].id,
    });
    expect(made.status).toBe(201);
    const res = await undo(t.cookie.boss, keep.id, mergeId);
    expect(res.status).toBe(201);
    const stays = await prisma.submission.findUniqueOrThrow({
      where: { id: made.body.id },
    });
    expect(stays.candidateId).toBe(keep.id);
    expect(
      (
        await prisma.submission.findUniqueOrThrow({
          where: { id: rows.submission.id },
        })
      ).candidateId,
    ).toBe(dupe.id);
    expect(await snapshot(keep.id)).toEqual(before.keep);
  });

  it('undo, merge again, undo again: the second merge is its own row and undoes the same way', async () => {
    const { t, keep, dupe, before, mergeId, rows } = await mergedPair();
    expect((await undo(t.cookie.boss, keep.id, mergeId)).status).toBe(201);
    const again = await post(t.cookie.boss, `/candidates/${keep.id}/merge`, {
      loserId: dupe.id,
      reason: 'Same person after all.',
    });
    expect(again.status).toBe(201);
    expect(again.body.id).not.toBe(mergeId);
    // The first merge stands undone and stays so; the second is the one that can be undone.
    const first = await undo(t.cookie.boss, keep.id, mergeId);
    expect(first.status).toBe(409);
    expect(first.body.message).toBe('This merge was already undone.');
    const second = await undo(t.cookie.boss, keep.id, again.body.id);
    expect(second.status).toBe(201);
    expect(await snapshot(keep.id)).toEqual(before.keep);
    expect(await snapshot(dupe.id)).toEqual(before.dupe);
    expect(
      (
        await prisma.submission.findUniqueOrThrow({
          where: { id: rows.submission.id },
        })
      ).candidateId,
    ).toBe(dupe.id);
    const list = await get(t.cookie.boss, `/candidates/${keep.id}/merges`);
    expect(list.body.items).toHaveLength(2);
    expect(
      list.body.items.every((m: { undoneAt: string | null }) => m.undoneAt),
    ).toBe(true);
  });

  it('a later merge that wrote to the survivor makes the earlier merge not undoable, even undone in last-in-first-out order', async () => {
    const { t, keep, mergeId } = await mergedPair();
    // The second duplicate has a custom value the survivor lacks, so the merge writes to the survivor row.
    const other = await candidate(t.rec.id, {
      customFields: { second: 'only on the second duplicate' },
    });
    const second = await post(t.cookie.boss, `/candidates/${keep.id}/merge`, {
      loserId: other.id,
      reason: 'A third duplicate.',
    });
    expect(second.status).toBe(201);
    expect((await undo(t.cookie.boss, keep.id, second.body.id)).status).toBe(
      201,
    );
    // Undoing the later merge first is the natural order, but both it and its undo stamped the survivor.
    const res = await undo(t.cookie.boss, keep.id, mergeId);
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/was changed after the merge/);
  });

  it('a later merge that wrote nothing to the survivor leaves the earlier merge undoable', async () => {
    const { t, keep, dupe, before, mergeId } = await mergedPair();
    const other = await candidate(t.rec.id);
    const second = await post(t.cookie.boss, `/candidates/${keep.id}/merge`, {
      loserId: other.id,
      reason: 'A third duplicate.',
    });
    expect(second.status).toBe(201);
    expect((await undo(t.cookie.boss, keep.id, second.body.id)).status).toBe(
      201,
    );
    expect((await undo(t.cookie.boss, keep.id, mergeId)).status).toBe(201);
    expect(await snapshot(keep.id)).toEqual(before.keep);
    expect(await snapshot(dupe.id)).toEqual(before.dupe);
  });
});
