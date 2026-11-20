import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Stage } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  logInterested,
  sessionFor,
  userIds,
} from './helpers.js';

type Joining = {
  id: string;
  joiningDate: string;
  lastWorkingDay: string | null;
  submission: { id: string; stage: Stage };
  createdBy: { id: string };
};
type Change = {
  fromDate: string | null;
  toDate: string;
  note: string | null;
  changedBy: { id: string };
};

function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

function uniqueName(): string {
  return `Deepa ${randomUUID().slice(0, 8)}`;
}

// T-305 (D-037): joining dates for selected candidates and their change log.
describe('Joinings (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'post' | 'patch',
    cookie: string,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const post = (cookie: string, path: string, body?: object) =>
    send('post', cookie, path, body);
  const patch = (cookie: string, path: string, body?: object) =>
    send('patch', cookie, path, body);

  async function branch() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const otherTl = await createDeepa('TL', manager.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `${uniqueName()} Textiles`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        createdById: manager.id,
        assignments: { create: { userId: rec.id, assignedById: manager.id } },
      },
      select: { id: true },
    });
    return {
      tl,
      manager,
      requirement,
      bossCookie: await sessionFor(boss),
      managerCookie: await sessionFor(manager),
      tlCookie: await sessionFor(tl),
      recCookie: await sessionFor(rec),
      otherTlCookie: await sessionFor(otherTl),
      accountsCookie: await sessionFor(accounts),
    };
  }

  /** A recruiter's candidate put forward, then moved to `stage`. */
  async function submitted(stage: Stage = 'SELECTED') {
    const b = await branch();
    const candidate = await post(b.recCookie, '/candidates', {
      name: uniqueName(),
      phone: randomPhone(),
    });
    expect(candidate.status, JSON.stringify(candidate.body)).toBe(201);
    await logInterested(prisma, candidate.body.id);
    const res = await post(b.recCookie, '/submissions', {
      candidateId: candidate.body.id,
      requirementId: b.requirement.id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const submissionId = res.body.id as string;
    await post(b.tlCookie, `/submissions/${submissionId}/move`, {
      stage,
    }).expect(200);
    return { ...b, submissionId };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  const reasons: string[] = [];

  afterAll(async () => {
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.joiningChange.deleteMany({
      where: { joining: { submission: mine } },
    });
    await prisma.joiningActiveChange.deleteMany({
      where: { joining: { submission: mine } },
    });
    await prisma.joiningDropChange.deleteMany({
      where: { joining: { submission: mine } },
    });
    await prisma.joining.deleteMany({ where: { submission: mine } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.rejectionReason.deleteMany({ where: { id: { in: reasons } } });
    await prisma.candidateContact.deleteMany({
      where: { candidate: { ownerId: { in: userIds } } },
    });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirementAssignment.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { managerId: { in: userIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('POST /joinings', () => {
    it('gives a selected candidate a joining date, logs it and leaves the stage alone (201)', async () => {
      const { tlCookie, tl, submissionId } = await submitted();
      const res = await post(tlCookie, '/joinings', {
        submissionId,
        joiningDate: '2026-11-03',
        note: 'Offer accepted',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const joining = res.body as Joining;
      expect(joining).toMatchObject({
        joiningDate: '2026-11-03',
        submission: { id: submissionId, stage: 'SELECTED' },
        createdBy: { id: tl.id },
      });
      const log = await get(tlCookie, `/joinings/${joining.id}/changes`).expect(
        200,
      );
      expect(log.body.items).toEqual([
        expect.objectContaining({
          fromDate: null,
          toDate: '2026-11-03',
          note: 'Offer accepted',
          changedBy: expect.objectContaining({ id: tl.id }),
        }),
      ]);
    });

    it('needs the stage Selected (400)', async () => {
      const { managerCookie, submissionId } = await submitted('SCREENING');
      const res = await post(managerCookie, '/joinings', {
        submissionId,
        joiningDate: '2026-11-03',
      }).expect(400);
      expect(res.body.message).toBe(
        'Only a selected candidate can be given a joining date.',
      );
    });

    it('allows one joining per candidate (409)', async () => {
      const { managerCookie, submissionId } = await submitted();
      const body = { submissionId, joiningDate: '2026-11-03' };
      await post(managerCookie, '/joinings', body).expect(201);
      const again = await post(managerCookie, '/joinings', body).expect(409);
      expect(again.body.message).toBe(
        'This candidate already has a joining date. Change it instead.',
      );
    });

    it('rejects a bad body (400)', async () => {
      const { managerCookie, submissionId } = await submitted();
      const res = await post(managerCookie, '/joinings', {
        submissionId: 'nope',
        joiningDate: '03/11/2026',
      }).expect(400);
      expect(res.body.message).toEqual(
        expect.arrayContaining([
          'Choose a candidate from the pipeline.',
          'Enter the joining date as YYYY-MM-DD.',
        ]),
      );
      await post(managerCookie, '/joinings', {
        submissionId,
        joiningDate: '2026-02-31',
      }).expect(400);
      await post(managerCookie, '/joinings', {
        submissionId,
        joiningDate: '2026-11-03',
        createdById: randomUUID(),
      }).expect(400);
    });

    it('is a 404 outside the caller’s scope, and 403 for Recruiter and Accounts', async () => {
      const { otherTlCookie, recCookie, accountsCookie, submissionId } =
        await submitted();
      const body = { submissionId, joiningDate: '2026-11-03' };
      await post(otherTlCookie, '/joinings', body).expect(404);
      await post(recCookie, '/joinings', body).expect(403);
      await post(accountsCookie, '/joinings', body).expect(403);
      await get(recCookie, '/joinings').expect(403);
    });
  });

  describe('PATCH /joinings/:id', () => {
    async function dated() {
      const b = await submitted();
      const res = await post(b.tlCookie, '/joinings', {
        submissionId: b.submissionId,
        joiningDate: '2026-11-03',
      }).expect(201);
      return { ...b, joining: res.body as Joining };
    }

    it('re-does the date and keeps the trail (200)', async () => {
      const { tlCookie, tl, joining } = await dated();
      const res = await patch(tlCookie, `/joinings/${joining.id}`, {
        joiningDate: '2026-11-17',
        note: 'Notice period longer',
      }).expect(200);
      expect(res.body.joiningDate).toBe('2026-11-17');
      await patch(tlCookie, `/joinings/${joining.id}`, {
        joiningDate: '2026-12-01',
      }).expect(200);
      const log = await get(tlCookie, `/joinings/${joining.id}/changes`).expect(
        200,
      );
      const items = log.body.items as Change[];
      expect(items.map((c) => [c.fromDate, c.toDate])).toEqual([
        ['2026-11-17', '2026-12-01'],
        ['2026-11-03', '2026-11-17'],
        [null, '2026-11-03'],
      ]);
      expect(items[1]).toMatchObject({
        note: 'Notice period longer',
        changedBy: { id: tl.id },
      });
    });

    it('keeps the last working day, refuses one after the joining date and clears it with null (T-1649)', async () => {
      const { tlCookie, joining } = await dated();
      expect(joining.lastWorkingDay).toBeNull();
      const res = await patch(tlCookie, `/joinings/${joining.id}`, {
        joiningDate: '2026-11-03',
        lastWorkingDay: '2026-10-31',
      }).expect(200);
      expect(res.body.lastWorkingDay).toBe('2026-10-31');
      await patch(tlCookie, `/joinings/${joining.id}`, {
        joiningDate: '2026-11-03',
        lastWorkingDay: '2026-11-04',
      }).expect(400);
      const cleared = await patch(tlCookie, `/joinings/${joining.id}`, {
        joiningDate: '2026-11-03',
        lastWorkingDay: null,
      }).expect(200);
      expect(cleared.body.lastWorkingDay).toBeNull();
    });

    it('rejects the same date and a bad body (400), and an outsider (404)', async () => {
      const { tlCookie, otherTlCookie, joining } = await dated();
      await patch(tlCookie, `/joinings/${joining.id}`, {
        joiningDate: '2026-11-03',
      }).expect(400);
      await patch(tlCookie, `/joinings/${joining.id}`, {}).expect(400);
      await patch(tlCookie, `/joinings/${joining.id}`, {
        submissionId: randomUUID(),
        joiningDate: '2026-11-04',
      }).expect(400);
      await patch(otherTlCookie, `/joinings/${joining.id}`, {
        joiningDate: '2026-11-04',
      }).expect(404);
      await patch(tlCookie, `/joinings/${randomUUID()}`, {
        joiningDate: '2026-11-04',
      }).expect(404);
    });

    it('flags a placement dropped after joining, with the recruiter and no vendor (T-1638)', async () => {
      const { tlCookie, managerCookie, submissionId } = await submitted();
      const created = await post(tlCookie, '/joinings', {
        submissionId,
        joiningDate: '2031-03-31',
      }).expect(201);
      const list = (query: string) =>
        get(tlCookie, `/joinings?submissionId=${submissionId}&${query}`).expect(
          200,
        );
      expect(created.body).toMatchObject({
        droppedAfterJoining: false,
        vendor: null,
        recruiter: { name: 'Deepa' },
      });
      expect((await list('droppedAfterJoining=true')).body.items).toEqual([]);
      // The client's Manager confirms Joined (T-2240: the TL is not its onboarding person); the drop after is anyone's.
      await post(managerCookie, `/submissions/${submissionId}/move`, {
        stage: 'JOINED',
      }).expect(200);
      await post(tlCookie, `/submissions/${submissionId}/move`, {
        stage: 'DROPPED',
      }).expect(200);
      const dropped = await list('droppedAfterJoining=true');
      expect(dropped.body.items).toEqual([
        expect.objectContaining({
          id: created.body.id,
          droppedAfterJoining: true,
        }),
      ]);
    });
  });

  // T-2061 (D-2190): the joining status read from the stage and `activeSince`, the drop day and reason.
  describe('joining status', () => {
    it('reads Scheduled, Joined, Active and Dropped, filters by them and keeps the drop day and reason', async () => {
      const { tlCookie, managerCookie, submissionId } = await submitted();
      const created = await post(tlCookie, '/joinings', {
        submissionId,
        joiningDate: '2026-01-05',
      }).expect(201);
      const id = created.body.id as string;
      expect(created.body).toMatchObject({
        status: 'SCHEDULED',
        activeSince: null,
        droppedOn: null,
        dropReason: null,
      });
      const only = async (status: string) =>
        (
          await get(
            managerCookie,
            `/joinings?submissionId=${submissionId}&status=${status}`,
          ).expect(200)
        ).body.items.map((j: Joining) => j.id) as string[];
      expect(await only('SCHEDULED')).toEqual([id]);
      await get(managerCookie, '/joinings?status=GONE').expect(400);

      // Active needs Joined first.
      await patch(managerCookie, `/joinings/${id}`, {
        joiningDate: '2026-01-05',
        activeSince: '2026-01-10',
      }).expect(400);
      await post(managerCookie, `/submissions/${submissionId}/move`, {
        stage: 'JOINED',
      }).expect(200);
      expect(await only('JOINED')).toEqual([id]);
      expect(await only('SCHEDULED')).toEqual([]);

      // Not before the joining date, not in the future, and no drop date while Joined.
      for (const body of [
        { activeSince: '2026-01-04' },
        { activeSince: '2999-01-01' },
        { droppedOn: '2026-01-10' },
      ]) {
        await patch(managerCookie, `/joinings/${id}`, {
          joiningDate: '2026-01-05',
          ...body,
        }).expect(400);
      }
      const active = await patch(managerCookie, `/joinings/${id}`, {
        joiningDate: '2026-01-05',
        activeSince: '2026-01-10',
      }).expect(200);
      expect(active.body).toMatchObject({
        status: 'ACTIVE',
        activeSince: '2026-01-10',
      });
      expect(await only('ACTIVE')).toEqual([id]);
      expect(await only('JOINED')).toEqual([]);
      // A joining date moved past the active date is refused.
      await patch(managerCookie, `/joinings/${id}`, {
        joiningDate: '2026-01-11',
      }).expect(400);

      // A drop date only with a move to Dropped, never in the future.
      await post(managerCookie, `/submissions/${submissionId}/move`, {
        stage: 'SELECTED',
        droppedOn: '2026-02-01',
      }).expect(400);
      await post(managerCookie, `/submissions/${submissionId}/move`, {
        stage: 'DROPPED',
        droppedOn: '2999-01-01',
      }).expect(400);
      const reason = await prisma.rejectionReason.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          label: `Left for Deepa ${randomUUID().slice(0, 8)}`,
          vendorFeedback: 'Candidate left.',
        },
        select: { id: true, label: true },
      });
      reasons.push(reason.id);
      await post(managerCookie, `/submissions/${submissionId}/move`, {
        stage: 'DROPPED',
        droppedOn: '2026-02-01',
        rejectionReasonId: reason.id,
      }).expect(200);
      const dropped = await get(managerCookie, `/joinings/${id}`).expect(200);
      expect(dropped.body).toMatchObject({
        status: 'DROPPED',
        droppedOn: '2026-02-01',
        dropReason: reason.label,
        activeSince: '2026-01-10',
        droppedAfterJoining: true,
      });
      expect(await only('DROPPED')).toEqual([id]);

      // The drop day can be corrected but not cleared; the active date cannot change at Dropped.
      const fixed = await patch(managerCookie, `/joinings/${id}`, {
        joiningDate: '2026-01-05',
        droppedOn: '2026-02-03',
      }).expect(200);
      expect(fixed.body.droppedOn).toBe('2026-02-03');
      await patch(managerCookie, `/joinings/${id}`, {
        joiningDate: '2026-01-05',
        droppedOn: null,
      }).expect(400);
      await patch(managerCookie, `/joinings/${id}`, {
        joiningDate: '2026-01-05',
        activeSince: null,
      }).expect(400);

      // Back to Joined clears both days: Active is confirmed again.
      await post(managerCookie, `/submissions/${submissionId}/move`, {
        stage: 'JOINED',
      }).expect(200);
      const rejoined = await get(managerCookie, `/joinings/${id}`).expect(200);
      expect(rejoined.body).toMatchObject({
        status: 'JOINED',
        activeSince: null,
        droppedOn: null,
        dropReason: null,
      });
    });

    it('logs every change of the active date with before and after, shown in the Audit Center (T-2103)', async () => {
      const { tlCookie, managerCookie, bossCookie, manager, submissionId } =
        await submitted();
      const created = await post(tlCookie, '/joinings', {
        submissionId,
        joiningDate: '2026-01-05',
      }).expect(201);
      const id = created.body.id as string;
      await post(managerCookie, `/submissions/${submissionId}/move`, {
        stage: 'JOINED',
      }).expect(200);
      for (const activeSince of ['2026-01-10', '2026-01-12', null]) {
        await patch(managerCookie, `/joinings/${id}`, {
          joiningDate: '2026-01-05',
          activeSince,
        }).expect(200);
      }
      // A CTC-only edit leaves the active date and writes no row.
      await patch(managerCookie, `/joinings/${id}`, {
        joiningDate: '2026-01-05',
        annualCtcPaise: 36_000_000,
      }).expect(200);
      const rows = await prisma.joiningActiveChange.findMany({
        where: { joiningId: id },
        orderBy: { createdAt: 'asc' },
      });
      const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
      expect(rows.map((r) => [day(r.fromDate), day(r.toDate)])).toEqual([
        [null, '2026-01-10'],
        ['2026-01-10', '2026-01-12'],
        ['2026-01-12', null],
      ]);
      expect(rows.every((r) => r.changedById === manager.id)).toBe(true);
      const audit = await get(
        bossCookie,
        `/audit-events?actorId=${manager.id}&area=JOININGS`,
      ).expect(200);
      const details = (
        audit.body.items as { action: string; detail: string | null }[]
      )
        .filter((i) => i.action.startsWith('Active date'))
        .map((i) => `${i.action}: ${i.detail}`)
        .sort();
      expect(details).toEqual([
        'Active date cleared: 2026-01-12 → none',
        'Active date set: 2026-01-10 → 2026-01-12',
        'Active date set: none → 2026-01-10',
      ]);
    });

    it('logs a correction of the drop day with before and after, shown in the Audit Center (T-2118)', async () => {
      const { tlCookie, managerCookie, bossCookie, manager, submissionId } =
        await submitted();
      const created = await post(tlCookie, '/joinings', {
        submissionId,
        joiningDate: '2026-01-05',
      }).expect(201);
      const id = created.body.id as string;
      await post(managerCookie, `/submissions/${submissionId}/move`, {
        stage: 'JOINED',
      }).expect(200);
      // The move sets the day (stage log); only a correction is logged here.
      await post(managerCookie, `/submissions/${submissionId}/move`, {
        stage: 'DROPPED',
        droppedOn: '2026-02-01',
      }).expect(200);
      for (const droppedOn of ['2026-02-03', '2026-02-02']) {
        await patch(managerCookie, `/joinings/${id}`, {
          joiningDate: '2026-01-05',
          droppedOn,
        }).expect(200);
      }
      // Naming the same day with another change writes no drop row.
      await patch(managerCookie, `/joinings/${id}`, {
        joiningDate: '2026-01-05',
        droppedOn: '2026-02-02',
        annualCtcPaise: 36_000_000,
      }).expect(200);
      const rows = await prisma.joiningDropChange.findMany({
        where: { joiningId: id },
        orderBy: { createdAt: 'asc' },
      });
      const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
      expect(rows.map((r) => [day(r.fromDate), day(r.toDate)])).toEqual([
        ['2026-02-01', '2026-02-03'],
        ['2026-02-03', '2026-02-02'],
      ]);
      expect(rows.every((r) => r.changedById === manager.id)).toBe(true);
      const audit = await get(
        bossCookie,
        `/audit-events?actorId=${manager.id}&area=JOININGS`,
      ).expect(200);
      const details = (
        audit.body.items as { action: string; detail: string | null }[]
      )
        .filter((i) => i.action === 'Dropped date corrected')
        .map((i) => i.detail)
        .sort();
      expect(details).toEqual([
        '2026-02-01 → 2026-02-03',
        '2026-02-03 → 2026-02-02',
      ]);
    });

    it('records today as the drop day when none is given', async () => {
      const { tlCookie, managerCookie, submissionId } = await submitted();
      const created = await post(tlCookie, '/joinings', {
        submissionId,
        joiningDate: '2026-01-05',
      }).expect(201);
      // Not joined is the client's Manager's to confirm here (T-2240).
      await post(managerCookie, `/submissions/${submissionId}/move`, {
        stage: 'DROPPED',
      }).expect(200);
      const res = await get(tlCookie, `/joinings/${created.body.id}`).expect(
        200,
      );
      const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
      }).format(new Date());
      // Dropped before Joined was ever confirmed reads Not joined (T-2157, D-22157).
      expect(res.body).toMatchObject({
        status: 'NOT_JOINED',
        droppedOn: today,
      });
    });
  });

  describe('GET /joinings', () => {
    it('filters by month and from/to, soonest first, paginated', async () => {
      const { tlCookie, submissionId } = await submitted();
      const created = await post(tlCookie, '/joinings', {
        submissionId,
        joiningDate: '2031-03-31',
      }).expect(201);
      const ids = async (query: string) => {
        const res = await get(
          tlCookie,
          `/joinings?submissionId=${submissionId}&${query}`,
        ).expect(200);
        return (res.body.items as Joining[]).map((j) => j.id);
      };
      expect(await ids('month=2031-03')).toEqual([created.body.id]);
      expect(await ids('month=2031-04')).toEqual([]);
      expect(await ids('from=2031-03-31&to=2031-03-31')).toEqual([
        created.body.id,
      ]);
      expect(await ids('from=2031-04-01')).toEqual([]);
      const page = await get(tlCookie, '/joinings?pageSize=1&page=1').expect(
        200,
      );
      expect(page.body).toMatchObject({ page: 1, pageSize: 1 });
      await get(tlCookie, '/joinings?month=2031-13').expect(400);
      await get(tlCookie, '/joinings?from=2026-02-31').expect(400);
      await get(tlCookie, '/joinings?to=2026-13-45').expect(400);
    });

    it('follows data scope: Manager sees it, another TL and Accounts do not', async () => {
      const {
        managerCookie,
        otherTlCookie,
        accountsCookie,
        tlCookie,
        submissionId,
      } = await submitted();
      const created = await post(tlCookie, '/joinings', {
        submissionId,
        joiningDate: '2031-04-01',
      }).expect(201);
      const total = async (cookie: string) => {
        const res = await get(
          cookie,
          `/joinings?submissionId=${submissionId}`,
        ).expect(200);
        return res.body.total as number;
      };
      expect(await total(managerCookie)).toBe(1);
      expect(await total(otherTlCookie)).toBe(0);
      expect(await total(accountsCookie)).toBe(0);
      await get(otherTlCookie, `/joinings/${created.body.id}`).expect(404);
    });

    it('a one-day range (the web’s Today and Tomorrow, T-767) keeps the data scope', async () => {
      const {
        managerCookie,
        tlCookie,
        otherTlCookie,
        accountsCookie,
        recCookie,
        submissionId,
      } = await submitted();
      await post(tlCookie, '/joinings', {
        submissionId,
        joiningDate: '2031-04-02',
      }).expect(201);
      const total = async (cookie: string, day: string) => {
        const res = await get(
          cookie,
          `/joinings?submissionId=${submissionId}&from=${day}&to=${day}`,
        ).expect(200);
        return res.body.total as number;
      };
      expect(await total(managerCookie, '2031-04-02')).toBe(1);
      expect(await total(tlCookie, '2031-04-02')).toBe(1);
      expect(await total(tlCookie, '2031-04-01')).toBe(0);
      expect(await total(tlCookie, '2031-04-03')).toBe(0);
      expect(await total(otherTlCookie, '2031-04-02')).toBe(0);
      expect(await total(accountsCookie, '2031-04-02')).toBe(0);
      await get(recCookie, '/joinings?from=2031-04-02&to=2031-04-02').expect(
        403,
      );
    });
  });
});
