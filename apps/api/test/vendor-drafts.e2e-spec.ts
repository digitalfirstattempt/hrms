import { INestApplication } from '@nestjs/common';
import { MAX_OPEN_VENDOR_DRAFTS, ROLES } from '@fa/shared';
import request from 'supertest';
import { hashOnboardingToken } from './../src/client-onboarding/onboarding-token.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

const DATA = {
  name: 'Deepa Staffing Draft',
  city: 'Pune',
  contactName: 'Deepa',
  contactPhone: 'not a phone yet',
  specialties: ['IT'],
};
const FINAL = {
  name: 'Deepa Staffing Draft',
  city: 'Pune',
  contactName: 'Deepa',
  contactPhone: '9876543210',
};

// T-875 (F-142, D-384 to D-386): save and resume of the add-vendor wizard. A draft is not a vendor until it is
// submitted; the resume link is a random token stored hashed, expiring, revocable, and opens only for a person
// who may reach the draft.
describe('Vendor onboarding drafts (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let bossCookie: string;
  let managerCookie: string;
  let otherCookie: string;
  let tlCookie: string;
  let accountsCookie: string;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1/vendors/drafts${path}`).set('Cookie', cookie);
  const send = (
    method: 'post' | 'put',
    cookie: string,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1/vendors/drafts${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function newDraft(cookie: string, data: object = DATA, step = 1) {
    const res = await send('post', cookie, '', { data, step });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const other = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    bossCookie = await sessionFor(boss);
    managerCookie = await sessionFor(manager);
    otherCookie = await sessionFor(other);
    tlCookie = await sessionFor(tl);
    accountsCookie = await sessionFor(accounts);
  });

  afterAll(async () => {
    const drafts = await prisma.vendorOnboardingDraft.findMany({
      where: { ownerId: { in: userIds } },
      select: { vendorId: true },
    });
    await prisma.vendorOnboardingDraft.deleteMany({
      where: { ownerId: { in: userIds } },
    });
    const vendorIds = [
      ...drafts.map((d) => d.vendorId),
      ...(
        await prisma.vendor.findMany({
          where: { createdById: { in: userIds } },
          select: { id: true },
        })
      ).map((v) => v.id),
    ].filter((id): id is string => id !== null);
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('saves raw input, creates no vendor, and lists it open', async () => {
    const same = () => prisma.vendor.count({ where: { name: DATA.name } });
    const before = await same();
    const { id } = await newDraft(managerCookie);
    expect(await same()).toBe(before);
    const res = await get(managerCookie, `/${id}`).expect(200);
    expect(res.body).toMatchObject({
      state: 'OPEN',
      step: 1,
      hasLink: false,
      data: DATA,
    });
    const list = await get(managerCookie, '').expect(200);
    expect(list.body.items.map((d: { id: string }) => d.id)).toContain(id);
  });

  it('refuses unknown keys, bad choices and long text', async () => {
    await send('post', managerCookie, '', {
      data: { password: 'x' },
      step: 0,
    }).expect(400);
    await send('post', managerCookie, '', {
      data: { specialties: ['NOPE'] },
      step: 0,
    }).expect(400);
    await send('post', managerCookie, '', {
      data: { name: 'x'.repeat(501) },
      step: 0,
    }).expect(400);
    await send('post', managerCookie, '', { data: {}, step: 9 }).expect(400);
  });

  it('save replaces the data, moves the step and restarts the idle expiry', async () => {
    const { id } = await newDraft(managerCookie);
    const first = await get(managerCookie, `/${id}`);
    await prisma.vendorOnboardingDraft.update({
      where: { id },
      data: { expiresAt: new Date(Date.now() + 60_000) },
    });
    const res = await send('put', managerCookie, `/${id}`, {
      data: { name: 'Deepa Two' },
      step: 2,
    }).expect(200);
    expect(res.body.data).toEqual({ name: 'Deepa Two' });
    expect(res.body.step).toBe(2);
    expect(new Date(res.body.expiresAt).getTime()).toBeGreaterThan(
      new Date(first.body.expiresAt).getTime() - 5_000,
    );
  });

  it('keeps drafts private to their owner; the Owner reaches all; others have no route', async () => {
    const { id } = await newDraft(managerCookie);
    await get(otherCookie, `/${id}`).expect(404);
    await send('put', otherCookie, `/${id}`, { data: {}, step: 0 }).expect(404);
    await send('post', otherCookie, `/${id}/link`).expect(404);
    await send('post', otherCookie, `/${id}/discard`).expect(404);
    await send('post', otherCookie, `/${id}/submit`, FINAL).expect(404);
    const others = await get(otherCookie, '').expect(200);
    expect(others.body.items.map((d: { id: string }) => d.id)).not.toContain(
      id,
    );
    await get(bossCookie, `/${id}`).expect(200);
    await get(tlCookie, '').expect(403);
    await get(accountsCookie, '').expect(403);
    await http().get('/api/v1/vendors/drafts').expect(401);
  });

  it('caps open drafts per person', async () => {
    const capped = await createDeepa('MANAGER', (await createDeepa('BOSS')).id);
    const cookie = await sessionFor(capped);
    for (let i = 0; i < MAX_OPEN_VENDOR_DRAFTS; i++) await newDraft(cookie);
    await send('post', cookie, '', { data: {}, step: 0 }).expect(409);
  });

  describe('resume link', () => {
    it('opens the draft for its owner, stores only a hash and shows the token once', async () => {
      const { id } = await newDraft(managerCookie);
      const link = await send('post', managerCookie, `/${id}/link`).expect(200);
      const token = link.body.token as string;
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(link.body.draft.hasLink).toBe(true);
      const row = await prisma.vendorOnboardingDraft.findUniqueOrThrow({
        where: { id },
      });
      expect(row.linkTokenHash).toBe(hashOnboardingToken(token));
      expect(JSON.stringify(await get(managerCookie, `/${id}`))).not.toContain(
        token,
      );
      const resumed = await send('post', managerCookie, '/resume', {
        token,
      }).expect(200);
      expect(resumed.body).toMatchObject({ id, data: DATA });
      // Reopening works until it expires or is revoked.
      await send('post', managerCookie, '/resume', { token }).expect(200);
    });

    it('is one 404 for unknown, malformed, someone else, expired, revoked, replaced and ended', async () => {
      const { id } = await newDraft(managerCookie);
      const token = (await send('post', managerCookie, `/${id}/link`)).body
        .token as string;
      const resume = (cookie: string, t: string) =>
        send('post', cookie, '/resume', { token: t });
      const refused = await resume(managerCookie, 'x'.repeat(43)).expect(404);
      await resume(managerCookie, 'short').expect(404);
      await resume(otherCookie, token).expect(404);
      // The Owner may open it, as they reach every draft.
      await resume(bossCookie, token).expect(200);

      const next = (await send('post', managerCookie, `/${id}/link`)).body
        .token as string;
      const replaced = await resume(managerCookie, token).expect(404);
      expect(replaced.body.message).toBe(refused.body.message);
      await resume(managerCookie, next).expect(200);

      await prisma.vendorOnboardingDraft.update({
        where: { id },
        data: { linkExpiresAt: new Date(Date.now() - 1000) },
      });
      await resume(managerCookie, next).expect(404);

      const again = (await send('post', managerCookie, `/${id}/link`)).body
        .token as string;
      await send('post', managerCookie, `/${id}/link/revoke`).expect(200);
      await resume(managerCookie, again).expect(404);

      const last = (await send('post', managerCookie, `/${id}/link`)).body
        .token as string;
      await send('post', managerCookie, `/${id}/discard`).expect(200);
      await resume(managerCookie, last).expect(404);
    });

    it('stops when the draft idles out and cannot be made for an ended draft', async () => {
      const { id } = await newDraft(managerCookie);
      const token = (await send('post', managerCookie, `/${id}/link`)).body
        .token as string;
      await prisma.vendorOnboardingDraft.update({
        where: { id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await send('post', managerCookie, '/resume', { token }).expect(404);
      const res = await get(managerCookie, `/${id}`).expect(200);
      expect(res.body.state).toBe('EXPIRED');
      expect(res.body.hasLink).toBe(false);
      await send('put', managerCookie, `/${id}`, { data: {}, step: 0 }).expect(
        409,
      );
      await send('post', managerCookie, `/${id}/link`).expect(409);
      await send('post', managerCookie, `/${id}/submit`, FINAL).expect(409);
      const listed = await get(managerCookie, '?state=EXPIRED').expect(200);
      expect(listed.body.items.map((d: { id: string }) => d.id)).toContain(id);
    });

    it('never lets the link outlive the draft', async () => {
      const { id } = await newDraft(managerCookie);
      await prisma.vendorOnboardingDraft.update({
        where: { id },
        data: { expiresAt: new Date(Date.now() + 3_600_000) },
      });
      const res = await send('post', managerCookie, `/${id}/link`).expect(200);
      expect(
        new Date(res.body.draft.linkExpiresAt).getTime(),
      ).toBeLessThanOrEqual(Date.now() + 3_600_000 + 1000);
    });
  });

  describe('submit and discard', () => {
    it('creates the vendor, ends the draft, clears its data and link, and cannot repeat', async () => {
      const { id } = await newDraft(managerCookie);
      const token = (await send('post', managerCookie, `/${id}/link`)).body
        .token as string;
      const bad = await send('post', managerCookie, `/${id}/submit`, {
        ...FINAL,
        contactPhone: 'nope',
      }).expect(400);
      expect(bad.body.fields.contactPhone).toBeDefined();
      expect((await get(managerCookie, `/${id}`)).body.state).toBe('OPEN');

      const made = await send('post', managerCookie, `/${id}/submit`, FINAL);
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const after = await get(managerCookie, `/${id}`).expect(200);
      expect(after.body).toMatchObject({
        state: 'SUBMITTED',
        vendorId: made.body.id,
        data: {},
        hasLink: false,
      });
      const row = await prisma.vendorOnboardingDraft.findUniqueOrThrow({
        where: { id },
      });
      expect(row.linkTokenHash).toBeNull();
      await send('post', managerCookie, '/resume', { token }).expect(404);
      await send('post', managerCookie, `/${id}/submit`, FINAL).expect(409);
      await send('put', managerCookie, `/${id}`, { data: {}, step: 0 }).expect(
        409,
      );
    });

    it('rolls the vendor back when the draft ended meanwhile', async () => {
      const { id } = await newDraft(managerCookie);
      const same = () =>
        prisma.vendor.count({ where: { name: 'Deepa Rolled Back' } });
      const before = await same();
      // The draft is discarded between the open check and the write: simulate the lost race by ending it directly.
      await prisma.vendorOnboardingDraft.update({
        where: { id },
        data: { discardedAt: new Date(), data: {} },
      });
      await send('post', managerCookie, `/${id}/submit`, {
        ...FINAL,
        name: 'Deepa Rolled Back',
      }).expect(409);
      expect(await same()).toBe(before);
    });

    it('discard drops the data and a second discard is refused', async () => {
      const { id } = await newDraft(managerCookie);
      const res = await send('post', managerCookie, `/${id}/discard`).expect(
        200,
      );
      expect(res.body).toMatchObject({ state: 'DISCARDED', data: {} });
      await send('post', managerCookie, `/${id}/discard`).expect(409);
      const listed = await get(managerCookie, '?state=DISCARDED').expect(200);
      expect(listed.body.items.map((d: { id: string }) => d.id)).toContain(id);
    });
  });
});
