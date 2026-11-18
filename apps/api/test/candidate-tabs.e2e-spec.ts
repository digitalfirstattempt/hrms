import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteHelperInvoices,
  deleteOwnAgency,
  sessionFor,
  useOwnAgency,
  userIds,
} from './helpers.js';

function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-1655 (NEW-022, ORG-037): the candidate sheet's Payout & incentive and Joining tabs read the existing lists with a
// `candidateId` filter. The filter only narrows: `vendorPayoutScope`, `incentiveScope` and the joining scope of
// replacement cases still apply, so a Recruiter sees only their own incentives and a Manager only the payouts of the
// vendors they manage.
describe('Candidate-linked payouts, incentives and replacement cases (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const vendorIds: string[] = [];
  const candidateIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let rec: TestUser;
  let otherRec: TestUser;
  const c: Record<string, string> = {};
  let clientId: string;
  let requirementId: string;
  /** Two paused rules: an incentive is unique per rule and joining. */
  const ruleIds: string[] = [];
  /** Candidate x came from the manager's vendor, y from another manager's vendor; both owned by `rec`. */
  const cand: Record<'x' | 'y', string> = { x: '', y: '' };
  const joining: Record<'x' | 'y', string> = { x: '', y: '' };
  const payout: Record<'x' | 'y', string> = { x: '', y: '' };
  const incentive: Record<'recX' | 'otherX' | 'recY', string> = {
    recX: '',
    otherX: '',
    recY: '',
  };
  let caseX: string;

  async function makeVendor(label: string, ownerId: string): Promise<string> {
    const row = await prisma.vendor.create({
      data: {
        agencyId,
        name: `Deepa ${run} ${label} agency`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId,
        createdById: boss.id,
        payoutKind: 'FLAT',
        payoutFlatPaise: 5_000_000,
        payoutDays: 0,
      },
      select: { id: true },
    });
    vendorIds.push(row.id);
    return row.id;
  }

  /** A candidate from `vendorId`, owned by `rec`, moved to Joined: the joining and the payout it raised. */
  async function joinedFrom(
    vendorId: string,
  ): Promise<{ candidateId: string; joiningId: string; payoutId: string }> {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId,
        name: `Deepa ${run} ${randomUUID().slice(0, 6)}`,
        phone: randomPhone(),
        ownerId: rec.id,
        vendorId,
        vendorConsentAt: new Date(),
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId,
        ownerId: rec.id,
        stage: 'SELECTED',
      },
      select: { id: true },
    });
    const created = await post(c.manager, '/joinings', {
      submissionId: submission.id,
      joiningDate: '2026-11-03',
    }).expect(201);
    await post(c.boss, `/submissions/${submission.id}/move`, {
      stage: 'JOINED',
    }).expect(200);
    const found = await prisma.vendorPayout.findFirstOrThrow({
      where: { joining: { submissionId: submission.id } },
      select: { id: true },
    });
    return {
      candidateId: candidate.id,
      joiningId: (created.body as { id: string }).id,
      payoutId: found.id,
    };
  }

  async function incentiveFor(
    ruleId: string,
    recipientId: string,
    joiningId: string,
  ): Promise<string> {
    const row = await prisma.incentive.create({
      data: {
        ruleId,
        recipientId,
        joiningId,
        month: new Date('2026-11-01T00:00:00.000Z'),
        ruleName: `Deepa per joining ${run}`,
        kind: 'PER_JOINING',
        ratePaise: 100_000,
        amountPaise: 100_000,
        dueOn: new Date('2026-12-03T00:00:00.000Z'),
      },
      select: { id: true },
    });
    return row.id;
  }

  const ids = (body: { items: { id: string }[] }) =>
    body.items.map((i) => i.id).sort();

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    rec = await createDeepa('RECRUITER', tl.id);
    otherRec = await createDeepa('RECRUITER', tl.id);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.tl = await sessionFor(tl);
    c.rec = await sessionFor(rec);
    c.otherRec = await sessionFor(otherRec);
    clientId = (
      await prisma.client.create({
        data: {
          agencyId,
          name: `Deepa ${run} Textiles`,
          managerId: manager.id,
          createdById: boss.id,
          feePaise: 2_500_000,
        },
        select: { id: true },
      })
    ).id;
    requirementId = (
      await prisma.requirement.create({
        data: {
          clientId,
          title: `Telecaller ${run}`,
          createdById: manager.id,
        },
        select: { id: true },
      })
    ).id;
    const x = await joinedFrom(await makeVendor('own', manager.id));
    const y = await joinedFrom(await makeVendor('other', otherManager.id));
    cand.x = x.candidateId;
    cand.y = y.candidateId;
    joining.x = x.joiningId;
    joining.y = y.joiningId;
    payout.x = x.payoutId;
    payout.y = y.payoutId;
    for (const label of ['first', 'second']) {
      const rule = await prisma.incentiveRule.create({
        data: {
          agencyId,
          name: `Deepa ${label} rule ${run}`,
          roleScope: 'RECRUITER',
          kind: 'PER_JOINING',
          amountPaise: 100_000,
          activeFrom: new Date('2026-01-01T00:00:00.000Z'),
          // Paused: the rows below are made by hand.
          active: false,
          createdById: boss.id,
        },
        select: { id: true },
      });
      ruleIds.push(rule.id);
    }
    const [first, second] = ruleIds as [string, string];
    incentive.recX = await incentiveFor(first, rec.id, joining.x);
    incentive.otherX = await incentiveFor(second, otherRec.id, joining.x);
    incentive.recY = await incentiveFor(first, rec.id, joining.y);
    caseX = (
      await prisma.replacementCase.create({
        data: {
          originalJoiningId: joining.x,
          deadlineOn: new Date('2026-12-31T00:00:00.000Z'),
          openedById: manager.id,
        },
        select: { id: true },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.replacementCase.deleteMany({ where: { id: caseX } });
    await prisma.incentive.deleteMany({ where: { ruleId: { in: ruleIds } } });
    await prisma.incentiveRule.deleteMany({ where: { id: { in: ruleIds } } });
    const joiningIds = [joining.x, joining.y].filter(Boolean);
    const where = { payout: { vendorId: { in: vendorIds } } };
    await prisma.vendorPayoutEvent.deleteMany({ where });
    await prisma.vendorPayout.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.joiningChange.deleteMany({
      where: { joiningId: { in: joiningIds } },
    });
    await deleteHelperInvoices(prisma);
    await prisma.joining.deleteMany({ where: { id: { in: joiningIds } } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: { candidateId: { in: candidateIds } } },
    });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.requirement.deleteMany({ where: { clientId } });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.client.deleteMany({ where: { id: clientId } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  it('the Owner gets one candidate’s payouts, incentives and replacement cases', async () => {
    const payouts = await get(
      c.boss,
      `/vendor-payouts?candidateId=${cand.x}`,
    ).expect(200);
    expect(ids(payouts.body)).toEqual([payout.x]);
    expect(payouts.body.totals).toBeDefined();
    const incentives = await get(
      c.boss,
      `/incentives?candidateId=${cand.x}`,
    ).expect(200);
    expect(ids(incentives.body)).toEqual(
      [incentive.recX, incentive.otherX].sort(),
    );
    const cases = await get(
      c.boss,
      `/replacement-cases?candidateId=${cand.x}`,
    ).expect(200);
    expect(ids(cases.body)).toEqual([caseX]);
    const none = await get(
      c.boss,
      `/replacement-cases?candidateId=${cand.y}`,
    ).expect(200);
    expect(none.body.items).toEqual([]);
  });

  it('a Manager gets only the payouts of the vendors they manage', async () => {
    const own = await get(
      c.manager,
      `/vendor-payouts?candidateId=${cand.x}`,
    ).expect(200);
    expect(ids(own.body)).toEqual([payout.x]);
    const other = await get(
      c.manager,
      `/vendor-payouts?candidateId=${cand.y}`,
    ).expect(200);
    expect(other.body.items).toEqual([]);
    expect(other.body.total).toBe(0);
  });

  it('a Recruiter gets only their own incentives on the candidate, and no vendor payouts', async () => {
    const mine = await get(c.rec, `/incentives?candidateId=${cand.x}`).expect(
      200,
    );
    expect(ids(mine.body)).toEqual([incentive.recX]);
    const theirs = await get(
      c.otherRec,
      `/incentives?candidateId=${cand.x}`,
    ).expect(200);
    expect(ids(theirs.body)).toEqual([incentive.otherX]);
    // Naming a colleague as recipient still gives only one's own rows.
    const asked = await get(
      c.rec,
      `/incentives?candidateId=${cand.x}&recipientId=${otherRec.id}`,
    ).expect(200);
    expect(asked.body.items).toEqual([]);
    expect(
      (await get(c.rec, `/vendor-payouts?candidateId=${cand.x}`)).status,
    ).toBe(403);
  });

  it('replacement cases follow the placement’s scope', async () => {
    const mine = await get(
      c.rec,
      `/replacement-cases?candidateId=${cand.x}`,
    ).expect(200);
    expect(ids(mine.body)).toEqual([caseX]);
    const theirs = await get(
      c.otherRec,
      `/replacement-cases?candidateId=${cand.x}`,
    ).expect(200);
    expect(theirs.body.items).toEqual([]);
  });

  it('a candidate id that is not a UUID is a 400', async () => {
    for (const path of [
      '/vendor-payouts',
      '/incentives',
      '/replacement-cases',
    ]) {
      expect((await get(c.boss, `${path}?candidateId=nope`)).status).toBe(400);
    }
  });
});
