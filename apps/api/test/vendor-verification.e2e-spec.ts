import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import {
  ROLES,
  VENDOR_AGREEMENT_REQUIRED,
  VENDOR_VERIFICATION_STEPS,
} from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  acceptedAgreement,
} from './helpers.js';

const AADHAAR = '234567890123';
const PAN = 'ABCDE1234F';
const COMPANY_PAN = 'AAACD5678K';
const ACCOUNT = '123456789012';
const IFSC = 'HDFC0001234';
const BANK = {
  bankAccount: ACCOUNT,
  bankName: 'Deepa Bank',
  ifsc: IFSC,
  accountHolderName: 'Deepa',
};

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

function candidateBody() {
  return {
    name: 'Deepa Candidate',
    phone: randomPhone(),
    email: `deepa+${randomUUID()}@candidate.test`,
    currentLocation: 'Pune',
    experienceMonths: 30,
    currentCtcPaise: 24_000_000,
    expectedCtcPaise: 30_000_000,
    noticePeriodDays: 15,
    consent: true,
  };
}

// T-846 (F-113, D-294 to D-296): identity details are encrypted and role-limited, a vendor added by staff is
// reviewed in three steps, and only an approved vendor can be given a job.
describe('Vendor onboarding and verification (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const requirementIds: string[] = [];
  const clientIds: string[] = [];
  let c: Record<
    'boss' | 'manager' | 'other' | 'tl' | 'recruiter' | 'accounts',
    string
  >;
  let managerId: string;
  let bossId: string;

  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const write = (
    cookie: string,
    method: 'post' | 'patch',
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function addVendor(
    type?: 'FREELANCER' | 'AGENCY',
    cookie = c.manager,
    acceptAgreement = true,
  ): Promise<string> {
    const res = await write(cookie, 'post', '/vendors', {
      name: `Deepa Staffing ${run} ${vendorIds.length}`,
      city: 'Pune',
      contactName: 'Deepa',
      contactPhone: randomPhone(),
      ...(type ? { vendorType: type } : {}),
    }).expect(201);
    vendorIds.push(res.body.id as string);
    // T-1717: approval needs the agreement in force accepted; one test turns this off.
    if (acceptAgreement) {
      await prisma.vendorAgreementAcceptance.create({
        data: {
          vendorId: res.body.id as string,
          version: 1,
          bodySnapshot: 'Deepa test agreement',
          acceptanceMethod: 'STAFF_RECORDED',
          acceptedById: bossId,
        },
      });
    }
    return res.body.id as string;
  }

  const fillAgency = (id: string) =>
    write(c.manager, 'patch', `/vendors/${id}/identity`, {
      authorizedPersonName: 'Deepa',
      aadhaar: AADHAAR,
      pan: PAN,
      companyPan: COMPANY_PAN,
      ...BANK,
    }).expect(200);

  const decide = (
    id: string,
    step: string,
    result = 'VERIFIED',
    note?: string,
  ) =>
    write(c.manager, 'post', `/vendors/${id}/verification/steps`, {
      step,
      result,
      ...(note ? { note } : {}),
    });

  async function verifyAll(id: string) {
    for (const step of ['IDENTITY', 'TAX', 'BANK']) {
      await decide(id, step).expect(200);
    }
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const other = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    bossId = boss.id;
    managerId = manager.id;
    c = {
      boss: await sessionFor(boss),
      manager: await sessionFor(manager),
      other: await sessionFor(other),
      tl: await sessionFor(tl),
      recruiter: await sessionFor(recruiter),
      accounts: await sessionFor(accounts),
    };
  });

  afterAll(async () => {
    await prisma.vendorRequirement.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.candidate.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    // The review, identity and event rows go with the vendor (cascade).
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

  describe('a vendor added by staff', () => {
    it('starts pending review as an agency added by staff, with a SUBMITTED log row', async () => {
      const id = await addVendor();
      const row = await get(c.manager, `/vendors/${id}`).expect(200);
      expect(row.body).toMatchObject({
        vendorType: 'AGENCY',
        registrationSource: 'STAFF',
        verificationStatus: 'PENDING_REVIEW',
      });
      const v = await get(c.manager, `/vendors/${id}/verification`).expect(200);
      expect(v.body.status).toBe('PENDING_REVIEW');
      expect(v.body.steps.map((s: { status: string }) => s.status)).toEqual([
        'PENDING',
        'PENDING',
        'PENDING',
      ]);
      expect(v.body.canApprove).toBe(false);
      const events = await get(
        c.manager,
        `/vendors/${id}/verification/events`,
      ).expect(200);
      expect(events.body.items[0]).toMatchObject({
        kind: 'SUBMITTED',
        toStatus: 'PENDING_REVIEW',
        actor: { id: managerId },
      });
    });

    it('takes a freelancer type and refuses to change it later', async () => {
      const id = await addVendor('FREELANCER');
      const row = await get(c.manager, `/vendors/${id}`).expect(200);
      expect(row.body.vendorType).toBe('FREELANCER');
      await write(c.manager, 'patch', `/vendors/${id}`, {
        vendorType: 'AGENCY',
      }).expect(400);
    });

    it('filters the list by review stage', async () => {
      const id = await addVendor();
      const res = await get(
        c.manager,
        '/vendors?verification=PENDING_REVIEW&pageSize=100',
      ).expect(200);
      expect(res.body.items.map((v: { id: string }) => v.id)).toContain(id);
      const approved = await get(
        c.manager,
        '/vendors?verification=APPROVED&pageSize=100',
      ).expect(200);
      expect(
        approved.body.items.map((v: { id: string }) => v.id),
      ).not.toContain(id);
      await get(c.manager, '/vendors?verification=NOPE').expect(400);
    });
  });

  describe('identity details', () => {
    it('stores them encrypted, answers masked, and never returns or logs a plain value', async () => {
      const id = await addVendor();
      const saved = await fillAgency(id);
      expect(saved.body).toMatchObject({
        aadhaar: 'XXXX XXXX 0123',
        pan: 'XXXXXX234F',
        companyPan: 'XXXXXX678K',
        bankAccount: 'XXXXXX9012',
        authorizedPersonName: 'Deepa',
        ifsc: IFSC,
      });
      const text = JSON.stringify(saved.body);
      for (const secret of [AADHAAR, PAN, COMPANY_PAN, ACCOUNT]) {
        expect(text).not.toContain(secret);
      }
      expect(saved.headers['cache-control']).toBe('no-store');
      const row = await prisma.vendorIdentity.findUniqueOrThrow({
        where: { vendorId: id },
      });
      for (const cipher of [
        row.aadhaarCipher,
        row.panCipher,
        row.companyPanCipher,
        row.bankAccountCipher,
      ]) {
        expect(cipher).toMatch(/^1\./);
      }
      const dump = JSON.stringify(row);
      for (const secret of [AADHAAR, PAN, COMPANY_PAN, ACCOUNT]) {
        expect(dump).not.toContain(secret);
      }
      // No list or detail response carries them either.
      const detail = JSON.stringify(
        (await get(c.manager, `/vendors/${id}`).expect(200)).body,
      );
      const list = JSON.stringify(
        (await get(c.manager, '/vendors?pageSize=100').expect(200)).body,
      );
      for (const secret of [AADHAAR, PAN, COMPANY_PAN, ACCOUNT]) {
        expect(detail).not.toContain(secret);
        expect(list).not.toContain(secret);
      }
    });

    it('reveals one value to the Owner, a Manager of the vendor and Accounts, and logs each reveal', async () => {
      const id = await addVendor();
      await fillAgency(id);
      for (const cookie of [c.boss, c.manager, c.accounts]) {
        const res = await write(
          cookie,
          'post',
          `/vendors/${id}/identity/reveal`,
          {
            field: 'BANK_ACCOUNT',
          },
        ).expect(200);
        expect(res.body).toEqual({ field: 'BANK_ACCOUNT', value: ACCOUNT });
        expect(res.headers['cache-control']).toBe('no-store');
      }
      const events = await prisma.vendorIdentityEvent.findMany({
        where: { vendorId: id, kind: 'REVEALED' },
      });
      expect(events).toHaveLength(3);
      expect(events.every((e) => e.field === 'BANK_ACCOUNT')).toBe(true);
      expect(JSON.stringify(events)).not.toContain(ACCOUNT);
      // Nothing stored for a field: 404.
      const empty = await addVendor();
      await write(c.manager, 'post', `/vendors/${empty}/identity/reveal`, {
        field: 'PAN',
      }).expect(404);
      await write(c.manager, 'post', `/vendors/${id}/identity/reveal`, {
        field: 'IFSC',
      }).expect(400);
    });

    it('logs one CHANGED row per field that really changed, and none for the same value', async () => {
      const id = await addVendor();
      await fillAgency(id);
      const before = await prisma.vendorIdentityEvent.count({
        where: { vendorId: id, kind: 'CHANGED' },
      });
      expect(before).toBe(8);
      await write(c.manager, 'patch', `/vendors/${id}/identity`, {
        pan: PAN,
        bankName: 'Deepa Bank',
      }).expect(200);
      expect(
        await prisma.vendorIdentityEvent.count({
          where: { vendorId: id, kind: 'CHANGED' },
        }),
      ).toBe(before);
      await write(c.manager, 'patch', `/vendors/${id}/identity`, {
        bankName: 'Other Bank',
        aadhaar: null,
      }).expect(200);
      expect(
        await prisma.vendorIdentityEvent.count({
          where: { vendorId: id, kind: 'CHANGED' },
        }),
      ).toBe(before + 2);
    });

    it('keeps an optional GSTIN encrypted, masked, revealed with a log row, and refuses a mistyped one', async () => {
      const GSTIN = '27AAPFU0939F1ZV';
      const id = await addVendor();
      await fillAgency(id);
      const saved = await write(c.manager, 'patch', `/vendors/${id}/identity`, {
        gstin: GSTIN.toLowerCase(),
      }).expect(200);
      expect(saved.body.gstin).toBe('XXXXXXXXXXXF1ZV');
      expect(JSON.stringify(saved.body)).not.toContain(GSTIN);
      const row = await prisma.vendorIdentity.findUniqueOrThrow({
        where: { vendorId: id },
      });
      expect(row.gstinCipher).toMatch(/^1\./);
      expect(JSON.stringify(row)).not.toContain(GSTIN);
      const read = await get(c.accounts, `/vendors/${id}/identity`).expect(200);
      expect(read.body.gstin).toBe(saved.body.gstin);
      const revealed = await write(
        c.accounts,
        'post',
        `/vendors/${id}/identity/reveal`,
        { field: 'GSTIN' },
      ).expect(200);
      expect(revealed.body).toEqual({ field: 'GSTIN', value: GSTIN });
      expect(
        await prisma.vendorIdentityEvent.count({
          where: { vendorId: id, field: 'GSTIN', kind: 'REVEALED' },
        }),
      ).toBe(1);
      expect(
        await prisma.vendorIdentityEvent.count({
          where: { vendorId: id, field: 'GSTIN', kind: 'CHANGED' },
        }),
      ).toBe(1);
      // The plain vendor responses never carry the encrypted value; a tl cannot read it.
      await write(c.tl, 'post', `/vendors/${id}/identity/reveal`, {
        field: 'GSTIN',
      }).expect(403);
      const bad = await write(c.manager, 'patch', `/vendors/${id}/identity`, {
        gstin: '27AAPFU0939F1ZA',
      }).expect(400);
      expect(Object.keys(bad.body.fields)).toEqual(['gstin']);
      await write(c.manager, 'patch', `/vendors/${id}/identity`, {
        gstin: null,
      }).expect(200);
      await write(c.manager, 'post', `/vendors/${id}/identity/reveal`, {
        field: 'GSTIN',
      }).expect(404);
    });

    it('checks formats without repeating the value', async () => {
      const id = await addVendor();
      const res = await write(c.manager, 'patch', `/vendors/${id}/identity`, {
        aadhaar: '123456789012',
        pan: 'not-a-pan',
        companyPan: 'x',
        bankAccount: '12',
        ifsc: 'bad',
      }).expect(400);
      expect(Object.keys(res.body.fields).sort()).toEqual([
        'aadhaar',
        'bankAccount',
        'companyPan',
        'ifsc',
        'pan',
      ]);
      expect(JSON.stringify(res.body)).not.toContain('123456789012');
    });

    it('role matrix: Owner and Manager write; Owner, Manager and Accounts read; TL and Recruiter get 403', async () => {
      const id = await addVendor();
      await write(c.accounts, 'patch', `/vendors/${id}/identity`, {
        pan: PAN,
      }).expect(403);
      for (const cookie of [c.tl, c.recruiter]) {
        await get(cookie, `/vendors/${id}/identity`).expect(403);
        await write(cookie, 'post', `/vendors/${id}/identity/reveal`, {
          field: 'PAN',
        }).expect(403);
        await write(cookie, 'patch', `/vendors/${id}/identity`, {
          pan: PAN,
        }).expect(403);
        await get(cookie, `/vendors/${id}/verification`).expect(403);
      }
      for (const cookie of [c.boss, c.manager, c.accounts]) {
        await get(cookie, `/vendors/${id}/identity`).expect(200);
      }
      await write(c.boss, 'patch', `/vendors/${id}/identity`, {
        pan: PAN,
      }).expect(200);
    });

    it("a Manager cannot reach another Manager's vendor (404 on every route)", async () => {
      const id = await addVendor();
      await fillAgency(id);
      await get(c.other, `/vendors/${id}/identity`).expect(404);
      await write(c.other, 'patch', `/vendors/${id}/identity`, {
        pan: PAN,
      }).expect(404);
      await write(c.other, 'post', `/vendors/${id}/identity/reveal`, {
        field: 'PAN',
      }).expect(404);
      await get(c.other, `/vendors/${id}/verification`).expect(404);
      await get(c.other, `/vendors/${id}/verification/events`).expect(404);
      await decide(id, 'BANK').expect(200); // the vendor's own Manager still can
      await write(c.other, 'post', `/vendors/${id}/verification/steps`, {
        step: 'BANK',
        result: 'VERIFIED',
      }).expect(404);
    });

    it('is frozen once the review is decided; reopen unlocks it', async () => {
      const id = await addVendor();
      await fillAgency(id);
      await verifyAll(id);
      await write(
        c.manager,
        'post',
        `/vendors/${id}/verification/approve`,
      ).expect(200);
      await write(c.manager, 'patch', `/vendors/${id}/identity`, {
        bankName: 'New Bank',
      }).expect(409);
      await write(c.manager, 'post', `/vendors/${id}/verification/reopen`, {
        reason: 'Bank changed.',
      }).expect(200);
      await write(c.manager, 'patch', `/vendors/${id}/identity`, {
        bankName: 'New Bank',
      }).expect(200);
    });
  });

  describe('verification steps and the decision', () => {
    it('a step needs its details on file, by vendor type', async () => {
      const agency = await addVendor('AGENCY');
      const res = await decide(agency, 'TAX').expect(400);
      expect(res.body.message).toContain('Company PAN');
      const freelancer = await addVendor('FREELANCER');
      await write(c.manager, 'patch', `/vendors/${freelancer}/identity`, {
        aadhaar: AADHAAR,
      }).expect(200);
      await decide(freelancer, 'IDENTITY').expect(200);
      // A freelancer's tax id is their own PAN, not a company PAN.
      const tax = await decide(freelancer, 'TAX').expect(400);
      expect(tax.body.message).toContain('PAN');
      expect(tax.body.message).not.toContain('Company');
      await write(c.manager, 'patch', `/vendors/${freelancer}/identity`, {
        pan: PAN,
        ...BANK,
      }).expect(200);
      await verifyAll(freelancer);
      await write(
        c.manager,
        'post',
        `/vendors/${freelancer}/verification/approve`,
      ).expect(200);
    });

    it('the first decision moves pending review to in verification; a failure needs a note and blocks approval', async () => {
      const id = await addVendor();
      await fillAgency(id);
      await decide(id, 'BANK', 'FAILED').expect(400);
      const res = await decide(
        id,
        'BANK',
        'FAILED',
        'Name does not match.',
      ).expect(200);
      expect(res.body.status).toBe('IN_VERIFICATION');
      expect(res.body.steps[2]).toMatchObject({
        step: 'BANK',
        status: 'FAILED',
        note: 'Name does not match.',
        decidedBy: { id: managerId },
      });
      await decide(id, 'IDENTITY').expect(200);
      await decide(id, 'TAX').expect(200);
      await write(
        c.manager,
        'post',
        `/vendors/${id}/verification/approve`,
      ).expect(409);
      await decide(id, 'BANK').expect(200);
      const events = await prisma.vendorVerificationEvent.findMany({
        where: { vendorId: id },
        orderBy: { createdAt: 'asc' },
      });
      expect(events.map((e) => e.kind)).toEqual([
        'SUBMITTED',
        'STARTED',
        'STEP_FAILED',
        'STEP_VERIFIED',
        'STEP_VERIFIED',
        'STEP_VERIFIED',
      ]);
    });

    it('changing a detail puts the steps that use it back to not checked', async () => {
      const id = await addVendor();
      await fillAgency(id);
      await verifyAll(id);
      await write(c.manager, 'patch', `/vendors/${id}/identity`, {
        ifsc: 'ICIC0004321',
      }).expect(200);
      const v = await get(c.manager, `/vendors/${id}/verification`).expect(200);
      expect(
        Object.fromEntries(
          v.body.steps.map((s: { step: string; status: string }) => [
            s.step,
            s.status,
          ]),
        ),
      ).toEqual({ IDENTITY: 'VERIFIED', TAX: 'VERIFIED', BANK: 'PENDING' });
      expect(v.body.canApprove).toBe(false);
    });

    it('refuses to approve a vendor that has not accepted the agreement, then approves once it has (T-1717)', async () => {
      const id = await addVendor('AGENCY', c.manager, false);
      await fillAgency(id);
      for (const step of VENDOR_VERIFICATION_STEPS) await decide(id, step);
      const refused = await write(
        c.manager,
        'post',
        `/vendors/${id}/verification/approve`,
      ).expect(409);
      expect(refused.body.message).toBe(VENDOR_AGREEMENT_REQUIRED);
      // The vendor accepts in the portal (T-1718); the spec writes the row the portal would.
      await prisma.vendorAgreementAcceptance.create({
        data: {
          vendorId: id,
          version: 1,
          bodySnapshot: 'Deepa test agreement',
          acceptanceMethod: 'STAFF_RECORDED',
          acceptedById: bossId,
        },
      });
      const ok = await write(
        c.manager,
        'post',
        `/vendors/${id}/verification/approve`,
      ).expect(200);
      expect(ok.body.status).toBe('APPROVED');
    });

    it('approve, reject and reopen are logged with who, from, to and the reason', async () => {
      const id = await addVendor();
      await fillAgency(id);
      await verifyAll(id);
      const approved = await write(
        c.boss,
        'post',
        `/vendors/${id}/verification/approve`,
        {
          note: 'All checked.',
        },
      ).expect(200);
      expect(approved.body.status).toBe('APPROVED');
      // Decided: no second approve, no step change, no reject.
      await write(
        c.manager,
        'post',
        `/vendors/${id}/verification/approve`,
      ).expect(409);
      await decide(id, 'BANK').expect(409);
      await write(c.manager, 'post', `/vendors/${id}/verification/reject`, {
        reason: 'x',
      }).expect(409);
      await write(c.manager, 'post', `/vendors/${id}/verification/reopen`, {
        reason: 'Documents expired.',
      }).expect(200);
      await write(c.manager, 'post', `/vendors/${id}/verification/reopen`, {
        reason: 'again',
      }).expect(409);
      await write(c.manager, 'post', `/vendors/${id}/verification/reject`, {
        reason: 'Fake documents.',
      }).expect(200);
      await write(
        c.manager,
        'post',
        `/vendors/${id}/verification/reject`,
        {},
      ).expect(400);
      const events = await get(
        c.manager,
        `/vendors/${id}/verification/events?pageSize=100`,
      ).expect(200);
      const decided = events.body.items
        .filter((e: { kind: string }) =>
          ['APPROVED', 'REOPENED', 'REJECTED'].includes(e.kind),
        )
        .reverse();
      expect(decided).toMatchObject([
        {
          kind: 'APPROVED',
          fromStatus: 'IN_VERIFICATION',
          toStatus: 'APPROVED',
          reason: 'All checked.',
          actor: { id: bossId },
        },
        {
          kind: 'REOPENED',
          fromStatus: 'APPROVED',
          toStatus: 'PENDING_REVIEW',
          reason: 'Documents expired.',
        },
        {
          kind: 'REJECTED',
          fromStatus: 'PENDING_REVIEW',
          toStatus: 'REJECTED',
          reason: 'Fake documents.',
        },
      ]);
    });

    it('two approvals at once: one wins, one 409', async () => {
      const id = await addVendor();
      await fillAgency(id);
      await verifyAll(id);
      const results = await Promise.all([
        write(c.manager, 'post', `/vendors/${id}/verification/approve`),
        write(c.boss, 'post', `/vendors/${id}/verification/approve`),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(
        await prisma.vendorVerificationEvent.count({
          where: { vendorId: id, kind: 'APPROVED' },
        }),
      ).toBe(1);
    });

    it('Accounts, TL and Recruiter cannot decide (403)', async () => {
      const id = await addVendor();
      for (const cookie of [c.accounts, c.tl, c.recruiter]) {
        await write(cookie, 'post', `/vendors/${id}/verification/steps`, {
          step: 'BANK',
          result: 'VERIFIED',
        }).expect(403);
        for (const action of ['approve', 'reject', 'reopen']) {
          await write(cookie, 'post', `/vendors/${id}/verification/${action}`, {
            reason: 'x',
          }).expect(403);
        }
      }
      await get(c.accounts, `/vendors/${id}/verification`).expect(200);
    });

    it('reads for a Manager who owns an archived vendor, but writes are 404', async () => {
      const id = await addVendor();
      await prisma.vendor.update({
        where: { id },
        data: { archivedAt: new Date() },
      });
      await get(c.manager, `/vendors/${id}/verification`).expect(200);
      await decide(id, 'BANK').expect(404);
    });
  });

  describe('only an approved vendor can be given a job', () => {
    async function job(): Promise<string> {
      const client = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} Textiles`,
          managerId,
          createdById: bossId,
        },
        select: { id: true },
      });
      clientIds.push(client.id);
      const req = await prisma.requirement.create({
        data: {
          clientId: client.id,
          title: `Sales executive ${run}`,
          createdById: managerId,
          status: 'OPEN',
        },
        select: { id: true },
      });
      requirementIds.push(req.id);
      return req.id;
    }

    it('refuses to share a job with a vendor under review, then allows it once approved', async () => {
      const id = await addVendor();
      const requirementId = await job();
      const refused = await write(
        c.manager,
        'post',
        `/vendors/${id}/requirements`,
        {
          requirementId,
        },
      ).expect(409);
      expect(refused.body.message).toBe(
        'This vendor has not been approved yet.',
      );
      await fillAgency(id);
      await verifyAll(id);
      await write(
        c.manager,
        'post',
        `/vendors/${id}/verification/approve`,
      ).expect(200);
      await write(c.manager, 'post', `/vendors/${id}/requirements`, {
        requirementId,
      }).expect(201);
      // Reopened: a new share is refused again.
      await write(c.manager, 'post', `/vendors/${id}/verification/reopen`, {
        reason: 'Recheck.',
      }).expect(200);
      const second = await job();
      await write(c.manager, 'post', `/vendors/${id}/requirements`, {
        requirementId: second,
      }).expect(409);
    });

    it('a vendor under review can sign in, sees only its stage and step results, and cannot put a candidate forward', async () => {
      const id = await addVendor();
      const email = `vendor+${randomUUID()}@agency.test`;
      await write(c.manager, 'post', `/vendors/${id}/login`, {
        email,
        password: 'a-vendor-password-1',
      }).expect(201);
      await fillAgency(id);
      await decide(id, 'BANK', 'FAILED', 'Secret reviewer note ACC-77.').expect(
        200,
      );
      const login = await http()
        .post('/api/v1/vendor-portal/auth/login')
        .set('X-Requested-With', 'fetch')
        .send({ email, password: 'a-vendor-password-1' })
        .expect(200);
      const cookie = (login.headers['set-cookie'] as unknown as string[])
        .find((h) => h.startsWith('fa_vendor_session='))!
        .split(';')[0];
      const mine = await get(cookie, '/vendor-portal/verification').expect(200);
      expect(mine.body).toEqual({
        vendorType: 'AGENCY',
        status: 'IN_VERIFICATION',
        onboardingState: 'IN_VERIFICATION',
        steps: [
          { step: 'IDENTITY', status: 'PENDING' },
          { step: 'TAX', status: 'PENDING' },
          { step: 'BANK', status: 'FAILED' },
        ],
        // Staff-added: in review from the start, nothing to submit (T-2067, D-2290).
        submission: null,
      });
      expect(JSON.stringify(mine.body)).not.toContain('ACC-77');
      // A staff session is not a vendor session.
      await get(c.manager, '/vendor-portal/verification').expect(401);
    });
  });

  describe('the vendor portal while the vendor is not approved (D-295)', () => {
    async function portalVendor(
      status: 'PENDING_REVIEW' | 'IN_VERIFICATION' | 'REJECTED',
    ) {
      const id = await addVendor();
      const email = `vendor+${randomUUID()}@agency.test`;
      await write(c.manager, 'post', `/vendors/${id}/login`, {
        email,
        password: 'a-vendor-password-1',
      }).expect(201);
      const login = await http()
        .post('/api/v1/vendor-portal/auth/login')
        .set('X-Requested-With', 'fetch')
        .send({ email, password: 'a-vendor-password-1' })
        .expect(200);
      const cookie = (login.headers['set-cookie'] as unknown as string[])
        .find((h) => h.startsWith('fa_vendor_session='))!
        .split(';')[0];
      await prisma.vendor.update({
        where: { id },
        data: { verificationStatus: status },
      });
      return { id, cookie };
    }

    async function publishedJob(): Promise<string> {
      const client = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} Mills`,
          managerId,
          createdById: bossId,
        },
        select: { id: true },
      });
      clientIds.push(client.id);
      const req = await prisma.requirement.create({
        data: {
          clientId: client.id,
          title: `Published job ${run}`,
          description: 'Deepa job text.',
          createdById: managerId,
          status: 'OPEN',
          publishedToVendors: true,
        },
        select: { id: true },
      });
      requirementIds.push(req.id);
      return req.id;
    }

    // A published job is every vendor's, and the e2e files share one database: unpublish it in the same test.
    afterEach(async () => {
      await prisma.requirement.updateMany({
        where: { id: { in: requirementIds }, publishedToVendors: true },
        data: { publishedToVendors: false },
      });
    });

    it.each(['PENDING_REVIEW', 'IN_VERIFICATION', 'REJECTED'] as const)(
      'a %s vendor sees no job, cannot add a candidate and cannot put one forward',
      async (status) => {
        const requirementId = await publishedJob();
        const v = await portalVendor(status);
        const list = await get(v.cookie, '/vendor-portal/requirements').expect(
          200,
        );
        expect(list.body.total).toBe(0);
        await get(
          v.cookie,
          `/vendor-portal/requirements/${requirementId}`,
        ).expect(404);
        await get(
          v.cookie,
          `/vendor-portal/requirements/${requirementId}/jd`,
        ).expect(404);
        await get(v.cookie, '/vendor-portal/requirements/jds.zip').expect(404);
        await write(
          v.cookie,
          'post',
          '/vendor-portal/submissions',
          candidateBody(),
        ).expect(409);
        expect(
          await prisma.candidate.count({ where: { vendorId: v.id } }),
        ).toBe(0);
      },
    );

    it('a vendor that was approved when it added a candidate cannot put it forward once it is reopened', async () => {
      const v = await portalVendor('PENDING_REVIEW');
      await prisma.vendor.update({
        where: { id: v.id },
        data: { verificationStatus: 'APPROVED' },
      });
      const added = await write(
        v.cookie,
        'post',
        '/vendor-portal/submissions',
        candidateBody(),
      ).expect(201);
      await write(c.manager, 'post', `/vendors/${v.id}/verification/reopen`, {
        reason: 'Recheck.',
      }).expect(200);
      const refused = await write(
        v.cookie,
        'post',
        `/vendor-portal/submissions/${added.body.id as string}/submit`,
        { requirementId: randomUUID() },
      ).expect(409);
      expect(refused.body.message).toBe(
        'This vendor has not been approved yet.',
      );
    });

    it('a reopened vendor loses its jobs again, an approved one has them', async () => {
      const requirementId = await publishedJob();
      const v = await portalVendor('PENDING_REVIEW');
      await fillAgency(v.id);
      await verifyAll(v.id);
      await write(
        c.manager,
        'post',
        `/vendors/${v.id}/verification/approve`,
      ).expect(200);
      const seen = await get(v.cookie, '/vendor-portal/requirements').expect(
        200,
      );
      expect(seen.body.items.map((j: { id: string }) => j.id)).toContain(
        requirementId,
      );
      await write(c.manager, 'post', `/vendors/${v.id}/verification/reopen`, {
        reason: 'Recheck.',
      }).expect(200);
      const gone = await get(v.cookie, '/vendor-portal/requirements').expect(
        200,
      );
      expect(gone.body.items.map((j: { id: string }) => j.id)).not.toContain(
        requirementId,
      );
      await get(
        v.cookie,
        `/vendor-portal/requirements/${requirementId}`,
      ).expect(404);
    });
  });

  describe('who may reveal the Aadhaar number', () => {
    it('Owner and Manager can, Accounts gets 403 before any lookup, and a missing value is still 404 for them', async () => {
      const id = await addVendor();
      await fillAgency(id);
      for (const cookie of [c.boss, c.manager]) {
        const res = await write(
          cookie,
          'post',
          `/vendors/${id}/identity/reveal`,
          {
            field: 'AADHAAR',
          },
        ).expect(200);
        expect(res.body.value).toBe(AADHAAR);
      }
      await write(c.accounts, 'post', `/vendors/${id}/identity/reveal`, {
        field: 'AADHAAR',
      }).expect(403);
      // 403 even for an id that does not exist: the role is checked first.
      await write(
        c.accounts,
        'post',
        `/vendors/${randomUUID()}/identity/reveal`,
        {
          field: 'AADHAAR',
        },
      ).expect(403);
      // Accounts still reads the masked value and reveals the others.
      const masked = await get(c.accounts, `/vendors/${id}/identity`).expect(
        200,
      );
      expect(masked.body.aadhaar).toBe('XXXX XXXX 0123');
      for (const field of ['PAN', 'COMPANY_PAN', 'BANK_ACCOUNT']) {
        await write(c.accounts, 'post', `/vendors/${id}/identity/reveal`, {
          field,
        }).expect(200);
      }
      const events = await prisma.vendorIdentityEvent.findMany({
        where: { vendorId: id, kind: 'REVEALED', field: 'AADHAAR' },
      });
      expect(events).toHaveLength(2);
    });
  });

  it('a vendor from before the review existed stays approved', async () => {
    const row = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Legacy ${run}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: managerId,
        createdById: bossId,
        agreementAcceptances: await acceptedAgreement(prisma, bossId),
      },
      select: { id: true, verificationStatus: true, vendorType: true },
    });
    vendorIds.push(row.id);
    expect(row).toMatchObject({
      verificationStatus: 'APPROVED',
      vendorType: 'AGENCY',
    });
    const v = await get(c.manager, `/vendors/${row.id}/verification`).expect(
      200,
    );
    expect(v.body.status).toBe('APPROVED');
    expect(v.body.canApprove).toBe(false);
  });
});
