import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Stage } from '@fa/shared';
import request from 'supertest';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { hashPassword } from './../src/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  acceptedAgreement,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const VENDOR_PASSWORD = 'vendor-horse-battery';

function randomPhone(): string {
  return `6${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

type Step = { status: string; label: string; at: string };

// T-1903 (D-1736): a vendor reads a status per own candidate and its history, and cannot schedule interviews.
describe('Vendor portal candidate status (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const vendorIds: string[] = [];
  const candidateIds: string[] = [];
  const requirementIds: string[] = [];
  const clientIds: string[] = [];
  const reasonIds: string[] = [];
  const http = () => request(app.getHttpServer());

  async function setup() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const email = `vendor+${randomUUID()}@agency.test`;
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: manager.id,
        createdById: manager.id,
        agreementAcceptances: await acceptedAgreement(prisma, manager.id),
        logins: {
          create: {
            email,
            isMain: true,
            passwordHash: await hashPassword(VENDOR_PASSWORD),
            createdById: manager.id,
          },
        },
      },
      select: { id: true },
    });
    vendorIds.push(vendor.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 6)}`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    const req = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: 'Deepa role',
        createdById: manager.id,
        status: 'OPEN',
      },
      select: { id: true },
    });
    requirementIds.push(req.id);
    const login = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: VENDOR_PASSWORD })
      .expect(200);
    const cookie = (login.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0];
    return { boss, manager, vendorId: vendor.id, reqId: req.id, cookie, email };
  }

  type Ctx = Awaited<ReturnType<typeof setup>>;

  async function candidateAt(
    ctx: Ctx,
    history: Stage[],
    reasonId: string | null = null,
  ) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: randomPhone(),
        ownerId: ctx.manager.id,
        vendorId: ctx.vendorId,
        vendorConsentAt: new Date(),
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    const base = Date.now() - 10_000_000;
    await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: ctx.reqId,
        ownerId: ctx.manager.id,
        stage: history[history.length - 1],
        rejectionReasonId: reasonId,
        stageChanges: {
          create: history.map((toStage, i) => ({
            toStage,
            changedById: ctx.manager.id,
            // Staff words that must never reach the vendor.
            note: 'internal staff remark',
            createdAt: new Date(base + i * 1000),
          })),
        },
      },
    });
    return candidate.id;
  }

  const portalGet = (cookie: string, path: string) =>
    http().get(`/api/v1/vendor-portal${path}`).set('Cookie', cookie);

  async function reason(ctx: Ctx, vendorStatus?: string) {
    const res = await http()
      .post('/api/v1/rejection-reasons')
      .set('Cookie', await sessionFor(ctx.boss))
      .set('X-Requested-With', 'fetch')
      .send({
        label: `Reason ${randomUUID()}`,
        vendorFeedback: 'Not a fit this time.',
        ...(vendorStatus ? { vendorStatus } : {}),
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    reasonIds.push(res.body.id as string);
    return res.body as { id: string; vendorStatus: string };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.submissionStageChange.deleteMany({
      where: { submission: { candidateId: { in: candidateIds } } },
    });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.rejectionReason.deleteMany({
      where: { id: { in: reasonIds } },
    });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorAgreementAcceptance.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.requirement.deleteMany({
      where: { id: { in: requirementIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('shows a read-only status per candidate from the vendor set, and none before the agency reaches one', async () => {
    const ctx = await setup();
    const rejected = await reason(ctx);
    expect(rejected.vendorStatus).toBe('REJECTED');
    const notInterested = await reason(ctx, 'NOT_INTERESTED');
    const dropped = await reason(ctx, 'DROPPED');
    const cases: [string, Stage[], string | null, string | null][] = [
      ['pending', ['INTERESTED', 'CV_SUBMITTED'], null, null],
      ['scheduled', ['SCREENING', 'INTERVIEW_SCHEDULED'], null, 'SCHEDULED'],
      ['done', ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'], null, 'DONE'],
      ['selected', ['INTERVIEW_COMPLETED', 'SELECTED'], null, 'SELECTED'],
      ['joining', ['SELECTED', 'JOINED'], null, 'JOINING'],
      ['rejected', ['SCREENING', 'DROPPED'], rejected.id, 'REJECTED'],
      [
        'not interested',
        ['SCREENING', 'DROPPED'],
        notInterested.id,
        'NOT_INTERESTED',
      ],
      ['dropped by reason', ['SELECTED', 'DROPPED'], dropped.id, 'DROPPED'],
      ['dropped no reason', ['SELECTED', 'DROPPED'], null, 'DROPPED'],
    ];
    const ids = new Map<string, string>();
    for (const [name, history, reasonId] of cases) {
      ids.set(name, await candidateAt(ctx, history, reasonId));
    }
    const list = await portalGet(ctx.cookie, '/submissions?pageSize=50');
    expect(list.status).toBe(200);
    const items = list.body.items as {
      id: string;
      status: string | null;
      statusLabel: string | null;
    }[];
    for (const [name, , , expected] of cases) {
      const row = items.find((i) => i.id === ids.get(name))!;
      expect(row.status, name).toBe(expected);
      expect(row.statusLabel === null, name).toBe(expected === null);
    }
    // Nothing staff-side leaks.
    expect(JSON.stringify(list.body)).not.toContain('internal staff remark');
  });

  it('gives the status history newest first, folds repeats, hides unmapped steps and staff words, and pages', async () => {
    const ctx = await setup();
    const id = await candidateAt(ctx, [
      'INTERESTED',
      'INTERVIEW_SCHEDULED',
      'INTERVIEW_SCHEDULED',
      'INTERVIEW_COMPLETED',
      'SELECTED',
      'JOINED',
    ]);
    const res = await portalGet(
      ctx.cookie,
      `/submissions/${id}/status-history`,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body.items as Step[]).map((s) => s.status)).toEqual([
      'JOINING',
      'SELECTED',
      'DONE',
      'SCHEDULED',
    ]);
    expect(res.body).toMatchObject({ total: 4, page: 1 });
    expect((res.body.items as Step[])[0].label).toBe('Joining');
    expect(JSON.stringify(res.body)).not.toMatch(/internal|changedBy|note/);
    const second = await portalGet(
      ctx.cookie,
      `/submissions/${id}/status-history?page=2&pageSize=3`,
    );
    expect((second.body.items as Step[]).map((s) => s.status)).toEqual([
      'SCHEDULED',
    ]);
    // A candidate with no vendor-visible step yet has an empty history.
    const early = await candidateAt(ctx, ['INTERESTED']);
    const empty = await portalGet(
      ctx.cookie,
      `/submissions/${early}/status-history`,
    );
    expect(empty.body).toMatchObject({ total: 0, items: [] });
  });

  it('shows only the vendor’s own candidates: another vendor’s or a missing one is 404, a staff session 401', async () => {
    const a = await setup();
    const b = await setup();
    const mine = await candidateAt(a, ['INTERVIEW_SCHEDULED']);
    const theirs = await candidateAt(b, ['INTERVIEW_SCHEDULED']);
    expect(
      (await portalGet(a.cookie, `/submissions/${theirs}/status-history`))
        .status,
    ).toBe(404);
    expect(
      (await portalGet(a.cookie, `/submissions/${randomUUID()}/status-history`))
        .status,
    ).toBe(404);
    expect(
      (await portalGet(a.cookie, `/submissions/${mine}/status-history`)).status,
    ).toBe(200);
    const staff = await http()
      .get(`/api/v1/vendor-portal/submissions/${mine}/status-history`)
      .set('Cookie', await sessionFor(a.boss));
    expect(staff.status).toBe(401);
  });

  it('refuses a vendor request to schedule an interview with 403 and writes nothing', async () => {
    const ctx = await setup();
    const id = await candidateAt(ctx, ['SCREENING']);
    const res = await http()
      .post(`/api/v1/vendor-portal/submissions/${id}/interviews`)
      .set('Cookie', ctx.cookie)
      .set('X-Requested-With', 'fetch')
      .send({ scheduledAt: new Date(Date.now() + 86_400_000).toISOString() });
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/cannot schedule interviews/i);
    expect(
      await prisma.interview.count({
        where: { submission: { candidateId: id } },
      }),
    ).toBe(0);
    // The staff scheduling route is closed to a vendor session too.
    const staffRoute = await http()
      .post('/api/v1/interviews')
      .set('Cookie', ctx.cookie)
      .set('X-Requested-With', 'fetch')
      .send({});
    expect(staffRoute.status).toBe(401);
    // And a recruiter seat is refused as well.
    const seat = await http()
      .post('/api/v1/vendor-portal/seats')
      .set('Cookie', ctx.cookie)
      .set('X-Requested-With', 'fetch')
      .send({
        name: 'Seat',
        email: `seat+${randomUUID()}@agency.test`,
        password: VENDOR_PASSWORD,
      });
    expect(seat.status, JSON.stringify(seat.body)).toBe(201);
    const login = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email: seat.body.email, password: VENDOR_PASSWORD })
      .expect(200);
    const seatCookie = (login.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('fa_vendor_session='))!
      .split(';')[0];
    const asSeat = await http()
      .post(`/api/v1/vendor-portal/submissions/${id}/interviews`)
      .set('Cookie', seatCookie)
      .set('X-Requested-With', 'fetch')
      .send({});
    expect(asSeat.status).toBe(403);
    await prisma.vendorSeatEvent.deleteMany({
      where: { seat: { vendorId: ctx.vendorId } },
    });
  });

  it('lets only the Owner set a rejection reason’s vendor status, and rejects a value outside the set', async () => {
    const ctx = await setup();
    const made = await reason(ctx, 'NOT_INTERESTED');
    const patch = async (who: { id: string; email: string }, body: object) =>
      http()
        .patch(`/api/v1/rejection-reasons/${made.id}`)
        .set('Cookie', await sessionFor(who))
        .set('X-Requested-With', 'fetch')
        .send(body);
    expect(
      (await patch(ctx.boss, { vendorStatus: 'DROPPED' })).body.vendorStatus,
    ).toBe('DROPPED');
    expect((await patch(ctx.boss, { vendorStatus: 'SELECTED' })).status).toBe(
      400,
    );
    expect(
      (await patch(ctx.manager, { vendorStatus: 'REJECTED' })).status,
    ).toBe(403);
  });
});
