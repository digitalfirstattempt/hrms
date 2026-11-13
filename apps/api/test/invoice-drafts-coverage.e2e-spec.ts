import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  addDays,
  indiaDay,
  indiaDayStart,
  toDbDate,
} from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  COMPANY_GSTIN,
  COMPANY_STATE,
  COMPANY_STATUTORY,
} from './company-settings-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

type Draft = {
  id: string;
  code: number;
  status: string;
  lineCount: number;
  invoiceDate: string | null;
  dueDate: string | null;
  notes: string | null;
  invoice: { id: string; number: string } | null;
};

const TODAY = indiaDay(new Date());
const randomPhone = () =>
  `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

/** Invoice drafts: list filters, optional dates and notes on create and edit, notices and the issue step. */
describe('Invoice drafts coverage (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  const clientIds: string[] = [];

  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  const c: Record<string, string> = {};
  let client: { id: string; name: string };

  const send = (
    method: 'get' | 'post' | 'patch',
    cookie: string,
    path: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Cookie', cookie);
    return method === 'get'
      ? req
      : req.set('X-Requested-With', 'fetch').send(body ?? {});
  };

  async function makeClient(managerId: string) {
    const row = await prisma.client.create({
      data: {
        agencyId,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        gstin: '27BBBBB1111B1Z5',
        address: '7 Sample Lane, Pune, Maharashtra 411002',
        feePaise: 3_600_000,
        billingDays: 0,
        managerId,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(row.id);
    return row;
  }

  async function placement(owner: { id: string }) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        phone: randomPhone(),
        ownerId: recruiter.id,
      },
      select: { id: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: owner.id,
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
        stage: 'JOINED',
      },
      select: { id: true },
    });
    const joining = await prisma.joining.create({
      data: {
        submissionId: submission.id,
        joiningDate: toDbDate(addDays(TODAY, -5)),
        billingDays: 0,
        createdById: manager.id,
      },
      select: { id: true },
    });
    return joining.id;
  }

  async function draft(
    joiningIds: string[],
    extra: object = {},
    onClient = client,
  ): Promise<Draft> {
    const res = await send('post', c.accounts, '/invoice-drafts', {
      clientId: onClient.id,
      joiningIds,
      ...extra,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Draft;
  }

  const act = (cookie: string, id: string, verb: string, body: object = {}) =>
    send('post', cookie, `/invoice-drafts/${id}/${verb}`, body);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = (
      await prisma.agency.create({
        data: { name: `Deepa Drafts Coverage ${randomUUID().slice(0, 8)}` },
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
    await prisma.companySettings.create({
      data: {
        agencyId,
        gstin: COMPANY_GSTIN,
        state: COMPANY_STATE,
        ...COMPANY_STATUTORY,
        updatedById: boss.id,
      },
    });
    client = await makeClient(manager.id);
  });

  afterAll(async () => {
    const mine = { clientId: { in: clientIds } };
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.invoiceDraftChange.deleteMany({ where: { draft: mine } });
    await prisma.invoiceDraft.deleteMany({ where: mine });
    await prisma.invoiceLine.deleteMany({ where: { invoice: mine } });
    await prisma.invoice.deleteMany({ where: mine });
    const submissions = { requirement: { clientId: { in: clientIds } } };
    await prisma.joining.deleteMany({ where: { submission: submissions } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: submissions },
    });
    await prisma.submission.deleteMany({ where: submissions });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirement.deleteMany({ where: mine });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of ['RECRUITER', 'ACCOUNTS', 'TL', 'MANAGER'] as const) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.companySettings.deleteMany({ where: { agencyId } });
    await prisma.invoiceSeries.deleteMany({ where: { agencyId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.deleteMany({ where: { id: agencyId } });
    await app.close();
  });

  it('lists by status, client, name and every spelling of the draft code', async () => {
    const own = await makeClient(manager.id);
    const a = await draft([await placement(own)], {}, own);
    const b = await draft([await placement(own)], {}, own);
    await act(c.accounts, b.id, 'submit').expect(200);
    const ids = async (qs: string, as = c.boss) =>
      (
        (
          await send(
            'get',
            as,
            `/invoice-drafts?clientId=${own.id}&${qs}`,
          ).expect(200)
        ).body.items as { id: string }[]
      )
        .map((i) => i.id)
        .sort();
    expect(await ids('')).toEqual([a.id, b.id].sort());
    expect(await ids('status=PENDING')).toEqual([b.id]);
    expect(await ids('status=DRAFT')).toEqual([a.id]);
    expect(
      await ids(`q=${encodeURIComponent(own.name.toLowerCase())}`),
    ).toEqual([a.id, b.id].sort());
    expect(await ids(`q=DRAFT-${String(a.code).padStart(4, '0')}`)).toEqual([
      a.id,
    ]);
    expect(await ids(`q=draft${b.code}`)).toEqual([b.id]);
    expect(await ids(`q=${a.code}`)).toContain(a.id);
    expect(await ids('q=nothing-like-this')).toEqual([]);
    expect(await ids('', c.otherManager)).toEqual([]);
    const page = await send(
      'get',
      c.boss,
      '/invoice-drafts?status=PENDING',
    ).expect(200);
    expect(page.body.pendingCount).toBeGreaterThanOrEqual(1);
    await send('get', c.boss, '/invoice-drafts?status=GONE').expect(400);
    await send('get', c.tl, '/invoice-drafts').expect(403);
    await send('get', c.recruiter, '/invoice-drafts').expect(403);
  });

  it('keeps the dates and notes a draft is made with, and none when left out', async () => {
    const dated = await draft([await placement(client)], {
      invoiceDate: addDays(TODAY, -1),
      dueDate: addDays(TODAY, 20),
      notes: 'PO 4471',
    });
    expect(dated).toMatchObject({
      invoiceDate: addDays(TODAY, -1),
      dueDate: addDays(TODAY, 20),
      notes: 'PO 4471',
    });
    const bare = await draft([await placement(client)]);
    expect(bare).toMatchObject({
      invoiceDate: null,
      dueDate: null,
      notes: null,
    });
    const stored = await prisma.invoiceDraft.findUniqueOrThrow({
      where: { id: bare.id },
      select: { joiningIds: true, submissionIds: true },
    });
    expect(stored.joiningIds).toHaveLength(1);
    expect(stored.submissionIds).toEqual([]);
  });

  it('edits dates, clears them with null, swaps the candidate and logs each edit', async () => {
    const first = await placement(client);
    const second = await placement(client);
    const d = await draft([first], {
      invoiceDate: addDays(TODAY, -2),
      dueDate: addDays(TODAY, 10),
      notes: 'First',
    });
    const moved = await send('patch', c.accounts, `/invoice-drafts/${d.id}`, {
      invoiceDate: addDays(TODAY, -1),
      dueDate: addDays(TODAY, 15),
      notes: 'Second',
      joiningIds: [second],
    }).expect(200);
    expect(moved.body).toMatchObject({
      invoiceDate: addDays(TODAY, -1),
      dueDate: addDays(TODAY, 15),
      notes: 'Second',
    });
    expect(
      (
        await prisma.invoiceDraft.findUniqueOrThrow({
          where: { id: d.id },
          select: { joiningIds: true },
        })
      ).joiningIds,
    ).toEqual([second]);
    const cleared = await send('patch', c.accounts, `/invoice-drafts/${d.id}`, {
      invoiceDate: null,
      dueDate: null,
      notes: null,
    }).expect(200);
    expect(cleared.body).toMatchObject({
      invoiceDate: null,
      dueDate: null,
      notes: null,
    });
    // Only the notes sent change: the others stay.
    await send('patch', c.accounts, `/invoice-drafts/${d.id}`, {
      invoiceDate: addDays(TODAY, -3),
    }).expect(200);
    const kept = await send('patch', c.accounts, `/invoice-drafts/${d.id}`, {
      notes: 'Only notes',
    }).expect(200);
    expect(kept.body.invoiceDate).toBe(addDays(TODAY, -3));
    const log = await prisma.invoiceDraftChange.findMany({
      where: { draftId: d.id, note: 'Edited' },
      select: { changedById: true, fromStatus: true, toStatus: true },
    });
    expect(log).toHaveLength(4);
    expect(log.every((l) => l.changedById === accounts.id)).toBe(true);
    expect(
      log.every((l) => l.fromStatus === 'DRAFT' && l.toStatus === 'DRAFT'),
    ).toBe(true);
  });

  it('refuses an edit with a staffing field on a placement draft, by other roles, outside the scope and past DRAFT', async () => {
    const d = await draft([await placement(client)]);
    await send('patch', c.accounts, `/invoice-drafts/${d.id}`, {
      adjustments: [],
    }).expect(400);
    await send('patch', c.accounts, `/invoice-drafts/${d.id}`, {
      extraIds: [randomUUID()],
    }).expect(400);
    await send('patch', c.accounts, `/invoice-drafts/${d.id}`, {
      joiningIds: [randomUUID()],
    }).expect(404);
    await send('patch', c.accounts, `/invoice-drafts/${d.id}`, {
      dueDate: 'next week',
    }).expect(400);
    for (const role of ['manager', 'tl', 'recruiter'] as const) {
      await send('patch', c[role]!, `/invoice-drafts/${d.id}`, {
        notes: 'No.',
      }).expect(403);
    }
    await send('patch', c.otherManager, `/invoice-drafts/${d.id}`, {
      notes: 'No.',
    }).expect(403);
    await send('get', c.otherManager, `/invoice-drafts/${d.id}`).expect(404);
    await send('patch', c.accounts, `/invoice-drafts/${randomUUID()}`, {
      notes: 'None.',
    }).expect(404);
    await act(c.accounts, d.id, 'submit').expect(200);
    const waiting = await send('patch', c.accounts, `/invoice-drafts/${d.id}`, {
      notes: 'Too late.',
    });
    expect(waiting.status).toBe(409);
    expect(waiting.body.message).toBe('This draft is waiting for a decision.');
  });

  it('names the candidates in the approval notice, singular and plural', async () => {
    const one = await draft([await placement(client)]);
    const two = await draft([await placement(client), await placement(client)]);
    await act(c.accounts, one.id, 'submit').expect(200);
    await act(c.accounts, two.id, 'submit').expect(200);
    const messages = (
      await prisma.notification.findMany({
        where: { userId: manager.id, kind: 'INVOICE_APPROVAL_ASKED' },
        select: { message: true },
      })
    ).map((n) => n.message);
    expect(
      messages.some((m) => m.includes(`(1 candidate)`) && m.includes('DRAFT-')),
    ).toBe(true);
    expect(messages.some((m) => m.includes('(2 candidates)'))).toBe(true);
    // The Owner is told too; the sender (Accounts) is not told of their own ask.
    const ownerMessages = await prisma.notification.count({
      where: { userId: boss.id, kind: 'INVOICE_APPROVAL_ASKED' },
    });
    expect(ownerMessages).toBeGreaterThanOrEqual(2);
    expect(
      await prisma.notification.count({
        where: { userId: accounts.id, kind: 'INVOICE_APPROVAL_ASKED' },
      }),
    ).toBe(0);
  });

  it('issues an approved draft with its dates and notes, and a rejected one is edited and sent again', async () => {
    const d = await draft([await placement(client)], {
      invoiceDate: TODAY,
      dueDate: addDays(TODAY, 14),
      notes: 'Issued from draft',
    });
    await act(c.accounts, d.id, 'issue').expect(409);
    await act(c.accounts, d.id, 'submit').expect(200);
    await act(c.manager, d.id, 'reject', { note: 'Check the dates.' }).expect(
      200,
    );
    await send('patch', c.accounts, `/invoice-drafts/${d.id}`, {
      notes: 'Issued from draft',
      dueDate: addDays(TODAY, 30),
    }).expect(200);
    await act(c.accounts, d.id, 'submit').expect(200);
    await act(c.manager, d.id, 'approve').expect(200);
    await act(c.manager, d.id, 'issue').expect(403);
    const issued = await act(c.accounts, d.id, 'issue').expect(201);
    expect(issued.body).toMatchObject({
      notes: 'Issued from draft',
      dueDate: addDays(TODAY, 30),
      invoiceDate: TODAY,
    });
    const after = await prisma.invoiceDraft.findUniqueOrThrow({
      where: { id: d.id },
      select: { status: true, invoiceId: true },
    });
    expect(after).toEqual({ status: 'ISSUED', invoiceId: issued.body.id });
    const trail = await prisma.invoiceDraftChange.findMany({
      where: { draftId: d.id },
      orderBy: { createdAt: 'asc' },
      select: { toStatus: true },
    });
    expect(trail.map((t) => t.toStatus)).toEqual(
      expect.arrayContaining([
        'DRAFT',
        'PENDING',
        'REJECTED',
        'APPROVED',
        'ISSUED',
      ]),
    );
    // A second issue is refused and the draft keeps its one invoice.
    await act(c.accounts, d.id, 'issue').expect(409);
    expect(
      await prisma.invoice.count({
        where: { clientId: client.id, id: issued.body.id },
      }),
    ).toBe(1);
  });

  it('drafts, edits and issues a per-selection client by submission, with no joinings', async () => {
    const perSelection = await prisma.client.create({
      data: {
        agencyId,
        name: `Deepa Selections ${randomUUID().slice(0, 8)}`,
        gstin: '27BBBBB1111B1Z5',
        address: '7 Sample Lane, Pune, Maharashtra 411002',
        feePaise: 2_000_000,
        feeModel: 'PER_SELECTION',
        billingDays: 0,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(perSelection.id);
    const selected = async () => {
      const candidate = await prisma.candidate.create({
        data: {
          agencyId,
          name: `Deepa ${randomUUID().slice(0, 8)}`,
          phone: randomPhone(),
          ownerId: recruiter.id,
        },
        select: { id: true },
      });
      const requirement = await prisma.requirement.create({
        data: {
          clientId: perSelection.id,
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
      await prisma.submissionStageChange.create({
        data: {
          submissionId: submission.id,
          fromStage: 'INTERVIEW_COMPLETED',
          toStage: 'SELECTED',
          changedById: recruiter.id,
          createdAt: new Date(
            indiaDayStart(addDays(TODAY, -5)).getTime() + 12 * 3_600_000,
          ),
        },
      });
      return submission.id;
    };
    const first = await selected();
    const second = await selected();
    const res = await send('post', c.accounts, '/invoice-drafts', {
      clientId: perSelection.id,
      submissionIds: [first],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const d = res.body as Draft;
    expect(d.lineCount).toBe(1);
    const stored = await prisma.invoiceDraft.findUniqueOrThrow({
      where: { id: d.id },
      select: { joiningIds: true, submissionIds: true },
    });
    expect(stored).toEqual({ joiningIds: [], submissionIds: [first] });
    const edited = await send('patch', c.accounts, `/invoice-drafts/${d.id}`, {
      submissionIds: [first, second],
    }).expect(200);
    expect(edited.body.lineCount).toBe(2);
    await act(c.accounts, d.id, 'submit').expect(200);
    await act(c.manager, d.id, 'approve').expect(200);
    const issued = await act(c.accounts, d.id, 'issue').expect(201);
    expect(issued.body.lines).toHaveLength(2);
    expect(issued.body.totalPaise).toBeGreaterThan(0);
  });
});
