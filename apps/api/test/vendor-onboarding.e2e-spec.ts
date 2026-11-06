import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, VENDOR_ONBOARDING_STATES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

const PDF = Buffer.from('%PDF-1.7\nDeepa document\n%%EOF\n');

// T-878 (F-145, D-402 to D-404): the onboarding tracker derives a vendor's state (draft, submitted, in verification,
// correction asked, approved, rejected) from the review status, the document requests and the open drafts, lists it
// with counts per state, and merges the existing logs into a timeline. It stores nothing.
describe('Vendor onboarding tracker (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  const c: Record<string, string> = {};

  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const write = (
    cookie: string,
    method: 'post' | 'put',
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  const tracker = (cookie: string, query = '') =>
    get(cookie, `/vendor-onboarding?q=${run}${query}`);
  const stateOf = async (id: string, cookie = c.manager) =>
    (await get(cookie, `/vendor-onboarding/${id}`).expect(200)).body
      .state as string;

  async function addVendor(
    label: string,
    owner: TestUser = manager,
    verificationStatus:
      | 'PENDING_REVIEW'
      | 'IN_VERIFICATION'
      | 'APPROVED'
      | 'REJECTED' = 'PENDING_REVIEW',
  ) {
    const vendor = await prisma.vendor.create({
      data: {
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: owner.id,
        createdById: boss.id,
        verificationStatus,
      },
      select: { id: true },
    });
    vendorIds.push(vendor.id);
    return vendor.id;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.other = await sessionFor(otherManager);
    c.tl = await sessionFor(tl);
    c.recruiter = await sessionFor(recruiter);
    c.accounts = await sessionFor(accounts);
  });

  afterAll(async () => {
    const draftVendors = (
      await prisma.vendorOnboardingDraft.findMany({
        where: { ownerId: { in: userIds } },
        select: { vendorId: true },
      })
    ).map((d) => d.vendorId);
    await prisma.vendorOnboardingDraft.deleteMany({
      where: { ownerId: { in: userIds } },
    });
    const doomed = [
      ...vendorIds,
      ...draftVendors.filter((id): id is string => id !== null),
    ];
    await prisma.vendorUser.deleteMany({ where: { vendorId: { in: doomed } } });
    await prisma.vendorStatusChange.deleteMany({
      where: { vendorId: { in: doomed } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: doomed } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('state', () => {
    it('is worked out from the review status and the document requests', async () => {
      const submitted = await addVendor('submitted');
      const verifying = await addVendor(
        'verifying',
        manager,
        'IN_VERIFICATION',
      );
      const approved = await addVendor('approved', manager, 'APPROVED');
      const rejected = await addVendor('rejected', manager, 'REJECTED');
      expect(await stateOf(submitted)).toBe('SUBMITTED');
      expect(await stateOf(verifying)).toBe('IN_VERIFICATION');
      expect(await stateOf(approved)).toBe('APPROVED');
      expect(await stateOf(rejected)).toBe('REJECTED');
    });

    it('a document merely asked for or sent does not change it; one sent back is Correction asked', async () => {
      const id = await addVendor('docs', manager, 'IN_VERIFICATION');
      const made = await write(
        c.manager,
        'post',
        `/vendors/${id}/document-requests`,
        { kind: 'PAN_CARD', comment: 'Send the PAN.' },
      ).expect(201);
      expect(await stateOf(id)).toBe('IN_VERIFICATION');
      const detail = await get(c.manager, `/vendor-onboarding/${id}`).expect(
        200,
      );
      expect(detail.body.openRequests).toEqual({
        requested: 1,
        submitted: 0,
        correctionNeeded: 0,
      });

      // The vendor's own login sends the file.
      const email = `deepa.docs.${run}@agency.test`;
      await write(c.manager, 'post', `/vendors/${id}/login`, {
        email,
        password: 'correct-horse-battery',
      }).expect(201);
      const login = await http()
        .post('/api/v1/vendor-portal/auth/login')
        .set('X-Requested-With', 'fetch')
        .send({ email, password: 'correct-horse-battery' })
        .expect(200);
      const cookie = (login.headers['set-cookie'] as unknown as string[])
        .find((h) => h.startsWith('fa_vendor_session='))!
        .split(';')[0];
      await http()
        .post(
          `/api/v1/vendor-portal/document-requests/${made.body.id as string}/file`,
        )
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .attach('file', PDF, 'pan.pdf')
        .expect(201);
      expect(await stateOf(id)).toBe('IN_VERIFICATION');

      await write(
        c.manager,
        'post',
        `/vendors/${id}/document-requests/${made.body.id as string}/request-correction`,
        { comment: 'Scan it again.' },
      ).expect(200);
      expect(await stateOf(id)).toBe('CORRECTION');
      const waiting = await get(c.manager, `/vendor-onboarding/${id}`);
      expect(waiting.body.openRequests.correctionNeeded).toBe(1);

      // The vendor sends it again: back to In verification.
      await http()
        .post(
          `/api/v1/vendor-portal/document-requests/${made.body.id as string}/file`,
        )
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .attach('file', PDF, 'pan2.pdf')
        .expect(201);
      expect(await stateOf(id)).toBe('IN_VERIFICATION');
    });

    it('a decided review stays decided even with a request waiting for correction', async () => {
      const id = await addVendor('decided', manager, 'REJECTED');
      await prisma.vendorDocumentRequest.create({
        data: {
          vendorId: id,
          kind: 'PAN_CARD',
          label: 'PAN card',
          status: 'CORRECTION_NEEDED',
          createdById: manager.id,
        },
      });
      expect(await stateOf(id)).toBe('REJECTED');
    });
  });

  describe('the list', () => {
    it('counts every state over the search and the scope, and pages by state', async () => {
      // Manager's own vendors only: this Manager holds exactly the vendors made above plus nothing else.
      const all = await tracker(c.manager).expect(200);
      expect(all.body.counts.map((n: { state: string }) => n.state)).toEqual(
        VENDOR_ONBOARDING_STATES,
      );
      const count = (state: string) =>
        (all.body.counts as { state: string; count: number }[]).find(
          (n) => n.state === state,
        )!.count;
      expect(count('SUBMITTED')).toBe(1);
      expect(count('IN_VERIFICATION')).toBe(2);
      expect(count('APPROVED')).toBe(1);
      expect(count('REJECTED')).toBe(2);
      expect(count('DRAFT')).toBe(0);
      expect(all.body.total).toBe(6);

      const verifying = await tracker(c.manager, '&state=IN_VERIFICATION');
      expect(verifying.body.total).toBe(2);
      expect(
        verifying.body.items.every(
          (i: { state: string; kind: string }) =>
            i.state === 'IN_VERIFICATION' && i.kind === 'VENDOR',
        ),
      ).toBe(true);
      // The counts ignore the state filter.
      expect(verifying.body.counts).toEqual(all.body.counts);

      const paged = await tracker(c.manager, '&pageSize=2&page=3');
      expect(paged.body.items).toHaveLength(2);
      expect(paged.body.total).toBe(6);
    });

    it('lists an open draft as a Draft row and drops it once submitted', async () => {
      const made = await write(c.manager, 'post', '/vendors/drafts', {
        data: {
          name: `Deepa ${run} draft`,
          city: 'Delhi',
          vendorType: 'AGENCY',
        },
        step: 1,
      }).expect(201);
      const draftId = made.body.id as string;
      const list = await tracker(c.manager, '&state=DRAFT').expect(200);
      expect(list.body.total).toBe(1);
      expect(list.body.items[0]).toMatchObject({
        kind: 'DRAFT',
        id: draftId,
        code: null,
        name: `Deepa ${run} draft`,
        city: 'Delhi',
        vendorType: 'AGENCY',
        state: 'DRAFT',
        ownerName: manager.name,
      });
      // Another Manager does not see it; the Owner does.
      expect((await tracker(c.other, '&state=DRAFT')).body.total).toBe(0);
      expect((await tracker(c.boss, '&state=DRAFT')).body.total).toBe(1);

      // Submitting turns it into a vendor in Submitted, with the draft's start on its timeline.
      const sent = await write(
        c.manager,
        'post',
        `/vendors/drafts/${draftId}/submit`,
        {
          name: `Deepa ${run} draft`,
          city: 'Delhi',
          contactName: 'Deepa',
          contactPhone: randomPhone(),
        },
      );
      expect(sent.status, JSON.stringify(sent.body)).toBe(201);
      const vendorId = (sent.body.vendor?.id ?? sent.body.id) as string;
      vendorIds.push(vendorId);
      expect((await tracker(c.manager, '&state=DRAFT')).body.total).toBe(0);
      expect(await stateOf(vendorId)).toBe('SUBMITTED');
    });

    it('an expired or discarded draft is not listed', async () => {
      const made = await write(c.manager, 'post', '/vendors/drafts', {
        data: { name: `Deepa ${run} stale` },
        step: 0,
      }).expect(201);
      await prisma.vendorOnboardingDraft.update({
        where: { id: made.body.id as string },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const gone = await write(c.manager, 'post', '/vendors/drafts', {
        data: { name: `Deepa ${run} gone` },
        step: 0,
      }).expect(201);
      await write(
        c.manager,
        'post',
        `/vendors/drafts/${gone.body.id as string}/discard`,
      ).expect(200);
      expect((await tracker(c.manager, '&state=DRAFT')).body.total).toBe(0);
    });

    it('search matches the name and the city and escapes its wildcards', async () => {
      const byName = await get(
        c.manager,
        `/vendor-onboarding?q=${run}%20approved`,
      ).expect(200);
      expect(byName.body.total).toBe(1);
      const wild = await get(c.manager, '/vendor-onboarding?q=%25').expect(200);
      expect(wild.body.total).toBe(0);
    });

    it('rejects a bad state and a bad page', async () => {
      await tracker(c.manager, '&state=NOPE').expect(400);
      await tracker(c.manager, '&page=0').expect(400);
      await tracker(c.manager, '&pageSize=101').expect(400);
    });
  });

  describe('scope and roles', () => {
    it("a Manager sees only the vendors they manage; another Manager's is 404; the Owner sees all", async () => {
      const mine = await addVendor('scope');
      const theirs = await addVendor('theirs', otherManager);
      const list = await tracker(c.manager).expect(200);
      const ids = (list.body.items as { id: string }[]).map((i) => i.id);
      expect(ids).toContain(mine);
      expect(ids).not.toContain(theirs);
      await get(c.manager, `/vendor-onboarding/${theirs}`).expect(404);
      await get(c.manager, `/vendor-onboarding/${theirs}/timeline`).expect(404);
      await get(c.other, `/vendor-onboarding/${theirs}`).expect(200);
      const owner = await tracker(c.boss, '&pageSize=100').expect(200);
      const bossIds = (owner.body.items as { id: string }[]).map((i) => i.id);
      expect(bossIds).toEqual(expect.arrayContaining([mine, theirs]));
      await get(c.manager, `/vendor-onboarding/${randomUUID()}`).expect(404);
      await get(c.manager, '/vendor-onboarding/not-a-uuid').expect(400);
    });

    it('an archived vendor leaves the list but its page still opens', async () => {
      const id = await addVendor('archived');
      await prisma.vendor.update({
        where: { id },
        data: { archivedAt: new Date() },
      });
      const list = await tracker(c.manager, '&pageSize=100');
      expect(
        (list.body.items as { id: string }[]).map((i) => i.id),
      ).not.toContain(id);
      const detail = await get(c.manager, `/vendor-onboarding/${id}`).expect(
        200,
      );
      expect(detail.body.archived).toBe(true);
    });

    it('Accounts, TL and Recruiter get 403 on every route; no session is 401', async () => {
      const id = await addVendor('roles');
      for (const cookie of [c.accounts, c.tl, c.recruiter]) {
        await get(cookie, '/vendor-onboarding').expect(403);
        await get(cookie, `/vendor-onboarding/${id}`).expect(403);
        await get(cookie, `/vendor-onboarding/${id}/timeline`).expect(403);
      }
      await http().get('/api/v1/vendor-onboarding').expect(401);
    });
  });

  describe('timeline', () => {
    let id: string;

    it('merges the draft, the review log, the document log and a suspension, newest first', async () => {
      const draft = await write(c.manager, 'post', '/vendors/drafts', {
        data: { name: `Deepa ${run} tl` },
        step: 2,
      }).expect(201);
      const sent = await write(
        c.manager,
        'post',
        `/vendors/drafts/${draft.body.id as string}/submit`,
        {
          name: `Deepa ${run} timeline`,
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: randomPhone(),
        },
      ).expect(201);
      id = (sent.body.vendor?.id ?? sent.body.id) as string;
      vendorIds.push(id);

      await write(c.manager, 'post', `/vendors/${id}/verification/steps`, {
        step: 'IDENTITY',
        result: 'FAILED',
        note: 'Name does not match.',
      }).expect(200);
      await write(c.manager, 'post', `/vendors/${id}/document-requests`, {
        kind: 'OTHER',
        label: 'Cancelled cheque',
        comment: 'Please send one.',
      }).expect(201);
      await write(c.manager, 'post', `/vendors/${id}/verification/reject`, {
        reason: 'Documents do not match.',
      }).expect(200);
      await write(c.manager, 'post', `/vendors/${id}/suspend`, {
        reason: 'Duplicate submissions.',
      }).expect(200);

      const res = await get(
        c.manager,
        `/vendor-onboarding/${id}/timeline`,
      ).expect(200);
      const kinds = (res.body.items as { kind: string }[]).map((i) => i.kind);
      expect(kinds).toEqual([
        'SUSPENDED',
        'REJECTED',
        'DOCUMENT_REQUESTED',
        'STEP_FAILED',
        'VERIFICATION_STARTED',
        'SUBMITTED',
        'DRAFT_STARTED',
      ]);
      expect(res.body.total).toBe(7);
      const items = res.body.items as {
        kind: string;
        subject: string | null;
        note: string | null;
        actorName: string | null;
      }[];
      const failed = items.find((i) => i.kind === 'STEP_FAILED')!;
      expect(failed).toMatchObject({
        subject: 'Identity',
        note: 'Name does not match.',
        actorName: manager.name,
      });
      expect(items.find((i) => i.kind === 'DOCUMENT_REQUESTED')).toMatchObject({
        subject: 'Cancelled cheque',
        note: 'Please send one.',
      });
      expect(items.find((i) => i.kind === 'SUSPENDED')).toMatchObject({
        note: 'Duplicate submissions.',
      });
      // Newest first.
      const times = (res.body.items as { at: string }[]).map((i) =>
        Date.parse(i.at),
      );
      expect([...times].sort((x, y) => y - x)).toEqual(times);
    });

    it('pages the timeline on the server', async () => {
      const first = await get(
        c.manager,
        `/vendor-onboarding/${id}/timeline?pageSize=3`,
      ).expect(200);
      const second = await get(
        c.manager,
        `/vendor-onboarding/${id}/timeline?pageSize=3&page=2`,
      ).expect(200);
      expect(first.body.items).toHaveLength(3);
      expect(second.body.items).toHaveLength(3);
      expect(first.body.total).toBe(7);
      const ids = [...first.body.items, ...second.body.items].map(
        (i: { id: string }) => i.id,
      );
      expect(new Set(ids).size).toBe(6);
    });

    it('the vendor page carries the dates and the three steps', async () => {
      const detail = await get(c.manager, `/vendor-onboarding/${id}`).expect(
        200,
      );
      expect(detail.body).toMatchObject({
        vendorId: id,
        state: 'REJECTED',
        name: `Deepa ${run} timeline`,
        ownerName: manager.name,
        archived: false,
        steps: [
          { step: 'IDENTITY', status: 'FAILED' },
          { step: 'TAX', status: 'PENDING' },
          { step: 'BANK', status: 'PENDING' },
        ],
      });
      expect(detail.body.decidedAt).not.toBeNull();
      expect(Date.parse(detail.body.startedAt)).toBeLessThanOrEqual(
        Date.parse(detail.body.submittedAt),
      );
    });
  });
});
