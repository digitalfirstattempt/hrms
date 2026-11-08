import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const letter = () => LETTERS[randomInt(0, LETTERS.length)] as string;

function randomPan(): string {
  return `${letter()}${letter()}${letter()}${letter()}${letter()}${randomInt(1000, 10000)}${letter()}`;
}

function randomAccount(): string {
  return String(randomInt(100_000_000_000, 999_999_999_999));
}

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-846d (F-113, D-936): a PAN, company PAN or bank account another vendor holds is flagged by a keyed HMAC blind
// index, without saying whose vendor it is or what the value is.
describe('Vendor duplicate PAN and bank account detection (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());
  const vendorIds: string[] = [];
  let boss: string;
  let manager: string;
  let accounts: string;
  let managerBId: string;

  const identity = (cookie: string, id: string) =>
    http().get(`/api/v1/vendors/${id}/identity`).set('Cookie', cookie);
  const save = (id: string, body: object) =>
    http()
      .patch(`/api/v1/vendors/${id}/identity`)
      .set('Cookie', manager)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function addVendor(): Promise<string> {
    const res = await http()
      .post('/api/v1/vendors')
      .set('Cookie', manager)
      .set('X-Requested-With', 'fetch')
      .send({
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
      })
      .expect(201);
    vendorIds.push(res.body.id as string);
    return res.body.id as string;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const b = await createDeepa('BOSS');
    const m = await createDeepa('MANAGER', b.id);
    const a = await createDeepa('ACCOUNTS', m.id);
    boss = await sessionFor(b);
    manager = await sessionFor(m);
    accounts = await sessionFor(a);
    managerBId = (await createDeepa('MANAGER', b.id)).id;
  });

  afterAll(async () => {
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('warns on the same PAN and bank account, and says only which fields', async () => {
    const pan = randomPan();
    const account = randomAccount();
    const first = await addVendor();
    const firstSave = await save(first, { pan, bankAccount: account }).expect(
      200,
    );
    expect(firstSave.body.duplicates).toEqual([]);

    const second = await addVendor();
    const res = await save(second, { pan, bankAccount: account }).expect(200);
    expect(res.body.duplicates.sort()).toEqual(['BANK_ACCOUNT', 'PAN']);
    // Nothing about the other vendor or the plain value.
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(pan);
    expect(text).not.toContain(account);
    expect(text).not.toContain(first);

    // The first vendor is now flagged too, on read, for every role that reads it.
    for (const cookie of [manager, boss, accounts]) {
      const read = await identity(cookie, first).expect(200);
      expect(read.body.duplicates.sort()).toEqual(['BANK_ACCOUNT', 'PAN']);
    }
  });

  it("finds a PAN held as another vendor's company PAN, and stops once it is changed", async () => {
    const pan = randomPan();
    const a = await addVendor();
    await save(a, { companyPan: pan }).expect(200);
    const b = await addVendor();
    const res = await save(b, { pan }).expect(200);
    expect(res.body.duplicates).toEqual(['PAN']);
    const changed = await save(b, { pan: randomPan() }).expect(200);
    expect(changed.body.duplicates).toEqual([]);
    expect((await identity(manager, a).expect(200)).body.duplicates).toEqual(
      [],
    );
  });

  it('stores no plain or unkeyed value in the index columns', async () => {
    const pan = randomPan();
    const id = await addVendor();
    await save(id, { pan }).expect(200);
    const row = await prisma.vendorIdentity.findUniqueOrThrow({
      where: { vendorId: id },
      select: { panBlind: true, panCipher: true },
    });
    expect(row.panBlind).toMatch(/^1\.[0-9a-f]{64}$/);
    expect(row.panBlind).not.toContain(pan);
    const { createHash } = await import('node:crypto');
    const bare = createHash('sha256').update(pan).digest('hex');
    expect(row.panBlind).not.toContain(bare);
  });

  it('does not match an archived vendor or a different value', async () => {
    const pan = randomPan();
    const a = await addVendor();
    await save(a, { pan }).expect(200);
    await prisma.vendor.update({
      where: { id: a },
      data: { archivedAt: new Date() },
    });
    const b = await addVendor();
    expect((await save(b, { pan }).expect(200)).body.duplicates).toEqual([]);
    const c = await addVendor();
    expect(
      (await save(c, { pan: randomPan() }).expect(200)).body.duplicates,
    ).toEqual([]);
  });

  it('does not reveal a duplicate held by a vendor outside the caller scope', async () => {
    const pan = randomPan();
    const mine = await addVendor();
    await save(mine, { pan }).expect(200);
    // A vendor with the same PAN that belongs to another Manager.
    const other = await addVendor();
    await save(other, { pan }).expect(200);
    await prisma.vendor.update({
      where: { id: other },
      data: { ownerId: managerBId },
    });
    // The Owner sees both, so it is a duplicate for the Owner; the first Manager no longer sees `other`.
    expect((await identity(boss, mine).expect(200)).body.duplicates).toEqual([
      'PAN',
    ]);
    expect((await identity(manager, mine).expect(200)).body.duplicates).toEqual(
      [],
    );
  });

  it('indexes a vendor saved before the blind index existed, so a new vendor sharing its PAN is flagged', async () => {
    const pan = randomPan();
    const legacy = await addVendor();
    await save(legacy, { pan }).expect(200);
    await prisma.vendorIdentity.update({
      where: { vendorId: legacy },
      data: { panBlind: null },
    });
    const fresh = await addVendor();
    expect((await save(fresh, { pan }).expect(200)).body.duplicates).toEqual([
      'PAN',
    ]);
    const row = await prisma.vendorIdentity.findUniqueOrThrow({
      where: { vendorId: legacy },
      select: { panBlind: true },
    });
    expect(row.panBlind).not.toBeNull();
  });
});
