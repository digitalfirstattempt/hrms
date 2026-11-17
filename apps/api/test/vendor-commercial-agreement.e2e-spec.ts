import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
  testPlanSortOrder,
} from './helpers.js';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

type Version = {
  id: string;
  version: number;
  effectiveFrom: string;
  state: string;
  payoutKind: string;
  payoutFlatPaise: number | null;
  payoutBasisPoints: number | null;
  payoutDays: number;
  replacementDays: number | null;
  canVoid: boolean;
  voidedAt: string | null;
  voidReason: string | null;
};

const PDF = Buffer.from('%PDF-1.7\nDeepa signed agreement\n%%EOF\n');

type PayoutBody = {
  id: string;
  amountPaise: number;
  dueOn: string;
  replacementEndsOn: string | null;
  agreementVersion: number | null;
};

// T-847 (F-114, D-330, D-331): versioned commercial agreement, read by payout raising, the forecast and the payout list.
describe('Vendor commercial agreement (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const candidateIds: string[] = [];
  const agencyIds: string[] = [];
  const planIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  let boss: TestUser;
  let manager: TestUser;
  const c: Record<string, string> = {};
  let clientId: string;
  let requirementId: string;

  const FLAT = {
    payoutKind: 'FLAT',
    payoutFlatPaise: 7_000_000,
    payoutDays: 10,
    replacementDays: 30,
  };

  async function newVendor(
    terms: object = {
      payoutKind: 'FLAT',
      payoutFlatPaise: 5_000_000,
      payoutDays: 0,
    },
  ): Promise<string> {
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} agency ${vendorIds.length}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: manager.id,
        createdById: boss.id,
        ...terms,
      },
      select: { id: true },
    });
    vendorIds.push(vendor.id);
    return vendor.id;
  }

  const versions = async (vendorId: string, cookie = c.boss) =>
    (await get(cookie, `/vendors/${vendorId}/agreements`).expect(200)).body
      .items as Version[];

  /** A selected candidate of the vendor, with a scheduled joining on `joiningDate`. */
  async function selected(
    vendorId: string,
    joiningDate: string,
  ): Promise<string> {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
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
      joiningDate,
    }).expect(201);
    return submission.id;
  }

  async function joined(
    vendorId: string,
    joiningDate: string,
  ): Promise<PayoutBody> {
    const submissionId = await selected(vendorId, joiningDate);
    await post(c.boss, `/submissions/${submissionId}/move`, {
      stage: 'JOINED',
    }).expect(200);
    const found = await prisma.vendorPayout.findFirstOrThrow({
      where: { joining: { submissionId } },
      select: { id: true },
    });
    const read = await get(
      c.boss,
      `/vendor-payouts?vendorId=${vendorId}&pageSize=100`,
    );
    return (read.body.items as PayoutBody[]).find((p) => p.id === found.id)!;
  }

  let uploadDir: string;
  const previousUploadDir = process.env.UPLOAD_DIR;

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t1006-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    const other = await createDeepa('MANAGER', boss.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.other = await sessionFor(other);
    c.accounts = await sessionFor(accounts);
    c.tl = await sessionFor(tl);
    c.recruiter = await sessionFor(recruiter);
    clientId = (
      await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} Textiles`,
          managerId: manager.id,
          createdById: boss.id,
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
  });

  afterAll(async () => {
    const joinings = await prisma.joining.findMany({
      where: { submission: { candidateId: { in: candidateIds } } },
      select: { id: true },
    });
    const joiningIds = joinings.map((j) => j.id);
    const where = { payout: { vendorId: { in: vendorIds } } };
    await prisma.vendorPayoutPayment.deleteMany({ where });
    await prisma.vendorPayoutAdjustment.deleteMany({ where });
    await prisma.vendorPayoutEvent.deleteMany({ where });
    await prisma.vendorPayout.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.joiningChange.deleteMany({
      where: { joiningId: { in: joiningIds } },
    });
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
    await prisma.vendorAgreementEvent.deleteMany({
      where: { agreement: { vendorId: { in: vendorIds } } },
    });
    await prisma.vendorCommercialAgreement.deleteMany({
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
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await prisma.subscriptionPlan.deleteMany({
      where: { id: { in: planIds } },
    });
    await app.close();
    await rm(uploadDir, { recursive: true, force: true });
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
  });

  it('limits the routes by role and by the vendor scope', async () => {
    const id = await newVendor();
    for (const cookie of [c.boss, c.manager, c.accounts]) {
      await get(cookie, `/vendors/${id}/agreements`).expect(200);
    }
    for (const cookie of [c.tl, c.recruiter]) {
      await get(cookie, `/vendors/${id}/agreements`).expect(403);
      await post(cookie, `/vendors/${id}/agreements`, {
        effectiveFrom: '2026-01-01',
        ...FLAT,
      }).expect(403);
    }
    await post(c.accounts, `/vendors/${id}/agreements`, {
      effectiveFrom: '2026-01-01',
      ...FLAT,
    }).expect(403);
    // A Manager who does not manage the vendor gets 404, never 403.
    await get(c.other, `/vendors/${id}/agreements`).expect(404);
    await post(c.other, `/vendors/${id}/agreements`, {
      effectiveFrom: '2026-01-01',
      ...FLAT,
    }).expect(404);
    await get(c.boss, `/vendors/${randomUUID()}/agreements`).expect(404);
  });

  it('refuses terms that do not hold together, with the sentence by the field', async () => {
    const id = await newVendor();
    const body = { effectiveFrom: '2026-01-01', ...FLAT };
    const percentNoRate = await post(c.boss, `/vendors/${id}/agreements`, {
      ...body,
      payoutKind: 'PERCENT_OF_CTC',
      payoutFlatPaise: null,
    }).expect(400);
    expect(percentNoRate.body.fields.payoutBasisPoints).toBeDefined();
    const flatWithPercent = await post(c.boss, `/vendors/${id}/agreements`, {
      ...body,
      payoutBasisPoints: 500,
    }).expect(400);
    expect(flatWithPercent.body.fields.payoutBasisPoints).toBeDefined();
    await post(c.boss, `/vendors/${id}/agreements`, {
      ...body,
      payoutDays: undefined,
    }).expect(400);
    await post(c.boss, `/vendors/${id}/agreements`, {
      ...body,
      payoutDays: 4000,
    }).expect(400);
    await post(c.boss, `/vendors/${id}/agreements`, {
      ...body,
      effectiveFrom: '2026-02-30',
    }).expect(400);
    await post(c.boss, `/vendors/${id}/agreements`, {
      ...body,
      owner: 'x',
    }).expect(400);
    expect(await versions(id)).toHaveLength(0);
  });

  it('adds versions in order, numbers them, and shows each one’s state', async () => {
    const id = await newVendor();
    const first = await post(c.manager, `/vendors/${id}/agreements`, {
      effectiveFrom: '2026-01-01',
      ...FLAT,
      note: 'Signed in January.',
    }).expect(201);
    expect(first.body).toMatchObject({
      version: 1,
      state: 'IN_FORCE',
      canVoid: false,
      payoutFlatPaise: 7_000_000,
      note: 'Signed in January.',
    });
    const second = await post(c.boss, `/vendors/${id}/agreements`, {
      effectiveFrom: '2099-01-01',
      payoutKind: 'PERCENT_OF_CTC',
      payoutBasisPoints: 833,
      payoutDays: 45,
    }).expect(201);
    expect(second.body).toMatchObject({
      version: 2,
      state: 'UPCOMING',
      canVoid: true,
      replacementDays: null,
    });
    // Not after the latest version's start day: refused, same day too.
    for (const day of ['2099-01-01', '2050-01-01']) {
      const refused = await post(c.boss, `/vendors/${id}/agreements`, {
        effectiveFrom: day,
        ...FLAT,
      }).expect(400);
      expect(refused.body.fields.effectiveFrom[0]).toContain('after');
    }
    const list = await versions(id, c.accounts);
    expect(list.map((v) => [v.version, v.state])).toEqual([
      [2, 'UPCOMING'],
      [1, 'IN_FORCE'],
    ]);
    // A later version that has started replaces the earlier one.
    const third = await prisma.vendorCommercialAgreement.create({
      data: {
        vendorId: id,
        version: 3,
        effectiveFrom: new Date('2026-06-01T00:00:00.000Z'),
        payoutKind: 'FLAT',
        payoutFlatPaise: 1,
        payoutDays: 1,
        createdById: boss.id,
      },
      select: { id: true },
    });
    expect((await versions(id)).map((v) => [v.version, v.state])).toEqual([
      [2, 'UPCOMING'],
      [3, 'IN_FORCE'],
      [1, 'SUPERSEDED'],
    ]);
    await prisma.vendorCommercialAgreement.delete({ where: { id: third.id } });
    // Both creates left one CREATED event each.
    const events = await prisma.vendorAgreementEvent.findMany({
      where: { agreement: { vendorId: id } },
      select: { kind: true, byId: true },
    });
    expect(events.map((e) => e.kind)).toEqual(['CREATED', 'CREATED']);
    expect(events.map((e) => e.byId).sort()).toEqual(
      [manager.id, boss.id].sort(),
    );
  });

  it('two writers adding the same start day: one wins, the other is refused', async () => {
    const id = await newVendor();
    const results = await Promise.all(
      [1, 2].map(() =>
        post(c.boss, `/vendors/${id}/agreements`, {
          effectiveFrom: '2026-03-01',
          ...FLAT,
        }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(await versions(id)).toHaveLength(1);
  });

  it('prices a payout under the version in force on the joining day, and keeps it', async () => {
    const id = await newVendor();
    await post(c.boss, `/vendors/${id}/agreements`, {
      effectiveFrom: '2026-01-01',
      ...FLAT,
    }).expect(201);
    const p = await joined(id, '2026-11-03');
    expect(p).toMatchObject({
      amountPaise: 7_000_000,
      dueOn: '2026-11-13',
      replacementEndsOn: '2026-12-03',
      agreementVersion: 1,
    });
    // The payout carries the version it was raised under; a later version does not change it.
    await post(c.boss, `/vendors/${id}/agreements`, {
      effectiveFrom: '2026-11-04',
      payoutKind: 'FLAT',
      payoutFlatPaise: 9_000_000,
      payoutDays: 0,
    }).expect(201);
    const row = await prisma.vendorPayout.findUniqueOrThrow({
      where: { id: p.id },
      select: { agreementId: true, amountPaise: true },
    });
    expect(row.agreementId).not.toBeNull();
    expect(row.amountPaise).toBe(7_000_000);
    // A later joining is paid under the new version.
    const later = await joined(id, '2026-11-05');
    expect(later).toMatchObject({
      amountPaise: 9_000_000,
      replacementEndsOn: null,
      agreementVersion: 2,
    });
  });

  it('carries payout conditions on a version and copies them to the payout it prices (T-1004)', async () => {
    const id = await newVendor();
    await post(c.boss, `/vendors/${id}/agreements`, {
      effectiveFrom: '2026-01-01',
      ...FLAT,
      requireClientPaid: false,
      minSeatDays: 45,
    }).expect(201);
    const listed = await versions(id);
    expect(listed[0]).toMatchObject({
      requireClientPaid: false,
      minSeatDays: 45,
    });
    await post(c.boss, `/vendors/${id}/agreements`, {
      effectiveFrom: '2026-01-02',
      ...FLAT,
      minSeatDays: -1,
    }).expect(400);
    const p = await joined(id, '2026-11-03');
    const row = await prisma.vendorPayout.findUniqueOrThrow({
      where: { id: p.id },
      select: { needsClientPaid: true, seatEligibleOn: true },
    });
    expect(row.needsClientPaid).toBe(false);
    expect(row.seatEligibleOn?.toISOString().slice(0, 10)).toBe('2026-12-18');
    // A version that says nothing keeps the usual rule: the client pays first, no minimum.
    const plain = await newVendor();
    await post(c.boss, `/vendors/${plain}/agreements`, {
      effectiveFrom: '2026-01-01',
      ...FLAT,
    }).expect(201);
    expect((await versions(plain))[0]).toMatchObject({
      requireClientPaid: true,
      minSeatDays: null,
    });
  });

  it('uses the vendor’s standard terms where no version covers the joining day', async () => {
    const id = await newVendor({
      payoutKind: 'FLAT',
      payoutFlatPaise: 5_000_000,
      payoutDays: 0,
      replacementDays: 15,
    });
    await post(c.boss, `/vendors/${id}/agreements`, {
      effectiveFrom: '2026-12-01',
      ...FLAT,
    }).expect(201);
    const p = await joined(id, '2026-11-03');
    expect(p).toMatchObject({
      amountPaise: 5_000_000,
      dueOn: '2026-11-03',
      replacementEndsOn: '2026-11-18',
      agreementVersion: null,
    });
  });

  it('raises a payout for a vendor that has only an agreement and no standard terms', async () => {
    const id = await newVendor({});
    await post(c.boss, `/vendors/${id}/agreements`, {
      effectiveFrom: '2026-01-01',
      payoutKind: 'PERCENT_OF_CTC',
      payoutBasisPoints: 1000,
      payoutDays: 5,
    }).expect(201);
    const submissionId = await selected(id, '2026-11-03');
    await prisma.joining.updateMany({
      where: { submissionId },
      data: { annualCtcPaise: 30_000_000 },
    });
    const forecast = await get(
      c.boss,
      `/vendor-payouts/forecast?vendorId=${id}`,
    ).expect(200);
    expect(forecast.body.items).toHaveLength(1);
    expect(forecast.body.items[0]).toMatchObject({
      kind: 'PERCENT_OF_CTC',
      basisPoints: 1000,
      expectedPaise: 3_000_000,
      expectedDueOn: '2026-11-08',
    });
    await post(c.boss, `/submissions/${submissionId}/move`, {
      stage: 'JOINED',
    }).expect(200);
    const payout = await prisma.vendorPayout.findFirstOrThrow({
      where: { joining: { submissionId } },
      select: { amountPaise: true, agreementId: true },
    });
    expect(payout).toMatchObject({ amountPaise: 3_000_000 });
    expect(payout.agreementId).not.toBeNull();
  });

  it('voids a version that has not started, once, with a reason and an audit row', async () => {
    const id = await newVendor();
    const started = (
      await post(c.boss, `/vendors/${id}/agreements`, {
        effectiveFrom: '2026-01-01',
        ...FLAT,
      }).expect(201)
    ).body as Version;
    const future = (
      await post(c.boss, `/vendors/${id}/agreements`, {
        effectiveFrom: '2099-01-01',
        ...FLAT,
      }).expect(201)
    ).body as Version;
    const path = (v: Version) => `/vendors/${id}/agreements/${v.id}/void`;
    await post(c.boss, path(started), { reason: 'Mistake.' }).expect(409);
    await post(c.accounts, path(future), { reason: 'Mistake.' }).expect(403);
    await post(c.other, path(future), { reason: 'Mistake.' }).expect(404);
    await post(c.boss, path(future), { reason: '  ' }).expect(400);
    const voided = await post(c.manager, path(future), {
      reason: 'Signed with the wrong rate.',
    }).expect(200);
    expect(voided.body).toMatchObject({
      state: 'VOIDED',
      canVoid: false,
      voidReason: 'Signed with the wrong rate.',
    });
    await post(c.boss, path(future), { reason: 'Again.' }).expect(409);
    await post(c.boss, `/vendors/${id}/agreements/${randomUUID()}/void`, {
      reason: 'x',
    }).expect(404);
    // A voided start day can be used again, and numbering goes on.
    const again = await post(c.boss, `/vendors/${id}/agreements`, {
      effectiveFrom: '2099-01-01',
      ...FLAT,
    }).expect(201);
    expect(again.body.version).toBe(3);
    const events = await prisma.vendorAgreementEvent.findMany({
      where: { agreementId: future.id },
      select: { kind: true, note: true, byId: true },
      orderBy: { createdAt: 'asc' },
    });
    expect(events).toEqual([
      { kind: 'CREATED', note: null, byId: boss.id },
      { kind: 'VOIDED', note: 'Signed with the wrong rate.', byId: manager.id },
    ]);
    const audit = await get(
      c.boss,
      `/audit-events?area=VENDORS&pageSize=100`,
    ).expect(200);
    expect(
      (audit.body.items as { action: string }[]).some((i) =>
        i.action.startsWith('Vendor agreement'),
      ),
    ).toBe(true);
  });

  it('will not void a version a payout was raised under', async () => {
    const id = await newVendor();
    const version = (
      await post(c.boss, `/vendors/${id}/agreements`, {
        effectiveFrom: '2099-01-01',
        ...FLAT,
      }).expect(201)
    ).body as Version;
    // A joining on a far-future day is paid under the not-yet-started version.
    const p = await joined(id, '2099-02-01');
    expect(p.agreementVersion).toBe(1);
    const listed = (await versions(id))[0];
    expect(listed.canVoid).toBe(false);
    await post(c.boss, `/vendors/${id}/agreements/${version.id}/void`, {
      reason: 'Mistake.',
    }).expect(409);
  });

  const putFile = (
    cookie: string,
    vendorId: string,
    versionId: string,
    data: Buffer = PDF,
    name = 'Deepa.pdf',
  ) =>
    http()
      .put(`/api/v1/vendors/${vendorId}/agreements/${versionId}/file`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', data, name);

  it('attaches, replaces and downloads the signed PDF of a version, within role and scope (T-1006)', async () => {
    const id = await newVendor();
    const v1 = (
      await post(c.boss, `/vendors/${id}/agreements`, {
        effectiveFrom: '2099-03-01',
        ...FLAT,
      }).expect(201)
    ).body as Version & { pdf: unknown };
    expect(v1.pdf).toBeNull();
    const path = `/vendors/${id}/agreements/${v1.id}/file`;
    await get(c.boss, path).expect(404);

    // Role and scope.
    await putFile(c.accounts, id, v1.id).expect(403);
    await putFile(c.recruiter, id, v1.id).expect(403);
    await putFile(c.other, id, v1.id).expect(404);
    await get(c.other, path).expect(404);
    await get(c.tl, path).expect(403);

    // Bad files.
    await putFile(
      c.manager,
      id,
      v1.id,
      Buffer.from('not a pdf'),
      'x.pdf',
    ).expect(400);
    await putFile(c.manager, id, v1.id, Buffer.alloc(0), 'x.pdf').expect(400);

    const saved = await putFile(c.manager, id, v1.id).expect(200);
    expect(saved.body.fileName).toBe('Deepa.pdf');
    expect(saved.body.sizeBytes).toBe(PDF.length);
    for (const cookie of [c.boss, c.manager, c.accounts]) {
      const res = await get(cookie, path).expect(200);
      expect(res.headers['content-type']).toContain('application/pdf');
    }
    const listed = (await versions(id))[0] as Version & {
      pdf: { fileName: string } | null;
    };
    expect(listed.pdf?.fileName).toBe('Deepa.pdf');

    // Replace: the old file is removed, the new one is kept.
    const before = await prisma.vendorCommercialAgreement.findUniqueOrThrow({
      where: { id: v1.id },
      select: { pdfKey: true },
    });
    expect(await exists(before.pdfKey!)).toBe(true);
    const bigger = Buffer.concat([PDF, Buffer.from('more')]);
    const again = await putFile(
      c.boss,
      id,
      v1.id,
      bigger,
      'Deepa v2.pdf',
    ).expect(200);
    expect(again.body.sizeBytes).toBe(bigger.length);
    const after = await prisma.vendorCommercialAgreement.findUniqueOrThrow({
      where: { id: v1.id },
      select: { pdfKey: true },
    });
    expect(after.pdfKey).not.toBe(before.pdfKey);
    expect(await exists(before.pdfKey!)).toBe(false);
    expect(await exists(after.pdfKey!)).toBe(true);

    // A vendor id that is not the version's vendor is 404.
    const otherVendor = await newVendor();
    await get(
      c.boss,
      `/vendors/${otherVendor}/agreements/${v1.id}/file`,
    ).expect(404);
    await putFile(c.boss, otherVendor, v1.id).expect(404);

    // A voided version takes no file.
    await post(c.boss, `/vendors/${id}/agreements/${v1.id}/void`, {
      reason: 'Mistake.',
    }).expect(200);
    await putFile(c.boss, id, v1.id).expect(400);
  });

  const exists = (key: string) =>
    stat(join(uploadDir, key)).then(
      () => true,
      () => false,
    );

  it('refuses a signed PDF over the plan storage allowance and keeps the version and the files as they were (T-1006)', async () => {
    const plan = await prisma.subscriptionPlan.create({
      data: {
        code: `T1006_${randomUUID().slice(0, 8)}`,
        name: 'Deepa test plan',
        description: 'Test plan',
        monthlyPaise: 0,
        yearlyPaise: 0,
        sortOrder: testPlanSortOrder(),
        active: false,
        maxStorageMb: 0,
      },
    });
    planIds.push(plan.id);
    const agency = await prisma.agency.create({
      data: { name: 'Deepa T1006' },
    });
    agencyIds.push(agency.id);
    const now = new Date();
    await prisma.agencySubscription.create({
      data: {
        agencyId: agency.id,
        planId: plan.id,
        interval: 'MONTHLY',
        status: 'ACTIVE',
        pricePaise: 0,
        currentPeriodStart: now,
        currentPeriodEnd: new Date(now.getTime() + 30 * 86_400_000),
      },
    });
    const owner = await createDeepa('BOSS', null, { agencyId: agency.id });
    const cookie = await sessionFor(owner);
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: agency.id,
        name: `Deepa ${run} quota agency`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: owner.id,
        createdById: owner.id,
      },
      select: { id: true },
    });
    vendorIds.push(vendor.id);
    const version = await prisma.vendorCommercialAgreement.create({
      data: {
        vendorId: vendor.id,
        version: 1,
        effectiveFrom: new Date('2099-03-01'),
        payoutKind: 'FLAT',
        payoutFlatPaise: 7_000_000,
        payoutDays: 10,
        createdById: owner.id,
      },
      select: { id: true },
    });
    const dirBefore = await readdir(uploadDir);

    // No room: refused, nothing attached, no stray file left behind.
    const refused = await putFile(cookie, vendor.id, version.id).expect(402);
    expect(refused.body.kind).toBe('STORAGE_BYTES');
    expect(
      (
        await prisma.vendorCommercialAgreement.findUniqueOrThrow({
          where: { id: version.id },
          select: { pdfKey: true },
        })
      ).pdfKey,
    ).toBeNull();
    expect(await readdir(uploadDir)).toEqual(dirBefore);

    // A PDF already attached stays when a bigger one is refused.
    const oldKey = `${randomUUID()}.pdf`;
    await writeFile(join(uploadDir, oldKey), PDF);
    await prisma.vendorCommercialAgreement.update({
      where: { id: version.id },
      data: {
        pdfKey: oldKey,
        pdfFileName: 'Deepa.pdf',
        pdfMimeType: 'application/pdf',
        pdfSizeBytes: PDF.length,
        pdfUploadedAt: new Date(),
      },
    });
    const dirWith = await readdir(uploadDir);
    await putFile(
      cookie,
      vendor.id,
      version.id,
      Buffer.concat([PDF, Buffer.from('more')]),
    ).expect(402);
    const kept = await prisma.vendorCommercialAgreement.findUniqueOrThrow({
      where: { id: version.id },
      select: { pdfKey: true, pdfSizeBytes: true },
    });
    expect(kept).toEqual({ pdfKey: oldKey, pdfSizeBytes: PDF.length });
    expect(await exists(oldKey)).toBe(true);
    expect(await readdir(uploadDir)).toEqual(dirWith);
  });

  it('shows the vendor the version a payout was raised under and its signed PDF, only its own (T-1006)', async () => {
    const id = await newVendor();
    const v1 = (
      await post(c.boss, `/vendors/${id}/agreements`, {
        effectiveFrom: '2099-04-01',
        ...FLAT,
      }).expect(201)
    ).body as Version;
    const withPdf = await joined(id, '2099-05-01');
    expect(withPdf.agreementVersion).toBe(1);

    const email = `deepa.vendor.${randomUUID().slice(0, 8)}@agency.test`;
    const password = 'Deepa-portal-pass-1';
    await post(c.boss, `/vendors/${id}/login`, { email, password }).expect(201);
    const login = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password })
      .expect(200);
    const vendorCookie = (login.headers['set-cookie'] as unknown as string[])
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0];

    type Portal = {
      id: string;
      agreementVersion: number | null;
      hasAgreementPdf: boolean;
    };
    const mine = async () =>
      (
        (
          await get(vendorCookie, '/vendor-portal/payouts?pageSize=100').expect(
            200,
          )
        ).body.items as Portal[]
      ).find((i) => i.id === withPdf.id)!;
    expect(await mine()).toMatchObject({
      agreementVersion: 1,
      hasAgreementPdf: false,
    });
    await get(
      vendorCookie,
      `/vendor-portal/payouts/${withPdf.id}/agreement`,
    ).expect(404);

    await putFile(c.manager, id, v1.id).expect(200);
    const row = await mine();
    expect(row).toMatchObject({ agreementVersion: 1, hasAgreementPdf: true });
    // No staff-only field leaks into the portal row.
    expect(JSON.stringify(row)).not.toMatch(/note|voidReason|createdBy|pdfKey/);
    const file = await get(
      vendorCookie,
      `/vendor-portal/payouts/${withPdf.id}/agreement`,
    ).expect(200);
    expect(file.headers['content-type']).toContain('application/pdf');

    // Another vendor cannot reach it; a staff session is 401; a payout on standard terms has no version.
    const otherId = await newVendor();
    const otherEmail = `deepa.vendor.${randomUUID().slice(0, 8)}@agency.test`;
    await post(c.boss, `/vendors/${otherId}/login`, {
      email: otherEmail,
      password,
    }).expect(201);
    const otherLogin = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email: otherEmail, password })
      .expect(200);
    const otherCookie = (
      otherLogin.headers['set-cookie'] as unknown as string[]
    )
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0];
    await get(
      otherCookie,
      `/vendor-portal/payouts/${withPdf.id}/agreement`,
    ).expect(404);
    await get(c.boss, `/vendor-portal/payouts/${withPdf.id}/agreement`).expect(
      401,
    );

    const standard = await joined(otherId, '2026-01-10');
    expect(standard.agreementVersion).toBeNull();
    await get(
      otherCookie,
      `/vendor-portal/payouts/${standard.id}/agreement`,
    ).expect(404);
    const theirs = (
      (
        await get(otherCookie, '/vendor-portal/payouts?pageSize=100').expect(
          200,
        )
      ).body.items as Portal[]
    ).find((i) => i.id === standard.id)!;
    expect(theirs).toMatchObject({
      agreementVersion: null,
      hasAgreementPdf: false,
    });
  });
});
