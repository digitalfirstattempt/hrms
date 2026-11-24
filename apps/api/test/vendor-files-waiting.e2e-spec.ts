import { randomInt, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  PASSWORD,
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  acceptedAgreement,
  deleteOwnAgency,
  useOwnAgency,
} from './helpers.js';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

const PDF = Buffer.from('%PDF-1.7\nDeepa document\n%%EOF\n');
const PDF2 = Buffer.from('%PDF-1.7\nDeepa corrected document\n%%EOF\n');

// T-1011 (D-570, D-571): a vendor's file tells its Manager and the Owner, and the vendors list counts and filters
// the requests waiting for review.
describe('Vendor files waiting (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  const http = () => request(app.getHttpServer());
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const previousUploadDir = process.env.UPLOAD_DIR;
  let uploadDir: string;
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  const c: Record<string, string> = {};
  let a: { id: string; cookie: string };
  let b: { id: string; cookie: string };
  let idle: string;

  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const send = (cookie: string, id: string, data: Buffer) =>
    http()
      .post(`/api/v1/vendor-portal/document-requests/${id}/file`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', data, 'pan.pdf');

  async function vendorWithLogin(label: string, ownerId: string) {
    const vendor = await prisma.vendor.create({
      data: {
        agencyId,
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId,
        createdById: boss.id,
        agreementAcceptances: await acceptedAgreement(prisma, boss.id),
      },
      select: { id: true },
    });
    vendorIds.push(vendor.id);
    const email = `deepa.${label}.${run}@agency.test`;
    await post(c.boss, `/vendors/${vendor.id}/login`, {
      email,
      password: PASSWORD,
    }).expect(201);
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    const cookie = header
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0];
    return { id: vendor.id, cookie };
  }

  const ask = async (vendorId: string, kind = 'PAN_CARD') => {
    const made = await post(c.boss, `/vendors/${vendorId}/document-requests`, {
      kind,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    return made.body.id as string;
  };

  /** The caller's own notices of this kind that name the given vendor. */
  async function notices(cookie: string, vendorName: string) {
    const res = await get(
      cookie,
      '/notifications?kind=VENDOR_FILE_SUBMITTED&pageSize=100',
    ).expect(200);
    return (res.body.items as { message: string }[])
      .map((n) => n.message)
      .filter((m) => m.includes(vendorName));
  }

  /** The person opens their bell: every notice of this kind is read, so the next file tells them again. */
  const markRead = (userId: string) =>
    prisma.notification.updateMany({
      where: { userId, kind: 'VENDOR_FILE_SUBMITTED' },
      data: { readAt: new Date() },
    });

  const listed = async (cookie: string, query: string) => {
    const res = await get(
      cookie,
      `/vendors?q=${encodeURIComponent(`Deepa ${run}`)}&${query}`,
    ).expect(200);
    return res.body.items as {
      id: string;
      filesWaitingCount: number;
    }[];
  };

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t1011-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp());
    // Its own agency (T-2134): payouts, vendor files and webhooks tell every Owner (and Accounts) of the agency, and in
    // the shared agency that reached people another file was deleting, a foreign-key 409.
    agencyId = await useOwnAgency();
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.other = await sessionFor(otherManager);
    c.tl = await sessionFor(tl);
    c.accounts = await sessionFor(accounts);
    a = await vendorWithLogin('a', manager.id);
    b = await vendorWithLogin('b', otherManager.id);
    const quiet = await prisma.vendor.create({
      data: {
        agencyId,
        name: `Deepa ${run} quiet`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: manager.id,
        createdById: boss.id,
        agreementAcceptances: await acceptedAgreement(prisma, boss.id),
      },
      select: { id: true },
    });
    idle = quiet.id;
    vendorIds.push(idle);
  });

  afterAll(async () => {
    // Requests, files and events go with the vendor (cascade); notices go with the people (cascade).
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorAgreementAcceptance.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteOwnAgency(prisma);
    await app.close();
    await rm(uploadDir, { recursive: true, force: true });
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
  });

  it('a request that only waits on the vendor tells nobody and counts nothing', async () => {
    await ask(a.id);
    expect(await notices(c.manager, `Deepa ${run} a`)).toEqual([]);
    expect(await listed(c.manager, 'filesWaiting=true')).toEqual([]);
    const all = await listed(c.manager, '');
    expect(all.find((v) => v.id === a.id)?.filesWaitingCount).toBe(0);
  });

  it('the vendor sends a file: its Manager and the Owner are told, another Manager is not', async () => {
    const list = await get(a.cookie, '/vendor-portal/document-requests').expect(
      200,
    );
    const id = list.body.items[0].id as string;
    await send(a.cookie, id, PDF).expect(201);
    const mine = await notices(c.manager, `Deepa ${run} a`);
    expect(mine).toEqual([
      `Deepa ${run} a (VEN-${String(
        (await prisma.vendor.findUniqueOrThrow({ where: { id: a.id } })).code,
      ).padStart(4, '0')}) sent a file for PAN card.`,
    ]);
    expect(await notices(c.boss, `Deepa ${run} a`)).toHaveLength(1);
    expect(await notices(c.other, `Deepa ${run} a`)).toEqual([]);
    expect(await notices(c.accounts, `Deepa ${run} a`)).toEqual([]);
    expect(await notices(c.tl, `Deepa ${run} a`)).toEqual([]);
  });

  it('the vendors list counts the waiting file and filters to it, in scope only', async () => {
    const waiting = await listed(c.manager, 'filesWaiting=true');
    expect(waiting.map((v) => v.id)).toEqual([a.id]);
    expect(waiting[0].filesWaitingCount).toBe(1);
    const all = await listed(c.manager, '');
    expect(all.find((v) => v.id === idle)?.filesWaitingCount).toBe(0);
    // `filesWaiting=false` is the unfiltered list.
    expect((await listed(c.manager, 'filesWaiting=false')).length).toBe(
      all.length,
    );
    // The other Manager neither sees the vendor nor its count; Owner and Accounts see every vendor.
    expect(await listed(c.other, 'filesWaiting=true')).toEqual([]);
    expect((await listed(c.other, '')).some((v) => v.id === a.id)).toBe(false);
    for (const cookie of [c.boss, c.accounts]) {
      const rows = await listed(cookie, 'filesWaiting=true');
      expect(rows.map((v) => v.id)).toEqual([a.id]);
      expect(rows[0].filesWaitingCount).toBe(1);
    }
    const one = await get(c.manager, `/vendors/${a.id}`).expect(200);
    expect(one.body.filesWaitingCount).toBe(1);
    await get(c.other, `/vendors/${a.id}`).expect(404);
    await get(c.tl, '/vendors?filesWaiting=true').expect(403);
    await get(c.manager, '/vendors?filesWaiting=maybe').expect(400);
  });

  it('counts each vendor’s waiting requests separately, in one page', async () => {
    const second = await ask(a.id, 'GST_CERTIFICATE');
    await send(a.cookie, second, PDF).expect(201);
    const other = await ask(b.id);
    await send(b.cookie, other, PDF).expect(201);
    const rows = await listed(c.boss, 'filesWaiting=true');
    const count = new Map(rows.map((v) => [v.id, v.filesWaitingCount]));
    expect(count.get(a.id)).toBe(2);
    expect(count.get(b.id)).toBe(1);
    expect(await notices(c.other, `Deepa ${run} b`)).toHaveLength(1);
    expect(await notices(c.manager, `Deepa ${run} b`)).toEqual([]);
  });

  it('a second file while the first notice is unread adds no notice', async () => {
    // a sent PAN card and a GST certificate: the Manager and the Owner still hold the one notice from the first.
    expect(await notices(c.manager, `Deepa ${run} a`)).toHaveLength(1);
    expect(await notices(c.boss, `Deepa ${run} a`)).toHaveLength(1);
  });

  it('a corrected file tells them again, and a reviewed request leaves the count', async () => {
    const reqs = await get(c.boss, `/vendors/${a.id}/document-requests`).expect(
      200,
    );
    const pan = (reqs.body.items as { id: string; kind: string }[]).find(
      (r) => r.kind === 'PAN_CARD',
    )!;
    const gst = (reqs.body.items as { id: string; kind: string }[]).find(
      (r) => r.kind === 'GST_CERTIFICATE',
    )!;
    await post(
      c.manager,
      `/vendors/${a.id}/document-requests/${pan.id}/request-correction`,
      { comment: 'The scan is blurred.' },
    ).expect(200);
    expect((await listed(c.manager, 'filesWaiting=true'))[0]).toMatchObject({
      id: a.id,
      filesWaitingCount: 1,
    });
    await markRead(manager.id);
    await markRead(boss.id);
    await send(a.cookie, pan.id, PDF2).expect(201);
    const mine = await notices(c.manager, `Deepa ${run} a`);
    expect(mine).toHaveLength(2);
    expect(await notices(c.boss, `Deepa ${run} a`)).toHaveLength(2);
    expect(
      mine.some((m) => m.endsWith('sent a corrected file for PAN card.')),
    ).toBe(true);
    await post(
      c.manager,
      `/vendors/${a.id}/document-requests/${gst.id}/accept`,
    ).expect(200);
    await post(
      c.manager,
      `/vendors/${a.id}/document-requests/${pan.id}/accept`,
    ).expect(200);
    expect(await listed(c.manager, 'filesWaiting=true')).toEqual([]);
  });

  it('a refused upload leaves no notice', async () => {
    const id = await ask(a.id, 'AGREEMENT');
    await send(a.cookie, id, Buffer.alloc(0)).expect(400);
    const before = await notices(c.manager, `Deepa ${run} a`);
    expect(before).toHaveLength(2);
  });

  it('a stored former mute hides nothing (T-2335)', async () => {
    await prisma.user.update({
      where: { id: manager.id },
      data: { mutedNotificationKinds: ['VENDOR_FILE_SUBMITTED'] },
    });
    const list = await get(a.cookie, '/vendor-portal/document-requests').expect(
      200,
    );
    const open = (
      list.body.items as { id: string; kind: string; status: string }[]
    ).find((r) => r.kind === 'AGREEMENT')!;
    await markRead(manager.id);
    await markRead(boss.id);
    await send(a.cookie, open.id, PDF).expect(201);
    expect(await notices(c.manager, `Deepa ${run} a`)).toHaveLength(3);
    expect(await notices(c.boss, `Deepa ${run} a`)).toHaveLength(3);
  });

  it('an Owner who runs the vendor is told once, not twice', async () => {
    const own = await vendorWithLogin('own', boss.id);
    await send(own.cookie, await ask(own.id), PDF).expect(201);
    expect(await notices(c.boss, `Deepa ${run} own`)).toHaveLength(1);
    expect(await notices(c.manager, `Deepa ${run} own`)).toEqual([]);
  });

  it('an archived managing Manager is skipped without an error, and the Owner is still told', async () => {
    const gone = await createDeepa('MANAGER', boss.id);
    const orphan = await vendorWithLogin('orphan', gone.id);
    await prisma.user.update({
      where: { id: gone.id },
      data: { archivedAt: new Date() },
    });
    await send(orphan.cookie, await ask(orphan.id), PDF).expect(201);
    expect(await notices(c.boss, `Deepa ${run} orphan`)).toHaveLength(1);
    expect(
      await prisma.notification.count({
        where: { userId: gone.id, kind: 'VENDOR_FILE_SUBMITTED' },
      }),
    ).toBe(0);
  });
});
