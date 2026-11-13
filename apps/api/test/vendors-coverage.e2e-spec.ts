import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { addDays, indiaDay } from './../src/common/date-only.js';
import { VendorIdentityService } from './../src/vendors/vendor-identity.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  changeBehindLock,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

const today = indiaDay(new Date());
const randomPhone = () =>
  `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
/** A key id no other spec writes with, so this file only ever rotates its own rows. */
const OLD_ID = 'v1673old';

// Test values only, never a real person's.
const IDENTITIES = [
  { pan: 'ABCDE1234F', bankAccount: '123456789012', companyPan: 'BCDEF2345G' },
  { pan: 'CDEFG3456H', bankAccount: '987654321098' },
  { bankAccount: '555566667777' },
];

/** Vendors: identity key rotation and unreadable values, the identity rules per role, and a write that loses the race to an archive. */
describe('Vendors coverage (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  const c: Record<string, string> = {};
  const vendorIds: string[] = [];
  /** The service as it ran before the rotation (the old key writes) and as the rotation script builds it. */
  let before: VendorIdentityService;
  let after: VendorIdentityService;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'post' | 'patch' | 'put',
    cookie: string,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function makeVendor(owner = manager, extra: object = {}) {
    const row = await prisma.vendor.create({
      data: {
        agencyId,
        name: `Deepa ${randomUUID().slice(0, 8)} agency`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: owner.id,
        createdById: boss.id,
        verificationStatus: 'PENDING_REVIEW',
        ...extra,
      },
      select: { id: true },
    });
    vendorIds.push(row.id);
    return row.id;
  }

  const serviceWith = (keys: string, writeKeyId: string) =>
    new VendorIdentityService(prisma, {
      getOrThrow: (key: string) =>
        ({
          FIELD_ENCRYPTION_KEYS: keys,
          FIELD_ENCRYPTION_KEY_ID: writeKeyId,
        })[key],
    } as unknown as ConfigService);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const config = app.get(ConfigService);
    const apiKeys = config.getOrThrow<string>('FIELD_ENCRYPTION_KEYS');
    const apiWriteKeyId = config.getOrThrow<string>('FIELD_ENCRYPTION_KEY_ID');
    const oldKey = `${OLD_ID}:${randomBytes(32).toString('base64')}`;
    before = serviceWith(`${oldKey},${apiKeys}`, OLD_ID);
    after = serviceWith(`${oldKey},${apiKeys}`, apiWriteKeyId);
    agencyId = (
      await prisma.agency.create({
        data: { name: `Deepa Vendors Coverage ${randomUUID().slice(0, 8)}` },
      })
    ).id;
    const here = { agencyId };
    boss = await createDeepa('BOSS', null, here);
    manager = await createDeepa('MANAGER', boss.id, here);
    otherManager = await createDeepa('MANAGER', boss.id, here);
    accounts = await createDeepa('ACCOUNTS', manager.id, here);
    tl = await createDeepa('TL', manager.id, here);
    recruiter = await createDeepa('RECRUITER', tl.id, here);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.otherManager = await sessionFor(otherManager);
    c.accounts = await sessionFor(accounts);
    c.tl = await sessionFor(tl);
    c.recruiter = await sessionFor(recruiter);
  });

  afterAll(async () => {
    const own = { vendorId: { in: vendorIds } };
    await prisma.vendorIdentityEvent.deleteMany({ where: own });
    await prisma.vendorIdentity.deleteMany({ where: own });
    await prisma.vendorRequirement.deleteMany({ where: own });
    await prisma.vendorDocument.deleteMany({ where: own });
    await prisma.vendorStatusChange.deleteMany({ where: own });
    await prisma.vendorAgreementEvent.deleteMany({ where: { agreement: own } });
    await prisma.vendorCommercialAgreement.deleteMany({ where: own });
    await prisma.vendorSeatEvent.deleteMany({ where: { seat: own } });
    await prisma.vendorUser.deleteMany({ where: own });
    await prisma.vendorVerificationStep.deleteMany({ where: own });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.requirement.deleteMany({ where: { client: { agencyId } } });
    await prisma.client.deleteMany({ where: { agencyId } });
    for (const role of ['RECRUITER', 'ACCOUNTS', 'TL', 'MANAGER'] as const) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.delete({ where: { id: agencyId } });
    await app.close();
  });

  describe('identity key rotation', () => {
    it('moves every old value and blind index to the writing key, one row per batch, and a second run changes nothing', async () => {
      const mine: string[] = [];
      for (const values of IDENTITIES) {
        const vendor = await makeVendor();
        mine.push(vendor);
        await before.update(manager, vendor, values);
      }
      // A row from before the blind indexes existed: values on the writing key, no index.
      const legacy = await makeVendor();
      mine.push(legacy);
      await after.update(manager, legacy, { pan: 'DEFGH4567J' });
      await prisma.vendorIdentity.update({
        where: { vendorId: legacy },
        data: { panBlind: null },
      });
      const stored = await prisma.vendorIdentity.findMany({
        where: { vendorId: { in: mine } },
        select: {
          vendorId: true,
          panCipher: true,
          bankAccountCipher: true,
          panBlind: true,
        },
      });
      expect(
        stored.filter(
          (r) =>
            r.panCipher?.startsWith(`${OLD_ID}.`) ||
            r.bankAccountCipher?.startsWith(`${OLD_ID}.`),
        ),
      ).toHaveLength(3);
      // The API does not know the old key, so it cannot read those rows yet.
      await get(c.boss, `/vendors/${mine[0]}/identity`).expect(500);

      const report = await after.rotateKeys(1);

      expect(report.writeKeyId).not.toBe(OLD_ID);
      expect(report.failed).toBe(0);
      expect(report.rotated).toBeGreaterThanOrEqual(6);
      expect(report.rowsByKeyId[OLD_ID]).toBeUndefined();
      const rotated = await prisma.vendorIdentity.findMany({
        where: { vendorId: { in: mine } },
        select: {
          panCipher: true,
          companyPanCipher: true,
          bankAccountCipher: true,
          panBlind: true,
          bankAccountBlind: true,
          vendorId: true,
        },
      });
      for (const row of rotated) {
        for (const cipher of [
          row.panCipher,
          row.companyPanCipher,
          row.bankAccountCipher,
        ]) {
          if (cipher !== null)
            expect(cipher.startsWith(`${report.writeKeyId}.`)).toBe(true);
        }
        if (row.panCipher !== null)
          expect(row.panBlind?.startsWith(`${report.writeKeyId}.`)).toBe(true);
        if (row.bankAccountCipher !== null)
          expect(
            row.bankAccountBlind?.startsWith(`${report.writeKeyId}.`),
          ).toBe(true);
      }
      // Every value reveals through the API, which only has the writing key.
      const first = await send(
        'post',
        c.boss,
        `/vendors/${mine[0]}/identity/reveal`,
        { field: 'PAN' },
      ).expect(200);
      expect(first.body).toEqual({ field: 'PAN', value: 'ABCDE1234F' });
      const bank = await send(
        'post',
        c.manager,
        `/vendors/${mine[1]}/identity/reveal`,
        { field: 'BANK_ACCOUNT' },
      ).expect(200);
      expect(bank.body.value).toBe('987654321098');
      const snapshot = await prisma.vendorIdentity.findMany({
        where: { vendorId: { in: mine } },
        orderBy: { vendorId: 'asc' },
      });
      const again = await after.rotateKeys();
      expect(again.rotated).toBe(0);
      expect(
        await prisma.vendorIdentity.findMany({
          where: { vendorId: { in: mine } },
          orderBy: { vendorId: 'asc' },
        }),
      ).toEqual(snapshot);
    });

    it('leaves a value it cannot decrypt as it is, counts it as failed and keeps its key id in the report', async () => {
      const vendor = await makeVendor();
      await after.update(manager, vendor, { bankAccount: '444455556666' });
      const broken = 'zzz9.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAA';
      await prisma.vendorIdentity.update({
        where: { vendorId: vendor },
        data: { panCipher: broken },
      });
      const report = await after.rotateKeys();
      expect(report.failed).toBeGreaterThanOrEqual(1);
      expect(report.rowsByKeyId.zzz9).toBeGreaterThanOrEqual(1);
      const kept = await prisma.vendorIdentity.findUniqueOrThrow({
        where: { vendorId: vendor },
        select: { panCipher: true },
      });
      expect(kept.panCipher).toBe(broken);
      // Reading and revealing say it is unreadable; a new value replaces it, since it cannot equal what is stored.
      await get(c.boss, `/vendors/${vendor}/identity`).expect(500);
      await send('post', c.boss, `/vendors/${vendor}/identity/reveal`, {
        field: 'PAN',
      }).expect(500);
      await prisma.vendorIdentity.update({
        where: { vendorId: vendor },
        data: { panCipher: broken, panBlind: null },
      });
      await send('patch', c.boss, `/vendors/${vendor}/identity`, {
        pan: 'EFGHI5678K',
      }).expect(200);
      const fixed = await send(
        'post',
        c.boss,
        `/vendors/${vendor}/identity/reveal`,
        { field: 'PAN' },
      ).expect(200);
      expect(fixed.body.value).toBe('EFGHI5678K');
    });
  });

  describe('identity rules', () => {
    it("lets Owner and Manager write, reads for Accounts, refuses TL and Recruiter and hides other Managers' vendors", async () => {
      const vendor = await makeVendor();
      const patch = (cookie: string, body: object) =>
        send('patch', cookie, `/vendors/${vendor}/identity`, body);
      const set = await patch(c.manager, {
        pan: 'ABCDE1234F',
        bankName: 'Deepa Bank',
        ifsc: 'HDFC0001234',
      }).expect(200);
      expect(set.body.pan).toBe('XXXXXX234F');
      expect(set.body.bankName).toBe('Deepa Bank');
      await patch(c.manager, { pan: 'not-a-pan' }).expect(400);
      await patch(c.manager, { surprise: 1 }).expect(400);
      await patch(c.accounts, { pan: 'ABCDE1234F' }).expect(403);
      await patch(c.tl, { pan: 'ABCDE1234F' }).expect(403);
      await patch(c.otherManager, { pan: 'ABCDE1234F' }).expect(404);
      await get(c.accounts, `/vendors/${vendor}/identity`).expect(200);
      await get(c.recruiter, `/vendors/${vendor}/identity`).expect(403);
      await get(c.otherManager, `/vendors/${vendor}/identity`).expect(404);
      await send('post', c.recruiter, `/vendors/${vendor}/identity/reveal`, {
        field: 'PAN',
      }).expect(403);
      await send('post', c.manager, `/vendors/${vendor}/identity/reveal`, {
        field: 'AADHAAR',
      }).expect(404);
      // The same value again writes nothing and logs nothing; clearing it logs once.
      const events = () =>
        prisma.vendorIdentityEvent.count({
          where: { vendorId: vendor, kind: 'CHANGED' },
        });
      const logged = await events();
      await patch(c.manager, { pan: 'ABCDE1234F' }).expect(200);
      expect(await events()).toBe(logged);
      await patch(c.manager, { pan: null }).expect(200);
      expect(await events()).toBe(logged + 1);
      await patch(c.manager, { pan: null }).expect(200);
      expect(await events()).toBe(logged + 1);
      // A decided review freezes the identity.
      await prisma.vendor.update({
        where: { id: vendor },
        data: { verificationStatus: 'APPROVED' },
      });
      const frozen = await patch(c.manager, { pan: 'ABCDE1234F' }).expect(409);
      expect(frozen.body.message).toBeDefined();
    });

    it('a write that loses the race to an archive is 404 and stores nothing', async () => {
      const vendor = await makeVendor();
      const res = await changeBehindLock(
        prisma,
        'vendors',
        vendor,
        (tx) =>
          tx.vendor.update({
            where: { id: vendor },
            data: { archivedAt: new Date() },
          }),
        () =>
          send('patch', c.manager, `/vendors/${vendor}/identity`, {
            pan: 'ABCDE1234F',
          }),
      );
      expect(res.status).toBe(404);
      expect(
        await prisma.vendorIdentity.count({ where: { vendorId: vendor } }),
      ).toBe(0);
    });
  });

  describe('agreements and their files', () => {
    const PDF = Buffer.from('%PDF-1.7\nDeepa vendor coverage\n%%EOF\n');
    const BIG = Buffer.concat([PDF, Buffer.alloc(2 * 1024 * 1024 + 10, 3)]);
    const put = (
      cookie: string,
      path: string,
      data: Buffer | null,
      name = 'agreement.pdf',
    ) => {
      let req = http()
        .put(`/api/v1${path}`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch');
      if (data) req = req.attach('file', data, name);
      return req;
    };

    it('refuses a missing, empty, oversize or non-PDF signed agreement, and 404s outside the scope', async () => {
      const vendor = await makeVendor();
      const path = `/vendors/${vendor}/agreement`;
      expect((await put(c.manager, path, null)).status).toBe(400);
      expect((await put(c.manager, path, Buffer.alloc(0))).status).toBe(400);
      expect([400, 413]).toContain((await put(c.manager, path, BIG)).status);
      expect(
        (await put(c.manager, path, Buffer.from('plain text'))).status,
      ).toBe(400);
      expect((await put(c.otherManager, path, PDF)).status).toBe(404);
      expect((await put(c.recruiter, path, PDF)).status).toBe(403);
      expect((await get(c.manager, path)).status).toBe(404);
      const ok = await put(c.manager, path, PDF);
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    });

    it('attaches a PDF to a version, refuses bad files and a voided version, and downloads it', async () => {
      const vendor = await makeVendor();
      const made = await send('post', c.boss, `/vendors/${vendor}/agreements`, {
        effectiveFrom: addDays(today, 30),
        payoutKind: 'FLAT',
        payoutFlatPaise: 4_000_000,
        payoutDays: 30,
        replacementDays: 90,
      }).expect(201);
      const id = made.body.id as string;
      const file = (agreementId: string) =>
        `/vendors/${vendor}/agreements/${agreementId}/file`;
      expect((await put(c.manager, file(id), null)).status).toBe(400);
      expect((await put(c.manager, file(id), Buffer.alloc(0))).status).toBe(
        400,
      );
      expect([400, 413]).toContain(
        (await put(c.manager, file(id), BIG)).status,
      );
      expect(
        (await put(c.manager, file(id), Buffer.from('plain'))).status,
      ).toBe(400);
      expect((await put(c.manager, file(randomUUID()), PDF)).status).toBe(404);
      await get(c.manager, file(id)).expect(404);
      expect((await put(c.manager, file(id), PDF)).status).toBe(200);
      const downloaded = await get(c.accounts, file(id));
      expect(downloaded.status).toBe(200);
      expect(downloaded.headers['content-type']).toContain('application/pdf');
      await get(c.otherManager, file(id)).expect(404);
      await send('post', c.boss, `/vendors/${vendor}/agreements/${id}/void`, {
        reason: 'Wrong terms.',
      }).expect(200);
      const voided = await put(c.manager, file(id), PDF);
      expect(voided.status).toBe(400);
      expect(voided.body.message).toBeDefined();
      const again = await send(
        'post',
        c.boss,
        `/vendors/${vendor}/agreements/${id}/void`,
        { reason: 'Again.' },
      );
      expect(again.status).toBe(409);
    });

    it('refuses a start day that is not a real day and one that is not after the latest version', async () => {
      const vendor = await makeVendor();
      const terms = {
        payoutKind: 'FLAT',
        payoutFlatPaise: 1_000_000,
        payoutDays: 10,
      };
      const fake = await send('post', c.boss, `/vendors/${vendor}/agreements`, {
        ...terms,
        effectiveFrom: '2026-02-30',
      }).expect(400);
      expect(fake.body.fields.effectiveFrom).toEqual([
        'Enter a real start day.',
      ]);
      await send('post', c.boss, `/vendors/${vendor}/agreements`, {
        ...terms,
        effectiveFrom: addDays(today, 20),
      }).expect(201);
      await send('post', c.boss, `/vendors/${vendor}/agreements`, {
        ...terms,
        effectiveFrom: addDays(today, 10),
      }).expect(400);
      await send('post', c.boss, `/vendors/${vendor}/agreements`, {
        ...terms,
        effectiveFrom: addDays(today, 20),
      }).expect(400);
      expect(
        await prisma.vendorCommercialAgreement.count({
          where: { vendorId: vendor },
        }),
      ).toBe(1);
    });
  });

  describe('vendor logins', () => {
    it('creates one login per vendor, refuses a second and an email another login holds', async () => {
      const first = await makeVendor();
      const second = await makeVendor();
      const email = `deepa+${randomUUID().slice(0, 8)}@example.test`;
      const body = { email, password: 'correct-horse-battery' };
      await send('post', c.manager, `/vendors/${first}/login`, body).expect(
        201,
      );
      const again = await send('post', c.manager, `/vendors/${first}/login`, {
        ...body,
        email: `deepa+${randomUUID().slice(0, 8)}@example.test`,
      }).expect(409);
      expect(again.body.message).toBeDefined();
      const taken = await send(
        'post',
        c.manager,
        `/vendors/${second}/login`,
        body,
      ).expect(409);
      expect(taken.body.message).not.toEqual(again.body.message);
      await send('post', c.tl, `/vendors/${second}/login`, body).expect(403);
      await send(
        'post',
        c.otherManager,
        `/vendors/${second}/login`,
        body,
      ).expect(404);
      await send('post', c.manager, `/vendors/${second}/login`, {
        email: 'not-an-email',
        password: 'correct-horse-battery',
      }).expect(400);
      await send('post', c.manager, `/vendors/${second}/login`, {
        email: 'deepa@example.test',
        password: 'short',
      }).expect(400);
      await prisma.vendorUser.deleteMany({
        where: { vendorId: { in: [first, second] } },
      });
    });
  });

  describe('status, filters and races', () => {
    it('filters the list by status, owner and text, and clears a GSTIN with its document flagged', async () => {
      const mine = await makeVendor(manager, {
        name: `Deepa Alpha ${randomUUID().slice(0, 8)}`,
        gstin: '27AAPFU0939F1ZV',
      });
      const theirs = await makeVendor(otherManager, {
        name: `Deepa Beta ${randomUUID().slice(0, 8)}`,
        status: 'ON_HOLD',
      });
      const ids = async (qs: string, as = c.boss) =>
        (
          (await get(as, `/vendors?${qs}&pageSize=100`).expect(200)).body
            .items as { id: string }[]
        ).map((v) => v.id);
      expect(await ids(`ownerId=${manager.id}`)).toContain(mine);
      expect(await ids(`ownerId=${manager.id}`)).not.toContain(theirs);
      expect(await ids('status=ON_HOLD')).toContain(theirs);
      expect(await ids('status=ON_HOLD')).not.toContain(mine);
      expect(await ids(`q=${encodeURIComponent('deepa alpha')}`)).toContain(
        mine,
      );
      expect(await ids('status=ON_HOLD', c.manager)).not.toContain(theirs);
      await get(c.boss, '/vendors?status=GONE').expect(400);
      const cleared = await send('patch', c.manager, `/vendors/${mine}`, {
        gstin: null,
      }).expect(200);
      expect(cleared.body.gstin).toBeNull();
      const events = await prisma.vendorDocumentEvent.findMany({
        where: { document: { vendorId: mine } },
        select: { note: true },
      });
      expect(events.map((e) => e.note)).toContain('GSTIN removed.');
      const changed = await send('patch', c.manager, `/vendors/${mine}`, {
        gstin: '29AAPFU0939F1Z8',
      });
      expect([200, 400]).toContain(changed.status);
    });

    it('reinstates a suspended vendor that has no suspension on file as active, and shows no suspension detail', async () => {
      const vendor = await makeVendor(manager, { status: 'SUSPENDED' });
      const shown = await get(c.manager, `/vendors/${vendor}`).expect(200);
      expect(shown.body.status).toBe('SUSPENDED');
      expect(shown.body.suspension).toBeNull();
      const back = await send(
        'post',
        c.manager,
        `/vendors/${vendor}/reinstate`,
        { reason: 'Cleared.' },
      );
      expect(back.status, JSON.stringify(back.body)).toBe(200);
      expect(back.body.status).toBe('ACTIVE');
      const log = await prisma.vendorStatusChange.findMany({
        where: { vendorId: vendor },
        select: { fromStatus: true, toStatus: true },
      });
      expect(log).toEqual([{ fromStatus: 'SUSPENDED', toStatus: 'ACTIVE' }]);
      await send('post', c.manager, `/vendors/${vendor}/reinstate`, {
        reason: 'Again.',
      }).expect(409);
      await prisma.vendorStatusChange.deleteMany({
        where: { vendorId: vendor },
      });
    });

    it('a suspension that loses the race to an archive is 404 and one that loses to a new owner is 409', async () => {
      const archived = await makeVendor();
      const gone = await changeBehindLock(
        prisma,
        'vendors',
        archived,
        (tx) =>
          tx.vendor.update({
            where: { id: archived },
            data: { archivedAt: new Date() },
          }),
        () =>
          send('post', c.manager, `/vendors/${archived}/suspend`, {
            reason: 'Quality.',
          }),
      );
      expect(gone.status).toBe(404);
      const moved = await makeVendor();
      const reassigned = await changeBehindLock(
        prisma,
        'vendors',
        moved,
        (tx) =>
          tx.vendor.update({
            where: { id: moved },
            data: { ownerId: otherManager.id },
          }),
        () =>
          send('post', c.manager, `/vendors/${moved}/suspend`, {
            reason: 'Quality.',
          }),
      );
      expect(reassigned.status).toBe(409);
      expect(
        (await prisma.vendor.findUniqueOrThrow({ where: { id: moved } }))
          .status,
      ).not.toBe('SUSPENDED');
      expect(
        await prisma.vendorStatusChange.count({
          where: { vendorId: { in: [archived, moved] } },
        }),
      ).toBe(0);
    });
  });

  describe('document schedules and shared jobs', () => {
    it('sets the review interval, an expiry day and clears it, and refuses an empty or bad schedule', async () => {
      const vendor = await makeVendor();
      const schedule = (kind: string, body: object, cookie = c.manager) =>
        send(
          'put',
          cookie,
          `/vendors/${vendor}/documents/${kind}/schedule`,
          body,
        );
      const interval = await schedule('GST', { reviewIntervalDays: 90 }).expect(
        200,
      );
      expect(interval.body).toMatchObject({
        kind: 'GST',
        reviewIntervalDays: 90,
        expiresOn: null,
      });
      const expiry = addDays(today, 400);
      const dated = await schedule('GST', { expiresOn: expiry }).expect(200);
      expect(dated.body.expiresOn).toBe(expiry);
      const cleared = await schedule('GST', { expiresOn: null }).expect(200);
      expect(cleared.body.expiresOn).toBeNull();
      await schedule('PAN', {}).expect(400);
      await schedule('PAN', { reviewIntervalDays: 0 }).expect(400);
      await schedule('PAN', { expiresOn: 'someday' }).expect(400);
      await schedule('PASSPORT', { reviewIntervalDays: 30 }).expect(400);
      await schedule('PAN', { reviewIntervalDays: 30 }, c.tl).expect(403);
      await schedule('PAN', { reviewIntervalDays: 30 }, c.otherManager).expect(
        404,
      );
      const list = await get(c.accounts, `/vendors/${vendor}/documents`).expect(
        200,
      );
      expect((list.body as { kind: string }[]).map((d) => d.kind)).toEqual([
        'BANK',
        'GST',
        'PAN',
        'AGREEMENT',
      ]);
      const log = await prisma.vendorDocumentEvent.findMany({
        where: { document: { vendorId: vendor }, kind: 'SCHEDULED' },
        orderBy: { createdAt: 'asc' },
        select: { note: true, changedById: true },
      });
      expect(log.map((l) => l.note)).toEqual([
        'Every 90 days, no expiry.',
        `Every 90 days, expires ${expiry}.`,
        'Every 90 days, no expiry.',
      ]);
      expect(log.every((l) => l.changedById === manager.id)).toBe(true);
    });

    it('shares a job with an approved vendor once, and refuses a vendor still in review and anyone outside the scope', async () => {
      const vendor = await makeVendor(manager, {
        verificationStatus: 'APPROVED',
      });
      const inReview = await makeVendor();
      const clientRow = await prisma.client.create({
        data: {
          agencyId,
          name: `Deepa Share ${randomUUID().slice(0, 6)}`,
          managerId: manager.id,
          createdById: boss.id,
        },
        select: { id: true },
      });
      const job = await prisma.requirement.create({
        data: {
          clientId: clientRow.id,
          title: 'Shared job',
          createdById: manager.id,
        },
        select: { id: true },
      });
      const body = { requirementId: job.id };
      const review = await send(
        'post',
        c.manager,
        `/vendors/${inReview}/requirements`,
        body,
      ).expect(409);
      expect(review.body.message).toBeDefined();
      await send(
        'post',
        c.manager,
        `/vendors/${vendor}/requirements`,
        body,
      ).expect(201);
      const again = await send(
        'post',
        c.manager,
        `/vendors/${vendor}/requirements`,
        body,
      ).expect(409);
      expect(again.body.message).toBeDefined();
      await send(
        'post',
        c.otherManager,
        `/vendors/${vendor}/requirements`,
        body,
      ).expect(404);
      await send('post', c.manager, `/vendors/${vendor}/requirements`, {
        requirementId: randomUUID(),
      }).expect(404);
      await send(
        'post',
        c.recruiter,
        `/vendors/${vendor}/requirements`,
        body,
      ).expect(403);
      const listed = await get(
        c.manager,
        `/vendors/${vendor}/requirements`,
      ).expect(200);
      expect(listed.body.items ?? listed.body).toHaveLength(1);
    });
  });

  describe('seats, performance and review reads', () => {
    it('lists seat events made by a vendor login and by a staff member', async () => {
      const vendor = await makeVendor(manager, {
        verificationStatus: 'APPROVED',
      });
      const main = await prisma.vendorUser.create({
        data: {
          vendorId: vendor,
          email: `main+${randomUUID().slice(0, 8)}@example.test`,
          passwordHash: 'x',
          isMain: true,
          createdById: manager.id,
        },
        select: { id: true, email: true },
      });
      const seat = await prisma.vendorUser.create({
        data: {
          vendorId: vendor,
          email: `seat+${randomUUID().slice(0, 8)}@example.test`,
          passwordHash: 'x',
          isMain: false,
          name: 'Deepa Seat One',
          createdByVendorUserId: main.id,
        },
        select: { id: true, email: true },
      });
      const named = await prisma.vendorUser.create({
        data: {
          vendorId: vendor,
          email: `named+${randomUUID().slice(0, 8)}@example.test`,
          passwordHash: 'x',
          isMain: false,
          name: 'Deepa Seat',
          createdByVendorUserId: main.id,
        },
        select: { id: true },
      });
      await prisma.vendorSeatEvent.createMany({
        data: [
          { seatId: seat.id, actorId: main.id, kind: 'CREATED' },
          { seatId: named.id, staffActorId: manager.id, kind: 'DISABLED' },
        ],
      });
      const events = await get(
        c.manager,
        `/vendors/${vendor}/seats/events`,
      ).expect(200);
      const rows = events.body.items as {
        seatName: string;
        actorKind: string;
        actorName: string;
      }[];
      const bySeat = new Map(rows.map((r) => [r.seatName, r]));
      expect(bySeat.get('Deepa Seat One')).toMatchObject({
        actorKind: 'VENDOR',
        actorName: main.email,
      });
      expect(bySeat.get('Deepa Seat')).toMatchObject({
        actorKind: 'STAFF',
        actorName: 'Deepa',
      });
      await get(c.otherManager, `/vendors/${vendor}/seats/events`).expect(404);
      await get(c.accounts, `/vendors/${vendor}/seats/events`).expect(403);
      const seats = await get(c.manager, `/vendors/${vendor}/seats`).expect(
        200,
      );
      expect(seats.body.items.map((s: { id: string }) => s.id).sort()).toEqual(
        [named.id, seat.id].sort(),
      );
      await prisma.vendorSeatEvent.deleteMany({
        where: { seat: { vendorId: vendor } },
      });
      await prisma.vendorUser.deleteMany({
        where: { vendorId: vendor, isMain: false },
      });
    });

    it('answers an empty performance page for a search that matches no vendor, and 404s the review of an unknown vendor', async () => {
      const empty = await get(
        c.manager,
        `/vendors/performance?q=${randomUUID()}`,
      ).expect(200);
      expect(empty.body.items).toEqual([]);
      expect(empty.body.total).toBe(0);
      await get(c.recruiter, '/vendors/performance').expect(403);
      const unknown = randomUUID();
      await get(c.manager, `/vendors/${unknown}/verification`).expect(404);
      await get(c.manager, `/vendors/${unknown}/verification/events`).expect(
        404,
      );
      await send(
        'post',
        c.manager,
        `/vendors/${unknown}/verification/approve`,
        {},
      ).expect(404);
      await send('post', c.manager, `/vendors/${unknown}/verification/reject`, {
        reason: 'No.',
      }).expect(404);
      await send('post', c.manager, `/vendors/${unknown}/verification/reopen`, {
        reason: 'Again.',
      }).expect(404);
    });
  });

  describe('list searches', () => {
    it('finds a vendor by phone digits, by code in three spellings and by every filter of the list', async () => {
      const vendor = await makeVendor(manager, {
        verificationStatus: 'APPROVED',
        specialties: ['BFSI'],
        contactPhone: '9876543210',
      });
      const row = await prisma.vendor.findUniqueOrThrow({
        where: { id: vendor },
        select: { code: true },
      });
      const ids = async (qs: string, as = c.manager) =>
        (
          (await get(as, `/vendors?${qs}&pageSize=100`).expect(200)).body
            .items as { id: string }[]
        ).map((v) => v.id);
      expect(await ids(`q=${encodeURIComponent('+91 98765-43210')}`)).toContain(
        vendor,
      );
      expect(await ids('q=987654')).toContain(vendor);
      expect(await ids(`q=VEN-${String(row.code).padStart(4, '0')}`)).toContain(
        vendor,
      );
      expect(await ids(`q=ven ${row.code}`)).toContain(vendor);
      expect(await ids(`q=${row.code}`)).toContain(vendor);
      expect(await ids(`q=no-such-vendor-${randomUUID()}`)).toEqual([]);
      expect(await ids('specialty=BFSI')).toContain(vendor);
      expect(await ids('specialty=IT')).not.toContain(vendor);
      expect(await ids('verification=APPROVED')).toContain(vendor);
      expect(await ids('verification=PENDING_REVIEW')).not.toContain(vendor);
      expect(await ids('reviewDue=true')).not.toContain(vendor);
      expect(await ids('filesWaiting=true')).not.toContain(vendor);
      expect(await ids('reviewDue=false&filesWaiting=false')).toContain(vendor);
      await get(c.manager, '/vendors?verification=GOLD').expect(400);
      await get(c.manager, '/vendors?reviewDue=maybe').expect(400);
    });
  });
});
