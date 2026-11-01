import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { MAX_REWARD_GIFT, type NotificationKind, type Role } from '@fa/shared';
import request from 'supertest';
import { indiaDay, monthLabel } from './../src/common/date-only.js';
import type { RewardResponse } from './../src/performance/dto/performance.response.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/**
 * Reward claims and tracking (T-815, F-070): a reward can carry a gift; the recipient claims it, then the
 * person who gave it hands it over, in that order only; each step writes a log row; the giver's bell shows the
 * claim unless they muted that kind.
 */
describe('Reward claims (e2e, T-815)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const run = randomUUID().slice(0, 8);
  const month = indiaDay(new Date()).slice(0, 7);

  const person = (
    role: Role,
    label: string,
    reportsToId: string | null = null,
  ) => createDeepa(role, reportsToId, { name: `Deepa ${run} ${label}` });

  const send = async (
    method: 'post' | 'put',
    user: TestUser,
    path: string,
    body: object = {},
  ) =>
    request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send(body);
  const get = async (user: TestUser, path: string, query = {}) =>
    request(app.getHttpServer())
      .get(`/api/v1${path}`)
      .query(query)
      .set('Cookie', await sessionFor(user));

  const grant = (user: TestUser, recipient: TestUser, extra = {}) =>
    send('post', user, '/performance/rewards', {
      recipientId: recipient.id,
      month,
      title: `Deepa-claim ${run}`,
      ...extra,
    });
  const claim = (user: TestUser, id: string) =>
    send('post', user, `/performance/rewards/${id}/claim`);
  const handOver = (user: TestUser, id: string) =>
    send('post', user, `/performance/rewards/${id}/hand-over`);
  const given = async (giver: TestUser, recipient: TestUser, extra = {}) => {
    const res = await grant(giver, recipient, extra);
    expect(res.status).toBe(201);
    return res.body as RewardResponse;
  };
  const notices = async (user: TestUser, kind: NotificationKind) => {
    const res = await get(user, '/notifications', { pageSize: 100 });
    expect(res.status).toBe(200);
    return (res.body as { items: { kind: string; message: string }[] }).items
      .filter((n) => n.kind === kind)
      .map((n) => n.message);
  };
  const log = (rewardId: string) =>
    prisma.performanceRewardStatusChange.findMany({
      where: { rewardId },
      orderBy: { createdAt: 'asc' },
      select: { fromStatus: true, toStatus: true, changedById: true },
    });

  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let tl: TestUser;
  let ann: TestUser;
  let bea: TestUser;
  let accounts: TestUser;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await person('BOSS', 'boss');
    manager = await person('MANAGER', 'manager', boss.id);
    otherManager = await person('MANAGER', 'other manager', boss.id);
    tl = await person('TL', 'tl', manager.id);
    ann = await person('RECRUITER', 'ann', tl.id);
    bea = await person('RECRUITER', 'bea', tl.id);
    accounts = await person('ACCOUNTS', 'accounts', manager.id);
  });

  afterAll(async () => {
    await prisma.performanceRewardStatusChange.deleteMany({
      where: { reward: { recipientId: { in: userIds } } },
    });
    await prisma.performanceReward.deleteMany({
      where: { recipientId: { in: userIds } },
    });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    for (const role of ['RECRUITER', 'TL', 'ACCOUNTS', 'MANAGER'] as const) {
      await prisma.user.deleteMany({ where: { id: { in: userIds }, role } });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('gives a reward with a gift, status Given, one log row, and tells the recipient', async () => {
    const reward = await given(manager, ann, { gift: '  Movie voucher  ' });
    expect(reward).toMatchObject({
      gift: 'Movie voucher',
      status: 'GIVEN',
      claimedAt: null,
      handedOverAt: null,
    });
    expect(await log(reward.id)).toEqual([
      { fromStatus: null, toStatus: 'GIVEN', changedById: manager.id },
    ]);
    // REWARD_GIVEN fires for a reward with a gift too, for the recipient only.
    expect(await notices(ann, 'REWARD_GIVEN')).toEqual([
      `Deepa ${run} manager gave you a reward for ${monthLabel(month)}: Deepa-claim ${run}`,
    ]);
    expect(await notices(manager, 'REWARD_GIVEN')).toEqual([]);
  });

  it('has no gift by default, and refuses an over-long gift', async () => {
    expect(await given(manager, bea)).toMatchObject({
      gift: null,
      status: 'GIVEN',
    });
    expect((await given(manager, bea, { gift: '   ' })).gift).toBeNull();
    const tooLong = await grant(manager, bea, {
      gift: 'x'.repeat(MAX_REWARD_GIFT + 1),
    });
    expect(tooLong.status).toBe(400);
    const maxed = await grant(manager, bea, {
      gift: 'x'.repeat(MAX_REWARD_GIFT),
    });
    expect(maxed.status).toBe(201);
  });

  it('claims, then hands over, in order only; each step is logged', async () => {
    const reward = await given(manager, ann, { gift: 'Gift card' });

    // Out of order: nothing to hand over before it is claimed.
    const early = await handOver(manager, reward.id);
    expect(early.status).toBe(409);
    expect(JSON.stringify(early.body)).toContain('has not claimed');

    const claimed = await claim(ann, reward.id);
    expect(claimed.status).toBe(200);
    const afterClaim = claimed.body as RewardResponse;
    expect(afterClaim).toMatchObject({ status: 'CLAIMED', handedOverAt: null });
    expect(afterClaim.claimedAt).not.toBeNull();

    // A second claim is a 409 and writes nothing.
    expect((await claim(ann, reward.id)).status).toBe(409);

    const done = await handOver(manager, reward.id);
    expect(done.status).toBe(200);
    const afterHandOver = done.body as RewardResponse;
    expect(afterHandOver).toMatchObject({
      status: 'HANDED_OVER',
      claimedAt: afterClaim.claimedAt,
    });
    expect(afterHandOver.handedOverAt).not.toBeNull();

    expect((await handOver(manager, reward.id)).status).toBe(409);
    expect((await claim(ann, reward.id)).status).toBe(409);

    expect(await log(reward.id)).toEqual([
      { fromStatus: null, toStatus: 'GIVEN', changedById: manager.id },
      { fromStatus: 'GIVEN', toStatus: 'CLAIMED', changedById: ann.id },
      {
        fromStatus: 'CLAIMED',
        toStatus: 'HANDED_OVER',
        changedById: manager.id,
      },
    ]);

    // The status and dates show in the list the giver and the recipient read.
    for (const user of [manager, ann, boss, tl]) {
      const res = await get(user, '/performance/rewards', {
        month,
        pageSize: 100,
      });
      const row = (res.body as { items: RewardResponse[] }).items.find(
        (r) => r.id === reward.id,
      );
      expect(row).toMatchObject({
        gift: 'Gift card',
        status: 'HANDED_OVER',
        claimedAt: afterClaim.claimedAt,
        handedOverAt: afterHandOver.handedOverAt,
      });
    }
  });

  it('lets only the recipient claim (403) and only the giver hand over (403)', async () => {
    const reward = await given(manager, ann, { gift: 'Mug' });
    for (const user of [bea, manager, boss, tl, accounts]) {
      expect((await claim(user, reward.id)).status).toBe(403);
    }
    expect((await claim(ann, reward.id)).status).toBe(200);
    for (const user of [boss, otherManager, ann, tl, accounts]) {
      expect((await handOver(user, reward.id)).status).toBe(403);
    }
    // Refused steps changed nothing.
    expect((await log(reward.id)).map((r) => r.toStatus)).toEqual([
      'GIVEN',
      'CLAIMED',
    ]);
    expect((await handOver(manager, reward.id)).status).toBe(200);
  });

  it('lets the Owner hand over a reward the Owner gave', async () => {
    const reward = await given(boss, bea, { gift: 'Trophy' });
    expect((await claim(bea, reward.id)).status).toBe(200);
    expect((await handOver(boss, reward.id)).status).toBe(200);
  });

  it('refuses a reward with no gift, a withdrawn one, an unknown one and a bad id', async () => {
    const plain = await given(manager, ann);
    const noGift = await claim(ann, plain.id);
    expect(noGift.status).toBe(409);
    expect(JSON.stringify(noGift.body)).toContain('no gift');
    expect(await log(plain.id)).toHaveLength(1);

    const gone = await given(manager, ann, { gift: 'Pen' });
    expect(
      (await send('post', manager, `/performance/rewards/${gone.id}/withdraw`))
        .status,
    ).toBe(200);
    expect((await claim(ann, gone.id)).status).toBe(404);
    expect((await handOver(manager, gone.id)).status).toBe(404);

    expect((await claim(ann, randomUUID())).status).toBe(404);
    expect((await handOver(manager, randomUUID())).status).toBe(404);
    expect((await claim(ann, 'not-a-uuid')).status).toBe(400);
    expect((await handOver(manager, 'not-a-uuid')).status).toBe(400);
  });

  it('settles two claims at once with one success, one log row and one notice', async () => {
    const reward = await given(manager, ann, { gift: 'Race gift' });
    const before = (await notices(manager, 'REWARD_CLAIMED')).length;
    const results = await Promise.all([
      claim(ann, reward.id),
      claim(ann, reward.id),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await log(reward.id)).map((r) => r.toStatus)).toEqual([
      'GIVEN',
      'CLAIMED',
    ]);
    expect((await notices(manager, 'REWARD_CLAIMED')).length).toBe(before + 1);
  });

  it('tells the giver on a claim, never the recipient, and a muted kind sends none', async () => {
    const claimed = async (recipient: TestUser, giver: TestUser) => {
      const reward = await given(giver, recipient, { gift: 'Bell gift' });
      expect((await claim(recipient, reward.id)).status).toBe(200);
      return reward;
    };
    const before = (await notices(manager, 'REWARD_CLAIMED')).length;
    const reward = await claimed(ann, manager);
    const after = await notices(manager, 'REWARD_CLAIMED');
    expect(after).toHaveLength(before + 1);
    expect(after).toContain(
      `Deepa ${run} ann claimed their reward for ${monthLabel(month)}: Deepa-claim ${run}`,
    );
    expect(await notices(ann, 'REWARD_CLAIMED')).toEqual([]);
    const row = await prisma.notification.findFirstOrThrow({
      where: { userId: manager.id, kind: 'REWARD_CLAIMED' },
      select: { month: true },
    });
    expect(row.month).toBe(month);
    // Handing over notifies nobody.
    expect((await handOver(manager, reward.id)).status).toBe(200);
    expect(await notices(ann, 'REWARD_CLAIMED')).toEqual([]);
    expect(await notices(manager, 'REWARD_CLAIMED')).toHaveLength(before + 1);

    // The Owner mutes the kind: the claim still works and writes no row for them.
    const bossBefore = (await notices(boss, 'REWARD_CLAIMED')).length;
    expect(
      (
        await send('put', boss, '/notifications/preferences', {
          muted: ['REWARD_CLAIMED'],
        })
      ).status,
    ).toBe(200);
    const muted = await claimed(bea, boss);
    expect((await handOver(boss, muted.id)).status).toBe(200);
    expect(await notices(boss, 'REWARD_CLAIMED')).toHaveLength(bossBefore);
    // A giver who did not mute still hears it.
    await claimed(bea, manager);
    expect(await notices(manager, 'REWARD_CLAIMED')).toHaveLength(before + 2);
  });

  it('keeps reading scoped: only the recipient and their chain see the reward and its gift', async () => {
    const reward = await given(manager, ann, { gift: 'Scoped gift' });
    const ids = async (user: TestUser) =>
      (
        (await get(user, '/performance/rewards', { month, pageSize: 100 }))
          .body as { items: RewardResponse[] }
      ).items.map((r) => r.id);
    for (const user of [ann, tl, manager, boss]) {
      expect(await ids(user)).toContain(reward.id);
    }
    for (const user of [bea, otherManager]) {
      expect(await ids(user)).not.toContain(reward.id);
    }
    expect((await get(accounts, '/performance/rewards')).status).toBe(403);
  });
});
