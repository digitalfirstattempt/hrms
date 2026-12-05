import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { VendorDocumentNoticesService } from './../src/notifications/vendor-document-notices.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-885 (F-152, D-249 to D-251): each vendor has four documents with a review day; staff re-verify them, a
// change makes one due at once, and the Owner and the vendor's Manager hear once per due period.
describe('Vendor document re-verification (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());
  const today = () => indiaDay(new Date());

  const write = (
    cookie: string,
    method: 'post' | 'patch' | 'put',
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const read = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);

  async function world() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const other = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const bossCookie = await sessionFor(boss);
    const managerCookie = await sessionFor(manager);
    const name = `Deepa Staffing ${randomUUID().slice(0, 8)}`;
    const created = await write(managerCookie, 'post', '/vendors', {
      name,
      city: 'Pune',
      contactName: 'Deepa',
      contactPhone: randomPhone(),
    }).expect(201);
    return {
      boss,
      manager,
      bossCookie,
      managerCookie,
      otherCookie: await sessionFor(other),
      tlCookie: await sessionFor(tl),
      accountsCookie: await sessionFor(accounts),
      vendorId: created.body.id as string,
      name,
    };
  }

  const doc = (body: { kind: string }[], kind: string) =>
    body.find((d) => d.kind === kind) as Record<string, unknown>;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const vendors = await prisma.vendor.findMany({
      where: { createdById: { in: userIds } },
      select: { id: true },
    });
    const vendorIds = vendors.map((v) => v.id);
    await prisma.vendorDocumentEvent.deleteMany({
      where: { document: { vendorId: { in: vendorIds } } },
    });
    await prisma.vendorDocument.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('gives a new vendor its four documents, current, with the default intervals', async () => {
    const { managerCookie, vendorId } = await world();
    const res = await read(
      managerCookie,
      `/vendors/${vendorId}/documents`,
    ).expect(200);
    expect(res.body.map((d: { kind: string }) => d.kind)).toEqual([
      'BANK',
      'GST',
      'PAN',
      'AGREEMENT',
    ]);
    expect(
      res.body.every((d: { state: string }) => d.state === 'CURRENT'),
    ).toBe(true);
    expect(doc(res.body, 'BANK')).toMatchObject({
      reviewIntervalDays: 180,
      dueOn: addDays(today(), 180),
    });
    const vendor = await read(managerCookie, `/vendors/${vendorId}`).expect(
      200,
    );
    expect(vendor.body.documentsDueCount).toBe(0);
  });

  it('re-verifies: audited, clock restarts, a waiting change clears', async () => {
    const { managerCookie, vendorId } = await world();
    await write(
      managerCookie,
      'post',
      `/vendors/${vendorId}/documents/BANK/change`,
      { note: 'New account.' },
    ).expect(200);
    const verified = await write(
      managerCookie,
      'post',
      `/vendors/${vendorId}/documents/BANK/verify`,
      {
        note: 'Cheque seen.',
      },
    ).expect(200);
    expect(verified.body).toMatchObject({
      state: 'CURRENT',
      changeReportedOn: null,
      dueOn: addDays(today(), 180),
    });
    expect(verified.body.verifiedBy).toBeTruthy();
    expect(verified.body.lastVerifiedAt).toBeTruthy();
    const events = await read(
      managerCookie,
      `/vendors/${vendorId}/documents/events`,
    ).expect(200);
    expect(events.body.items.map((e: { kind: string }) => e.kind)).toEqual([
      'VERIFIED',
      'CHANGED',
    ]);
    expect(events.body.items[0]).toMatchObject({
      documentKind: 'BANK',
      note: 'Cheque seen.',
    });
  });

  it('a reported bank change, a new GSTIN and a new agreement make their document due today', async () => {
    const { managerCookie, vendorId } = await world();
    const bank = await write(
      managerCookie,
      'post',
      `/vendors/${vendorId}/documents/BANK/change`,
    ).expect(200);
    expect(bank.body).toMatchObject({ state: 'DUE', dueOn: today() });
    await write(managerCookie, 'patch', `/vendors/${vendorId}`, {
      gstin: '29ABCDE1234F1ZW',
    }).expect(200);
    await write(managerCookie, 'patch', `/vendors/${vendorId}`, {
      city: 'Delhi',
    }).expect(200);
    const docs = await read(
      managerCookie,
      `/vendors/${vendorId}/documents`,
    ).expect(200);
    expect(doc(docs.body, 'GST')).toMatchObject({
      state: 'DUE',
      dueOn: today(),
    });
    expect(doc(docs.body, 'PAN').state).toBe('CURRENT');
    const vendor = await read(managerCookie, `/vendors/${vendorId}`).expect(
      200,
    );
    expect(vendor.body.documentsDueCount).toBe(2);
    const list = await read(managerCookie, '/vendors?reviewDue=true').expect(
      200,
    );
    expect(list.body.items.map((v: { id: string }) => v.id)).toContain(
      vendorId,
    );
    const clean = await read(
      managerCookie,
      `/vendors?reviewDue=true&q=${encodeURIComponent('zzz-none')}`,
    ).expect(200);
    expect(clean.body.total).toBe(0);
  });

  it('sets a schedule; an expiry in the past is expired and cannot be verified until moved', async () => {
    const { managerCookie, vendorId } = await world();
    await write(
      managerCookie,
      'put',
      `/vendors/${vendorId}/documents/AGREEMENT/schedule`,
      {},
    ).expect(400);
    const yesterday = addDays(today(), -1);
    const expired = await write(
      managerCookie,
      'put',
      `/vendors/${vendorId}/documents/AGREEMENT/schedule`,
      {
        reviewIntervalDays: 90,
        expiresOn: yesterday,
      },
    ).expect(200);
    expect(expired.body).toMatchObject({
      state: 'EXPIRED',
      reviewIntervalDays: 90,
      dueOn: yesterday,
    });
    await write(
      managerCookie,
      'post',
      `/vendors/${vendorId}/documents/AGREEMENT/verify`,
    ).expect(409);
    const moved = await write(
      managerCookie,
      'put',
      `/vendors/${vendorId}/documents/AGREEMENT/schedule`,
      {
        expiresOn: addDays(today(), 400),
      },
    ).expect(200);
    expect(moved.body.state).toBe('CURRENT');
    const verified = await write(
      managerCookie,
      'post',
      `/vendors/${vendorId}/documents/AGREEMENT/verify`,
    ).expect(200);
    expect(verified.body).toMatchObject({
      state: 'CURRENT',
      dueOn: addDays(today(), 90),
    });
  });

  it('role and scope: Accounts reads, only Owner and Manager write, others get 403 or 404', async () => {
    const {
      bossCookie,
      managerCookie,
      otherCookie,
      tlCookie,
      accountsCookie,
      vendorId,
    } = await world();
    const path = `/vendors/${vendorId}/documents`;
    await read(accountsCookie, path).expect(200);
    await write(accountsCookie, 'post', `${path}/BANK/verify`).expect(403);
    await read(tlCookie, path).expect(403);
    await write(tlCookie, 'post', `${path}/BANK/verify`).expect(403);
    await read(otherCookie, path).expect(404);
    await write(otherCookie, 'post', `${path}/BANK/verify`).expect(404);
    await write(bossCookie, 'post', `${path}/BANK/verify`).expect(200);
    await write(managerCookie, 'post', `${path}/NOPE/verify`).expect(400);
  });

  const notices = async (cookie: string, name: string) => {
    const res = await read(
      cookie,
      '/notifications?kind=VENDOR_DOCUMENT_DUE&pageSize=100',
    ).expect(200);
    return res.body.items.filter((n: { message: string }) =>
      n.message.includes(name),
    );
  };

  it('tells the Owner and the vendor’s Manager once per due period, nobody else, and again after a re-verify', async () => {
    const {
      boss,
      manager,
      bossCookie,
      managerCookie,
      otherCookie,
      accountsCookie,
      vendorId,
      name,
    } = await world();
    // The oldest due day, so the Owner (who sees every vendor in the shared database) reaches it within one check.
    const first = toDbDate('2000-01-01');
    await prisma.vendorDocument.updateMany({
      where: { vendorId, kind: 'PAN' },
      data: { dueOn: first },
    });
    expect(await notices(managerCookie, name)).toHaveLength(1);
    expect((await notices(managerCookie, name))[0].message).toContain('PAN of');
    expect(await notices(bossCookie, name)).toHaveLength(1);
    expect(await notices(otherCookie, name)).toHaveLength(0);
    expect(await notices(accountsCookie, name)).toHaveLength(0);
    // Polling again writes nothing new.
    expect(await notices(managerCookie, name)).toHaveLength(1);

    // A re-verify moves the review day; when it falls due again that is a new period, told again.
    await write(
      managerCookie,
      'post',
      `/vendors/${vendorId}/documents/PAN/verify`,
    ).expect(200);
    await prisma.vendorDocument.updateMany({
      where: { vendorId, kind: 'PAN' },
      data: { dueOn: toDbDate('2000-01-02') },
    });
    const service = app.get(VendorDocumentNoticesService);
    const later = new Date(Date.now() + 5 * 60 * 1000);
    await service.raiseFor(manager, later);
    await service.raiseFor(boss, later);
    expect(await notices(managerCookie, name)).toHaveLength(2);
    expect(await notices(bossCookie, name)).toHaveLength(2);
    // Raising again for the same period adds nothing.
    await service.raiseFor(manager, new Date(later.getTime() + 5 * 60 * 1000));
    expect(await notices(managerCookie, name)).toHaveLength(2);
  });

  it('still reaches a new due document after more than 500 already-told ones', async () => {
    const { manager, managerCookie, vendorId, name } = await world();
    const rows = Array.from({ length: 520 }, (_, i) => ({
      id: randomUUID(),
      name: `Deepa Backlog ${randomUUID().slice(0, 8)} ${i}`,
      city: 'Pune',
      contactName: 'Deepa',
      contactPhone: randomPhone(),
      ownerId: manager.id,
      createdById: manager.id,
      agencyId: BOOTSTRAP_AGENCY_ID,
    }));
    await prisma.vendor.createMany({ data: rows });
    const docs = rows.map((v) => ({
      id: randomUUID(),
      vendorId: v.id,
      kind: 'BANK' as const,
      reviewIntervalDays: 180,
      dueOn: toDbDate('2001-01-01'),
    }));
    await prisma.vendorDocument.createMany({ data: docs });
    await prisma.notification.createMany({
      data: docs.map((d) => ({
        userId: manager.id,
        kind: 'VENDOR_DOCUMENT_DUE' as const,
        message: 'Told already.',
        documentKey: `${d.id}:2001-01-01`,
      })),
    });
    // Newer than all of the told ones.
    await prisma.vendorDocument.updateMany({
      where: { vendorId, kind: 'PAN' },
      data: { dueOn: toDbDate(addDays(today(), -1)) },
    });
    const found = await notices(managerCookie, name);
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('PAN of');
  });

  it('a verify and a reported change on one document never lose the change', async () => {
    const { managerCookie, vendorId } = await world();
    const path = `/vendors/${vendorId}/documents/BANK`;
    await Promise.all([
      write(managerCookie, 'post', `${path}/verify`),
      write(managerCookie, 'post', `${path}/change`),
    ]);
    const docs = await read(
      managerCookie,
      `/vendors/${vendorId}/documents`,
    ).expect(200);
    const bank = doc(docs.body, 'BANK');
    // Either order is consistent: the change stands (due today) or the verify came after it (clear, current).
    if (bank.changeReportedOn) {
      expect(bank).toMatchObject({ state: 'DUE', dueOn: today() });
    } else {
      expect(bank).toMatchObject({
        state: 'CURRENT',
        dueOn: addDays(today(), 180),
      });
    }
  });
});
