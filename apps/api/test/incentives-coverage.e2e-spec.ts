import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import {
  INCENTIVE_LOOKBACK_MONTHS,
  INCENTIVE_RULES_MAX,
  INCENTIVE_SLABS_MAX,
  MAX_INCENTIVE_BASIS_POINTS,
  MAX_INCENTIVE_RATE_PAISE,
} from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

/** Incentive rules: every value rule of a rule type, the month window, the rule limit, client checks and what an edit logs. */
describe('Incentive rules coverage (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let accounts: TestUser;
  const c: Record<string, string> = {};
  const clientIds: string[] = [];
  const thisMonth = indiaDay(new Date()).slice(0, 7);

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

  const flat = (extra: object = {}) => ({
    name: `Deepa flat ${randomUUID().slice(0, 6)}`,
    roleScope: 'RECRUITER',
    kind: 'PER_JOINING',
    amountPaise: 150_000,
    ...extra,
  });

  async function makeClient(owner: TestUser) {
    const row = await prisma.client.create({
      data: {
        agencyId,
        name: `Deepa Mills ${randomUUID().slice(0, 8)}`,
        managerId: owner.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientIds.push(row.id);
    return row.id;
  }

  const changes = (ruleId: string) =>
    prisma.incentiveRuleChange.findMany({
      where: { ruleId },
      orderBy: { createdAt: 'asc' },
      select: { action: true, changedById: true },
    });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = (
      await prisma.agency.create({
        data: { name: `Deepa Incentive Rules ${randomUUID().slice(0, 8)}` },
      })
    ).id;
    const here = { agencyId };
    boss = await createDeepa('BOSS', null, here);
    manager = await createDeepa('MANAGER', boss.id, here);
    otherManager = await createDeepa('MANAGER', boss.id, here);
    tl = await createDeepa('TL', manager.id, here);
    recruiter = await createDeepa('RECRUITER', tl.id, here);
    accounts = await createDeepa('ACCOUNTS', manager.id, here);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.otherManager = await sessionFor(otherManager);
    c.tl = await sessionFor(tl);
    c.recruiter = await sessionFor(recruiter);
    c.accounts = await sessionFor(accounts);
  });

  afterAll(async () => {
    await prisma.incentiveRuleChange.deleteMany({ where: { agencyId } });
    await prisma.incentiveRuleSlab.deleteMany({
      where: { rule: { agencyId } },
    });
    await prisma.incentiveRule.deleteMany({ where: { agencyId } });
    await prisma.clientChange.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of ['RECRUITER', 'ACCOUNTS', 'TL', 'MANAGER'] as const) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.delete({ where: { id: agencyId } });
    await app.close();
  });

  it('says what is wrong with a flat rule', async () => {
    const withShare = await send(
      'post',
      c.boss,
      '/incentive-rules',
      flat({ basisPoints: 500 }),
    ).expect(400);
    expect(withShare.body.message).toBe(
      'A flat rule has an amount per joining and nothing else.',
    );
    const withTiers = await send(
      'post',
      c.boss,
      '/incentive-rules',
      flat({ slabs: [{ fromJoinings: 1, amountPaise: 1000 }] }),
    ).expect(400);
    expect(withTiers.body.message).toBe(
      'A flat rule has an amount per joining and nothing else.',
    );
    const none = await send(
      'post',
      c.boss,
      '/incentive-rules',
      flat({ amountPaise: undefined }),
    ).expect(400);
    expect(none.body.message).toBe('Enter the amount paid per joining.');
    await send(
      'post',
      c.boss,
      '/incentive-rules',
      flat({ amountPaise: MAX_INCENTIVE_RATE_PAISE + 1 }),
    ).expect(400);
    await send(
      'post',
      c.boss,
      '/incentive-rules',
      flat({ amountPaise: 0 }),
    ).expect(400);
    await send(
      'post',
      c.boss,
      '/incentive-rules',
      flat({ kind: 'MONTHLY' }),
    ).expect(400);
    await send(
      'post',
      c.boss,
      '/incentive-rules',
      flat({ roleScope: 'BOSS' }),
    ).expect(400);
    await send('post', c.boss, '/incentive-rules', flat({ name: '' })).expect(
      400,
    );
    await send('post', c.boss, '/incentive-rules', {
      ...flat(),
      surprise: true,
    }).expect(400);
    expect(await prisma.incentiveRule.count({ where: { agencyId } })).toBe(0);
  });

  it('says what is wrong with a percent rule', async () => {
    const percent = (extra: object = {}) =>
      flat({
        kind: 'PERCENT_OF_FEE',
        amountPaise: undefined,
        basisPoints: 1000,
        ...extra,
      });
    const withAmount = await send(
      'post',
      c.boss,
      '/incentive-rules',
      percent({ amountPaise: 1000 }),
    ).expect(400);
    expect(withAmount.body.message).toBe(
      'A percent rule has a share of the fee and nothing else.',
    );
    const withTiers = await send(
      'post',
      c.boss,
      '/incentive-rules',
      percent({ slabs: [{ fromJoinings: 2, amountPaise: 500 }] }),
    ).expect(400);
    expect(withTiers.body.message).toBe(
      'A percent rule has a share of the fee and nothing else.',
    );
    const none = await send(
      'post',
      c.boss,
      '/incentive-rules',
      percent({ basisPoints: undefined }),
    ).expect(400);
    expect(none.body.message).toBe(
      'Enter the share of the fee, above 0 and at most 100.',
    );
    await send(
      'post',
      c.boss,
      '/incentive-rules',
      percent({ basisPoints: MAX_INCENTIVE_BASIS_POINTS + 1 }),
    ).expect(400);
    const ok = await send(
      'post',
      c.boss,
      '/incentive-rules',
      percent({ basisPoints: MAX_INCENTIVE_BASIS_POINTS }),
    ).expect(201);
    expect(ok.body).toMatchObject({
      kind: 'PERCENT_OF_FEE',
      basisPoints: 10_000,
      amountPaise: null,
    });
  });

  it('says what is wrong with a slab rule and keeps its tiers fewest-joinings first', async () => {
    const slab = (slabs: object[] | undefined, extra: object = {}) =>
      flat({ kind: 'SLAB', amountPaise: undefined, slabs, ...extra });
    const withAmount = await send(
      'post',
      c.boss,
      '/incentive-rules',
      slab([{ fromJoinings: 1, amountPaise: 1000 }], { amountPaise: 5000 }),
    ).expect(400);
    expect(withAmount.body.message).toBe(
      'A slab rule has tiers and no single amount or share.',
    );
    await send('post', c.boss, '/incentive-rules', slab([], {})).expect(400);
    const noTiers = await send(
      'post',
      c.boss,
      '/incentive-rules',
      slab(undefined),
    ).expect(400);
    expect(noTiers.body.message).toBe(`Add 1 to ${INCENTIVE_SLABS_MAX} tiers.`);
    await send(
      'post',
      c.boss,
      '/incentive-rules',
      slab(
        Array.from({ length: INCENTIVE_SLABS_MAX + 1 }, (_, i) => ({
          fromJoinings: i + 1,
          amountPaise: 1000,
        })),
      ),
    ).expect(400);
    const twice = await send(
      'post',
      c.boss,
      '/incentive-rules',
      slab([
        { fromJoinings: 5, amountPaise: 1000 },
        { fromJoinings: 5, amountPaise: 2000 },
      ]),
    ).expect(400);
    expect(twice.body.message).toBe(
      'Two tiers start at the same number of joinings.',
    );
    await send(
      'post',
      c.boss,
      '/incentive-rules',
      slab([{ fromJoinings: 0, amountPaise: 1000 }]),
    ).expect(400);
    await send(
      'post',
      c.boss,
      '/incentive-rules',
      slab([{ fromJoinings: 1, amountPaise: 0 }]),
    ).expect(400);
    const ok = await send(
      'post',
      c.boss,
      '/incentive-rules',
      slab([
        { fromJoinings: 10, amountPaise: 3000 },
        { fromJoinings: 3, amountPaise: 1000 },
      ]),
    ).expect(201);
    expect(
      ok.body.slabs.map((s: { fromJoinings: number }) => s.fromJoinings),
    ).toEqual([3, 10]);
  });

  it('limits how far back a rule starts, and to which client a Manager may tie a rule', async () => {
    const [year, month] = thisMonth.split('-').map(Number);
    const back = (months: number) => {
      const index = year! * 12 + (month! - 1) - months;
      return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
    };
    const tooOld = await send(
      'post',
      c.boss,
      '/incentive-rules',
      flat({ activeFrom: back(INCENTIVE_LOOKBACK_MONTHS + 1) }),
    ).expect(400);
    expect(tooOld.body.message).toBe(
      `A rule can start at most ${INCENTIVE_LOOKBACK_MONTHS} months back.`,
    );
    const edge = await send(
      'post',
      c.boss,
      '/incentive-rules',
      flat({ activeFrom: back(INCENTIVE_LOOKBACK_MONTHS) }),
    ).expect(201);
    expect(edge.body.activeFrom).toBe(`${back(INCENTIVE_LOOKBACK_MONTHS)}-01`);
    await send(
      'post',
      c.boss,
      '/incentive-rules',
      flat({ activeFrom: '2026/11' }),
    ).expect(400);
    const mine = await makeClient(manager);
    const theirs = await makeClient(otherManager);
    const tied = await send(
      'post',
      c.manager,
      '/incentive-rules',
      flat({ clientId: mine }),
    ).expect(201);
    expect(tied.body.client.id).toBe(mine);
    const refused = await send(
      'post',
      c.manager,
      '/incentive-rules',
      flat({ clientId: theirs }),
    ).expect(400);
    expect(refused.body.message).toBe('Choose one of your clients.');
    await send(
      'post',
      c.manager,
      '/incentive-rules',
      flat({ clientId: randomUUID() }),
    ).expect(400);
    await send(
      'post',
      c.manager,
      '/incentive-rules',
      flat({ clientId: 'not-an-id' }),
    ).expect(400);
  });

  it('refuses the rule over the limit with 422 and allows one after an archive', async () => {
    await prisma.incentiveRuleChange.deleteMany({ where: { agencyId } });
    await prisma.incentiveRuleSlab.deleteMany({
      where: { rule: { agencyId } },
    });
    await prisma.incentiveRule.deleteMany({ where: { agencyId } });
    await prisma.incentiveRule.createMany({
      data: Array.from({ length: INCENTIVE_RULES_MAX }, (_, i) => ({
        agencyId,
        name: `Deepa bulk ${i}`,
        roleScope: 'RECRUITER' as const,
        kind: 'PER_JOINING' as const,
        amountPaise: 1000,
        activeFrom: new Date(`${thisMonth}-01T00:00:00Z`),
        createdById: boss.id,
      })),
    });
    const over = await send('post', c.boss, '/incentive-rules', flat()).expect(
      422,
    );
    expect(over.body.message).toContain(
      `at most ${INCENTIVE_RULES_MAX} incentive rules`,
    );
    expect(await prisma.incentiveRule.count({ where: { agencyId } })).toBe(
      INCENTIVE_RULES_MAX,
    );
    const one = await prisma.incentiveRule.findFirstOrThrow({
      where: { agencyId },
      select: { id: true },
    });
    await send('post', c.boss, `/incentive-rules/${one.id}/archive`).expect(
      200,
    );
    await send('post', c.boss, '/incentive-rules', flat()).expect(201);
    const list = await get(c.boss, '/incentive-rules?pageSize=100').expect(200);
    expect(list.body.total).toBe(INCENTIVE_RULES_MAX);
    await prisma.incentiveRuleChange.deleteMany({ where: { agencyId } });
    await prisma.incentiveRuleSlab.deleteMany({
      where: { rule: { agencyId } },
    });
    await prisma.incentiveRule.deleteMany({ where: { agencyId } });
  });

  it('logs an edit only when something changed, replaces tiers and moves a rule between clients', async () => {
    const created = await send(
      'post',
      c.boss,
      '/incentive-rules',
      flat({
        kind: 'SLAB',
        amountPaise: undefined,
        slabs: [{ fromJoinings: 2, amountPaise: 1000 }],
      }),
    ).expect(201);
    const id = created.body.id as string;
    const same = await send('patch', c.boss, `/incentive-rules/${id}`, {
      slabs: [{ fromJoinings: 2, amountPaise: 1000 }],
    }).expect(200);
    expect(same.body.slabs).toHaveLength(1);
    expect((await changes(id)).map((x) => x.action)).toEqual(['CREATED']);
    const swapped = await send('patch', c.boss, `/incentive-rules/${id}`, {
      slabs: [
        { fromJoinings: 8, amountPaise: 4000 },
        { fromJoinings: 2, amountPaise: 1500 },
      ],
    }).expect(200);
    expect(swapped.body.slabs).toEqual([
      expect.objectContaining({ fromJoinings: 2, amountPaise: 1500 }),
      expect.objectContaining({ fromJoinings: 8, amountPaise: 4000 }),
    ]);
    const client = await makeClient(manager);
    const tied = await send('patch', c.boss, `/incentive-rules/${id}`, {
      clientId: client,
    }).expect(200);
    expect(tied.body.client.id).toBe(client);
    const untied = await send('patch', c.boss, `/incentive-rules/${id}`, {
      clientId: null,
    }).expect(200);
    expect(untied.body.client).toBeNull();
    await send('patch', c.boss, `/incentive-rules/${id}`, {
      clientId: randomUUID(),
    }).expect(400);
    const renamed = await send('patch', c.boss, `/incentive-rules/${id}`, {
      name: 'Deepa renamed',
      active: false,
    }).expect(200);
    expect(renamed.body).toMatchObject({
      name: 'Deepa renamed',
      active: false,
    });
    const bad = await send('patch', c.boss, `/incentive-rules/${id}`, {
      amountPaise: 5000,
    }).expect(400);
    expect(bad.body.message).toBe(
      'A slab rule has tiers and no single amount or share.',
    );
    expect((await changes(id)).map((x) => x.action)).toEqual([
      'CREATED',
      'UPDATED',
      'UPDATED',
      'UPDATED',
      'UPDATED',
    ]);
    // A Manager reads the Owner's rule but may not edit or archive it; another Manager's own rule is out of sight.
    const mine = await send(
      'post',
      c.manager,
      '/incentive-rules',
      flat(),
    ).expect(201);
    await send('patch', c.manager, `/incentive-rules/${id}`, {
      name: 'No',
    }).expect(403);
    await send('post', c.manager, `/incentive-rules/${id}/archive`).expect(403);
    await send('patch', c.otherManager, `/incentive-rules/${mine.body.id}`, {
      name: 'No',
    }).expect(404);
    for (const role of ['tl', 'recruiter', 'accounts']) {
      await get(c[role]!, '/incentive-rules').expect(403);
      await send('post', c[role]!, '/incentive-rules', flat()).expect(403);
    }
    await send('post', c.boss, `/incentive-rules/${id}/archive`).expect(200);
    await send('patch', c.boss, `/incentive-rules/${id}`, {
      name: 'Gone',
    }).expect(404);
    await send('post', c.boss, `/incentive-rules/${id}/archive`).expect(404);
    expect((await changes(id)).map((x) => x.action).at(-1)).toBe('ARCHIVED');
  });

  describe('raising and settling', () => {
    const today = indiaDay(new Date());
    const randomPhone = () =>
      `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
    let rec: TestUser;
    const candidateIds: string[] = [];
    let direct: TestUser;

    async function clientWith(fee: number | null, billingDays = 0) {
      const row = await prisma.client.create({
        data: {
          agencyId,
          name: `Deepa Raise ${randomUUID().slice(0, 8)}`,
          managerId: manager.id,
          createdById: boss.id,
          feePaise: fee,
          billingDays,
        },
        select: { id: true },
      });
      clientIds.push(row.id);
      return row.id;
    }

    async function joined(clientId: string, owner: TestUser, daysAgo: number) {
      const candidate = await prisma.candidate.create({
        data: {
          agencyId,
          name: 'Deepa Joined',
          phone: randomPhone(),
          ownerId: owner.id,
        },
        select: { id: true },
      });
      candidateIds.push(candidate.id);
      const requirement = await prisma.requirement.create({
        data: { clientId, title: 'Telecaller', createdById: manager.id },
        select: { id: true },
      });
      const submission = await prisma.submission.create({
        data: {
          candidateId: candidate.id,
          requirementId: requirement.id,
          ownerId: owner.id,
          stage: 'JOINED',
        },
        select: { id: true },
      });
      const joining = await prisma.joining.create({
        data: {
          submissionId: submission.id,
          joiningDate: toDbDate(addDays(today, -daysAgo)),
          billingDays: 0,
          createdById: manager.id,
        },
        select: { id: true },
      });
      return joining.id;
    }

    const raisedFor = async (joiningIds: string[]) =>
      prisma.incentive.findMany({
        where: { joiningId: { in: joiningIds } },
        select: {
          recipientId: true,
          status: true,
          amountPaise: true,
          joiningId: true,
        },
      });

    const refresh = async () =>
      (await send('post', c.boss, '/incentives/refresh').expect(200)).body as {
        raised: number;
        noFee: number;
      };

    beforeAll(async () => {
      // The rules the tests above made are agency-wide: clear them so only this block's rules raise.
      await prisma.incentiveRuleChange.deleteMany({ where: { agencyId } });
      await prisma.incentiveRuleSlab.deleteMany({
        where: { rule: { agencyId } },
      });
      await prisma.incentiveRule.deleteMany({ where: { agencyId } });
      rec = await createDeepa('RECRUITER', tl.id, { agencyId });
      direct = await createDeepa('RECRUITER', manager.id, { agencyId });
    });

    afterAll(async () => {
      await prisma.incentiveEvent.deleteMany({
        where: { incentive: { rule: { agencyId } } },
      });
      await prisma.incentive.deleteMany({ where: { rule: { agencyId } } });
      await prisma.incentiveRuleChange.deleteMany({ where: { agencyId } });
      await prisma.incentiveRuleSlab.deleteMany({
        where: { rule: { agencyId } },
      });
      await prisma.incentiveRule.deleteMany({ where: { agencyId } });
      const subs = { requirement: { clientId: { in: clientIds } } };
      await prisma.joining.deleteMany({ where: { submission: subs } });
      await prisma.submission.deleteMany({ where: subs });
      await prisma.candidate.deleteMany({
        where: { id: { in: candidateIds } },
      });
      await prisma.requirement.deleteMany({
        where: { clientId: { in: clientIds } },
      });
    });

    it('pays only a Recruiter who works the joining or the Team Lead above them', async () => {
      const clientId = await clientWith(5_000_000);
      const byRecruiter = await joined(clientId, rec, 3);
      const byTl = await joined(clientId, tl, 3);
      const byDirect = await joined(clientId, direct, 3);
      const leaver = await createDeepa('RECRUITER', tl.id, { agencyId });
      const byArchived = await joined(clientId, leaver, 4);
      await prisma.user.update({
        where: { id: leaver.id },
        data: { archivedAt: new Date() },
      });
      const own = [byRecruiter, byTl, byDirect, byArchived];
      const recruiterRule = await send(
        'post',
        c.boss,
        '/incentive-rules',
        flat({ clientId }),
      ).expect(201);
      const tlRule = await send(
        'post',
        c.boss,
        '/incentive-rules',
        flat({ clientId, roleScope: 'TL', amountPaise: 70_000 }),
      ).expect(201);
      await refresh();
      const rows = await raisedFor(own);
      const by = (joiningId: string) =>
        rows
          .filter((r) => r.joiningId === joiningId)
          .map((r) => r.recipientId)
          .sort();
      expect(by(byRecruiter)).toEqual([rec.id, tl.id].sort());
      expect(by(byTl)).toEqual([]);
      // No Team Lead above this Recruiter: the Recruiter rule pays them, the Team Lead rule has nobody to pay.
      expect(by(byDirect)).toEqual([direct.id]);
      // The archived Recruiter earns nothing; the Team Lead above them still earns under the Team Lead rule.
      expect(by(byArchived)).toEqual([tl.id]);
      expect(rows.every((r) => r.status === 'PENDING')).toBe(true);
      expect(
        rows
          .filter((r) => r.recipientId === tl.id)
          .every((r) => r.amountPaise === 70_000),
      ).toBe(true);
      // Running the sweep again raises nothing twice.
      await refresh();
      expect((await raisedFor(own)).length).toBe(rows.length);
      await send(
        'post',
        c.boss,
        `/incentive-rules/${recruiterRule.body.id}/archive`,
      ).expect(200);
      await send(
        'post',
        c.boss,
        `/incentive-rules/${tlRule.body.id}/archive`,
      ).expect(200);
    });

    it('a rule covers only people its maker covers, and nobody once the maker is gone', async () => {
      const clientId = await clientWith(5_000_000);
      const joiningId = await joined(clientId, rec, 3);
      const rule = (createdById: string, name: string) =>
        prisma.incentiveRule.create({
          data: {
            agencyId,
            name,
            roleScope: 'RECRUITER',
            kind: 'PER_JOINING',
            amountPaise: 20_000,
            clientId,
            activeFrom: toDbDate(`${thisMonth}-01`),
            createdById,
          },
          select: { id: true },
        });
      const gone = await createDeepa('MANAGER', boss.id, {
        agencyId,
        archivedAt: new Date(),
      });
      await rule(gone.id, 'Deepa archived maker');
      await rule(tl.id, 'Deepa TL maker');
      await rule(otherManager.id, 'Deepa other chain');
      await refresh();
      expect(await raisedFor([joiningId])).toEqual([]);
      await rule(manager.id, 'Deepa own chain');
      await refresh();
      const rows = await raisedFor([joiningId]);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        recipientId: rec.id,
        amountPaise: 20_000,
      });
      await prisma.incentiveEvent.deleteMany({
        where: { incentive: { rule: { agencyId, clientId } } },
      });
      await prisma.incentive.deleteMany({
        where: { rule: { agencyId, clientId } },
      });
      await prisma.incentiveRule.deleteMany({ where: { agencyId, clientId } });
    });

    it('counts a percent rule with no fee, skips one that rounds to nothing and waits for the billing days', async () => {
      const noFee = await clientWith(null);
      const tiny = await clientWith(1);
      const slow = await clientWith(5_000_000, 30);
      const noFeeJoining = await joined(noFee, rec, 3);
      const tinyJoining = await joined(tiny, rec, 3);
      const slowJoining = await joined(slow, rec, 3);
      const [year, month] = today.slice(0, 7).split('-').map(Number);
      const index = year! * 12 + (month! - 1) - 2;
      const twoMonthsBack = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
      const percent = (clientId: string, basisPoints: number) =>
        send('post', c.boss, '/incentive-rules', {
          activeFrom: twoMonthsBack,
          name: `Deepa percent ${randomUUID().slice(0, 6)}`,
          roleScope: 'RECRUITER',
          kind: 'PERCENT_OF_FEE',
          basisPoints,
          clientId,
        }).expect(201);
      await percent(noFee, 1000);
      await percent(tiny, 1);
      await percent(slow, 1000);
      const sweep = await refresh();
      expect(sweep.noFee).toBeGreaterThanOrEqual(1);
      expect(await raisedFor([noFeeJoining, tinyJoining, slowJoining])).toEqual(
        [],
      );
      // The joining matures after its billing days: move the joining date back and it is raised from the fee.
      await prisma.joining.update({
        where: { id: slowJoining },
        data: { joiningDate: toDbDate(addDays(today, -40)) },
      });
      await refresh();
      const rows = await raisedFor([slowJoining]);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.amountPaise).toBe(500_000);
    });

    it('raises a monthly slab for a finished month, and waits for a month that has not matured or started', async () => {
      const clientId = await clientWith(1_000_000, 0);
      const slow = await clientWith(1_000_000, 90);
      const first = today.slice(0, 7);
      const lastMonthDay = addDays(`${first}-01`, -5);
      const daysAgo = Math.round(
        (Date.parse(`${today}T00:00:00Z`) -
          Date.parse(`${lastMonthDay}T00:00:00Z`)) /
          86_400_000,
      );
      await joined(clientId, rec, daysAgo);
      await joined(clientId, rec, daysAgo + 1);
      await joined(slow, rec, daysAgo);
      const slab = (onClient: string, activeFrom?: string) =>
        send('post', c.boss, '/incentive-rules', {
          name: `Deepa slab ${randomUUID().slice(0, 6)}`,
          roleScope: 'RECRUITER',
          kind: 'SLAB',
          slabs: [
            { fromJoinings: 1, amountPaise: 10_000 },
            { fromJoinings: 2, amountPaise: 25_000 },
          ],
          clientId: onClient,
          ...(activeFrom && { activeFrom }),
        }).expect(201);
      await slab(clientId);
      // A rule that starts this month has no finished month yet.
      const current = await slab(clientId, first);
      await slab(slow);
      await prisma.incentiveRule.update({
        where: { id: current.body.id },
        data: { activeFrom: toDbDate('2020-01-01') },
      });
      await refresh();
      const slabRows = await prisma.incentive.findMany({
        where: {
          rule: { agencyId, clientId },
          kind: 'SLAB',
          recipientId: rec.id,
        },
        select: { amountPaise: true, joiningCount: true, joiningId: true },
      });
      expect(slabRows.length).toBeGreaterThanOrEqual(1);
      expect(
        slabRows.every(
          (r) =>
            r.joiningId === null &&
            r.joiningCount === 2 &&
            r.amountPaise === 50_000,
        ),
      ).toBe(true);
      expect(
        await prisma.incentive.count({
          where: { rule: { agencyId, clientId: slow }, kind: 'SLAB' },
        }),
      ).toBe(0);
    });

    it('settles an incentive: pays by hand with and without a reference, and refuses the wrong moves', async () => {
      const clientId = await clientWith(2_000_000);
      const joiningId = await joined(clientId, rec, 2);
      await send(
        'post',
        c.boss,
        '/incentive-rules',
        flat({ clientId, amountPaise: 33_000 }),
      ).expect(201);
      await refresh();
      const [row] = await prisma.incentive.findMany({
        where: { joiningId },
        select: { id: true },
      });
      const id = row!.id;
      const payBody = { paidOn: today, method: 'UPI' };
      // Accounts see an incentive only once it is approved.
      await send('post', c.accounts, `/incentives/${id}/pay`, payBody).expect(
        404,
      );
      await send('post', c.manager, `/incentives/${id}/approve`).expect(200);
      await send('post', c.manager, `/incentives/${id}/approve`).expect(409);
      await send('post', c.accounts, `/incentives/${id}/pay`, {
        ...payBody,
        paidOn: addDays(today, 1),
      }).expect(400);
      await send('post', c.manager, `/incentives/${id}/pay`, payBody).expect(
        403,
      );
      await send('post', c.accounts, `/incentives/${id}/pay`, {
        paidOn: today,
      }).expect(400);
      // The candidate leaves Joined before the payment: it can't go ahead.
      const sub = await prisma.joining.findUniqueOrThrow({
        where: { id: joiningId },
        select: { submissionId: true },
      });
      await prisma.submission.update({
        where: { id: sub.submissionId },
        data: { stage: 'SELECTED' },
      });
      await send('post', c.accounts, `/incentives/${id}/pay`, payBody).expect(
        409,
      );
      await prisma.submission.update({
        where: { id: sub.submissionId },
        data: { stage: 'JOINED' },
      });
      const paid = await send(
        'post',
        c.accounts,
        `/incentives/${id}/pay`,
        payBody,
      ).expect(200);
      expect(paid.body).toMatchObject({ status: 'PAID' });
      expect(
        (await prisma.incentive.findUniqueOrThrow({ where: { id } })).reference,
      ).toBeNull();
      await send('post', c.accounts, `/incentives/${id}/reverse`, {
        reason: 'Wrong day.',
      }).expect(200);
      await send('post', c.accounts, `/incentives/${id}/reverse`, {
        reason: 'Again.',
      }).expect(409);
      await send('post', c.accounts, `/incentives/${id}/pay`, {
        ...payBody,
        reference: 'UTR 9',
      }).expect(200);
      expect(
        (await prisma.incentive.findUniqueOrThrow({ where: { id } })).reference,
      ).toBe('UTR 9');
      await send('post', c.manager, `/incentives/${id}/cancel`, {
        reason: 'Too late.',
      }).expect(409);
      await send(
        'post',
        c.manager,
        `/incentives/${randomUUID()}/approve`,
      ).expect(404);
      await send('post', c.otherManager, `/incentives/${id}/approve`).expect(
        404,
      );
      const events = await prisma.incentiveEvent.findMany({
        where: { incentiveId: id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { kind: true },
      });
      expect(events.map((e) => e.kind)).toEqual(
        expect.arrayContaining(['RAISED', 'APPROVED', 'PAID', 'REVERSED']),
      );
    });

    it('lists by month, status, person and text with the totals of each status, and settles rejected, cancelled and slab incentives', async () => {
      const run = randomUUID().slice(0, 8);
      const clientId = await clientWith(2_000_000);
      const a = await joined(clientId, rec, 2);
      const b = await joined(clientId, rec, 3);
      const d = await joined(clientId, rec, 4);
      await send(
        'post',
        c.boss,
        '/incentive-rules',
        flat({ clientId, amountPaise: 41_000, name: `Deepa totals ${run}` }),
      ).expect(201);
      await refresh();
      const rows = await prisma.incentive.findMany({
        where: { joiningId: { in: [a, b, d] }, recipientId: rec.id },
        select: { id: true, joiningId: true, month: true },
      });
      expect(rows).toHaveLength(3);
      const [first, second, third] = rows.map((r) => r.id);
      await send('post', c.manager, `/incentives/${first}/approve`).expect(200);
      await send('post', c.manager, `/incentives/${second}/reject`, {
        reason: 'Not eligible this month.',
      }).expect(200);
      await send('post', c.manager, `/incentives/${second}/reject`, {
        reason: 'Again.',
      }).expect(409);
      await send('post', c.manager, `/incentives/${third}/cancel`, {
        reason: 'Dropped out.',
      }).expect(200);
      await send('post', c.manager, `/incentives/${third}/cancel`, {
        reason: 'Again.',
      }).expect(409);
      await send('post', c.accounts, `/incentives/${first}/pay`, {
        paidOn: today,
        method: 'CASH',
      }).expect(200);
      const month = rows[0]!.month.toISOString().slice(0, 7);
      const list = async (qs: string, as = c.boss) =>
        (
          await get(
            as,
            `/incentives?recipientId=${rec.id}&pageSize=100&${qs}`,
          ).expect(200)
        ).body as {
          items: { id: string; status: string }[];
          totals: Record<string, number>;
        };
      const all = await list(
        `month=${month}&q=${encodeURIComponent(`totals ${run}`)}`,
      );
      expect(all.items.map((i) => i.id).sort()).toEqual(
        [first, second, third].sort(),
      );
      expect(all.totals).toMatchObject({ paidCount: 1, paidPaise: 41_000 });
      expect((await list('status=REJECTED')).items.map((i) => i.id)).toEqual([
        second,
      ]);
      expect((await list('status=CANCELLED')).items.map((i) => i.id)).toEqual([
        third,
      ]);
      expect(
        (
          await list(
            `status=PAID&q=${encodeURIComponent(`totals ${run}`)}`,
            c.accounts,
          )
        ).items.map((i) => i.id),
      ).toEqual([first]);
      expect((await list('q=nobody-by-this-name')).items).toEqual([]);
      await get(c.boss, '/incentives?status=GONE').expect(400);
      await get(c.boss, '/incentives?month=2026-13').expect(400);
      await send('post', c.accounts, `/incentives/${first}/reverse`, {
        reason: 'Wrong person.',
      }).expect(200);
      await send('post', c.manager, `/incentives/${first}/cancel`, {
        reason: 'Left the company.',
      }).expect(200);
      const events = await prisma.incentiveEvent.findMany({
        where: { incentiveId: { in: [first, second, third] } },
        select: { kind: true },
      });
      expect(events.map((e) => e.kind)).toEqual(
        expect.arrayContaining([
          'RAISED',
          'APPROVED',
          'REJECTED',
          'CANCELLED',
          'PAID',
          'REVERSED',
        ]),
      );
    });
    it('falls due on the joining day for a client with no billing days set', async () => {
      const client = await prisma.client.create({
        data: {
          agencyId,
          name: `Deepa Nodays ${randomUUID().slice(0, 8)}`,
          managerId: manager.id,
          createdById: boss.id,
          feePaise: 1_500_000,
          billingDays: null,
        },
        select: { id: true },
      });
      clientIds.push(client.id);
      const joining = await joined(client.id, rec, 1);
      await send(
        'post',
        c.boss,
        '/incentive-rules',
        flat({ clientId: client.id, amountPaise: 25_000 }),
      ).expect(201);
      await refresh();
      const [row] = await prisma.incentive.findMany({
        where: { joiningId: joining, recipientId: rec.id },
        select: { dueOn: true, amountPaise: true },
      });
      expect(row).toBeDefined();
      expect(row!.amountPaise).toBe(25_000);
      expect(row!.dueOn.toISOString().slice(0, 10)).toBe(addDays(today, -1));
    });
  });
});
