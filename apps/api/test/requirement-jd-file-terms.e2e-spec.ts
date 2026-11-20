import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { ensureCompanySettings } from './company-settings-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

type Expected = {
  amountPaise: number | null;
  basis: string | null;
  dueOn: string;
};

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

const PDF = Buffer.from('%PDF-1.7\nDeepa job description\n%%EOF\n');
const SLABS = [
  { upToCtcPaise: 50_000_000, flatPaise: 2_500_000, basisPoints: null },
  { upToCtcPaise: null, flatPaise: null, basisPoints: 800 },
];

// T-2151 (Excel FLOW-012, FLOW-013, D-2451 to D-2453): a JD file on the requirement; per-JD salary slabs, fee basis and
// payment terms that override the client's, which a Manager's change only applies once the Owner (or another deciding
// Manager of the client) approves; the rate copied at Joined carries them.
describe('Requirement JD file and fee override (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clientIds: string[] = [];
  const TODAY = indiaDay(new Date());

  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let cookies: Record<
    'boss' | 'manager' | 'accounts' | 'tl' | 'recruiter',
    string
  >;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'post' | 'patch',
    cookie: string,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const upload = (cookie: string, path: string, data: Buffer, name: string) =>
    http()
      .put(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', data, name);

  async function makeClient() {
    const client = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        gstin: '27BBBBB1111B1Z5',
        address: '7 Sample Lane, Pune, Maharashtra 411002',
        feePaise: 3_600_000,
        billingDays: 10,
        creditDays: 30,
        feeModel: 'PER_JOINING',
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    return client;
  }

  /**
   * A requirement of `client` with a candidate and a joining 12 days ago (matured), CTC set. `joined`: put at Joined in
   * the database (no rate copy, so the live JD prices it); else left at Selected for `moveToJoined`.
   */
  async function placement(
    client: { id: string },
    annualCtcPaise: number,
    joined = true,
  ) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        phone: randomPhone(),
        ownerId: recruiter.id,
      },
      select: { id: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        createdById: manager.id,
      },
      select: { id: true },
    });
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: requirement.id,
        ownerId: recruiter.id,
        stage: 'SELECTED',
      },
      select: { id: true },
    });
    const made = await send('post', cookies.manager, '/joinings', {
      submissionId: submission.id,
      joiningDate: addDays(TODAY, -12),
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const joiningId = (made.body as { id: string }).id;
    await prisma.joining.update({
      where: { id: joiningId },
      data: { annualCtcPaise },
    });
    if (joined) {
      await prisma.submission.update({
        where: { id: submission.id },
        data: { stage: 'JOINED' },
      });
    }
    return {
      requirementId: requirement.id,
      submissionId: submission.id,
      joiningId,
    };
  }

  async function expectedOf(clientId: string): Promise<Expected> {
    const res = await get(
      cookies.accounts,
      `/invoices/billing-due?clientId=${clientId}`,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.items).toHaveLength(1);
    return res.body.items[0].expected as Expected;
  }

  async function moveToJoined(submissionId: string) {
    const moved = await send(
      'post',
      cookies.manager,
      `/submissions/${submissionId}/move`,
      { stage: 'JOINED' },
    );
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    await ensureCompanySettings(prisma);
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    cookies = {
      boss: await sessionFor(boss),
      manager: await sessionFor(manager),
      accounts: await sessionFor(accounts),
      tl: await sessionFor(tl),
      recruiter: await sessionFor(recruiter),
    };
  });

  afterAll(async () => {
    const mine = { clientId: { in: clientIds } };
    await prisma.invoiceLine.deleteMany({ where: { invoice: mine } });
    await prisma.invoice.deleteMany({ where: mine });
    const submissions = { requirement: { clientId: { in: clientIds } } };
    await prisma.joiningChange.deleteMany({
      where: { joining: { submission: submissions } },
    });
    await prisma.joining.deleteMany({ where: { submission: submissions } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: submissions },
    });
    await prisma.submission.deleteMany({ where: submissions });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    const requirements = { requirement: { clientId: { in: clientIds } } };
    await prisma.requirementCommercialChange.deleteMany({
      where: requirements,
    });
    await prisma.requirementChange.deleteMany({ where: requirements });
    await prisma.requirementAssignmentChange.deleteMany({
      where: requirements,
    });
    await prisma.requirementAssignment.deleteMany({ where: requirements });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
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

  describe('fee override approval (FLOW-013)', () => {
    it("a Manager's override waits: invoices keep the client's fee and credit days until the Owner approves", async () => {
      const client = await makeClient();
      const p = await placement(client, 40_000_000);
      const edited = await send(
        'patch',
        cookies.manager,
        `/requirements/${p.requirementId}`,
        {
          feePaise: 4_200_000,
          feeSlabs: SLABS,
          paymentTermsDays: 15,
          feeCtcBasis: 'ANNUAL_CTC',
        },
      );
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect(edited.body).toMatchObject({
        commercialStatus: 'PENDING',
        feeSlabs: SLABS,
        paymentTermsDays: 15,
        feeCtcBasis: 'ANNUAL_CTC',
      });
      // Waiting: the client's ₹36,000 and 30 credit days after the maturity day (joining + 10 days).
      expect(await expectedOf(client.id)).toMatchObject({
        amountPaise: 3_600_000,
        basis: 'CLIENT',
        dueOn: addDays(TODAY, 28),
      });
      // The Owner is told.
      const notice = await prisma.notification.findFirst({
        where: {
          userId: boss.id,
          kind: 'REQUIREMENT_APPROVAL_ASKED',
          message: { contains: 'fee terms' },
        },
      });
      expect(notice).not.toBeNull();

      // The Manager who set it may not approve it.
      await send(
        'post',
        cookies.manager,
        `/requirements/${p.requirementId}/commercial/approve`,
      ).expect(403);
      // Accounts and a Team Lead do not decide.
      await send(
        'post',
        cookies.accounts,
        `/requirements/${p.requirementId}/commercial/approve`,
      ).expect(403);
      await send(
        'post',
        cookies.tl,
        `/requirements/${p.requirementId}/commercial/approve`,
      ).expect(403);

      const approved = await send(
        'post',
        cookies.boss,
        `/requirements/${p.requirementId}/commercial/approve`,
      );
      expect(approved.status, JSON.stringify(approved.body)).toBe(200);
      expect(approved.body.commercialStatus).toBe('APPROVED');
      // Approved: the slab band of a ₹4 lakh CTC (₹25,000) and the JD's 15 days.
      expect(await expectedOf(client.id)).toMatchObject({
        amountPaise: 2_500_000,
        basis: 'JD_SLAB',
        dueOn: addDays(TODAY, 13),
      });
      await send(
        'post',
        cookies.boss,
        `/requirements/${p.requirementId}/commercial/approve`,
      ).expect(409);
      // The form sends the same terms again with any other edit: that is no change of the override.
      const resaved = await send(
        'patch',
        cookies.manager,
        `/requirements/${p.requirementId}`,
        {
          location: 'Pune',
          feePaise: 4_200_000,
          feeSlabs: SLABS,
          paymentTermsDays: 15,
          feeCtcBasis: 'ANNUAL_CTC',
        },
      );
      expect(resaved.status, JSON.stringify(resaved.body)).toBe(200);
      expect(resaved.body.commercialStatus).toBe('APPROVED');

      const trail = await get(
        cookies.manager,
        `/requirements/${p.requirementId}/commercial-changes`,
      ).expect(200);
      expect(
        trail.body.items.map((r: { toStatus: string }) => r.toStatus),
      ).toEqual(['APPROVED', 'PENDING']);
      expect(trail.body.items[0]).toMatchObject({
        fromStatus: 'PENDING',
        feePaise: 4_200_000,
        feeSlabs: SLABS,
        paymentTermsDays: 15,
        changedBy: { id: boss.id },
      });
      // The trail carries the fee: a Team Lead may not read it.
      await get(
        cookies.tl,
        `/requirements/${p.requirementId}/commercial-changes`,
      ).expect(403);
    });

    it('a rejected override keeps its reason and the client terms apply; a new edit asks again', async () => {
      const client = await makeClient();
      const p = await placement(client, 40_000_000);
      await send('patch', cookies.manager, `/requirements/${p.requirementId}`, {
        feePaise: 4_200_000,
      }).expect(200);
      await send(
        'post',
        cookies.boss,
        `/requirements/${p.requirementId}/commercial/reject`,
        {},
      ).expect(400);
      const rejected = await send(
        'post',
        cookies.boss,
        `/requirements/${p.requirementId}/commercial/reject`,
        { reason: 'Above the client agreement.' },
      );
      expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
      expect(rejected.body).toMatchObject({
        commercialStatus: 'REJECTED',
        commercialNote: 'Above the client agreement.',
      });
      expect(await expectedOf(client.id)).toMatchObject({
        amountPaise: 3_600_000,
        basis: 'CLIENT',
      });
      const again = await send(
        'patch',
        cookies.manager,
        `/requirements/${p.requirementId}`,
        { feePaise: 4_000_000 },
      );
      expect(again.body).toMatchObject({
        commercialStatus: 'PENDING',
        commercialNote: null,
      });
    });

    it("the Owner's override applies at once, with a JD basis of monthly CTC for the JD percent", async () => {
      const client = await makeClient();
      const p = await placement(client, 60_000_000);
      const edited = await send(
        'patch',
        cookies.boss,
        `/requirements/${p.requirementId}`,
        { feePercentBp: 1000, feeCtcBasis: 'MONTHLY_CTC' },
      );
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect(edited.body.commercialStatus).toBe('APPROVED');
      // 10% of the ₹50,000 monthly CTC.
      expect(await expectedOf(client.id)).toMatchObject({
        amountPaise: 500_000,
        basis: 'JD_PERCENT',
      });
    });

    it('refuses slabs that cannot price a fee and terms past 180 days (400), changing nothing', async () => {
      const client = await makeClient();
      const p = await placement(client, 40_000_000);
      const bad = await send(
        'patch',
        cookies.manager,
        `/requirements/${p.requirementId}`,
        {
          feeSlabs: [
            { upToCtcPaise: 50_000_000, flatPaise: 100, basisPoints: 100 },
          ],
        },
      );
      expect(bad.status).toBe(400);
      await send('patch', cookies.manager, `/requirements/${p.requirementId}`, {
        paymentTermsDays: 181,
      }).expect(400);
      const row = await prisma.requirement.findUniqueOrThrow({
        where: { id: p.requirementId },
        select: { commercialStatus: true, feeSlabs: true },
      });
      expect(row).toEqual({ commercialStatus: 'APPROVED', feeSlabs: null });
    });

    it('a Team Lead and a Recruiter never see the override fields', async () => {
      const client = await makeClient();
      const p = await placement(client, 40_000_000);
      await prisma.requirementAssignment.create({
        data: {
          requirementId: p.requirementId,
          userId: tl.id,
          assignedById: manager.id,
        },
      });
      const seen = await get(
        cookies.tl,
        `/requirements/${p.requirementId}`,
      ).expect(200);
      for (const key of [
        'feeSlabs',
        'paymentTermsDays',
        'feeCtcBasis',
        'commercialStatus',
      ]) {
        expect(seen.body).not.toHaveProperty(key);
      }
    });
  });

  describe('the rate copied at Joined (D-2453)', () => {
    it('carries the approved slabs and payment terms, so a later JD edit moves nothing; the raise is due on the JD terms', async () => {
      const client = await makeClient();
      const p = await placement(client, 40_000_000, false);
      await send('patch', cookies.boss, `/requirements/${p.requirementId}`, {
        feeSlabs: SLABS,
        paymentTermsDays: 20,
      }).expect(200);
      await moveToJoined(p.submissionId);
      const joining = await prisma.joining.findUniqueOrThrow({
        where: { id: p.joiningId },
        select: { rateFeeSlabs: true, ratePaymentTermsDays: true },
      });
      expect(joining).toEqual({
        rateFeeSlabs: SLABS,
        ratePaymentTermsDays: 20,
      });
      // The JD is edited after Joined: other slabs and terms.
      await send('patch', cookies.boss, `/requirements/${p.requirementId}`, {
        feeSlabs: [
          { upToCtcPaise: null, flatPaise: 9_000_000, basisPoints: null },
        ],
        paymentTermsDays: 90,
      }).expect(200);
      expect(await expectedOf(client.id)).toMatchObject({
        amountPaise: 2_500_000,
        basis: 'JD_SLAB',
        dueOn: addDays(TODAY, 18),
      });
      const raised = await send('post', cookies.accounts, '/invoices', {
        clientId: client.id,
        joiningIds: [p.joiningId],
      });
      expect(raised.status, JSON.stringify(raised.body)).toBe(201);
      expect(raised.body.lines[0].feePaise).toBe(2_500_000);
      expect(raised.body.dueDate).toBe(addDays(raised.body.invoiceDate, 20));
    });

    it('an override still waiting at Joined is not copied: the client terms hold after a later approval', async () => {
      const client = await makeClient();
      const p = await placement(client, 40_000_000, false);
      await send('patch', cookies.manager, `/requirements/${p.requirementId}`, {
        feePaise: 4_200_000,
        paymentTermsDays: 20,
      }).expect(200);
      await moveToJoined(p.submissionId);
      await send(
        'post',
        cookies.boss,
        `/requirements/${p.requirementId}/commercial/approve`,
      ).expect(200);
      expect(await expectedOf(client.id)).toMatchObject({
        amountPaise: 3_600_000,
        basis: 'CLIENT',
        dueOn: addDays(TODAY, 28),
      });
    });
  });

  describe('JD file (FLOW-012)', () => {
    it('uploads, replaces and downloads the file; the requirement shows it to every reader in scope', async () => {
      const client = await makeClient();
      const p = await placement(client, 40_000_000);
      const path = `/requirements/${p.requirementId}/jd-file`;
      const first = await upload(
        cookies.manager,
        path,
        PDF,
        'Telecaller JD.pdf',
      );
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      expect(first.body).toMatchObject({
        fileName: 'Telecaller JD.pdf',
        mimeType: 'application/pdf',
        sizeBytes: PDF.length,
      });
      const oldKey = (
        await prisma.requirement.findUniqueOrThrow({
          where: { id: p.requirementId },
          select: { jdFileKey: true },
        })
      ).jdFileKey;

      const second = Buffer.from('%PDF-1.7\nDeepa job description v2\n%%EOF\n');
      await upload(cookies.boss, path, second, 'v2.pdf').expect(200);
      const row = await prisma.requirement.findUniqueOrThrow({
        where: { id: p.requirementId },
        select: { jdFileKey: true, jdFileName: true },
      });
      expect(row.jdFileName).toBe('v2.pdf');
      expect(row.jdFileKey).not.toBe(oldKey);

      await prisma.requirementAssignment.create({
        data: {
          requirementId: p.requirementId,
          userId: recruiter.id,
          assignedById: manager.id,
        },
      });
      const seen = await get(
        cookies.recruiter,
        `/requirements/${p.requirementId}`,
      ).expect(200);
      expect(seen.body.jdFile).toMatchObject({
        fileName: 'v2.pdf',
        sizeBytes: second.length,
      });
      const file = await get(cookies.recruiter, path)
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        });
      expect(file.status).toBe(200);
      expect(file.headers['content-type']).toContain('application/pdf');
      expect(Buffer.compare(file.body as Buffer, second)).toBe(0);
    });

    it('refuses a file that is not a PDF, DOC or DOCX, an empty body and a role that may not edit', async () => {
      const client = await makeClient();
      const p = await placement(client, 40_000_000);
      const path = `/requirements/${p.requirementId}/jd-file`;
      await upload(
        cookies.manager,
        path,
        Buffer.from('plain text'),
        'jd.txt',
      ).expect(400);
      // A .pdf name on bytes that are not a PDF.
      await upload(
        cookies.manager,
        path,
        Buffer.from('not a pdf'),
        'jd.pdf',
      ).expect(400);
      await http()
        .put(`/api/v1${path}`)
        .set('Cookie', cookies.manager)
        .set('X-Requested-With', 'fetch')
        .expect(400);
      await upload(cookies.tl, path, PDF, 'jd.pdf').expect(403);
      // No file yet.
      await get(cookies.manager, path).expect(404);
    });

    it('a requirement out of scope is 404, for upload and download', async () => {
      const otherManager = await createDeepa('MANAGER', boss.id);
      const cookie = await sessionFor(otherManager);
      const client = await makeClient();
      const p = await placement(client, 40_000_000);
      const path = `/requirements/${p.requirementId}/jd-file`;
      await upload(cookie, path, PDF, 'jd.pdf').expect(404);
      await get(cookie, path).expect(404);
    });
  });
});
