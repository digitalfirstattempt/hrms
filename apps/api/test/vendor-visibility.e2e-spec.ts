import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { APP_SETTINGS, ROLES } from '@fa/shared';
import request from 'supertest';
import { AppSettingsService } from './../src/app-settings/app-settings.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  PASSWORD,
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// The rule is read from settings. The settings are rows in the one shared database, so this file gives its
// own app a fixed in-memory copy (T-961) and never touches the real rows.
const rule: Record<string, boolean | number> = {
  'vendorVisibility.enabled': true,
  'vendorVisibility.headStartHours': 24,
  'vendorVisibility.minSuccessPercent': 0,
  'vendorVisibility.minSupplied': 1,
};
const settings = {
  provide: AppSettingsService,
  useValue: {
    get: (key: keyof typeof APP_SETTINGS) =>
      Promise.resolve(rule[key] ?? APP_SETTINGS[key].default),
  },
};

// T-883 (F-150, D-360 to D-362): the Owner's rule gives priority vendors a head start on a published job; staff
// override it per job and per vendor with a reason. The portal enforces it on every read.
describe('Vendor performance-based visibility (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const clientIds: string[] = [];
  const requirementIds: string[] = [];
  const candidateIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'post' | 'put',
    cookie: string,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const post = (cookie: string, path: string, body: object = {}) =>
    send('post', cookie, path, body);
  const put = (cookie: string, path: string, body: object = {}) =>
    send('put', cookie, path, body);

  let boss: TestUser;
  let manager: TestUser;
  let other: TestUser;
  const c: Record<string, string> = {};
  let clientMine: string;
  let clientTheirs: string;
  let priority: string; // a vendor with a supplied candidate: priority under the test rule
  let standard: string; // a vendor with none: standard
  let priorityCookie: string;
  let standardCookie: string;

  async function vendor(label: string, ownerId = manager.id) {
    const row = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId,
        createdById: boss.id,
      },
      select: { id: true },
    });
    vendorIds.push(row.id);
    return row.id;
  }

  async function job(clientId: string, title: string) {
    const row = await prisma.requirement.create({
      data: {
        clientId,
        title: `${title} ${run}`,
        createdById: manager.id,
        location: 'Surat',
        description: `Deepa Textiles ${title}.`,
      },
      select: { id: true },
    });
    requirementIds.push(row.id);
    return row.id;
  }

  async function vendorCookie(vendorId: string) {
    const email = `deepa.vendor.${randomUUID().slice(0, 8)}@agency.test`;
    await post(c.boss, `/vendors/${vendorId}/login`, {
      email,
      password: PASSWORD,
    });
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header
      .find((h) => h.startsWith('fa_vendor_session='))!
      .split(';')[0];
  }

  const seen = async (cookie: string) => {
    const res = await get(cookie, '/vendor-portal/requirements?pageSize=100');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return (res.body.items as { id: string }[]).map((i) => i.id);
  };
  const publish = (id: string, published = true) =>
    post(c.manager, `/requirements/${id}/vendor-publication`, { published });
  /** Moves the publication time back, as if the job had been published that many hours ago. */
  const age = (id: string, hours: number) =>
    prisma.requirement.update({
      where: { id },
      data: { publishedAt: new Date(Date.now() - hours * 3_600_000) },
    });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp({ overrides: [settings] }));
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    other = await createDeepa('MANAGER', boss.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.other = await sessionFor(other);
    c.accounts = await sessionFor(accounts);
    c.tl = await sessionFor(tl);
    c.rec = await sessionFor(rec);
    const client = async (name: string, managerId: string) => {
      const row = await prisma.client.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa ${run} ${name}`,
          managerId,
          createdById: boss.id,
        },
        select: { id: true },
      });
      clientIds.push(row.id);
      return row.id;
    };
    clientMine = await client('Textiles', manager.id);
    clientTheirs = await client('Mills', other.id);
    priority = await vendor('Priority');
    standard = await vendor('Standard');
    const cand = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: randomPhone(),
        ownerId: manager.id,
        vendorId: priority,
        vendorConsentAt: new Date(),
      },
      select: { id: true },
    });
    candidateIds.push(cand.id);
    priorityCookie = await vendorCookie(priority);
    standardCookie = await vendorCookie(standard);
  });

  afterAll(async () => {
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.vendorBroadcastRecipient.deleteMany({
      where: { broadcast: { requirementId: { in: requirementIds } } },
    });
    await prisma.vendorBroadcast.deleteMany({
      where: { requirementId: { in: requirementIds } },
    });
    await prisma.vendorVisibilityChange.deleteMany({
      where: { requirementId: { in: requirementIds } },
    });
    await prisma.vendorVisibilityOverride.deleteMany({
      where: { requirementId: { in: requirementIds } },
    });
    await prisma.requirementVendorPublicationChange.deleteMany({
      where: { requirementId: { in: requirementIds } },
    });
    await prisma.vendorRequirement.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorUser.deleteMany({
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

  // A published job is every vendor's and the files share one database: nothing stays published past its test.
  afterEach(async () => {
    rule['vendorVisibility.enabled'] = true;
    await prisma.vendorVisibilityOverride.deleteMany({
      where: { requirementId: { in: requirementIds } },
    });
    await prisma.requirement.updateMany({
      where: { id: { in: requirementIds }, publishedToVendors: true },
      data: { publishedToVendors: false, publishedAt: null },
    });
  });

  describe('the rule', () => {
    it('gives a priority vendor the job at once and a standard vendor after the head start', async () => {
      const id = await job(clientMine, 'Weaver');
      await publish(id).then((r) => expect(r.status).toBe(200));
      expect(await seen(priorityCookie)).toContain(id);
      expect(await seen(standardCookie)).not.toContain(id);
      // A single read, the JD and the answer are the same 404 as a job that does not exist.
      expect(
        (await get(standardCookie, `/vendor-portal/requirements/${id}`)).status,
      ).toBe(404);
      expect(
        (
          await put(
            standardCookie,
            `/vendor-portal/requirements/${id}/response`,
            { response: 'INTERESTED' },
          )
        ).status,
      ).toBe(404);
      await age(id, 25);
      expect(await seen(standardCookie)).toContain(id);
      expect(
        (await get(standardCookie, `/vendor-portal/requirements/${id}`)).status,
      ).toBe(200);
    });

    it('does nothing while the rule is off', async () => {
      rule['vendorVisibility.enabled'] = false;
      const id = await job(clientMine, 'Dyer');
      await publish(id);
      expect(await seen(standardCookie)).toContain(id);
    });

    it('never holds back a job shared with the vendor by name', async () => {
      const id = await job(clientMine, 'Spinner');
      await post(c.manager, `/vendors/${standard}/requirements`, {
        requirementId: id,
      }).then((r) => expect(r.status, JSON.stringify(r.body)).toBe(201));
      await publish(id);
      expect(await seen(standardCookie)).toContain(id);
    });

    it('starts a fresh window when the job is published again', async () => {
      const id = await job(clientMine, 'Cutter');
      await publish(id);
      await age(id, 30);
      expect(await seen(standardCookie)).toContain(id);
      await publish(id, false);
      await publish(id);
      expect(await seen(standardCookie)).not.toContain(id);
    });

    it('shows the vendor no rank, tier or window in any portal response', async () => {
      const id = await job(clientMine, 'Tailor');
      await publish(id);
      const res = await get(
        priorityCookie,
        `/vendor-portal/requirements/${id}`,
      );
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toMatch(
        /tier|rank|priority|publishedAt|cutoff|headStart|override/i,
      );
    });
  });

  describe('overrides', () => {
    it('shows a job to one standard vendor now, and a clear puts the window back', async () => {
      const id = await job(clientMine, 'Packer');
      await publish(id);
      const set = await put(
        c.manager,
        `/requirements/${id}/vendor-visibility`,
        {
          vendorId: standard,
          mode: 'FORCE_VISIBLE',
          reason: 'Client asked for this vendor.',
        },
      );
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      expect(set.body.items).toHaveLength(1);
      expect(set.body.items[0]).toMatchObject({
        vendorId: standard,
        mode: 'FORCE_VISIBLE',
        reason: 'Client asked for this vendor.',
      });
      expect(await seen(standardCookie)).toContain(id);
      const cleared = await post(
        c.manager,
        `/requirements/${id}/vendor-visibility/clear`,
        {
          vendorId: standard,
          reason: 'Back to the rule.',
        },
      );
      expect(cleared.status).toBe(200);
      expect(cleared.body.items).toHaveLength(0);
      expect(await seen(standardCookie)).not.toContain(id);
    });

    it('holds a job back from a priority vendor, even though the rule would show it', async () => {
      const id = await job(clientMine, 'Loader');
      await publish(id);
      await put(c.boss, `/requirements/${id}/vendor-visibility`, {
        vendorId: priority,
        mode: 'HOLD',
        reason: 'Conflict with another client.',
      }).then((r) => expect(r.status).toBe(200));
      expect(await seen(priorityCookie)).not.toContain(id);
    });

    it('a job-wide show-now reaches every vendor; a job-wide hold reaches none, and a vendor override wins over both', async () => {
      const id = await job(clientMine, 'Sorter');
      await publish(id);
      const url = `/requirements/${id}/vendor-visibility`;
      await put(c.manager, url, {
        mode: 'FORCE_VISIBLE',
        reason: 'Urgent: open to all.',
      });
      expect(await seen(standardCookie)).toContain(id);
      await put(c.manager, url, {
        vendorId: standard,
        mode: 'HOLD',
        reason: 'Not this one.',
      });
      expect(await seen(standardCookie)).not.toContain(id);
      expect(await seen(priorityCookie)).toContain(id);
      await put(c.manager, url, {
        mode: 'HOLD',
        reason: 'Client paused the job.',
      });
      expect(await seen(priorityCookie)).not.toContain(id);
      await put(c.manager, url, {
        vendorId: priority,
        mode: 'FORCE_VISIBLE',
        reason: 'Best fit.',
      });
      expect(await seen(priorityCookie)).toContain(id);
      const state = await get(c.manager, url);
      expect(state.body.jobOverride).toMatchObject({
        mode: 'HOLD',
        vendorId: null,
      });
      expect(state.body.total).toBe(2);
    });

    it('writes an audit row for every set, change and clear, shown in the Audit Center', async () => {
      const id = await job(clientMine, 'Auditor');
      await publish(id);
      const url = `/requirements/${id}/vendor-visibility`;
      await put(c.manager, url, {
        vendorId: standard,
        mode: 'FORCE_VISIBLE',
        reason: 'One.',
      });
      await put(c.manager, url, {
        vendorId: standard,
        mode: 'HOLD',
        reason: 'Two.',
      });
      await post(c.manager, `${url}/clear`, {
        vendorId: standard,
        reason: 'Three.',
      });
      const log = await prisma.vendorVisibilityChange.findMany({
        where: { requirementId: id },
        orderBy: { createdAt: 'asc' },
        select: {
          fromMode: true,
          toMode: true,
          reason: true,
          changedById: true,
          vendorId: true,
        },
      });
      expect(log).toEqual([
        {
          fromMode: null,
          toMode: 'FORCE_VISIBLE',
          reason: 'One.',
          changedById: manager.id,
          vendorId: standard,
        },
        {
          fromMode: 'FORCE_VISIBLE',
          toMode: 'HOLD',
          reason: 'Two.',
          changedById: manager.id,
          vendorId: standard,
        },
        {
          fromMode: 'HOLD',
          toMode: null,
          reason: 'Three.',
          changedById: manager.id,
          vendorId: standard,
        },
      ]);
      const audit = await get(
        c.boss,
        `/audit-events?area=REQUIREMENTS&actorId=${manager.id}&q=${encodeURIComponent('Job held back')}`,
      );
      expect(audit.status, JSON.stringify(audit.body)).toBe(200);
      expect(audit.body.items.length).toBeGreaterThanOrEqual(1);
    });

    it('ends the overrides, with a log row each, when the job is withdrawn', async () => {
      const id = await job(clientMine, 'Closer');
      await publish(id);
      await put(c.manager, `/requirements/${id}/vendor-visibility`, {
        mode: 'HOLD',
        reason: 'Wait.',
      });
      await publish(id, false);
      expect(
        await prisma.vendorVisibilityOverride.count({
          where: { requirementId: id },
        }),
      ).toBe(0);
      const log = await prisma.vendorVisibilityChange.findMany({
        where: { requirementId: id },
      });
      expect(log).toHaveLength(2);
      expect(log[1]).toMatchObject({ toMode: null });
    });

    it('refuses an unpublished job, a repeat, a missing override and bad input', async () => {
      const id = await job(clientMine, 'Checker');
      const url = `/requirements/${id}/vendor-visibility`;
      const body = { vendorId: standard, mode: 'HOLD', reason: 'Why not.' };
      expect((await put(c.manager, url, body)).status).toBe(409);
      await publish(id);
      expect((await put(c.manager, url, body)).status).toBe(200);
      expect((await put(c.manager, url, body)).status).toBe(409);
      expect(
        (await post(c.manager, `${url}/clear`, { reason: 'Nothing job-wide.' }))
          .status,
      ).toBe(409);
      expect(
        (await put(c.manager, url, { ...body, reason: '   ' })).status,
      ).toBe(400);
      expect(
        (await put(c.manager, url, { ...body, mode: 'SHOW' })).status,
      ).toBe(400);
      expect(
        (await put(c.manager, url, { ...body, vendorId: 'nope' })).status,
      ).toBe(400);
      expect(
        (await put(c.manager, url, { ...body, reason: 'x'.repeat(301) }))
          .status,
      ).toBe(400);
      expect((await put(c.manager, url, { ...body, extra: 1 })).status).toBe(
        400,
      );
    });
  });

  describe('roles and scope', () => {
    it('is for the Owner and Manager only', async () => {
      const id = await job(clientMine, 'Gatekeeper');
      await publish(id);
      const url = `/requirements/${id}/vendor-visibility`;
      for (const role of ['tl', 'rec', 'accounts']) {
        expect((await get(c[role], url)).status, role).toBe(403);
        expect(
          (await put(c[role], url, { mode: 'HOLD', reason: 'No.' })).status,
          role,
        ).toBe(403);
        expect(
          (await get(c[role], '/vendor-visibility/ranking')).status,
          role,
        ).toBe(403);
      }
      expect((await get(priorityCookie, url)).status).toBe(401);
    });

    it('keeps a Manager inside their own clients’ jobs and their own vendors', async () => {
      const theirs = await job(clientTheirs, 'Foreign');
      await post(c.other, `/requirements/${theirs}/vendor-publication`, {
        published: true,
      });
      const url = `/requirements/${theirs}/vendor-visibility`;
      expect((await get(c.manager, url)).status).toBe(404);
      expect(
        (await put(c.manager, url, { mode: 'HOLD', reason: 'Not mine.' }))
          .status,
      ).toBe(404);
      expect((await get(c.other, url)).status).toBe(200);
      // The vendor must be the Manager's own.
      const foreignVendor = await vendor('Foreign', other.id);
      expect(
        (
          await put(c.other, url, {
            vendorId: priority,
            mode: 'HOLD',
            reason: 'Not yours.',
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await put(c.other, url, {
            vendorId: foreignVendor,
            mode: 'HOLD',
            reason: 'Yours.',
          })
        ).status,
      ).toBe(200);
      expect((await get(c.boss, url)).status).toBe(200);
    });
  });

  describe('broadcasts (D-362)', () => {
    const broadcast = (id: string, vendorIds: string[]) =>
      post(c.manager, '/vendor-broadcasts', {
        requirementId: id,
        kind: 'NEW_JOB',
        vendorIds,
        message: 'Secret opening.',
      });
    const notices = async (cookie: string) =>
      (await get(cookie, '/vendor-portal/broadcasts')).body.items as {
        jobTitle: string;
        message: string | null;
        requirementId: string | null;
      }[];

    it('refuses a notice to a vendor that cannot see the job yet, naming it, and sends once it can', async () => {
      const id = await job(clientMine, 'Broadcastable');
      await publish(id);
      const refused = await broadcast(id, [priority, standard]);
      expect(refused.status).toBe(409);
      expect(refused.body.message).toContain(`Deepa ${run} Standard`);
      expect(refused.body.message).not.toContain(`Deepa ${run} Priority`);
      expect(await notices(standardCookie)).toHaveLength(0);
      await put(c.manager, `/requirements/${id}/vendor-visibility`, {
        vendorId: standard,
        mode: 'FORCE_VISIBLE',
        reason: 'Client wants them.',
      });
      expect((await broadcast(id, [priority, standard])).status).toBe(201);
    });

    it('blanks the title and message of a notice once the job is held from that vendor, and restores them after', async () => {
      const id = await job(clientMine, 'Heldable');
      await publish(id);
      expect((await broadcast(id, [priority])).status).toBe(201);
      const url = `/requirements/${id}/vendor-visibility`;
      await put(c.manager, url, {
        vendorId: priority,
        mode: 'HOLD',
        reason: 'Pause.',
      });
      const [held] = await notices(priorityCookie);
      expect(JSON.stringify(held)).not.toContain('Heldable');
      expect(held.message).toBeNull();
      expect(held.requirementId).toBeNull();
      await post(c.manager, `${url}/clear`, {
        vendorId: priority,
        reason: 'Resume.',
      });
      const [back] = await notices(priorityCookie);
      expect(back.jobTitle).toBe(`Heldable ${run}`);
      expect(back.message).toBe('Secret opening.');
    });
  });

  describe('ranking', () => {
    it('lists vendors with their tier for the Owner, paged, and only own vendors for a Manager', async () => {
      const res = await get(
        c.boss,
        `/vendor-visibility/ranking?q=${run}&pageSize=10`,
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({ page: 1, pageSize: 10 });
      expect(res.body.total).toBeGreaterThanOrEqual(3); // both of ours and the other Manager's
      expect(res.body.rule).toMatchObject({
        enabled: true,
        headStartHours: 24,
      });
      const tiers = Object.fromEntries(
        (res.body.items as { id: string; tier: string; rank: number }[]).map(
          (i) => [i.id, i.tier],
        ),
      );
      expect(tiers).toMatchObject({
        [priority]: 'PRIORITY',
        [standard]: 'STANDARD',
      });
      expect(res.body.items[0]).toMatchObject({ rank: 1, id: priority }); // the only one with a supplied candidate
      await vendor('Foreign', other.id);
      const mine = await get(c.manager, `/vendor-visibility/ranking?q=${run}`);
      expect(mine.body.total).toBe(2);
      expect(
        (await get(c.boss, '/vendor-visibility/ranking?page=0')).status,
      ).toBe(400);
    });
  });
});
