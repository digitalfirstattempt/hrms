import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/** Billing cycle, replacement conditions, the per-type field rule and starting terms on create (T-2344, D-22344). */
describe('Client type fields (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;

  const http = () => request(app.getHttpServer());
  const uniqueName = () => `Deepa Textiles ${randomUUID().slice(0, 8)}`;

  async function send(
    user: TestUser,
    method: 'post' | 'patch',
    path: string,
    body: object,
  ) {
    const cookie = await sessionFor(user);
    return http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  }

  async function get(user: TestUser, path: string) {
    const cookie = await sessionFor(user);
    return http().get(`/api/v1${path}`).set('Cookie', cookie);
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    await prisma.clientChange.deleteMany({ where: { client: owned } });
    await prisma.clientCommercialEdit.deleteMany({ where: { client: owned } });
    await prisma.clientApprovalChange.deleteMany({ where: { client: owned } });
    await prisma.clientFeeEdit.deleteMany({ where: { client: owned } });
    await prisma.client.deleteMany({ where: owned });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('saves the billing cycle and replacement conditions, returns them and logs an edit', async () => {
    const made = await send(boss, 'post', '/clients', {
      name: uniqueName(),
      billingCycle: 'MONTHLY',
      replacementConditions: '  Free replacement within 60 days.  ',
    });
    expect(made.status, made.text).toBe(201);
    expect(made.body).toMatchObject({
      billingCycle: 'MONTHLY',
      replacementConditions: 'Free replacement within 60 days.',
      approvalStatus: 'PENDING',
      status: 'ON_HOLD',
    });
    const edited = await send(boss, 'patch', `/clients/${made.body.id}`, {
      billingCycle: 'QUARTERLY',
      replacementConditions: '',
    });
    expect(edited.status, edited.text).toBe(200);
    const read = await get(boss, `/clients/${made.body.id}`);
    expect(read.body).toMatchObject({
      billingCycle: 'QUARTERLY',
      replacementConditions: null,
    });
    const edits = await get(boss, `/clients/${made.body.id}/commercial-edits`);
    expect(edits.status).toBe(200);
    const byField = Object.fromEntries(
      (
        edits.body.items as {
          field: string;
          fromValue: string | null;
          toValue: string | null;
        }[]
      ).map((e) => [e.field, e]),
    );
    expect(byField.billingCycle).toMatchObject({
      fromValue: 'MONTHLY',
      toValue: 'QUARTERLY',
    });
    expect(byField.replacementConditions).toMatchObject({
      fromValue: 'Free replacement within 60 days.',
      toValue: null,
    });
  });

  it('refuses an unknown billing cycle and replacement conditions over 2000 characters', async () => {
    const bad = await send(boss, 'post', '/clients', {
      name: uniqueName(),
      billingCycle: 'WEEKLY',
    });
    expect(bad.status).toBe(400);
    expect(bad.body.fields.billingCycle).toBeDefined();
    const long = await send(boss, 'post', '/clients', {
      name: uniqueName(),
      replacementConditions: 'x'.repeat(2001),
    });
    expect(long.status).toBe(400);
    expect(long.body.fields.replacementConditions).toBeDefined();
  });

  it.each([
    ['feeModel', 'PER_SELECTION', 'Fee model'],
    ['targetJoinings', 5, 'Target joinings'],
    ['replacementDeadlineDays', 30, 'Replacement deadline days'],
    ['replacementConditions', 'Within 30 days', 'Replacement conditions'],
  ])(
    'refuses %s on a Payroll Staffing client, on create and edit',
    async (field, value, label) => {
      const sentence = `${label} is for recruitment clients. Leave it empty on a Payroll Staffing client.`;
      const created = await send(boss, 'post', '/clients', {
        name: uniqueName(),
        serviceType: 'PAYROLL_STAFFING',
        [field]: value,
      });
      expect(created.status).toBe(400);
      expect(created.body.message).toBe(sentence);
      const ok = await send(boss, 'post', '/clients', {
        name: uniqueName(),
        serviceType: 'PAYROLL_STAFFING',
        // The form's defaults pass: the default fee model and empty fields.
        feeModel: 'PER_JOINING',
        targetJoinings: null,
        billingCycle: 'MONTHLY',
        sourcingFeePaise: 500000,
      });
      expect(ok.status, ok.text).toBe(201);
      const edited = await send(boss, 'patch', `/clients/${ok.body.id}`, {
        [field]: value,
      });
      expect(edited.status).toBe(400);
      expect(edited.body.message).toBe(sentence);
    },
  );

  it('refuses a change to Payroll Staffing that leaves a recruitment-only value, and accepts it once cleared', async () => {
    const made = await send(boss, 'post', '/clients', {
      name: uniqueName(),
      targetJoinings: 10,
    });
    expect(made.status, made.text).toBe(201);
    const refused = await send(boss, 'patch', `/clients/${made.body.id}`, {
      serviceType: 'PAYROLL_STAFFING',
    });
    expect(refused.status).toBe(400);
    expect(refused.body.message).toMatch(
      /^Target joinings is for recruitment clients\./,
    );
    const cleared = await send(boss, 'patch', `/clients/${made.body.id}`, {
      serviceType: 'PAYROLL_STAFFING',
      targetJoinings: null,
    });
    expect(cleared.status, cleared.text).toBe(200);
    expect(cleared.body.serviceType).toBe('PAYROLL_STAFFING');
  });

  it('lets a Both client hold every field', async () => {
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: uniqueName(),
        managerId: boss.id,
        createdById: boss.id,
        serviceType: 'BOTH',
      },
      select: { id: true },
    });
    const edited = await send(boss, 'patch', `/clients/${client.id}`, {
      feeModel: 'PER_SELECTION',
      targetJoinings: 3,
      replacementDeadlineDays: 45,
      replacementConditions: 'One free replacement.',
      billingCycle: 'ON_JOINING',
    });
    expect(edited.status, edited.text).toBe(200);
    expect(edited.body).toMatchObject({
      feeModel: 'PER_SELECTION',
      targetJoinings: 3,
      replacementConditions: 'One free replacement.',
      billingCycle: 'ON_JOINING',
    });
  });

  it('the Owner creates a payroll client with starting terms: snapshot and baseline revision, still pending', async () => {
    const made = await send(boss, 'post', '/clients', {
      name: uniqueName(),
      serviceType: 'PAYROLL_STAFFING',
      commercial: { model: 'PER_HEAD', feePaise: 150000 },
    });
    expect(made.status, made.text).toBe(201);
    expect(made.body).toMatchObject({
      approvalStatus: 'PENDING',
      status: 'ON_HOLD',
      feePaise: 150000,
    });
    const terms = await get(boss, `/clients/${made.body.id}/commercial-terms`);
    expect(terms.status, terms.text).toBe(200);
    expect(terms.body).toMatchObject({
      model: 'PER_HEAD',
      feePaise: 150000,
      version: 1,
    });
    const revisions = await prisma.clientFeeRevision.findMany({
      where: { clientId: made.body.id },
      select: { status: true, model: true, feePaise: true },
    });
    expect(revisions).toEqual([
      { status: 'APPROVED', model: 'PER_HEAD', feePaise: 150000 },
    ]);
  });

  it('a payroll client created without terms gets no recruitment terms, snapshot or fee model (T-2344c, D-22344c)', async () => {
    const made = await send(boss, 'post', '/clients', {
      name: uniqueName(),
      serviceType: 'PAYROLL_STAFFING',
    });
    expect(made.status, made.text).toBe(201);
    expect(made.body).toMatchObject({ feeModel: null, feePaise: null });
    const id = made.body.id as string;
    const read = await get(boss, `/clients/${id}`);
    expect(read.status, read.text).toBe(200);
    expect(read.body.feeModel).toBeNull();
    const terms = await get(boss, `/clients/${id}/commercial-terms`);
    expect(terms.status, terms.text).toBe(200);
    expect(terms.body).toMatchObject({
      model: 'PER_HEAD',
      feePaise: null,
      feeBasisPoints: null,
      minFeePaise: null,
      feeBase: null,
      version: 0,
    });
    expect(
      await prisma.clientCommercialSnapshot.count({ where: { clientId: id } }),
    ).toBe(0);
    expect(
      await prisma.clientFeeRevision.count({ where: { clientId: id } }),
    ).toBe(0);
    const history = await get(boss, `/clients/${id}/commercial-terms/history`);
    expect(history.status, history.text).toBe(200);
    expect(history.body.total).toBe(0);
    const quote = await get(
      boss,
      `/clients/${id}/commercial-terms/staffing-quote?month=2026-10`,
    );
    expect(quote.status, quote.text).toBe(400);
    // The column default stays on the row, hidden; an edit that leaves the fee model out is accepted.
    const edited = await send(boss, 'patch', `/clients/${id}`, {
      billingCycle: 'MONTHLY',
    });
    expect(edited.status, edited.text).toBe(200);
    expect(edited.body.feeModel).toBeNull();
  });

  it('refuses a fee on a payroll client created without terms, so it never becomes an unapproved per-head rate (T-2344c)', async () => {
    const name = uniqueName();
    for (const caller of [boss, manager]) {
      const made = await send(caller, 'post', '/clients', {
        name,
        serviceType: 'PAYROLL_STAFFING',
        feePaise: 500000,
      });
      expect(made.status, made.text).toBe(400);
      expect(made.body.message).toMatch(/set in its commercial terms/);
    }
    expect(await prisma.client.count({ where: { name } })).toBe(0);
    // An empty fee is no fee: the client is made with the placeholder and no amounts.
    const blank = await send(boss, 'post', '/clients', {
      name,
      serviceType: 'PAYROLL_STAFFING',
      feePaise: null,
    });
    expect(blank.status, blank.text).toBe(201);
    expect(blank.body.feePaise).toBeNull();
    // With starting terms the fee is the terms' own.
    const withTerms = await send(boss, 'post', '/clients', {
      name: uniqueName(),
      serviceType: 'PAYROLL_STAFFING',
      commercial: { model: 'PER_HEAD', feePaise: 150000 },
    });
    expect(withTerms.status, withTerms.text).toBe(201);
    expect(withTerms.body.feePaise).toBe(150000);
  });

  it('a recruitment client created without terms keeps the recruitment defaults (T-2344c)', async () => {
    const made = await send(boss, 'post', '/clients', {
      name: uniqueName(),
      feePaise: 500000,
    });
    expect(made.status, made.text).toBe(201);
    expect(made.body.feeModel).toBe('PER_JOINING');
    const terms = await get(boss, `/clients/${made.body.id}/commercial-terms`);
    expect(terms.status, terms.text).toBe(200);
    expect(terms.body).toMatchObject({
      model: 'FLAT',
      feePaise: 500000,
      version: 1,
    });
  });

  it('refuses starting terms from a Manager, so creating and then approving their own client sets no terms', async () => {
    const name = uniqueName();
    const withTerms = await send(manager, 'post', '/clients', {
      name,
      commercial: {
        model: 'SLAB',
        slabs: [{ upToCtcPaise: null, flatPaise: 100, basisPoints: null }],
      },
    });
    expect(withTerms.status).toBe(403);
    expect(withTerms.body.message).toMatch(/Only the Owner/);
    expect(await prisma.client.count({ where: { name } })).toBe(0);

    const made = await send(manager, 'post', '/clients', { name });
    expect(made.status, made.text).toBe(201);
    const approved = await send(
      manager,
      'post',
      `/clients/${made.body.id}/approval`,
      { decision: 'APPROVED' },
    );
    expect(approved.status, approved.text).toBe(200);
    expect(approved.body.approvalStatus).toBe('APPROVED');
    const row = await prisma.client.findUniqueOrThrow({
      where: { id: made.body.id },
      select: { commercialModel: true, feeRules: true },
    });
    expect(row.commercialModel).toBe('FLAT');
    expect(row.feeRules).toBeNull();
  });

  it('refuses starting terms of the other family, invalid terms and a fee given twice', async () => {
    const slab = await send(boss, 'post', '/clients', {
      name: uniqueName(),
      serviceType: 'PAYROLL_STAFFING',
      commercial: {
        model: 'SLAB',
        slabs: [{ upToCtcPaise: null, flatPaise: 100, basisPoints: null }],
      },
    });
    expect(slab.status).toBe(400);
    expect(slab.body.message).toMatch(/is a recruitment fee\./);
    const retainer = await send(boss, 'post', '/clients', {
      name: uniqueName(),
      commercial: { model: 'RETAINER', feePaise: 100 },
    });
    expect(retainer.status).toBe(400);
    expect(retainer.body.message).toMatch(/is a payroll staffing fee\./);
    const twice = await send(boss, 'post', '/clients', {
      name: uniqueName(),
      feePaise: 500,
      commercial: { model: 'FLAT', feePaise: 400 },
    });
    expect(twice.status).toBe(400);
    const badModel = await send(boss, 'post', '/clients', {
      name: uniqueName(),
      commercial: { model: 'BARTER' },
    });
    expect(badModel.status).toBe(400);
    const percent = await send(boss, 'post', '/clients', {
      name: uniqueName(),
      commercial: { model: 'PERCENT_OF_CTC', feeBasisPoints: 833 },
    });
    expect(percent.status, percent.text).toBe(201);
  });

  it('still refuses Active on create, with terms too, and takes no terms on an edit', async () => {
    const active = await send(boss, 'post', '/clients', {
      name: uniqueName(),
      status: 'ACTIVE',
      commercial: { model: 'FLAT', feePaise: 100 },
    });
    expect(active.status).toBe(409);
    const made = await send(boss, 'post', '/clients', { name: uniqueName() });
    const edit = await send(boss, 'patch', `/clients/${made.body.id}`, {
      commercial: { model: 'FLAT', feePaise: 100 },
    });
    expect(edit.status).toBe(400);
  });
});
