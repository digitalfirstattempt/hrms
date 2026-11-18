import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  PASSWORD,
  createDeepa,
  deleteHelperInvoices,
  deleteOwnAgency,
  sessionFor,
  useOwnAgency,
  userIds,
} from './helpers.js';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-1806 (Excel FLOW-016, D-1762): a Recruiter and a vendor see only their own payouts, and a Manager sees all three
// (the client's fee, the vendor payouts and the recruiter incentives) for their own people. Exercises
// `vendorPayoutScope`, `vendorPayoutPortalScope` and `incentiveScope` (the recruiter incentives list).
describe('Payout visibility, FLOW-016 (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const candidateIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let rec: TestUser;
  let otherRec: TestUser;
  const c: Record<string, string> = {};
  let clientId: string;
  let requirementId: string;
  let ruleId: string;
  const vendor: Record<'a' | 'b', string> = { a: '', b: '' };
  const payoutOf: Record<'a' | 'b', string> = { a: '', b: '' };
  const incentiveOf: Record<'rec' | 'otherRec', string> = {
    rec: '',
    otherRec: '',
  };

  async function makeVendor(label: string): Promise<string> {
    const row = await prisma.vendor.create({
      data: {
        agencyId,
        name: `Deepa ${run} ${label} agency`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: manager.id,
        createdById: boss.id,
        payoutKind: 'FLAT',
        payoutFlatPaise: 5_000_000,
        payoutDays: 0,
      },
      select: { id: true },
    });
    vendorIds.push(row.id);
    return row.id;
  }

  /** The payout raised by moving one of the vendor's candidates to Joined. */
  async function payoutFor(vendorId: string): Promise<string> {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId,
        name: `Deepa ${run} ${randomUUID().slice(0, 6)}`,
        phone: randomPhone(),
        ownerId: manager.id,
        vendorId,
        vendorConsentAt: new Date(),
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: manager.id,
        stage: 'SELECTED',
      },
      select: { id: true },
    });
    await post(c.manager, '/joinings', {
      submissionId: submission.id,
      joiningDate: '2026-11-03',
    }).expect(201);
    await post(c.boss, `/submissions/${submission.id}/move`, {
      stage: 'JOINED',
    }).expect(200);
    const found = await prisma.vendorPayout.findFirstOrThrow({
      where: { joining: { submissionId: submission.id } },
      select: { id: true },
    });
    return found.id;
  }

  async function incentiveFor(recipientId: string): Promise<string> {
    const row = await prisma.incentive.create({
      data: {
        ruleId,
        recipientId,
        month: new Date('2026-01-01T00:00:00.000Z'),
        ruleName: `Deepa slab ${run}`,
        kind: 'SLAB',
        ratePaise: 100_000,
        joiningCount: 2,
        amountPaise: 200_000,
        dueOn: new Date('2026-02-01T00:00:00.000Z'),
      },
      select: { id: true },
    });
    return row.id;
  }

  /** A vendor's portal login, signed in: its `fa_vendor_session` cookie. */
  async function vendorCookie(vendorId: string): Promise<string> {
    const email = `deepa.vendor.${randomUUID().slice(0, 8)}@agency.test`;
    await post(c.boss, `/vendors/${vendorId}/login`, {
      email,
      password: PASSWORD,
    }).expect(201);
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0]!;
  }

  const ids = (body: { items: { id: string }[] }) =>
    body.items.map((i) => i.id).sort();

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    // Its own agency: the Owner's lists are agency-wide, so only this file's rows are in them.
    agencyId = await useOwnAgency();
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    rec = await createDeepa('RECRUITER', tl.id);
    otherRec = await createDeepa('RECRUITER', tl.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.tl = await sessionFor(tl);
    c.rec = await sessionFor(rec);
    c.otherRec = await sessionFor(otherRec);
    clientId = (
      await prisma.client.create({
        data: {
          agencyId,
          name: `Deepa ${run} Textiles`,
          managerId: manager.id,
          createdById: boss.id,
          feePaise: 2_500_000,
        },
        select: { id: true },
      })
    ).id;
    requirementId = (
      await prisma.requirement.create({
        data: {
          clientId,
          title: `Telecaller ${run}`,
          createdById: manager.id,
        },
        select: { id: true },
      })
    ).id;
    vendor.a = await makeVendor('first');
    vendor.b = await makeVendor('second');
    payoutOf.a = await payoutFor(vendor.a);
    payoutOf.b = await payoutFor(vendor.b);
    ruleId = (
      await prisma.incentiveRule.create({
        data: {
          agencyId,
          name: `Deepa rule ${run}`,
          roleScope: 'RECRUITER',
          kind: 'PER_JOINING',
          amountPaise: 100_000,
          activeFrom: new Date('2026-01-01T00:00:00.000Z'),
          // Paused: the rows below are made by hand, and an active rule would raise more on the joinings above.
          active: false,
          createdById: boss.id,
        },
        select: { id: true },
      })
    ).id;
    incentiveOf.rec = await incentiveFor(rec.id);
    incentiveOf.otherRec = await incentiveFor(otherRec.id);
  });

  afterAll(async () => {
    await prisma.incentive.deleteMany({ where: { ruleId } });
    await prisma.incentiveRule.deleteMany({ where: { id: ruleId } });
    const joinings = await prisma.joining.findMany({
      where: { submission: { candidateId: { in: candidateIds } } },
      select: { id: true },
    });
    const joiningIds = joinings.map((j) => j.id);
    const where = { payout: { vendorId: { in: vendorIds } } };
    await prisma.vendorPayoutEvent.deleteMany({ where });
    await prisma.vendorPayout.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.joiningChange.deleteMany({
      where: { joiningId: { in: joiningIds } },
    });
    await deleteHelperInvoices(prisma);
    await prisma.joining.deleteMany({ where: { id: { in: joiningIds } } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: { candidateId: { in: candidateIds } } },
    });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.requirement.deleteMany({ where: { clientId } });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.client.deleteMany({ where: { id: clientId } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  it('a Recruiter sees only their own incentive, and no vendor payout', async () => {
    const mine = await get(c.rec, '/incentives?pageSize=100').expect(200);
    expect(ids(mine.body)).toEqual([incentiveOf.rec]);
    const theirs = await get(c.otherRec, '/incentives?pageSize=100').expect(
      200,
    );
    expect(ids(theirs.body)).toEqual([incentiveOf.otherRec]);
    // Asking for a colleague's rows by id still gives only one's own.
    const asked = await get(
      c.rec,
      `/incentives?pageSize=100&recipientId=${otherRec.id}`,
    ).expect(200);
    expect(asked.body.items).toEqual([]);
    for (const who of ['rec', 'tl'] as const) {
      expect((await get(c[who], '/vendor-payouts')).status).toBe(403);
    }
  });

  it('a vendor sees only its own payouts in the portal', async () => {
    const a = await get(
      await vendorCookie(vendor.a),
      '/vendor-portal/payouts?pageSize=100',
    ).expect(200);
    expect(ids(a.body)).toEqual([payoutOf.a]);
    const b = await get(
      await vendorCookie(vendor.b),
      '/vendor-portal/payouts?pageSize=100',
    ).expect(200);
    expect(ids(b.body)).toEqual([payoutOf.b]);
  });

  it('a Manager sees all three: the client fee, every vendor payout and every recruiter incentive of their people', async () => {
    const client = await get(c.manager, `/clients/${clientId}`).expect(200);
    expect(client.body.feePaise).toBe(2_500_000);
    const payouts = await get(c.manager, '/vendor-payouts?pageSize=100').expect(
      200,
    );
    expect(ids(payouts.body)).toEqual([payoutOf.a, payoutOf.b].sort());
    const incentives = await get(c.manager, '/incentives?pageSize=100').expect(
      200,
    );
    expect(ids(incentives.body)).toEqual(
      [incentiveOf.rec, incentiveOf.otherRec].sort(),
    );
  });
});
