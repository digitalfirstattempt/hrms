import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ROLES, STAGES, type Stage } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import type { RequirementPipelinePage } from './../src/requirements/dto/requirement-pipeline.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';
import { invoiceNumbering } from './invoice-fixture.js';

// T-794 (F-023): one requirement's candidates by stage; read-only, scoped like the submissions.
describe('GET /requirements/:id/pipeline (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const invoiceIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, id: string, query = '') =>
    http()
      .get(`/api/v1/requirements/${id}/pipeline${query}`)
      .set('Cookie', cookie);
  const pipeline = async (cookie: string, id: string, query = '') => {
    const res = await get(cookie, id, query);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as RequirementPipelinePage;
  };
  const totals = (page: RequirementPipelinePage) =>
    Object.fromEntries(
      page.stages.filter((s) => s.total > 0).map((s) => [s.stage, s.total]),
    );

  /** Owner, Manager with a client and requirement, TL with two recruiters, an outsider and Accounts. */
  async function branch() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const rec2 = await createDeepa('RECRUITER', tl.id);
    const outsiderRec = await createDeepa('RECRUITER', manager.id);
    const outsiderManager = await createDeepa('MANAGER', boss.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)} Textiles`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        createdById: manager.id,
        assignments: {
          create: [rec, rec2].map((u) => ({
            userId: u.id,
            assignedById: manager.id,
          })),
        },
      },
      select: { id: true },
    });
    return {
      boss,
      manager,
      tl,
      rec,
      rec2,
      client,
      requirement,
      cookies: {
        boss: await sessionFor(boss),
        manager: await sessionFor(manager),
        tl: await sessionFor(tl),
        rec: await sessionFor(rec),
        rec2: await sessionFor(rec2),
        outsiderRec: await sessionFor(outsiderRec),
        outsiderManager: await sessionFor(outsiderManager),
        accounts: await sessionFor(accounts),
      },
    };
  }

  /** A candidate put forward for the requirement at `stage`, with its first stage-log row. */
  async function submit(
    requirementId: string,
    ownerId: string,
    stage: Stage,
    archived = false,
  ) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        phone: `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`,
        ownerId,
      },
      select: { id: true },
    });
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId,
        stage,
        archivedAt: archived ? new Date() : null,
        stageChanges: {
          create: { fromStage: null, toStage: stage, changedById: ownerId },
        },
      },
      select: { id: true },
    });
    return { candidateId: candidate.id, submissionId: submission.id };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.invoiceLine.deleteMany({
      where: { invoiceId: { in: invoiceIds } },
    });
    await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
    await prisma.interview.deleteMany({ where: { submission: mine } });
    await prisma.joining.deleteMany({ where: { submission: mine } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirementAssignment.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { managerId: { in: userIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('counts every stage and groups the page in stage order; the counts equal the submissions', async () => {
    const b = await branch();
    const placed: Stage[] = [
      'JOINED',
      'INTERESTED',
      'SELECTED',
      'INTERESTED',
      'DROPPED',
      'SCREENING',
    ];
    for (const stage of placed) await submit(b.requirement.id, b.rec.id, stage);
    await submit(b.requirement.id, b.rec.id, 'SCREENING', true);

    const page = await pipeline(b.cookies.boss, b.requirement.id);
    expect(page.stages.map((s) => s.stage)).toEqual([...STAGES]);
    expect(totals(page)).toEqual({
      INTERESTED: 2,
      SCREENING: 1,
      SELECTED: 1,
      JOINED: 1,
      DROPPED: 1,
    });
    expect(page.total).toBe(6);
    expect(page.items.map((i) => i.stage)).toEqual([
      'INTERESTED',
      'INTERESTED',
      'SCREENING',
      'SELECTED',
      'JOINED',
      'DROPPED',
    ]);
    for (const [stage, total] of Object.entries(totals(page))) {
      const count = await prisma.submission.count({
        where: {
          requirementId: b.requirement.id,
          stage: stage as Stage,
          archivedAt: null,
        },
      });
      expect(count).toBe(total);
    }

    const only = await pipeline(
      b.cookies.boss,
      b.requirement.id,
      '?stage=INTERESTED',
    );
    expect(only.total).toBe(2);
    expect(only.items.map((i) => i.stage)).toEqual([
      'INTERESTED',
      'INTERESTED',
    ]);
    // The counts ignore the stage filter.
    expect(totals(only)).toEqual(totals(page));
  });

  it('pages on the server', async () => {
    const b = await branch();
    for (let i = 0; i < 3; i++)
      await submit(b.requirement.id, b.rec.id, 'INTERESTED');
    const first = await pipeline(
      b.cookies.boss,
      b.requirement.id,
      '?pageSize=2',
    );
    const second = await pipeline(
      b.cookies.boss,
      b.requirement.id,
      '?pageSize=2&page=2',
    );
    expect(first.items).toHaveLength(2);
    expect(second.items).toHaveLength(1);
    expect(first.total).toBe(3);
    const ids = [...first.items, ...second.items].map((i) => i.id);
    expect(new Set(ids).size).toBe(3);
  });

  it('shows interviews, the selection day, the joining date and the invoice per candidate', async () => {
    const b = await branch();
    const today = indiaDay(new Date());
    const joined = await submit(b.requirement.id, b.rec.id, 'JOINED');
    const selected = await submit(b.requirement.id, b.rec.id, 'SELECTED');
    const plain = await submit(b.requirement.id, b.rec.id, 'INTERESTED');
    await prisma.submissionStageChange.create({
      data: {
        submissionId: joined.submissionId,
        fromStage: 'INTERESTED',
        toStage: 'SELECTED',
        changedById: b.rec.id,
      },
    });
    for (const [round, status] of [
      [2, 'COMPLETED'],
      [1, 'NO_SHOW'],
    ] as const) {
      await prisma.interview.create({
        data: {
          submissionId: joined.submissionId,
          round,
          status,
          scheduledAt: new Date(),
          // Round 1 was booked on a day alone (T-2241): the page says so, so the web prints no time.
          timeSet: round !== 1,
          createdById: b.rec.id,
        },
      });
    }
    const joining = await prisma.joining.create({
      data: {
        submissionId: joined.submissionId,
        joiningDate: toDbDate(addDays(today, -5)),
        createdById: b.rec.id,
      },
      select: { id: true },
    });
    const invoice = await prisma.invoice.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        ...invoiceNumbering(addDays(today, -1)),
        clientId: b.client.id,
        clientName: 'Deepa Textiles',
        clientGstin: '27BBBBB1111B1Z5',
        companyGstin: '27AAPFU0939F1ZV',
        interState: false,
        invoiceDate: toDbDate(addDays(today, -1)),
        dueDate: toDbDate(addDays(today, 29)),
        subtotalPaise: 1_000_000,
        gstRatePercent: 18,
        cgstPaise: 90_000,
        sgstPaise: 90_000,
        igstPaise: 0,
        totalPaise: 1_180_000,
        createdById: b.boss.id,
        lines: {
          create: [
            {
              joiningId: joining.id,
              joiningDate: toDbDate(addDays(today, -5)),
              candidateName: 'Deepa',
              requirementTitle: 'Telecaller',
              feePaise: 600_000,
            },
            {
              submissionId: selected.submissionId,
              selectedOn: toDbDate(today),
              candidateName: 'Deepa',
              requirementTitle: 'Telecaller',
              feePaise: 400_000,
            },
          ],
        },
      },
      select: { id: true, number: true },
    });
    invoiceIds.push(invoice.id);

    for (const cookie of [b.cookies.boss, b.cookies.manager]) {
      const page = await pipeline(cookie, b.requirement.id);
      const byId = new Map(page.items.map((i) => [i.id, i]));
      const j = byId.get(joined.submissionId)!;
      expect(j.interviews.map((i) => [i.round, i.status, i.timeSet])).toEqual([
        [1, 'NO_SHOW', false],
        [2, 'COMPLETED', true],
      ]);
      expect(j.joining).toEqual({
        id: joining.id,
        joiningDate: addDays(today, -5),
      });
      expect(j.selectedAt).toEqual(expect.any(String));
      expect(j.billing).toEqual({
        invoiceId: invoice.id,
        number: invoice.number,
        feePaise: 600_000,
      });
      expect(byId.get(selected.submissionId)!.billing).toEqual({
        invoiceId: invoice.id,
        number: invoice.number,
        feePaise: 400_000,
      });
      const p = byId.get(plain.submissionId)!;
      expect(p).toMatchObject({
        interviews: [],
        joining: null,
        selectedAt: null,
        billing: null,
      });
    }

    // Billing is for the Owner and Managers: the key is absent for anyone else.
    for (const cookie of [b.cookies.tl, b.cookies.rec]) {
      const page = await pipeline(cookie, b.requirement.id);
      expect(page.items.length).toBeGreaterThan(0);
      for (const item of page.items) expect(item).not.toHaveProperty('billing');
    }

    // A voided invoice archives its lines: nothing is in force.
    await prisma.invoiceLine.updateMany({
      where: { invoiceId: invoice.id },
      data: { archivedAt: new Date() },
    });
    const after = await pipeline(b.cookies.boss, b.requirement.id);
    expect(after.items.every((i) => i.billing === null)).toBe(true);
  });

  it('follows the submissions scope: a Recruiter their own, a TL their team, a Manager their client', async () => {
    const b = await branch();
    await submit(b.requirement.id, b.rec.id, 'INTERESTED');
    await submit(b.requirement.id, b.rec.id, 'SCREENING');
    await submit(b.requirement.id, b.rec2.id, 'SELECTED');

    const rec = await pipeline(b.cookies.rec, b.requirement.id);
    expect(totals(rec)).toEqual({ INTERESTED: 1, SCREENING: 1 });
    expect(rec.items.every((i) => i.owner.id === b.rec.id)).toBe(true);
    const rec2 = await pipeline(b.cookies.rec2, b.requirement.id);
    expect(totals(rec2)).toEqual({ SELECTED: 1 });

    for (const cookie of [b.cookies.tl, b.cookies.manager, b.cookies.boss]) {
      const page = await pipeline(cookie, b.requirement.id);
      expect(totals(page)).toEqual({
        INTERESTED: 1,
        SCREENING: 1,
        SELECTED: 1,
      });
    }
  });

  it('answers 404 outside the scope and 403 to Accounts', async () => {
    const b = await branch();
    await submit(b.requirement.id, b.rec.id, 'INTERESTED');
    await get(b.cookies.outsiderRec, b.requirement.id).expect(404);
    await get(b.cookies.outsiderManager, b.requirement.id).expect(404);
    await get(b.cookies.accounts, b.requirement.id).expect(403);
    await get(b.cookies.boss, randomUUID()).expect(404);
    await get(b.cookies.boss, 'not-a-uuid').expect(400);
  });

  it('rejects an unknown stage with 400', async () => {
    const b = await branch();
    await get(b.cookies.boss, b.requirement.id, '?stage=NOPE').expect(400);
  });

  it('opens an archived requirement with its candidates', async () => {
    const b = await branch();
    await submit(b.requirement.id, b.rec.id, 'JOINED');
    await prisma.requirement.update({
      where: { id: b.requirement.id },
      data: { archivedAt: new Date(), archivedById: b.manager.id },
    });
    const page = await pipeline(b.cookies.manager, b.requirement.id);
    expect(totals(page)).toEqual({ JOINED: 1 });
  });
});
