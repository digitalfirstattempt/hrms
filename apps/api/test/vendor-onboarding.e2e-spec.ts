import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, VENDOR_ONBOARDING_STATES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
  acceptedAgreement,
  rewriteLog,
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
  // A private agency (T-1931, as T-963): a vendor's file notifies every Owner of the agency, so in the shared one an
  // Owner another spec deletes mid-request broke the notice insert (a foreign-key 409).
  let agencyId: string;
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
        agencyId,
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: owner.id,
        createdById: boss.id,
        agreementAcceptances: await acceptedAgreement(prisma, boss.id),
        verificationStatus,
      },
      select: { id: true },
    });
    vendorIds.push(vendor.id);
    return vendor.id;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = (
      await prisma.agency.create({ data: { name: `Deepa Onboarding ${run}` } })
    ).id;
    const here = { agencyId };
    boss = await createDeepa('BOSS', null, here);
    manager = await createDeepa('MANAGER', boss.id, here);
    otherManager = await createDeepa('MANAGER', boss.id, here);
    const tl = await createDeepa('TL', manager.id, here);
    const recruiter = await createDeepa('RECRUITER', tl.id, here);
    const accounts = await createDeepa('ACCOUNTS', manager.id, here);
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
    await prisma.vendorAgreementAcceptance.deleteMany({
      where: { vendorId: { in: doomed } },
    });
    await prisma.vendorAgreementAcceptance.deleteMany({
      where: { vendorId: { in: doomed } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: doomed } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.deleteMany({ where: { id: agencyId } });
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

  // Review follow-ups to c02da6d0 (D-402): reopen, vendor status, waiting requests, one start time, tie-breaks, scope.
  describe('review follow-ups', () => {
    const PASSWORD = 'correct-horse-battery';

    async function addViaApi(label: string): Promise<string> {
      const res = await write(c.manager, 'post', '/vendors', {
        name: `Deepa ${run} ${label}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
      }).expect(201);
      vendorIds.push(res.body.id as string);
      return res.body.id as string;
    }

    async function vendorCookie(vendorId: string, label: string) {
      const email = `deepa.${label}.${run}@agency.test`;
      await write(c.manager, 'post', `/vendors/${vendorId}/login`, {
        email,
        password: PASSWORD,
      }).expect(201);
      const login = await http()
        .post('/api/v1/vendor-portal/auth/login')
        .set('X-Requested-With', 'fetch')
        .send({ email, password: PASSWORD })
        .expect(200);
      return (login.headers['set-cookie'] as unknown as string[])
        .find((h) => h.startsWith('fa_vendor_session='))!
        .split(';')[0];
    }

    const sendFile = (cookie: string, requestId: string) =>
      http()
        .post(`/api/v1/vendor-portal/document-requests/${requestId}/file`)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .attach('file', PDF, 'doc.pdf')
        .expect(201);

    const itemOf = async (id: string, cookie = c.manager) => {
      const list = await get(
        cookie,
        `/vendor-onboarding?q=${run}&pageSize=100`,
      ).expect(200);
      return (list.body.items as { id: string }[]).find((i) => i.id === id) as
        Record<string, unknown> | undefined;
    };

    it('a reopened review stays In verification, undecided, with its original submitted time', async () => {
      const id = await addViaApi('reopen');
      expect(await stateOf(id)).toBe('SUBMITTED');
      const before = await get(c.manager, `/vendor-onboarding/${id}`);
      await write(c.manager, 'post', `/vendors/${id}/verification/steps`, {
        step: 'IDENTITY',
        result: 'FAILED',
        note: 'Name does not match.',
      }).expect(200);
      await write(c.manager, 'post', `/vendors/${id}/verification/reject`, {
        reason: 'Documents do not match.',
      }).expect(200);
      expect(await stateOf(id)).toBe('REJECTED');
      await write(c.manager, 'post', `/vendors/${id}/verification/reopen`, {
        reason: 'New documents.',
      }).expect(200);
      const status = await prisma.vendor.findUniqueOrThrow({
        where: { id },
        select: { verificationStatus: true },
      });
      expect(status.verificationStatus).toBe('PENDING_REVIEW');

      const detail = await get(c.manager, `/vendor-onboarding/${id}`).expect(
        200,
      );
      expect(detail.body.state).toBe('IN_VERIFICATION');
      expect(detail.body.decidedAt).toBeNull();
      expect(detail.body.submittedAt).toBe(before.body.submittedAt);
      expect((await itemOf(id))?.state).toBe('IN_VERIFICATION');
    });

    it('a pending review with a decided step and no log is In verification; with none it is Submitted', async () => {
      const kept = await addVendor('kept-step');
      await prisma.vendorVerificationStep.create({
        data: {
          vendorId: kept,
          step: 'BANK',
          status: 'VERIFIED',
          decidedById: manager.id,
          decidedAt: new Date(),
        },
      });
      expect(await stateOf(kept)).toBe('IN_VERIFICATION');
      const fresh = await addVendor('fresh-step');
      await prisma.vendorVerificationStep.create({
        data: { vendorId: fresh, step: 'BANK', status: 'PENDING' },
      });
      expect(await stateOf(fresh)).toBe('SUBMITTED');
    });

    it('a pending review with a document sent back is Correction asked', async () => {
      const id = await addVendor('pending-correction');
      await prisma.vendorDocumentRequest.create({
        data: {
          vendorId: id,
          kind: 'BANK_PROOF',
          label: 'Bank proof',
          status: 'CORRECTION_NEEDED',
          createdById: manager.id,
        },
      });
      expect(await stateOf(id)).toBe('CORRECTION');
    });

    it('an accepted or cancelled request leaves or returns the state, and waiting requests are counted', async () => {
      const id = await addVendor('lifecycle', manager, 'IN_VERIFICATION');
      const cookie = await vendorCookie(id, 'lifecycle');
      const ask = (kind: string) =>
        write(c.manager, 'post', `/vendors/${id}/document-requests`, {
          kind,
          comment: 'Send it.',
        }).expect(201);

      // Asked for and not sent: the state stays, the waiting count shows it.
      const first = (await ask('PAN_CARD')).body.id as string;
      expect(await stateOf(id)).toBe('IN_VERIFICATION');
      expect((await itemOf(id))?.waitingOnVendor).toBe(1);
      // Sent: no longer waiting on the vendor; accepted: state unchanged.
      await sendFile(cookie, first);
      expect((await itemOf(id))?.waitingOnVendor).toBe(0);
      await write(
        c.manager,
        'post',
        `/vendors/${id}/document-requests/${first}/accept`,
      ).expect(200);
      expect(await stateOf(id)).toBe('IN_VERIFICATION');

      // Sent back for correction: Correction asked; cancelled: back to In verification.
      const second = (await ask('BANK_PROOF')).body.id as string;
      await sendFile(cookie, second);
      await write(
        c.manager,
        'post',
        `/vendors/${id}/document-requests/${second}/request-correction`,
        { comment: 'Again.' },
      ).expect(200);
      expect(await stateOf(id)).toBe('CORRECTION');
      expect((await itemOf(id))?.waitingOnVendor).toBe(1);
      await write(
        c.manager,
        'post',
        `/vendors/${id}/document-requests/${second}/cancel`,
      ).expect(200);
      expect(await stateOf(id)).toBe('IN_VERIFICATION');
      expect((await itemOf(id))?.waitingOnVendor).toBe(0);
    });

    it('a suspended approved vendor stays Approved and carries its vendor status in the list and the page', async () => {
      const id = await addVendor('suspended', manager, 'APPROVED');
      const active = await addVendor('active', manager, 'APPROVED');
      await write(c.manager, 'post', `/vendors/${id}/suspend`, {
        reason: 'Duplicate submissions.',
      }).expect(200);
      expect(await stateOf(id)).toBe('APPROVED');
      expect(await itemOf(id)).toMatchObject({
        state: 'APPROVED',
        vendorStatus: 'SUSPENDED',
      });
      expect(
        (await get(c.manager, `/vendor-onboarding/${id}`).expect(200)).body,
      ).toMatchObject({ state: 'APPROVED', vendorStatus: 'SUSPENDED' });
      expect(await itemOf(active)).toMatchObject({ vendorStatus: 'ACTIVE' });
    });

    it('a vendor made from a draft has one start time in the list and on its page; a draft has none of a vendor status', async () => {
      const made = await write(c.manager, 'post', '/vendors/drafts', {
        data: { name: `Deepa ${run} startdraft` },
        step: 0,
      }).expect(201);
      const draftId = made.body.id as string;
      const open = await itemOf(draftId);
      expect(open).toMatchObject({
        kind: 'DRAFT',
        vendorStatus: null,
        waitingOnVendor: 0,
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      const sent = await write(
        c.manager,
        'post',
        `/vendors/drafts/${draftId}/submit`,
        {
          name: `Deepa ${run} startdraft`,
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: randomPhone(),
        },
      ).expect(201);
      const vendorId = (sent.body.vendor?.id ?? sent.body.id) as string;
      vendorIds.push(vendorId);
      const listed = await itemOf(vendorId);
      const detail = await get(c.manager, `/vendor-onboarding/${vendorId}`);
      expect(listed?.startedAt).toBe(detail.body.startedAt);
      // It is the draft's start, earlier than the vendor's own creation.
      expect(listed?.startedAt).toBe(open?.startedAt);
      expect(Date.parse(detail.body.startedAt)).toBeLessThan(
        Date.parse(detail.body.submittedAt),
      );
    });

    it('a vendor added without a draft has a timeline that starts at Submitted', async () => {
      const id = await addViaApi('nodraft');
      const res = await get(
        c.manager,
        `/vendor-onboarding/${id}/timeline`,
      ).expect(200);
      expect(res.body.total).toBe(1);
      expect(res.body.items[0]).toMatchObject({
        kind: 'SUBMITTED',
        source: 'REVIEW',
      });
      const detail = await get(c.manager, `/vendor-onboarding/${id}`);
      // No draft: it starts when the vendor was added, within the same request as the Submitted row.
      expect(
        Math.abs(
          Date.parse(detail.body.startedAt) -
            Date.parse(detail.body.submittedAt),
        ),
      ).toBeLessThan(1000);
    });

    it('timeline rows written in one action keep one order: a review start sorts after its step decision, newest first', async () => {
      const id = await addViaApi('ties');
      await write(c.manager, 'post', `/vendors/${id}/verification/steps`, {
        step: 'TAX',
        result: 'FAILED',
        note: 'GST missing.',
      }).expect(200);
      // Make the start and the step decision share one time, as two rows of one transaction can.
      const stamp = new Date();
      await rewriteLog(prisma, (tx) =>
        tx.vendorVerificationEvent.updateMany({
          where: { vendorId: id, kind: { in: ['STARTED', 'STEP_FAILED'] } },
          data: { createdAt: stamp },
        }),
      );
      for (let i = 0; i < 3; i++) {
        const res = await get(
          c.manager,
          `/vendor-onboarding/${id}/timeline`,
        ).expect(200);
        expect(
          (res.body.items as { kind: string }[]).map((e) => e.kind),
        ).toEqual(['STEP_FAILED', 'VERIFICATION_STARTED', 'SUBMITTED']);
      }
    });

    it("an Owner's draft is not seen by a Manager, and each Manager's counts hold only their own vendors under one search", async () => {
      const made = await write(c.boss, 'post', '/vendors/drafts', {
        data: { name: `Deepa ${run} bossdraft` },
        step: 0,
      }).expect(201);
      const draftId = made.body.id as string;
      expect(await itemOf(draftId, c.manager)).toBeUndefined();
      expect(await itemOf(draftId, c.other)).toBeUndefined();
      expect(await itemOf(draftId, c.boss)).toMatchObject({ kind: 'DRAFT' });

      for (const [cookie, who] of [
        [c.manager, manager],
        [c.other, otherManager],
      ] as const) {
        const res = await tracker(cookie).expect(200);
        const sum = (res.body.counts as { count: number }[]).reduce(
          (n, x) => n + x.count,
          0,
        );
        const vendors = await prisma.vendor.count({
          where: {
            ownerId: who.id,
            archivedAt: null,
            name: { contains: run },
          },
        });
        const drafts = await prisma.vendorOnboardingDraft.count({
          where: {
            ownerId: who.id,
            submittedAt: null,
            discardedAt: null,
            expiresAt: { gt: new Date() },
            data: { path: ['name'], string_contains: run },
          },
        });
        expect(sum).toBe(vendors + drafts);
        expect(res.body.total).toBe(sum);
      }
    });
  });
  describe("the vendor's own state in the portal (T-1260, D-652)", () => {
    async function portalCookie(
      vendorId: string,
      staff = c.manager,
    ): Promise<string> {
      const email = `deepa.portal.${randomUUID()}@agency.test`;
      await write(staff, 'post', `/vendors/${vendorId}/login`, {
        email,
        password: 'a-vendor-password-1',
      }).expect(201);
      const login = await http()
        .post('/api/v1/vendor-portal/auth/login')
        .set('X-Requested-With', 'fetch')
        .send({ email, password: 'a-vendor-password-1' })
        .expect(200);
      return (login.headers['set-cookie'] as unknown as string[])
        .find((h) => h.startsWith('fa_vendor_session='))!
        .split(';')[0];
    }
    const portalState = async (cookie: string) =>
      (await get(cookie, '/vendor-portal/verification').expect(200)).body
        .onboardingState as string;

    it('shows Submitted, In verification, Correction asked, Approved and Rejected, the same state the tracker holds', async () => {
      const id = await addVendor('portal');
      const cookie = await portalCookie(id);
      expect(await portalState(cookie)).toBe('SUBMITTED');

      await prisma.vendor.update({
        where: { id },
        data: { verificationStatus: 'IN_VERIFICATION' },
      });
      expect(await portalState(cookie)).toBe('IN_VERIFICATION');

      const request = await prisma.vendorDocumentRequest.create({
        data: {
          vendorId: id,
          kind: 'PAN_CARD',
          label: 'PAN card',
          status: 'CORRECTION_NEEDED',
          createdById: manager.id,
        },
        select: { id: true },
      });
      expect(await portalState(cookie)).toBe('CORRECTION');
      expect(await stateOf(id)).toBe('CORRECTION');

      await prisma.vendorDocumentRequest.update({
        where: { id: request.id },
        data: { status: 'SUBMITTED' },
      });
      for (const status of ['APPROVED', 'REJECTED'] as const) {
        await prisma.vendor.update({
          where: { id },
          data: { verificationStatus: status },
        });
        expect(await portalState(cookie)).toBe(status);
        expect(await stateOf(id)).toBe(status);
      }
    });

    it("never carries another vendor's state, and a staff session is not a vendor", async () => {
      const mine = await addVendor('portal mine');
      const theirs = await addVendor('portal theirs', otherManager, 'REJECTED');
      const myCookie = await portalCookie(mine);
      const theirCookie = await portalCookie(theirs, c.other);
      expect(await portalState(myCookie)).toBe('SUBMITTED');
      expect(await portalState(theirCookie)).toBe('REJECTED');
      await get(c.manager, '/vendor-portal/verification').expect(401);
      await get(c.boss, '/vendor-portal/verification').expect(401);
    });
  });

  describe('opening a Draft row (T-1261, D-651)', () => {
    const draft = async (cookie: string, name: string) =>
      (
        await write(cookie, 'post', '/vendors/drafts', {
          data: { name, city: 'Delhi', vendorType: 'AGENCY' },
          step: 2,
        }).expect(201)
      ).body.id as string;

    it("opens the draft a tracker row names, on its step with its text; the Owner opens a Manager's", async () => {
      const id = await draft(c.manager, `Deepa ${run} open`);
      const row = (await tracker(c.manager, '&state=DRAFT').expect(200)).body
        .items[0];
      expect(row).toMatchObject({ kind: 'DRAFT', id });
      for (const cookie of [c.manager, c.boss]) {
        const opened = await get(cookie, `/vendors/drafts/${id}`).expect(200);
        expect(opened.body).toMatchObject({
          id,
          step: 2,
          data: { name: `Deepa ${run} open`, city: 'Delhi' },
        });
      }
    });

    it("a Manager cannot open another Manager's draft, by its tracker id or by any route", async () => {
      const id = await draft(c.manager, `Deepa ${run} private`);
      await get(c.other, `/vendors/drafts/${id}`).expect(404);
      await write(c.other, 'post', `/vendors/drafts/${id}/link`).expect(404);
      await write(c.other, 'post', `/vendors/drafts/${id}/discard`).expect(404);
      // The tracker never listed it for them either.
      const theirs = await tracker(c.other, '&state=DRAFT').expect(200);
      expect(
        (theirs.body.items as { id: string }[]).some((i) => i.id === id),
      ).toBe(false);
      // An Owner's draft is closed to a Manager the same way.
      const bossDraft = await draft(c.boss, `Deepa ${run} boss open`);
      await get(c.manager, `/vendors/drafts/${bossDraft}`).expect(404);
      // Still the owner's, untouched by the refused calls.
      await get(c.manager, `/vendors/drafts/${id}`).expect(200);
    });

    it('Accounts, TL and Recruiter cannot open a draft (403)', async () => {
      const id = await draft(c.manager, `Deepa ${run} roles`);
      for (const cookie of [c.accounts, c.tl, c.recruiter]) {
        await get(cookie, `/vendors/drafts/${id}`).expect(403);
      }
    });
  });
});
