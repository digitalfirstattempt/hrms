import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

interface VendorBody {
  id: string;
  specialties: string[];
  preferredCities: string[];
  sourcingCapacity: number | null;
}

// T-876 (D-213): a vendor's specialties, preferred cities and sourcing capacity.
describe('Vendor specialization and hiring geography (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const vendorIds: string[] = [];
  const http = () => request(app.getHttpServer());

  const post = (cookie: string, body: object = {}) =>
    http()
      .post('/api/v1/vendors')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ...body,
      });

  const patch = (cookie: string, id: string, body: object) =>
    http()
      .patch(`/api/v1/vendors/${id}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function add(cookie: string, body: object = {}): Promise<VendorBody> {
    const res = await post(cookie, body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    vendorIds.push((res.body as VendorBody).id);
    return res.body as VendorBody;
  }

  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const other = await createDeepa('MANAGER', boss.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const tl = await createDeepa('TL', manager.id);
    return {
      boss: await sessionFor(boss),
      manager: await sessionFor(manager),
      other: await sessionFor(other),
      accounts: await sessionFor(accounts),
      tl: await sessionFor(tl),
    };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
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

  it('a new vendor starts with nothing stated', async () => {
    const { manager } = await org();
    const vendor = await add(manager);
    expect(vendor).toMatchObject({
      specialties: [],
      preferredCities: [],
      sourcingCapacity: null,
    });
  });

  it('create stores the three fields, cleaning cities and dropping repeated specialties', async () => {
    const { manager } = await org();
    const vendor = await add(manager, {
      specialties: ['BFSI', 'IT', 'BFSI'],
      preferredCities: [' Pune ', 'pune', 'Navi  Mumbai', ''],
      sourcingCapacity: 40,
    });
    expect(vendor.specialties).toEqual(['BFSI', 'IT']);
    expect(vendor.preferredCities).toEqual(['Pune', 'Navi Mumbai']);
    expect(vendor.sourcingCapacity).toBe(40);
    const list = await http()
      .get('/api/v1/vendors')
      .set('Cookie', manager)
      .query({ pageSize: 100 });
    const row = (list.body as { items: VendorBody[] }).items.find(
      (v) => v.id === vendor.id,
    );
    expect(row?.preferredCities).toEqual(['Pune', 'Navi Mumbai']);
  });

  it('update changes, leaves alone and clears the fields', async () => {
    const { manager } = await org();
    const vendor = await add(manager, {
      specialties: ['BPO'],
      preferredCities: ['Delhi'],
      sourcingCapacity: 10,
    });
    const kept = await patch(manager, vendor.id, { city: 'Noida' }).expect(200);
    expect(kept.body).toMatchObject({
      specialties: ['BPO'],
      preferredCities: ['Delhi'],
      sourcingCapacity: 10,
    });
    const changed = await patch(manager, vendor.id, {
      specialties: ['SALES', 'IT'],
      sourcingCapacity: 25,
    }).expect(200);
    expect(changed.body).toMatchObject({
      specialties: ['SALES', 'IT'],
      preferredCities: ['Delhi'],
      sourcingCapacity: 25,
    });
    const cleared = await patch(manager, vendor.id, {
      specialties: [],
      preferredCities: [],
      sourcingCapacity: null,
    }).expect(200);
    expect(cleared.body).toMatchObject({
      specialties: [],
      preferredCities: [],
      sourcingCapacity: null,
    });
  });

  it('refuses bad values with 400 and stores nothing', async () => {
    const { manager } = await org();
    const vendor = await add(manager);
    const bad: object[] = [
      { specialties: ['HEALTHCARE'] },
      { specialties: 'BFSI' },
      { specialties: null },
      { preferredCities: Array.from({ length: 11 }, (_, i) => `City ${i}`) },
      { preferredCities: ['x'.repeat(81)] },
      { preferredCities: [7] },
      { sourcingCapacity: 0 },
      { sourcingCapacity: -3 },
      { sourcingCapacity: 10_001 },
      { sourcingCapacity: 4.5 },
      { sourcingCapacity: '40' },
    ];
    for (const body of bad) {
      const res = await patch(manager, vendor.id, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const bounds = await patch(manager, vendor.id, {
      preferredCities: Array.from({ length: 10 }, (_, i) => `City ${i}`),
      sourcingCapacity: 10_000,
    }).expect(200);
    expect((bounds.body as VendorBody).preferredCities).toHaveLength(10);
    const create = await post(manager, { sourcingCapacity: 0 });
    expect(create.status).toBe(400);
  });

  it('the database CHECKs hold the same bounds', async () => {
    const { manager } = await org();
    const vendor = await add(manager);
    await expect(
      prisma.vendor.update({
        where: { id: vendor.id },
        data: { sourcingCapacity: 0 },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.vendor.update({
        where: { id: vendor.id },
        data: {
          preferredCities: Array.from({ length: 11 }, (_, i) => `C${i}`),
        },
      }),
    ).rejects.toThrow();
  });

  it('only the Owner and Manager write; the list filters by specialty inside data scope', async () => {
    const { boss, manager, other, accounts, tl } = await org();
    const mine = await add(manager, { specialties: ['BFSI', 'SALES'] });
    const plain = await add(manager, { specialties: ['IT'] });
    const theirs = await add(other, { specialties: ['BFSI'] });

    for (const cookie of [accounts, tl]) {
      await patch(cookie, mine.id, { specialties: ['BPO'] }).expect(403);
    }
    // Another Manager cannot see or edit it.
    await patch(other, mine.id, { sourcingCapacity: 5 }).expect(404);

    const ids = async (cookie: string, specialty: string) => {
      const res = await http()
        .get('/api/v1/vendors')
        .set('Cookie', cookie)
        .query({ specialty, pageSize: 100 })
        .expect(200);
      return (res.body as { items: VendorBody[] }).items.map((v) => v.id);
    };
    const managerBfsi = await ids(manager, 'BFSI');
    expect(managerBfsi).toContain(mine.id);
    expect(managerBfsi).not.toContain(plain.id);
    expect(managerBfsi).not.toContain(theirs.id);
    const ownerBfsi = await ids(boss, 'BFSI');
    expect(ownerBfsi).toEqual(expect.arrayContaining([mine.id, theirs.id]));
    expect(ownerBfsi).not.toContain(plain.id);
    // Accounts reads vendors but sees the same filter result.
    expect(await ids(accounts, 'IT')).toContain(plain.id);

    await http()
      .get('/api/v1/vendors')
      .set('Cookie', manager)
      .query({ specialty: 'HEALTHCARE' })
      .expect(400);
  });
});
