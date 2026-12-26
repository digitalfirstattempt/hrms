import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import {
  CONTACT_NOTE_MAX,
  REENGAGE_COOLDOWN_DAYS,
  ROLES,
  type Role,
} from '@fa/shared';
import request from 'supertest';
import type { ReengagementPage } from './../src/candidates/dto/reengagement.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const DAY = 86_400_000;

/**
 * Candidate re-engagement (T-843, F-110, D-183 to D-185). Acceptance: past candidates outside a live
 * pipeline are listed inside the caller's data scope, archived, partner agency and do-not-contact
 * candidates are left out, and every contact is a log row that blocks a second one inside the
 * cool-down. Every row carries a unique run id in its name, so the Owner's list is searched for it.
 */
describe('Candidate re-engagement (e2e, T-843)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  const submissionIds: string[] = [];
  const requirementIds: string[] = [];
  const clientIds: string[] = [];
  const reasonIds: string[] = [];
  const vendorIds: string[] = [];

  const person = (
    role: Role,
    label: string,
    reportsToId: string | null = null,
  ) => createDeepa(role, reportsToId, { name: `Deepa ${run} ${label}` });

  type Fixture = Awaited<ReturnType<typeof fixture>>;
  let fx: Fixture;

  async function fixture() {
    const boss = await person('BOSS', 'boss');
    const manager = await person('MANAGER', 'manager a', boss.id);
    const otherManager = await person('MANAGER', 'manager b', boss.id);
    const tl = await person('TL', 'tl a', manager.id);
    const otherTl = await person('TL', 'tl b', otherManager.id);
    const recruiter = await person('RECRUITER', 'recruiter a', tl.id);
    const otherRecruiter = await person('RECRUITER', 'recruiter b', otherTl.id);
    const accounts = await person('ACCOUNTS', 'accounts', manager.id);
    return {
      boss,
      manager,
      otherManager,
      tl,
      otherTl,
      recruiter,
      otherRecruiter,
      accounts,
    };
  }

  async function job(label: string, managerId: string) {
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${label}`,
        managerId,
        createdById: fx.boss.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Deepa ${run} ${label} role`,
        createdById: managerId,
      },
      select: { id: true },
    });
    requirementIds.push(requirement.id);
    return requirement.id;
  }

  /** A candidate added `ageDays` ago, owned by `owner`. */
  async function candidate(
    label: string,
    owner: TestUser,
    extra: {
      ageDays?: number;
      archived?: boolean;
      vendorId?: string;
      location?: string;
      experienceMonths?: number;
      noticePeriodDays?: number;
    } = {},
  ) {
    const { ageDays = 90, archived, vendorId, ...profile } = extra;
    const row = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${label}`,
        phone: `9${Math.floor(Math.random() * 1e9)
          .toString()
          .padStart(9, '0')}`,
        ownerId: owner.id,
        createdAt: new Date(Date.now() - ageDays * DAY),
        archivedAt: archived ? new Date() : null,
        ...(vendorId ? { vendorId, vendorConsentAt: new Date() } : {}),
        currentLocation: profile.location,
        experienceMonths: profile.experienceMonths,
        noticePeriodDays: profile.noticePeriodDays,
      },
      select: { id: true },
    });
    candidateIds.push(row.id);
    return row.id;
  }

  async function submit(
    candidateId: string,
    requirementId: string,
    owner: TestUser,
    stage: 'INTERESTED' | 'DROPPED' | 'JOINED',
    extra: { archived?: boolean; ageDays?: number; reasonId?: string } = {},
  ) {
    const row = await prisma.submission.create({
      data: {
        candidateId,
        requirementId,
        ownerId: owner.id,
        stage,
        rejectionReasonId: extra.reasonId ?? null,
        archivedAt: extra.archived ? new Date() : null,
      },
      select: { id: true },
    });
    submissionIds.push(row.id);
    const when = new Date(Date.now() - (extra.ageDays ?? 60) * DAY);
    // `updatedAt` is set by Prisma on every write, so the age goes in with raw SQL.
    await prisma.$executeRaw`UPDATE "submissions" SET "updatedAt" = ${when} WHERE "id" = ${row.id}`;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    fx = await fixture();
  });

  afterAll(async () => {
    await prisma.candidateContactReversal.deleteMany({
      where: { contact: { candidateId: { in: candidateIds } } },
    });
    await prisma.candidateContact.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.submission.deleteMany({
      where: { id: { in: submissionIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.requirement.deleteMany({
      where: { id: { in: requirementIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    await prisma.rejectionReason.deleteMany({
      where: { id: { in: reasonIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  async function list(
    user: TestUser,
    query: Record<string, string | number> = {},
    status = 200,
  ) {
    const res = await request(app.getHttpServer())
      .get('/api/v1/re-engagement')
      .query({ q: run, ...query })
      .set('Cookie', await sessionFor(user))
      .expect(status);
    return res.body as ReengagementPage;
  }

  const names = (page: ReengagementPage) =>
    page.items.map((i) => i.name.replace(`Deepa ${run} `, '')).sort();

  /** Every outcome but Interested needs a reason (T-2355): a body without a `note` key gets one. */
  function log(user: TestUser, candidateId: string, body: object) {
    const sent = 'note' in body ? body : { ...body, note: 'Spoke briefly.' };
    return sessionFor(user).then((cookie) =>
      request(app.getHttpServer())
        .post(`/api/v1/candidates/${candidateId}/contacts`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(sent),
    );
  }

  it('lists only candidates outside a live pipeline: archived, vendor, recent and in-pipeline ones are left out', async () => {
    const requirementId = await job('listing', fx.manager.id);
    const secondRequirementId = await job('listing second', fx.manager.id);
    const reason = await prisma.rejectionReason.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        label: `Deepa ${run} salary`,
        vendorFeedback: 'Salary gap.',
      },
      select: { id: true },
    });
    reasonIds.push(reason.id);
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} vendor`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: '9000000000',
        ownerId: fx.manager.id,
        createdById: fx.boss.id,
      },
      select: { id: true },
    });
    vendorIds.push(vendor.id);

    await candidate('never submitted', fx.recruiter);
    const dropped = await candidate('dropped', fx.recruiter);
    await submit(dropped, requirementId, fx.recruiter, 'DROPPED', {
      reasonId: reason.id,
    });
    const hiddenLive = await candidate(
      'dropped plus archived live',
      fx.recruiter,
    );
    await submit(hiddenLive, requirementId, fx.recruiter, 'DROPPED');
    await submit(hiddenLive, secondRequirementId, fx.recruiter, 'INTERESTED', {
      archived: true,
    });
    const inPipeline = await candidate('in pipeline', fx.recruiter);
    await submit(inPipeline, requirementId, fx.recruiter, 'DROPPED');
    await submit(inPipeline, secondRequirementId, fx.recruiter, 'INTERESTED');
    const joined = await candidate('joined', fx.recruiter);
    await submit(joined, requirementId, fx.recruiter, 'JOINED');
    await candidate('archived', fx.recruiter, { archived: true });
    await candidate('vendor', fx.recruiter, { vendorId: vendor.id });
    await candidate('added today', fx.recruiter, { ageDays: 0 });
    const touched = await candidate('touched lately', fx.recruiter);
    await submit(touched, requirementId, fx.recruiter, 'DROPPED', {
      ageDays: 5,
    });

    const page = await list(fx.boss);
    expect(names(page)).toEqual([
      'dropped',
      'dropped plus archived live',
      'never submitted',
    ]);
    expect(page.total).toBe(3);
    const row = page.items.find((i) => i.id === dropped)!;
    expect(row).toMatchObject({
      contactCount: 0,
      lastContact: null,
      canContact: true,
      owner: { id: fx.recruiter.id },
      lastSubmission: {
        stage: 'DROPPED',
        requirementTitle: `Deepa ${run} listing role`,
        rejectionReason: `Deepa ${run} salary`,
      },
    });
    expect(
      page.items.find((i) => i.name.endsWith('never submitted'))!
        .lastSubmission,
    ).toBeNull();

    // idleDays is a boundary: 0 turns the rule off, so the new and the recently touched ones show.
    expect(names(await list(fx.boss, { idleDays: 0 }))).toEqual([
      'added today',
      'dropped',
      'dropped plus archived live',
      'never submitted',
      'touched lately',
    ]);
    // 4 days: the submission changed 5 days ago is idle enough.
    expect(names(await list(fx.boss, { idleDays: 4 }))).toContain(
      'touched lately',
    );
    expect(names(await list(fx.boss, { idleDays: 6 }))).not.toContain(
      'touched lately',
    );
  });

  it('filters by search (requirement title too), location, experience and notice', async () => {
    const requirementId = await job('filters', fx.manager.id);
    const a = await candidate('filter a', fx.recruiter, {
      location: 'Pune',
      experienceMonths: 24,
      noticePeriodDays: 15,
    });
    await submit(a, requirementId, fx.recruiter, 'DROPPED');
    await candidate('filter b', fx.recruiter, {
      location: 'Delhi',
      experienceMonths: 60,
      noticePeriodDays: 60,
    });
    await candidate('filter c', fx.recruiter, {});

    const only = (query: Record<string, string | number>) =>
      list(fx.boss, { q: `${run} filter`, ...query }).then(names);
    expect(await only({})).toEqual(['filter a', 'filter b', 'filter c']);
    expect(await only({ location: 'pune' })).toEqual(['filter a']);
    expect(await only({ minExperienceMonths: 24 })).toEqual([
      'filter a',
      'filter b',
    ]);
    expect(await only({ maxExperienceMonths: 24 })).toEqual(['filter a']);
    expect(await only({ maxNoticePeriodDays: 15 })).toEqual(['filter a']);
    // A requirement title the candidate was submitted to finds them even when the name does not match.
    const byRole = await list(fx.boss, { q: `${run} filters role` });
    expect(names(byRole)).toEqual(['filter a']);
    await list(fx.boss, { contact: 'sometimes' }, 400);
    await list(fx.boss, { idleDays: -1 }, 400);
    await list(fx.boss, { maxNoticePeriodDays: 9999 }, 400);
  });

  it('is paginated on the server', async () => {
    for (const n of [1, 2, 3]) await candidate(`page ${n}`, fx.recruiter);
    const first = await list(fx.boss, { q: `${run} page`, pageSize: 2 });
    expect(first).toMatchObject({ total: 3, page: 1, pageSize: 2 });
    expect(first.items).toHaveLength(2);
    const second = await list(fx.boss, {
      q: `${run} page`,
      pageSize: 2,
      page: 2,
    });
    expect(second.items).toHaveLength(1);
    expect(second.items[0].id).not.toBe(first.items[0].id);
  });

  it('follows the data scope per role and refuses Accounts', async () => {
    const requirementId = await job('scope', fx.manager.id);
    const mine = await candidate('scope mine', fx.recruiter);
    const theirs = await candidate('scope theirs', fx.otherRecruiter);
    // A candidate of another team, submitted to this manager's client, is the manager's to see.
    await submit(theirs, requirementId, fx.otherRecruiter, 'DROPPED');
    const scoped = async (user: TestUser) =>
      names(await list(user, { q: `${run} scope` }));

    expect(await scoped(fx.boss)).toEqual(['scope mine', 'scope theirs']);
    expect(await scoped(fx.recruiter)).toEqual(['scope mine']);
    expect(await scoped(fx.otherRecruiter)).toEqual(['scope theirs']);
    expect(await scoped(fx.tl)).toEqual(['scope mine']);
    expect(await scoped(fx.otherTl)).toEqual(['scope theirs']);
    expect(await scoped(fx.manager)).toEqual(['scope theirs']);
    // A Manager sees candidates of their own clients, not everyone in their chain.
    expect(await scoped(fx.otherManager)).toEqual([]);
    await list(fx.accounts, {}, 403);

    // The log follows the same scope: another team's candidate is a 404, Accounts a 403.
    await log(fx.otherRecruiter, mine, {
      channel: 'CALL',
      outcome: 'INTERESTED',
    }).then((r) => expect(r.status).toBe(404));
    await log(fx.accounts, mine, {
      channel: 'CALL',
      outcome: 'INTERESTED',
    }).then((r) => expect(r.status).toBe(403));
    const read = await request(app.getHttpServer())
      .get(`/api/v1/candidates/${mine}/contacts`)
      .set('Cookie', await sessionFor(fx.otherRecruiter));
    expect(read.status).toBe(404);
  });

  it('logs a contact (who, when, how), blocks a second one inside the cool-down and frees it after', async () => {
    const id = await candidate('contact flow', fx.recruiter);
    const made = await log(fx.recruiter, id, {
      channel: 'WHATSAPP',
      outcome: 'INTERESTED',
      note: '  Open to Pune roles.  ',
    });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({
      channel: 'WHATSAPP',
      outcome: 'INTERESTED',
      note: 'Open to Pune roles.',
      contactedBy: { id: fx.recruiter.id, name: fx.recruiter.name },
    });

    const row = (
      await list(fx.boss, { q: `${run} contact flow`, contact: 'recent' })
    ).items[0];
    expect(row).toMatchObject({
      contactCount: 1,
      canContact: false,
      lastContact: { channel: 'WHATSAPP', outcome: 'INTERESTED' },
    });
    expect(
      await list(fx.boss, { q: `${run} contact flow` }).then(names),
    ).toEqual([]);
    expect(
      await list(fx.boss, { q: `${run} contact flow`, contact: 'never' }).then(
        names,
      ),
    ).toEqual([]);

    // A colleague cannot contact the same candidate again: the 409 names who and when.
    const again = await log(fx.tl, id, {
      channel: 'CALL',
      outcome: 'NO_RESPONSE',
    });
    expect(again.status).toBe(409);
    expect(again.body.message).toContain(fx.recruiter.name);
    expect(
      await prisma.candidateContact.count({ where: { candidateId: id } }),
    ).toBe(1);

    // After the cool-down the candidate is ready again and a new contact is allowed.
    const old = new Date(Date.now() - (REENGAGE_COOLDOWN_DAYS + 1) * DAY);
    await prisma.candidateContact.updateMany({
      where: { candidateId: id },
      data: { createdAt: old },
    });
    expect(
      await list(fx.boss, { q: `${run} contact flow` }).then(names),
    ).toEqual(['contact flow']);
    expect(
      (await log(fx.tl, id, { channel: 'CALL', outcome: 'NOT_INTERESTED' }))
        .status,
    ).toBe(201);
    const history = await request(app.getHttpServer())
      .get(`/api/v1/candidates/${id}/contacts`)
      .set('Cookie', await sessionFor(fx.boss));
    expect(history.body.total).toBe(2);
    expect(
      history.body.items.map((c: { outcome: string }) => c.outcome),
    ).toEqual(['NOT_INTERESTED', 'INTERESTED']);
  });

  it('lets a retry outcome (no response, call back later) be followed up at once', async () => {
    const id = await candidate('retry', fx.recruiter);
    expect(
      (await log(fx.recruiter, id, { channel: 'CALL', outcome: 'NO_RESPONSE' }))
        .status,
    ).toBe(201);
    expect((await list(fx.boss, { q: `${run} retry` })).items[0]).toMatchObject(
      { canContact: true, contactCount: 1 },
    );
    expect(
      (
        await log(fx.recruiter, id, {
          channel: 'CALL',
          outcome: 'CALL_BACK_LATER',
        })
      ).status,
    ).toBe(201);
    expect(
      (await log(fx.recruiter, id, { channel: 'EMAIL', outcome: 'INTERESTED' }))
        .status,
    ).toBe(201);
    expect(
      (await log(fx.recruiter, id, { channel: 'EMAIL', outcome: 'INTERESTED' }))
        .status,
    ).toBe(409);
  });

  it('do not contact removes the candidate from every list and blocks any later contact, for good', async () => {
    const id = await candidate('dnc', fx.recruiter);
    expect(
      (
        await log(fx.recruiter, id, {
          channel: 'CALL',
          outcome: 'DO_NOT_CONTACT',
          note: 'Asked us to stop.',
        })
      ).status,
    ).toBe(201);
    for (const contact of ['ready', 'never', 'recent']) {
      expect(
        await list(fx.boss, { q: `${run} dnc`, contact }).then(names),
      ).toEqual([]);
    }
    const old = new Date(Date.now() - 400 * DAY);
    await prisma.candidateContact.updateMany({
      where: { candidateId: id },
      data: { createdAt: old },
    });
    const again = await log(fx.boss, id, {
      channel: 'CALL',
      outcome: 'INTERESTED',
    });
    expect(again.status).toBe(409);
    expect(again.body.message).toContain('do not contact');
  });

  it('lets only one of two simultaneous contacts through', async () => {
    const id = await candidate('race', fx.recruiter);
    const results = await Promise.all([
      log(fx.recruiter, id, { channel: 'CALL', outcome: 'INTERESTED' }),
      log(fx.tl, id, { channel: 'CALL', outcome: 'INTERESTED' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(
      await prisma.candidateContact.count({ where: { candidateId: id } }),
    ).toBe(1);
  });

  it('validates the body and refuses an archived or unknown candidate', async () => {
    const id = await candidate('validate', fx.recruiter);
    expect(
      (await log(fx.recruiter, id, { outcome: 'INTERESTED' })).status,
    ).toBe(400);
    expect(
      (
        await log(fx.recruiter, id, {
          channel: 'PIGEON',
          outcome: 'INTERESTED',
        })
      ).status,
    ).toBe(400);
    expect(
      (await log(fx.recruiter, id, { channel: 'CALL', outcome: 'MAYBE' }))
        .status,
    ).toBe(400);
    expect(
      (
        await log(fx.recruiter, id, {
          channel: 'CALL',
          outcome: 'INTERESTED',
          note: 'x'.repeat(CONTACT_NOTE_MAX + 1),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await log(fx.recruiter, id, {
          channel: 'CALL',
          outcome: 'INTERESTED',
          note: 'x'.repeat(CONTACT_NOTE_MAX),
        })
      ).status,
    ).toBe(201);
    const blank = await candidate('blank note', fx.recruiter);
    const noNote = await log(fx.recruiter, blank, {
      channel: 'SMS',
      outcome: 'INTERESTED',
      note: '   ',
    });
    expect(noNote.body.note).toBeNull();
    // Any other outcome needs a reason (T-2355).
    expect(
      (
        await log(fx.recruiter, blank, {
          channel: 'SMS',
          outcome: 'NO_RESPONSE',
          note: '   ',
        })
      ).status,
    ).toBe(400);

    const archived = await candidate('archived log', fx.recruiter, {
      archived: true,
    });
    expect(
      (
        await log(fx.recruiter, archived, {
          channel: 'CALL',
          outcome: 'INTERESTED',
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await log(fx.recruiter, randomUUID(), {
          channel: 'CALL',
          outcome: 'INTERESTED',
        })
      ).status,
    ).toBe(404);
    // Reading an archived candidate's log still works.
    const read = await request(app.getHttpServer())
      .get(`/api/v1/candidates/${archived}/contacts`)
      .set('Cookie', await sessionFor(fx.recruiter));
    expect(read.status).toBe(200);
  });

  function reverse(
    user: TestUser,
    candidateId: string,
    contactId: string,
    body: object,
  ) {
    return sessionFor(user).then((cookie) =>
      request(app.getHttpServer())
        .post(`/api/v1/candidates/${candidateId}/contacts/${contactId}/reverse`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body),
    );
  }

  const readLog = async (user: TestUser, candidateId: string) =>
    request(app.getHttpServer())
      .get(`/api/v1/candidates/${candidateId}/contacts`)
      .set('Cookie', await sessionFor(user));

  it('keeps interested and not interested candidates out of the ready list for the whole window, not 14 days', async () => {
    for (const outcome of ['INTERESTED', 'NOT_INTERESTED'] as const) {
      const id = await candidate(`window ${outcome}`, fx.recruiter);
      expect(
        (await log(fx.recruiter, id, { channel: 'CALL', outcome })).status,
      ).toBe(201);
      const aged = new Date(Date.now() - (REENGAGE_COOLDOWN_DAYS - 1) * DAY);
      await prisma.candidateContact.updateMany({
        where: { candidateId: id },
        data: { createdAt: aged },
      });
      expect(
        await list(fx.boss, { q: `${run} window ${outcome}` }).then(names),
      ).toEqual([]);
      expect((await log(fx.tl, id, { channel: 'CALL', outcome })).status).toBe(
        409,
      );
      const read = await readLog(fx.boss, id);
      expect(read.body).toMatchObject({ canContact: false });
      expect(read.body.blockedReason).toContain('Wait');
    }
  });

  it('caps retries: three tries without an answer stop the fourth and take the candidate off the ready list', async () => {
    const id = await candidate('cap', fx.recruiter);
    for (const outcome of [
      'NO_RESPONSE',
      'CALL_BACK_LATER',
      'NO_RESPONSE',
    ] as const) {
      expect(
        (await log(fx.recruiter, id, { channel: 'CALL', outcome })).status,
      ).toBe(201);
    }
    const fourth = await log(fx.recruiter, id, {
      channel: 'CALL',
      outcome: 'NO_RESPONSE',
    });
    expect(fourth.status).toBe(409);
    expect(fourth.body.message).toContain('without an answer');
    expect(await list(fx.boss, { q: `${run} cap` }).then(names)).toEqual([]);
    expect(
      await list(fx.boss, { q: `${run} cap`, contact: 'recent' }).then((p) =>
        p.items.map((i) => i.canContact),
      ),
    ).toEqual([false]);
    expect((await readLog(fx.boss, id)).body.canContact).toBe(false);
  });

  it('refuses a partner agency candidate and one in a live pipeline already Interested, and says so on the log', async () => {
    const requirementId = await job('refuse', fx.manager.id);
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} vendor two`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: '9000000001',
        ownerId: fx.manager.id,
        createdById: fx.boss.id,
      },
      select: { id: true },
    });
    vendorIds.push(vendor.id);
    const agency = await candidate('agency', fx.recruiter, {
      vendorId: vendor.id,
    });
    const refused = await log(fx.recruiter, agency, {
      channel: 'CALL',
      outcome: 'INTERESTED',
    });
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('partner agency');
    expect((await readLog(fx.recruiter, agency)).body).toMatchObject({
      canContact: false,
    });

    const live = await candidate('pipeline', fx.recruiter);
    await submit(live, requirementId, fx.recruiter, 'INTERESTED');
    // Put on a job with no call logged (T-2548): the calls are still open until Interested.
    for (const outcome of ['NOT_CONNECTED', 'INTERESTED']) {
      expect(
        (
          await log(fx.recruiter, live, {
            channel: 'CALL',
            outcome,
            note: 'First call',
          })
        ).status,
      ).toBe(201);
    }
    const inPipeline = await log(fx.recruiter, live, {
      channel: 'CALL',
      outcome: 'INTERESTED',
    });
    expect(inPipeline.status).toBe(409);
    expect(inPipeline.body.message).toContain('live pipeline');
    // Dropped is out of the pipeline again.
    await prisma.submission.updateMany({
      where: { candidateId: live },
      data: { stage: 'DROPPED' },
    });
    expect(
      (
        await log(fx.recruiter, live, {
          channel: 'CALL',
          outcome: 'INTERESTED',
        })
      ).status,
    ).toBe(201);
    expect(
      await prisma.candidateContact.count({
        where: { candidateId: { in: [agency] } },
      }),
    ).toBe(0);
  });

  it('reads canContact true and no reason for a free candidate; Accounts is refused the log', async () => {
    const id = await candidate('free', fx.recruiter);
    expect((await readLog(fx.recruiter, id)).body).toMatchObject({
      canContact: true,
      blockedReason: null,
      total: 0,
    });
    expect((await readLog(fx.accounts, id)).status).toBe(403);
  });

  it('lets only the Owner reverse a do-not-contact, once, with a reason and a row of its own', async () => {
    const id = await candidate('reverse', fx.recruiter);
    const made = await log(fx.recruiter, id, {
      channel: 'CALL',
      outcome: 'DO_NOT_CONTACT',
    });
    const contactId = made.body.id as string;
    expect(await list(fx.boss, { q: `${run} reverse` }).then(names)).toEqual(
      [],
    );

    for (const user of [fx.manager, fx.tl, fx.recruiter]) {
      expect(
        (await reverse(user, id, contactId, { reason: 'Asked again.' })).status,
      ).toBe(403);
    }
    expect(
      (await reverse(fx.accounts, id, contactId, { reason: 'x' })).status,
    ).toBe(403);
    expect(
      (await reverse(fx.boss, id, contactId, { reason: '   ' })).status,
    ).toBe(400);
    expect(
      (await reverse(fx.boss, id, randomUUID(), { reason: 'x' })).status,
    ).toBe(404);

    const done = await reverse(fx.boss, id, contactId, {
      reason: '  Asked to hear from us.  ',
    });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({
      id: contactId,
      outcome: 'DO_NOT_CONTACT',
    });
    expect(done.body.reversedAt).not.toBeNull();
    const row = await prisma.candidateContactReversal.findUniqueOrThrow({
      where: { contactId },
    });
    expect(row).toMatchObject({
      reason: 'Asked to hear from us.',
      reversedById: fx.boss.id,
    });
    // The contact row is untouched, and a second reversal is refused.
    expect(
      await prisma.candidateContact.count({
        where: { id: contactId, outcome: 'DO_NOT_CONTACT' },
      }),
    ).toBe(1);
    expect(
      (await reverse(fx.boss, id, contactId, { reason: 'Again.' })).status,
    ).toBe(409);

    // Listable and contactable again.
    expect(await list(fx.boss, { q: `${run} reverse` }).then(names)).toEqual([
      'reverse',
    ]);
    expect(
      (
        await log(fx.recruiter, id, {
          channel: 'EMAIL',
          outcome: 'NOT_INTERESTED',
        })
      ).status,
    ).toBe(201);

    // Only a do-not-contact can be reversed.
    const other = await candidate('reverse other', fx.recruiter);
    const plain = await log(fx.recruiter, other, {
      channel: 'CALL',
      outcome: 'NOT_INTERESTED',
    });
    expect(
      (await reverse(fx.boss, other, plain.body.id, { reason: 'x' })).status,
    ).toBe(404);
  });

  it('counts only live submissions as activity: a recently changed archived submission does not keep a candidate off the list', async () => {
    const requirementId = await job('archived idle', fx.manager.id);
    const id = await candidate('archived idle', fx.recruiter);
    await submit(id, requirementId, fx.recruiter, 'DROPPED', {
      archived: true,
      ageDays: 2,
    });
    expect(
      await list(fx.boss, { q: `${run} archived idle` }).then(names),
    ).toEqual(['archived idle']);
  });

  it('filters by never and recent contact, and a Manager owning a candidate sees it', async () => {
    const fresh = await candidate('state fresh', fx.manager);
    const touched = await candidate('state touched', fx.manager);
    expect(
      (
        await log(fx.manager, touched, {
          channel: 'SMS',
          outcome: 'NOT_INTERESTED',
        })
      ).status,
    ).toBe(201);
    const only = (user: TestUser, contact: string) =>
      list(user, { q: `${run} state`, contact }).then(names);
    expect(await only(fx.boss, 'never')).toEqual(['state fresh']);
    expect(await only(fx.boss, 'recent')).toEqual(['state touched']);
    expect(await only(fx.boss, 'ready')).toEqual(['state fresh']);
    expect(await only(fx.manager, 'never')).toEqual(['state fresh']);
    expect(await only(fx.otherManager, 'never')).toEqual([]);
    expect(fresh).not.toBe(touched);
  });
});
