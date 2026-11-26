import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import {
  addDays,
  indiaDay,
  monthStartOf,
  toDbDate,
} from './../src/common/date-only.js';
import type {
  IncentivePage,
  IncentiveResponse,
} from './../src/incentives/dto/incentive.response.js';
import type { IncentiveRuleResponse } from './../src/incentives/dto/incentive-rule.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencyPayroll,
  deleteOwnAgency,
  sessionFor,
  useOwnAgency,
  userIds,
  deleteHelperInvoices,
  createPaymentRow,
} from './helpers.js';
import { deleteInvoices, invoiceJoining } from './payout-invoice-fixture.js';

/** A month long past, so the payroll run can't touch real dev payslips. The file has its own agency (T-1670). */
const PAY_MONTH = '2005-02';
const PAY_MONTH_DATE = new Date('2005-02-01T00:00:00.000Z');

/**
 * Incentives (T-783, F-071, D-119). Rules are the Owner's (everyone they name) or a Manager's (their own
 * chain); the system raises a pending incentive for each matured joining or ended slab month; a Manager approves
 * inside their chain; the Owner and Accounts pay by hand and the payroll run pays the rest on the payslip.
 *
 * Every rule here is limited to a client this file made, or to one Manager's chain, so it raises nothing for
 * the joinings other spec files make at the same time in the shared database.
 */
describe('Incentives (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  const run = randomUUID().slice(0, 8);
  const candidateIds: string[] = [];
  const termInvoiceIds: string[] = [];
  const clientIds: string[] = [];
  let requirementIds: string[] = [];
  let boss: TestUser;
  let manager: TestUser;
  let manager2: TestUser;
  let tl: TestUser;
  let tl2: TestUser;
  let ann: TestUser;
  let bea: TestUser;
  let outsider: TestUser;
  let accounts: TestUser;
  let client: { id: string };
  let clientSlab: { id: string };
  let clientNoFee: { id: string };

  const now = new Date();
  const today = indiaDay(now);
  const thisMonth = monthStartOf(today);
  const lastMonthEnd = addDays(thisMonth, -1);
  const lastMonthStart = monthStartOf(lastMonthEnd);
  const lastMonth = lastMonthStart.slice(0, 7);

  const person = (role: Role, label: string, reportsToId: string | null) =>
    createDeepa(role, reportsToId, { name: `Deepa ${run} ${label}` });

  const http = () => request(app.getHttpServer());

  async function get(user: TestUser, path: string, query = {}) {
    return http()
      .get(`/api/v1${path}`)
      .query(query)
      .set('Cookie', await sessionFor(user));
  }

  async function post(user: TestUser, path: string, body: object = {}) {
    return http()
      .post(`/api/v1${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send(body);
  }

  async function patch(user: TestUser, path: string, body: object) {
    return http()
      .patch(`/api/v1${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send(body);
  }

  async function incentives(user: TestUser, query: object = {}) {
    const res = await get(user, '/incentives', {
      q: run,
      pageSize: 100,
      ...query,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as IncentivePage;
  }

  const forPerson = (page: IncentivePage, user: TestUser, ruleName?: string) =>
    page.items.filter(
      (item) =>
        item.recipient.id === user.id &&
        (ruleName === undefined || item.ruleName === ruleName),
    );

  /** A live submission at Joined for `owner`, with a joining row dated `daysAgo` days back (or on `joiningDate`). */
  async function join(
    owner: TestUser,
    clientId: string,
    when: { daysAgo: number } | { date: string },
  ) {
    const requirement = await prisma.requirement.create({
      data: {
        clientId,
        title: `Deepa ${run} role`,
        openings: 5,
        createdById: manager.id,
      },
      select: { id: true },
    });
    requirementIds.push(requirement.id);
    const candidate = await prisma.candidate.create({
      data: {
        agencyId,
        name: `Deepa ${run} candidate`,
        phone: `9${Math.floor(Math.random() * 1e9)
          .toString()
          .padStart(9, '0')}`,
        ownerId: owner.id,
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    const day = 'date' in when ? when.date : addDays(today, -when.daysAgo);
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: requirement.id,
        ownerId: owner.id,
        stage: 'JOINED',
        joining: {
          create: { joiningDate: toDbDate(day), createdById: manager.id },
        },
      },
      select: { id: true, joining: { select: { id: true } } },
    });
    return { submissionId: submission.id, joiningId: submission.joining?.id };
  }

  async function rule(user: TestUser, body: object) {
    const res = await post(user, '/incentive-rules', body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as IncentiveRuleResponse;
  }

  const OWNER_FLAT = `Deepa ${run} owner flat`;
  const OWNER_PERCENT = `Deepa ${run} owner percent`;
  const MANAGER_FLAT = `Deepa ${run} manager flat`;
  const MANAGER2_FLAT = `Deepa ${run} manager2 flat`;
  const OWNER_SLAB = `Deepa ${run} owner slab`;
  const OWNER_NOFEE = `Deepa ${run} owner no fee`;
  let ownerFlat: IncentiveRuleResponse;
  let ownerPercent: IncentiveRuleResponse;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
    boss = await person('BOSS', 'boss', null);
    manager = await person('MANAGER', 'manager', boss.id);
    manager2 = await person('MANAGER', 'manager2', boss.id);
    accounts = await person('ACCOUNTS', 'accounts', boss.id);
    tl = await person('TL', 'tl', manager.id);
    tl2 = await person('TL', 'tl2', manager2.id);
    ann = await person('RECRUITER', 'ann', tl.id);
    bea = await person('RECRUITER', 'bea', tl.id);
    outsider = await person('RECRUITER', 'outsider', tl2.id);
    const makeClient = (name: string, extra: object) =>
      prisma.client.create({
        data: {
          agencyId,
          name: `Deepa ${run} ${name}`,
          managerId: manager.id,
          createdById: boss.id,
          ...extra,
        },
        select: { id: true },
      });
    client = await makeClient('Textiles', {
      feePaise: 5_000_000,
      billingDays: 10,
    });
    clientSlab = await makeClient('Slab Foods', { billingDays: 0 });
    clientNoFee = await makeClient('No Fee Ltd', { billingDays: 0 });
    clientIds.push(client.id, clientSlab.id, clientNoFee.id);

    // Per-joining: two matured (Ann, Bea, 20 days back), one not yet (Ann, 3 days back, billing days 10),
    // and one for the outsider in Manager 2's chain.
    await join(ann, client.id, { daysAgo: 20 });
    await join(ann, client.id, { daysAgo: 3 });
    await join(bea, client.id, { daysAgo: 20 });
    await join(outsider, client.id, { daysAgo: 20 });
    // Slab: three of Ann's joinings last month, one of Bea's.
    for (const offset of [2, 5, 8]) {
      await join(ann, clientSlab.id, { date: addDays(lastMonthStart, offset) });
    }
    await join(bea, clientSlab.id, { date: addDays(lastMonthStart, 4) });
    // A client with no fee, for the percent rule.
    await join(ann, clientNoFee.id, { daysAgo: 1 });
  });

  afterAll(async () => {
    const own = {
      joining: { submission: { candidateId: { in: candidateIds } } },
    };
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.incentiveEvent.deleteMany({
      where: { incentive: { OR: [own, { recipientId: { in: userIds } }] } },
    });
    await prisma.incentive.deleteMany({
      where: { OR: [own, { recipientId: { in: userIds } }] },
    });
    await prisma.incentiveRuleSlab.deleteMany({
      where: { rule: { createdById: { in: userIds } } },
    });
    await prisma.incentiveRuleChange.deleteMany({
      where: { rule: { createdById: { in: userIds } } },
    });
    await prisma.incentiveRule.deleteMany({
      where: { createdById: { in: userIds } },
    });
    const payslips = { userId: { in: userIds } };
    await deleteAgencyPayroll(prisma, agencyId);
    const joinings = { submission: { candidateId: { in: candidateIds } } };
    await prisma.replacementCase.deleteMany({
      where: {
        OR: [{ originalJoining: joinings }, { replacementJoining: joinings }],
      },
    });
    await prisma.joiningChange.deleteMany({ where: { joining: joinings } });
    await deleteHelperInvoices(prisma);
    await prisma.payment.deleteMany({
      where: { invoiceId: { in: termInvoiceIds } },
    });
    await deleteInvoices(prisma, termInvoiceIds);
    await prisma.receipt.deleteMany({ where: { clientId: { in: clientIds } } });
    await prisma.joining.deleteMany({ where: joinings });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: { candidateId: { in: candidateIds } } },
    });
    await prisma.submission.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.requirementPayoutTermChange.deleteMany({
      where: { term: { requirementId: { in: requirementIds } } },
    });
    await prisma.requirementPayoutTerm.deleteMany({
      where: { requirementId: { in: requirementIds } },
    });
    await prisma.requirement.deleteMany({
      where: { id: { in: requirementIds } },
    });
    await prisma.clientChange.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  describe('rules', () => {
    it('lets the Owner and a Manager define rules; everyone else gets 403', async () => {
      ownerFlat = await rule(boss, {
        name: OWNER_FLAT,
        roleScope: 'RECRUITER',
        kind: 'PER_JOINING',
        amountPaise: 500_000,
        clientId: client.id,
        activeFrom: lastMonth,
      });
      expect(ownerFlat).toMatchObject({
        name: OWNER_FLAT,
        kind: 'PER_JOINING',
        amountPaise: 500_000,
        basisPoints: null,
        slabs: [],
        client: { id: client.id },
        activeFrom: `${lastMonth}-01`,
        active: true,
        createdBy: { id: boss.id, role: 'BOSS' },
        editable: true,
      });
      for (const user of [tl, ann, accounts]) {
        expect((await get(user, '/incentive-rules')).status).toBe(403);
        expect(
          (await post(user, '/incentive-rules', { name: 'x' })).status,
        ).toBe(403);
      }
      // No session, and no X-Requested-With header.
      expect((await http().get('/api/v1/incentive-rules')).status).toBe(401);
      expect(
        (
          await http()
            .post('/api/v1/incentive-rules')
            .set('Cookie', await sessionFor(boss))
            .send({})
        ).status,
      ).toBe(403);
    });

    it('checks the values that go with each type, and the client, and the limits on the start month', async () => {
      const base = { name: `Deepa ${run} bad`, roleScope: 'RECRUITER' };
      const bad = async (body: object, message: RegExp) => {
        const res = await post(boss, '/incentive-rules', { ...base, ...body });
        expect(res.status, JSON.stringify(res.body)).toBe(400);
        expect(JSON.stringify(res.body)).toMatch(message);
      };
      await bad({ kind: 'PER_JOINING' }, /amount/);
      await bad(
        { kind: 'PER_JOINING', amountPaise: 100, basisPoints: 5 },
        /nothing else/,
      );
      await bad({ kind: 'PERCENT_OF_FEE', basisPoints: 10_001 }, /share/);
      await bad({ kind: 'SLAB', slabs: [] }, /tiers/);
      await bad(
        {
          kind: 'SLAB',
          slabs: [
            { fromJoinings: 3, amountPaise: 100 },
            { fromJoinings: 3, amountPaise: 200 },
          ],
        },
        /same number/,
      );
      await bad({ kind: 'PER_JOINING', amountPaise: 100, name: '' }, /name/);
      await bad(
        { kind: 'PER_JOINING', amountPaise: 100, roleScope: 'BOSS' },
        /who the rule is for/,
      );
      await bad(
        { kind: 'PER_JOINING', amountPaise: 100, activeFrom: '2001-01' },
        /months back/,
      );
      await bad({ kind: 'PER_JOINING', amountPaise: 100, extra: 1 }, /extra/);
      // A Manager may only name a client they can read; another Manager's client is a 400.
      const stranger = await prisma.client.create({
        data: {
          agencyId,
          name: `Deepa ${run} Stranger`,
          managerId: manager2.id,
          createdById: boss.id,
        },
        select: { id: true },
      });
      clientIds.push(stranger.id);
      const res = await post(manager, '/incentive-rules', {
        ...base,
        kind: 'PER_JOINING',
        amountPaise: 100,
        clientId: stranger.id,
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Choose one of your clients.');
    });

    it("keeps a Manager out of the Owner's rules and other Managers' rules, and logs every edit", async () => {
      const mine = await rule(manager, {
        name: MANAGER_FLAT,
        roleScope: 'RECRUITER',
        kind: 'PER_JOINING',
        amountPaise: 100_000,
        clientId: client.id,
        activeFrom: lastMonth,
      });
      expect(mine.editable).toBe(true);
      const theirs = await rule(manager2, {
        name: MANAGER2_FLAT,
        roleScope: 'RECRUITER',
        kind: 'PER_JOINING',
        amountPaise: 70_000,
        activeFrom: lastMonth,
      });

      // A Manager reads the Owner's rules (not editable) and their own, never another Manager's.
      const list = await get(manager, '/incentive-rules', { pageSize: 100 });
      expect(list.status).toBe(200);
      const byId = new Map(
        (list.body.items as IncentiveRuleResponse[]).map((r) => [r.id, r]),
      );
      expect(byId.get(ownerFlat.id)?.editable).toBe(false);
      expect(byId.get(mine.id)?.editable).toBe(true);
      expect(byId.has(theirs.id)).toBe(false);

      // Editing the Owner's rule is 403, another Manager's is 404, the Owner may edit any.
      expect(
        (
          await patch(manager, `/incentive-rules/${ownerFlat.id}`, {
            name: 'x',
          })
        ).status,
      ).toBe(403);
      expect(
        (await post(manager, `/incentive-rules/${ownerFlat.id}/archive`))
          .status,
      ).toBe(403);
      expect(
        (await patch(manager, `/incentive-rules/${theirs.id}`, { name: 'x' }))
          .status,
      ).toBe(404);
      expect(
        (await patch(tl, `/incentive-rules/${mine.id}`, { name: 'x' })).status,
      ).toBe(403);

      const edited = await patch(manager, `/incentive-rules/${mine.id}`, {
        amountPaise: 110_000,
      });
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect(edited.body.amountPaise).toBe(110_000);
      // The same edit again changes nothing and writes nothing.
      expect(
        (
          await patch(manager, `/incentive-rules/${mine.id}`, {
            amountPaise: 110_000,
          })
        ).status,
      ).toBe(200);
      const ownerEdit = await patch(boss, `/incentive-rules/${mine.id}`, {
        amountPaise: 100_000,
      });
      expect(ownerEdit.status).toBe(200);
      // Type, who it is for and the start month never change.
      expect(
        (await patch(boss, `/incentive-rules/${mine.id}`, { kind: 'SLAB' }))
          .status,
      ).toBe(400);
      // A value that does not fit the type is refused.
      expect(
        (await patch(boss, `/incentive-rules/${mine.id}`, { basisPoints: 100 }))
          .status,
      ).toBe(400);

      const changes = await prisma.incentiveRuleChange.findMany({
        where: { ruleId: mine.id },
        orderBy: { createdAt: 'asc' },
        select: { action: true, changedById: true },
      });
      expect(changes).toEqual([
        { action: 'CREATED', changedById: manager.id },
        { action: 'UPDATED', changedById: manager.id },
        { action: 'UPDATED', changedById: boss.id },
      ]);

      // Archive: gone from the list, then 404.
      const spare = await rule(manager, {
        name: `Deepa ${run} spare`,
        roleScope: 'TL',
        kind: 'PERCENT_OF_FEE',
        basisPoints: 100,
        clientId: client.id,
      });
      expect(
        (await post(manager, `/incentive-rules/${spare.id}/archive`)).status,
      ).toBe(200);
      expect(
        (await post(manager, `/incentive-rules/${spare.id}/archive`)).status,
      ).toBe(404);
      expect(
        await prisma.incentiveRuleChange.count({
          where: { ruleId: spare.id, action: 'ARCHIVED' },
        }),
      ).toBe(1);
    });

    it('adds the percent, no-fee and slab rules the raise tests use', async () => {
      ownerPercent = await rule(boss, {
        name: OWNER_PERCENT,
        roleScope: 'TL',
        kind: 'PERCENT_OF_FEE',
        basisPoints: 1000,
        clientId: client.id,
        activeFrom: lastMonth,
      });
      await rule(boss, {
        name: OWNER_NOFEE,
        roleScope: 'RECRUITER',
        kind: 'PERCENT_OF_FEE',
        basisPoints: 1000,
        clientId: clientNoFee.id,
        activeFrom: lastMonth,
      });
      const slab = await rule(boss, {
        name: OWNER_SLAB,
        roleScope: 'RECRUITER',
        kind: 'SLAB',
        clientId: clientSlab.id,
        activeFrom: lastMonth,
        // Sent out of order on purpose: the API keeps them fewest joinings first.
        slabs: [
          { fromJoinings: 3, amountPaise: 150_000 },
          { fromJoinings: 2, amountPaise: 100_000 },
        ],
      });
      expect(slab.slabs).toEqual([
        { fromJoinings: 2, amountPaise: 100_000 },
        { fromJoinings: 3, amountPaise: 150_000 },
      ]);
    });
  });

  describe('raising, scope and the fee', () => {
    it('raises one pending incentive per matured joining and per ended slab month, once', async () => {
      const first = await post(boss, '/incentives/refresh');
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      // Owner flat x3 (Ann, Bea, outsider), Owner percent x3 (their Team Leads), Manager flat x2 (his chain),
      // Manager 2 flat x1 (his chain), slab x1 (Ann, 3 joinings): 10. The no-fee client could not be priced.
      expect(first.body).toEqual({ raised: 10, noFee: 1 });
      expect(
        await post(boss, '/incentives/refresh').then((r) => r.body),
      ).toEqual({
        raised: 0,
        noFee: 1,
      });
      // Reading as an approver sweeps too, and finds nothing new.
      const page = await incentives(boss);
      expect(page.total).toBe(10);
      expect(page.totals).toMatchObject({
        pendingCount: 10,
        approvedCount: 0,
        paidCount: 0,
      });
    });

    it('works out each kind from the rule as it stood, with the fee only for roles that read fees', async () => {
      const page = await incentives(boss);
      const annFlat = forPerson(page, ann, OWNER_FLAT);
      expect(annFlat).toHaveLength(1);
      expect(annFlat[0]).toMatchObject({
        kind: 'PER_JOINING',
        ratePaise: 500_000,
        amountPaise: 500_000,
        status: 'PENDING',
        month: expect.stringMatching(/^\d{4}-\d{2}$/) as unknown as string,
        candidate: { name: `Deepa ${run} candidate` },
      });
      // Due = joining date 20 days ago + 10 billing days.
      expect(annFlat[0]?.dueOn).toBe(addDays(today, -10));
      const tlPercent = forPerson(page, tl, OWNER_PERCENT);
      expect(tlPercent).toHaveLength(2);
      for (const item of tlPercent) {
        // 10% of the client's Rs 50,000 fee.
        expect(item).toMatchObject({
          kind: 'PERCENT_OF_FEE',
          basisPoints: 1000,
          feePaise: 5_000_000,
          amountPaise: 500_000,
        });
      }
      const slab = forPerson(page, ann, OWNER_SLAB);
      expect(slab).toHaveLength(1);
      // Three joinings reach the 3-joining tier, and that rate pays all three: 3 x Rs 1,500.
      expect(slab[0]).toMatchObject({
        kind: 'SLAB',
        joiningCount: 3,
        ratePaise: 150_000,
        amountPaise: 450_000,
        month: lastMonth,
        candidate: null,
      });
      // Bea has one joining, below the first tier.
      expect(forPerson(page, bea, OWNER_SLAB)).toHaveLength(0);
      // The not-yet-matured joining raised nothing.
      expect(page.items.filter((i) => i.dueOn > today)).toHaveLength(0);

      // A Manager reads fees; a Recruiter does not.
      const asManager = await incentives(manager);
      expect(forPerson(asManager, tl, OWNER_PERCENT)[0]?.feePaise).toBe(
        5_000_000,
      );
      const asAnn = await incentives(ann);
      expect(asAnn.items.every((i) => i.feePaise === null)).toBe(true);
      // T-2304: a recruiter's own rows carry the joining date and where the placement stands, never a fee.
      const annJoined = asAnn.items.filter((i) => i.candidate !== null);
      expect(annJoined.length).toBeGreaterThan(0);
      expect(
        annJoined.every(
          (i) =>
            /^\d{4}-\d{2}-\d{2}$/.test(i.joiningDate ?? '') &&
            i.joiningStatus === 'JOINED',
        ),
      ).toBe(true);
      expect(
        asAnn.items
          .filter((i) => i.candidate === null)
          .every((i) => i.joiningStatus === null && i.joiningDate === null),
      ).toBe(true);
      expect(asAnn.items.every((i) => i.recipient.id === ann.id)).toBe(true);
      expect(JSON.stringify(asAnn)).not.toMatch(/revenue/i);
      // Active once a manager confirmed the joiner is working.
      const active = await prisma.joining.updateMany({
        where: { submission: { candidateId: annJoined[0]?.candidate?.id } },
        data: { activeSince: new Date(`${today}T00:00:00Z`) },
      });
      expect(active.count).toBe(1);
      expect(
        (await incentives(ann)).items.find((i) => i.id === annJoined[0]?.id)
          ?.joiningStatus,
      ).toBe('ACTIVE');
      // T-1730: a Team Lead reads their own percent incentives but never the fee (client revenue).
      const asTl = await incentives(tl);
      expect(forPerson(asTl, tl, OWNER_PERCENT).length).toBeGreaterThan(0);
      expect(asTl.items.every((i) => i.feePaise === null)).toBe(true);
    });

    it("limits a Manager's rule to their own chain", async () => {
      const page = await incentives(boss);
      expect(forPerson(page, ann, MANAGER_FLAT)).toHaveLength(1);
      expect(forPerson(page, bea, MANAGER_FLAT)).toHaveLength(1);
      expect(forPerson(page, outsider, MANAGER_FLAT)).toHaveLength(0);
      // The Owner's company-wide rule covers the outsider; Manager 2's rule covers only them.
      expect(forPerson(page, outsider, OWNER_FLAT)).toHaveLength(1);
      expect(forPerson(page, outsider, MANAGER2_FLAT)).toHaveLength(1);
      expect(forPerson(page, ann, MANAGER2_FLAT)).toHaveLength(0);
    });

    it('shows each person only their part: own, team, chain, and nothing pending to Accounts', async () => {
      const ids = async (user: TestUser) =>
        (await incentives(user)).items.map((i) => i.recipient.id);
      expect(new Set(await ids(ann))).toEqual(new Set([ann.id]));
      expect(new Set(await ids(bea))).toEqual(new Set([bea.id]));
      // A Team Lead: themselves and their team, never the other team.
      expect(new Set(await ids(tl))).toEqual(new Set([tl.id, ann.id, bea.id]));
      expect(new Set(await ids(manager))).toEqual(
        new Set([tl.id, ann.id, bea.id]),
      );
      expect(new Set(await ids(manager2))).toEqual(
        new Set([tl2.id, outsider.id]),
      );
      expect(new Set(await ids(outsider))).toEqual(new Set([outsider.id]));
      expect((await incentives(accounts)).total).toBe(0);
      // A person outside the scope filter yields nothing, not an error.
      expect(
        (await incentives(manager, { recipientId: outsider.id })).total,
      ).toBe(0);
    });

    it('filters by status, month and text and pages on the server', async () => {
      expect((await incentives(boss, { status: 'PAID' })).total).toBe(0);
      expect(
        (await incentives(boss, { month: lastMonth })).items.every(
          (i) => i.month === lastMonth,
        ),
      ).toBe(true);
      expect((await incentives(boss, { q: `${run} owner slab` })).total).toBe(
        1,
      );
      const paged = await incentives(boss, { pageSize: 3, page: 2 });
      expect(paged).toMatchObject({ total: 10, page: 2, pageSize: 3 });
      expect(paged.items).toHaveLength(3);
      const bad = await get(boss, '/incentives', {
        status: 'NOPE',
        month: '2026-13',
      });
      expect(bad.status).toBe(400);
    });
  });

  describe('approving, rejecting and cancelling', () => {
    let flat: IncentiveResponse;

    beforeAll(async () => {
      flat = forPerson(
        await incentives(boss),
        ann,
        OWNER_FLAT,
      )[0] as IncentiveResponse;
    });

    it('is for the Owner and Managers only; others get 403', async () => {
      for (const user of [tl, ann, accounts]) {
        expect(
          (await post(user, `/incentives/${flat.id}/approve`)).status,
        ).toBe(403);
        expect(
          (await post(user, `/incentives/${flat.id}/reject`, { reason: 'x' }))
            .status,
        ).toBe(403);
        expect(
          (await post(user, `/incentives/${flat.id}/cancel`, { reason: 'x' }))
            .status,
        ).toBe(403);
        expect((await post(user, '/incentives/refresh')).status).toBe(403);
      }
    });

    it('404s a Manager outside the chain, and an unknown id', async () => {
      expect(
        (await post(manager2, `/incentives/${flat.id}/approve`)).status,
      ).toBe(404);
      expect(
        (await post(boss, `/incentives/${randomUUID()}/approve`)).status,
      ).toBe(404);
      expect((await post(boss, '/incentives/not-a-uuid/approve')).status).toBe(
        400,
      );
    });

    it('approves once, tells the person, and refuses a second approval', async () => {
      const res = await post(manager, `/incentives/${flat.id}/approve`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        status: 'APPROVED',
        approvedBy: { id: manager.id },
      });
      const notice = await prisma.notification.findMany({
        where: { userId: ann.id, kind: 'INCENTIVE_APPROVED' },
        select: { message: true },
      });
      expect(notice).toHaveLength(1);
      expect(notice[0]?.message).toContain('₹5,000');
      expect(
        await prisma.notification.count({
          where: { userId: manager.id, kind: 'INCENTIVE_APPROVED' },
        }),
      ).toBe(0);
      const again = await post(boss, `/incentives/${flat.id}/approve`);
      expect(again.status).toBe(409);
      expect(
        await prisma.incentiveEvent.findMany({
          where: { incentiveId: flat.id },
          orderBy: { createdAt: 'asc' },
          select: { kind: true, fromStatus: true, toStatus: true, byId: true },
        }),
      ).toEqual([
        { kind: 'RAISED', fromStatus: null, toStatus: 'PENDING', byId: null },
        {
          kind: 'APPROVED',
          fromStatus: 'PENDING',
          toStatus: 'APPROVED',
          byId: manager.id,
        },
      ]);
    });

    it('settles two approvals at once as one approval and one 409', async () => {
      const target = forPerson(
        await incentives(boss),
        bea,
        OWNER_FLAT,
      )[0] as IncentiveResponse;
      const results = await Promise.all([
        post(boss, `/incentives/${target.id}/approve`),
        post(manager, `/incentives/${target.id}/approve`),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(
        await prisma.incentiveEvent.count({
          where: { incentiveId: target.id, kind: 'APPROVED' },
        }),
      ).toBe(1);
    });

    it('rejects with a reason and does not raise it again', async () => {
      const target = forPerson(
        await incentives(boss),
        bea,
        MANAGER_FLAT,
      )[0] as IncentiveResponse;
      expect(
        (await post(boss, `/incentives/${target.id}/reject`, {})).status,
      ).toBe(400);
      const res = await post(manager, `/incentives/${target.id}/reject`, {
        reason: '  Not on target.  ',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        status: 'REJECTED',
        reason: 'Not on target.',
      });
      expect(
        (
          await post(manager, `/incentives/${target.id}/reject`, {
            reason: 'x',
          })
        ).status,
      ).toBe(409);
      expect((await post(boss, '/incentives/refresh')).body).toMatchObject({
        raised: 0,
      });
      expect(forPerson(await incentives(boss), bea, MANAGER_FLAT)).toHaveLength(
        1,
      );
    });

    it('cancels a pending or approved incentive with a reason, and keeps it cancelled', async () => {
      const target = forPerson(
        await incentives(boss),
        outsider,
        OWNER_FLAT,
      )[0] as IncentiveResponse;
      expect(
        (await post(boss, `/incentives/${target.id}/cancel`, { reason: '' }))
          .status,
      ).toBe(400);
      const res = await post(boss, `/incentives/${target.id}/cancel`, {
        reason: 'Left in week one.',
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'CANCELLED',
        reason: 'Left in week one.',
      });
      expect(
        (await post(boss, `/incentives/${target.id}/approve`)).status,
      ).toBe(409);
      // Not raised again by a later sweep either.
      expect((await post(boss, '/incentives/refresh')).body).toMatchObject({
        raised: 0,
      });
    });

    it('refuses to approve once the candidate is no longer at Joined', async () => {
      const target = forPerson(
        await incentives(boss),
        tl,
        OWNER_PERCENT,
      )[0] as IncentiveResponse;
      const incentive = await prisma.incentive.findUniqueOrThrow({
        where: { id: target.id },
        select: { joining: { select: { submissionId: true } } },
      });
      // Archived behind the pipeline's back (not a stage move), so the lapse hook did not run.
      await prisma.submission.update({
        where: { id: incentive.joining?.submissionId },
        data: { archivedAt: new Date() },
      });
      const res = await post(boss, `/incentives/${target.id}/approve`);
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/no longer at Joined/);
      await prisma.submission.update({
        where: { id: incentive.joining?.submissionId },
        data: { archivedAt: null },
      });
    });
  });

  describe('paying by hand', () => {
    let target: IncentiveResponse;

    beforeAll(async () => {
      target = forPerson(
        await incentives(boss),
        ann,
        OWNER_FLAT,
      )[0] as IncentiveResponse;
    });

    const payBody = (extra: object = {}) => ({
      paidOn: today,
      method: 'UPI',
      reference: ' UTR123 ',
      ...extra,
    });

    it('is for the Owner and Accounts only', async () => {
      for (const user of [manager, tl, ann]) {
        expect(
          (await post(user, `/incentives/${target.id}/pay`, payBody())).status,
        ).toBe(403);
        expect(
          (
            await post(user, `/incentives/${target.id}/reverse`, {
              reason: 'x',
            })
          ).status,
        ).toBe(403);
      }
    });

    it('refuses a future date, a date before approval, a bad method and an unapproved incentive', async () => {
      const future = await post(
        accounts,
        `/incentives/${target.id}/pay`,
        payBody({ paidOn: addDays(today, 1) }),
      );
      expect(future.status).toBe(400);
      const before = await post(
        accounts,
        `/incentives/${target.id}/pay`,
        payBody({ paidOn: addDays(today, -3) }),
      );
      expect(before.status).toBe(400);
      expect(before.body.message).toMatch(/before the day it was approved/);
      expect(
        (
          await post(
            accounts,
            `/incentives/${target.id}/pay`,
            payBody({ method: 'GOLD' }),
          )
        ).status,
      ).toBe(400);
      const pending = forPerson(await incentives(boss), tl, OWNER_PERCENT)[0];
      const unapproved = await post(
        accounts,
        `/incentives/${pending?.id}/pay`,
        payBody(),
      );
      // Accounts does not even see a pending incentive: 404.
      expect(unapproved.status).toBe(404);
      const asOwner = await post(
        boss,
        `/incentives/${pending?.id}/pay`,
        payBody(),
      );
      expect(asOwner.status).toBe(409);
    });

    it('pays the whole amount, then 409s a second payment', async () => {
      const res = await post(
        accounts,
        `/incentives/${target.id}/pay`,
        payBody(),
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        status: 'PAID',
        paidVia: 'DIRECT',
        paidOn: today,
        method: 'UPI',
        reference: 'UTR123',
        amountPaise: 500_000,
        payslip: null,
      });
      expect(
        (await post(boss, `/incentives/${target.id}/pay`, payBody())).status,
      ).toBe(409);
      const totals = (await incentives(accounts)).totals;
      expect(totals.paidCount).toBeGreaterThanOrEqual(1);
      // A paid incentive cannot be cancelled or rejected.
      expect(
        (await post(boss, `/incentives/${target.id}/cancel`, { reason: 'x' }))
          .status,
      ).toBe(409);
    });

    it('reverses a hand payment back to approved, and then it can be paid again', async () => {
      expect(
        (await post(accounts, `/incentives/${target.id}/reverse`, {})).status,
      ).toBe(400);
      const res = await post(accounts, `/incentives/${target.id}/reverse`, {
        reason: 'Paid to the wrong account.',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toMatchObject({
        status: 'APPROVED',
        paidVia: null,
        paidOn: null,
        method: null,
        reference: null,
      });
      expect(
        (await post(boss, `/incentives/${target.id}/reverse`, { reason: 'x' }))
          .status,
      ).toBe(409);
      expect(
        (
          await post(
            boss,
            `/incentives/${target.id}/pay`,
            payBody({ method: 'CASH' }),
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await prisma.incentiveEvent.findMany({
            where: { incentiveId: target.id },
            orderBy: { createdAt: 'asc' },
            select: { kind: true },
          })
        ).map((e) => e.kind),
      ).toEqual(['RAISED', 'APPROVED', 'PAID', 'REVERSED', 'PAID']);
    });
  });

  describe('lapsing when a candidate leaves Joined', () => {
    const moveTo = async (submissionId: string | undefined, stage: string) => {
      const res = await post(manager, `/submissions/${submissionId}/move`, {
        stage,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    };

    it('lapses a waiting incentive when its candidate is moved out of Joined, and leaves a paid one', async () => {
      // The Team Lead's incentive for Bea's joining (Ann's joining is the one used for the paid case below).
      const row = await prisma.incentive.findFirstOrThrow({
        where: {
          recipientId: tl.id,
          ruleId: ownerPercent.id,
          joining: { submission: { ownerId: bea.id } },
        },
        select: {
          id: true,
          ruleId: true,
          joining: { select: { submissionId: true } },
        },
      });
      const waiting = { id: row.id };
      const submissionId = row.joining?.submissionId;
      await moveTo(submissionId, 'SELECTED');
      const lapsed = await prisma.incentive.findUniqueOrThrow({
        where: { id: waiting.id },
        select: { status: true, reason: true },
      });
      expect(lapsed).toEqual({
        status: 'LAPSED',
        reason: 'The candidate was moved out of Joined.',
      });
      expect(
        await prisma.incentiveEvent.count({
          where: { incentiveId: waiting.id, kind: 'LAPSED', byId: manager.id },
        }),
      ).toBe(1);
      // Everything else on that joining that was waiting lapses with it, and a lapsed one cannot be approved.
      expect(
        (await post(boss, `/incentives/${waiting.id}/approve`)).status,
      ).toBe(409);

      // Ann's paid incentive stays paid when her candidate leaves Joined; her waiting ones lapse.
      const paid = await prisma.incentive.findFirstOrThrow({
        where: { recipientId: ann.id, status: 'PAID' },
        select: { id: true, joining: { select: { submissionId: true } } },
      });
      await moveTo(paid.joining?.submissionId, 'SELECTED');
      expect(
        (
          await prisma.incentive.findUniqueOrThrow({
            where: { id: paid.id },
            select: { status: true },
          })
        ).status,
      ).toBe('PAID');

      // Back to Joined: the next sweep raises a fresh incentive for each lapsed key; a paid one blocks its own key.
      await moveTo(submissionId, 'JOINED');
      await moveTo(paid.joining?.submissionId, 'JOINED');
      expect((await post(boss, '/incentives/refresh')).status).toBe(200);
      const live = await prisma.incentive.count({
        where: {
          joining: { submissionId },
          ruleId: row.ruleId,
          status: { not: 'LAPSED' },
        },
      });
      expect(live).toBe(1);
      const annLive = await prisma.incentive.count({
        where: {
          joining: { submissionId: paid.joining?.submissionId },
          ruleId: (
            await prisma.incentive.findUniqueOrThrow({
              where: { id: paid.id },
              select: { ruleId: true },
            })
          ).ruleId,
          status: { not: 'LAPSED' },
        },
      });
      expect(annLive).toBe(1);
    });
  });

  describe('payroll', () => {
    it('pays approved incentives as one payslip line, and a void gives them back', async () => {
      // Both of Ann's approved incentives from above, and one more approved here; backdate the approval
      // into a month long past so the run can be for a month no other spec uses.
      const target = forPerson(await incentives(boss), ann, MANAGER_FLAT).find(
        (i) => i.status === 'PENDING',
      ) as IncentiveResponse;
      expect(
        (await post(manager, `/incentives/${target.id}/approve`)).status,
      ).toBe(200);
      const approved = await prisma.incentive.findMany({
        where: { recipientId: ann.id, status: 'APPROVED' },
        select: { id: true, amountPaise: true },
      });
      expect(approved.length).toBeGreaterThanOrEqual(1);
      await prisma.incentive.updateMany({
        where: { id: { in: approved.map((a) => a.id) } },
        data: { approvedAt: new Date('2005-02-10T06:00:00.000Z') },
      });
      const expected = approved.reduce((sum, a) => sum + a.amountPaise, 0);
      await prisma.user.update({
        where: { id: ann.id },
        data: { salaryPaise: 2_000_000, joiningDate: toDbDate('2000-06-01') },
      });
      // Bea has an approved incentive too, but is paid weekly: a weekly payslip is gross only, so hers stays approved.
      await prisma.user.update({
        where: { id: bea.id },
        data: {
          salaryPaise: 400_000,
          paymentFrequency: 'WEEKLY',
          joiningDate: toDbDate('2000-06-01'),
        },
      });

      const runPayroll = async () => {
        const res = await post(accounts, '/payslips/run', { month: PAY_MONTH });
        // Payslips the run wrote for people other spec files made go at once, so their cleanup isn't blocked.
        return res;
      };
      const ran = await runPayroll();
      expect(ran.status, JSON.stringify(ran.body)).toBe(200);

      const slip = await prisma.payslip.findFirstOrThrow({
        where: { userId: ann.id, month: PAY_MONTH_DATE, archivedAt: null },
        select: { id: true, earningsPaise: true, grossPaise: true },
      });
      // Earning components other spec files have active at the moment add to it, so never less than the incentives.
      expect(slip.earningsPaise).toBeGreaterThanOrEqual(expected);
      const detail = await http()
        .get(`/api/v1/payslips/${slip.id}`)
        .set('Cookie', await sessionFor(accounts));
      expect(detail.status).toBe(200);
      expect(detail.body.earnings).toContainEqual(
        expect.objectContaining({
          name: 'Incentives',
          amountPaise: expected,
          incentive: true,
        }),
      );
      // Net = gross + earnings (the incentive line included) - deductions.
      expect(detail.body.netPaise).toBe(
        2_000_000 + detail.body.earningsPaise - detail.body.deductionsPaise,
      );
      const paid = await prisma.incentive.findMany({
        where: { payslipId: slip.id },
        select: { status: true, paidVia: true, id: true },
      });
      expect(paid).toHaveLength(approved.length);
      expect(
        paid.every((p) => p.status === 'PAID' && p.paidVia === 'PAYSLIP'),
      ).toBe(true);
      // On the list the incentive names its payslip, and cannot be reversed by hand.
      const listed = await incentives(boss, { status: 'PAID' });
      const onSlip = listed.items.find((i) => i.id === paid[0]?.id);
      expect(onSlip?.payslip).toMatchObject({ id: slip.id });
      const reverse = await post(boss, `/incentives/${paid[0]?.id}/reverse`, {
        reason: 'x',
      });
      expect(reverse.status).toBe(409);
      expect(reverse.body.message).toMatch(/Void that payslip/);
      // Bea is paid weekly: no monthly payslip, her incentive is still waiting.
      expect(
        await prisma.incentive.count({
          where: { recipientId: bea.id, payslipId: { not: null } },
        }),
      ).toBe(0);

      // Running again writes nothing more and pays nothing twice.
      expect((await runPayroll()).status).toBe(200);
      expect(
        await prisma.incentive.count({ where: { payslipId: slip.id } }),
      ).toBe(approved.length);

      // Voiding the payslip puts the incentives back to approved, and the next run pays them again.
      const voided = await post(accounts, `/payslips/${slip.id}/void`, {
        reason: 'Salary was wrong.',
      });
      expect(voided.status, JSON.stringify(voided.body)).toBe(200);
      const back = await prisma.incentive.findMany({
        where: { id: { in: paid.map((p) => p.id) } },
        select: { status: true, paidVia: true, payslipId: true },
      });
      expect(
        back.every(
          (b) =>
            b.status === 'APPROVED' &&
            b.paidVia === null &&
            b.payslipId === null,
        ),
      ).toBe(true);
      expect(
        (
          await prisma.incentiveEvent.findMany({
            where: { incentiveId: paid[0]?.id, kind: 'REVERSED' },
            select: { note: true },
          })
        ).map((e) => e.note),
      ).toContain('The payslip that paid it was voided.');
      expect((await runPayroll()).status).toBe(200);
      const again = await prisma.payslip.findFirstOrThrow({
        where: { userId: ann.id, month: PAY_MONTH_DATE, archivedAt: null },
        select: { id: true, earningsPaise: true },
      });
      expect(again.id).not.toBe(slip.id);
      expect(again.earningsPaise).toBeGreaterThanOrEqual(expected);
    });

    it('does not pay an incentive approved after the month ended, in a re-run of that month', async () => {
      const waiting = await prisma.incentive.findFirst({
        where: { recipientId: bea.id, status: { in: ['PENDING', 'APPROVED'] } },
        select: { id: true, status: true },
      });
      if (!waiting) throw new Error('expected one of Bea’s incentives');
      if (waiting.status === 'PENDING') {
        expect(
          (await post(manager, `/incentives/${waiting.id}/approve`)).status,
        ).toBe(200);
      }
      // Approved today: later than February 2005, so a run for that month leaves it alone even for a monthly person.
      await prisma.user.update({
        where: { id: bea.id },
        data: { paymentFrequency: 'MONTHLY' },
      });
      await prisma.payslip.deleteMany({ where: { userId: bea.id } });
      const res = await post(accounts, '/payslips/run', { month: PAY_MONTH });
      expect(res.status).toBe(200);
      expect(
        (
          await prisma.incentive.findUniqueOrThrow({
            where: { id: waiting.id },
            select: { status: true },
          })
        ).status,
      ).toBe('APPROVED');
    });
  });
  describe('a recruiter term on the job prices the incentive (T-2307, D-22307, FLOW-014; T-2317, D-22317)', () => {
    const TERM_RULE = `Deepa ${run} term rule`;
    let termClientId: string;
    let jobA: string;
    let annOnA: string;
    let beaOnA: string;

    async function joinOn(requirementId: string, owner: TestUser) {
      const candidate = await prisma.candidate.create({
        data: {
          agencyId,
          name: `Deepa ${run} term candidate`,
          phone: `9${Math.floor(Math.random() * 1e9)
            .toString()
            .padStart(9, '0')}`,
          ownerId: owner.id,
        },
        select: { id: true },
      });
      candidateIds.push(candidate.id);
      const submission = await prisma.submission.create({
        data: {
          candidateId: candidate.id,
          requirementId,
          ownerId: owner.id,
          stage: 'JOINED',
          joining: {
            create: {
              joiningDate: toDbDate(addDays(today, -20)),
              createdById: manager.id,
            },
          },
        },
        select: { joining: { select: { id: true } } },
      });
      return submission.joining?.id as string;
    }

    it('re-prices by the term, keeps the rule where there is none, pays a percent term only on money received, and shows each recruiter only their own', async () => {
      const termClient = await prisma.client.create({
        data: {
          agencyId,
          name: `Deepa ${run} Term Client`,
          managerId: manager.id,
          createdById: boss.id,
          feePaise: 5_000_000,
          billingDays: 0,
        },
        select: { id: true },
      });
      clientIds.push(termClient.id);
      termClientId = termClient.id;
      const job = async (title: string) => {
        const r = await prisma.requirement.create({
          data: {
            clientId: termClient.id,
            title: `Deepa ${run} ${title}`,
            openings: 5,
            createdById: manager.id,
          },
          select: { id: true },
        });
        requirementIds.push(r.id);
        return r.id;
      };
      jobA = await job('with terms');
      const jobB = await job('without terms');
      await rule(boss, {
        name: TERM_RULE,
        roleScope: 'RECRUITER',
        kind: 'PER_JOINING',
        amountPaise: 100_000,
        clientId: termClient.id,
        activeFrom: lastMonth,
      });
      annOnA = await joinOn(jobA, ann);
      beaOnA = await joinOn(jobA, bea);
      const annOnB = await joinOn(jobB, ann);
      await prisma.requirementPayoutTerm.createMany({
        data: [
          {
            requirementId: jobA,
            userId: ann.id,
            kind: 'FLAT_PER_JOINING',
            amountPaise: 250_000,
            updatedById: boss.id,
          },
          {
            requirementId: jobA,
            userId: bea.id,
            kind: 'PERCENT_OF_REVENUE',
            basisPoints: 500,
            updatedById: boss.id,
          },
        ],
      });

      // Invoiced and unpaid: Bea's percent term raises nothing yet, and shows as her expected pay.
      const expectedBefore = (await get(bea, '/incentives/earnings')).body
        .expectedPaise as number;
      const invoiceId = await invoiceJoining(prisma, {
        clientId: termClient.id,
        joiningId: beaOnA,
        createdById: boss.id,
        paid: false,
        agencyId,
      });
      termInvoiceIds.push(invoiceId);
      expect((await post(boss, '/incentives/refresh')).status).toBe(200);
      // The term's row has no rule (T-2317); a joining without a term keeps the rule's row.
      const rows = (user: TestUser) =>
        prisma.incentive.findMany({
          where: {
            recipientId: user.id,
            joiningId: { in: [annOnA, beaOnA, annOnB] },
          },
          select: {
            ruleId: true,
            ruleName: true,
            joiningId: true,
            kind: true,
            ratePaise: true,
            basisPoints: true,
            feePaise: true,
            amountPaise: true,
          },
        });
      const annRows = await rows(ann);
      expect(annRows).toHaveLength(2);
      expect(annRows.find((r) => r.joiningId === annOnA)).toMatchObject({
        ruleId: null,
        ruleName: 'Job term',
        kind: 'PER_JOINING',
        ratePaise: 250_000,
        amountPaise: 250_000,
      });
      expect(annRows.find((r) => r.joiningId === annOnB)).toMatchObject({
        ruleName: TERM_RULE,
        kind: 'PER_JOINING',
        ratePaise: 100_000,
        amountPaise: 100_000,
      });
      expect(await rows(bea)).toEqual([]);
      const beaEarnings = await get(bea, '/incentives/earnings');
      expect(beaEarnings.status).toBe(200);
      expect(beaEarnings.body.expectedPaise - expectedBefore).toBe(50_000);

      // The client pays in full: Bea's share of the money received is raised, once.
      await createPaymentRow(prisma, {
        data: {
          invoiceId,
          amountPaise: 1_180_000,
          receivedOn: toDbDate(indiaDay(new Date())),
          method: 'BANK_TRANSFER',
          recordedById: accounts.id,
        },
      });
      await prisma.invoice.update({
        where: { id: invoiceId },
        data: { settledPaise: 1_180_000 },
      });
      expect((await post(boss, '/incentives/refresh')).status).toBe(200);
      expect((await post(boss, '/incentives/refresh')).status).toBe(200);
      expect(await rows(bea)).toEqual([
        {
          ruleId: null,
          ruleName: 'Job term',
          joiningId: beaOnA,
          kind: 'PERCENT_OF_FEE',
          ratePaise: null,
          basisPoints: 500,
          feePaise: 1_000_000,
          amountPaise: 50_000,
        },
      ]);
      expect(await rows(ann)).toHaveLength(2);

      // Each recruiter reads only their own incentives.
      const asAnn = await incentives(ann);
      const asBea = await incentives(bea);
      const mine = (page: IncentivePage) =>
        page.items.filter(
          (i) => i.ruleName === TERM_RULE || i.ruleName === 'Job term',
        );
      expect(mine(asAnn)).toHaveLength(2);
      expect(mine(asAnn).every((i) => i.recipient.id === ann.id)).toBe(true);
      expect(mine(asBea)).toHaveLength(1);
      expect(mine(asBea).every((i) => i.recipient.id === bea.id)).toBe(true);
    });

    it('raises one row for a term however many rules match the person, and a second sweep adds none (T-2317)', async () => {
      await rule(boss, {
        name: `${TERM_RULE} two`,
        roleScope: 'RECRUITER',
        kind: 'PER_JOINING',
        amountPaise: 50_000,
        clientId: termClientId,
        activeFrom: lastMonth,
      });
      expect((await post(boss, '/incentives/refresh')).status).toBe(200);
      expect((await post(boss, '/incentives/refresh')).status).toBe(200);
      const live = await prisma.incentive.findMany({
        where: {
          recipientId: ann.id,
          joiningId: annOnA,
          status: { not: 'LAPSED' },
        },
        select: { ruleId: true, amountPaise: true },
      });
      expect(live).toEqual([{ ruleId: null, amountPaise: 250_000 }]);
    });

    it('cuts a term row on a drop by the client rule and a replacement of the standing original earns none (T-2317, FLOW-048, T-2367)', async () => {
      const jobR = await prisma.requirement.create({
        data: {
          clientId: termClientId,
          title: `Deepa ${run} replacement job`,
          openings: 3,
          // An approved JD with a replacement clause, so the drop is owed a replacement.
          approvalStatus: 'APPROVED',
          replacementDays: 3650,
          createdById: manager.id,
        },
        select: { id: true },
      });
      requirementIds.push(jobR.id);
      await prisma.requirementPayoutTerm.create({
        data: {
          requirementId: jobR.id,
          userId: ann.id,
          kind: 'FLAT_PER_JOINING',
          amountPaise: 300_000,
          updatedById: boss.id,
        },
      });
      const original = await joinOn(jobR.id, ann);
      expect((await post(boss, '/incentives/refresh')).status).toBe(200);
      const termRow = async (joiningId: string) =>
        prisma.incentive.findMany({
          where: { joiningId, recipientId: ann.id },
          select: {
            id: true,
            ruleId: true,
            status: true,
            heldAt: true,
            amountPaise: true,
          },
        });
      const [originalRow] = await termRow(original);
      expect(originalRow).toMatchObject({
        ruleId: null,
        status: 'PENDING',
        heldAt: null,
        amountPaise: 300_000,
      });

      // The drop treats the term row, which has no rule, like any other: the client's default Pro rata drop payout rule
      // (T-2367, D-22367) cuts it to the share of the period served and keeps the full amount for a restore.
      const originalSubmission = await prisma.joining.findUniqueOrThrow({
        where: { id: original },
        select: { submissionId: true },
      });
      expect(
        (
          await post(
            manager,
            `/submissions/${originalSubmission.submissionId}/move`,
            { stage: 'DROPPED' },
          )
        ).status,
      ).toBe(200);
      const cut = await prisma.incentive.findUniqueOrThrow({
        where: { id: originalRow!.id },
        select: {
          status: true,
          amountPaise: true,
          amountBeforeDropPaise: true,
        },
      });
      expect(cut.status).toBe('PENDING');
      expect(cut.amountBeforeDropPaise).toBe(300_000);
      expect(cut.amountPaise).toBeLessThan(300_000);

      // The drop inside the period opened the case (T-2365, D-22365); a second by hand is refused.
      const opened = await prisma.replacementCase.findFirstOrThrow({
        where: { originalJoiningId: original, status: 'OPEN' },
        select: { id: true },
      });
      expect(
        (await post(manager, '/replacement-cases', { joiningId: original }))
          .status,
      ).toBe(409);
      // The replacement raises its own term row until it is linked, then that row lapses and the original is restored.
      const replacement = await joinOn(jobR.id, ann);
      expect((await post(boss, '/incentives/refresh')).status).toBe(200);
      expect(await termRow(replacement)).toHaveLength(1);
      const linked = await post(
        manager,
        `/replacement-cases/${opened.id}/link`,
        { replacementJoiningId: replacement },
      );
      expect(linked.status, JSON.stringify(linked.body)).toBe(200);
      expect((await termRow(original))[0]).toMatchObject({
        status: 'PENDING',
        heldAt: null,
        amountPaise: 300_000,
      });
      expect((await termRow(replacement)).map((r) => r.status)).toEqual([
        'LAPSED',
      ]);

      // The original's incentive stands, so a later sweep raises nothing for the replacement.
      expect((await post(boss, '/incentives/refresh')).status).toBe(200);
      expect(
        (await termRow(replacement)).filter((r) => r.status !== 'LAPSED'),
      ).toEqual([]);
    });
  });
});
