import { INestApplication } from '@nestjs/common';
import { RETENTION_CLASSES } from '@fa/shared';
import request from 'supertest';
import { RetentionRunner } from './../src/retention/retention-runner.js';
import { RetentionService } from './../src/retention/retention.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

type Run = {
  dataClass: string;
  trigger: string;
  ranByName: string | null;
  deleted: number;
};
type Policy = {
  dataClass: string;
  days: number;
  updatedByName: string | null;
  lastRun: { trigger: string; deleted: number } | null;
};

/** Retention, the branches the main spec leaves: automatic runs, several agencies, a class that fails, the hourly timer. Always a private agency, so nobody else's rows are purged. */
describe('Data retention, run and timer branches (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let retention: RetentionService;
  let runner: RetentionRunner;
  let agencyId: string;
  let cookie: string;
  let personId: string;

  const get = (path: string) =>
    request(app.getHttpServer()).get(`/api/v1${path}`).set('Cookie', cookie);
  const write = (method: 'put' | 'post', path: string, body?: object) =>
    request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('X-Requested-With', 'fetch')
      .set('Cookie', cookie)
      .send(body);
  const policies = async () =>
    (await get('/retention/policies').expect(200)).body as Policy[];
  const runs = async (query = '') =>
    (await get(`/retention/runs${query}`).expect(200)).body as {
      items: Run[];
      total: number;
    };
  const readNotice = (days: number) =>
    prisma.notification.create({
      data: {
        userId: personId,
        kind: 'TASK_ASSIGNED',
        message: 'Deepa has a task.',
        readAt: ago(days),
      },
      select: { id: true },
    });
  /** The hourly job goes through every agency; here it sees only this one (twice, to add up the totals). */
  const onlyMyAgency = (times = 2) =>
    vi
      .spyOn(prisma.agency, 'findMany')
      .mockResolvedValueOnce(
        Array.from({ length: times }, () => ({ id: agencyId })) as never,
      );

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    retention = app.get(RetentionService);
    runner = app.get(RetentionRunner);
    const agency = await prisma.agency.create({
      data: { name: 'Deepa Retention Branches' },
    });
    agencyId = agency.id;
    const owner = await createDeepa('BOSS', null, { agencyId });
    personId = (await createDeepa('RECRUITER', owner.id, { agencyId })).id;
    cookie = await sessionFor(owner);
  });

  afterAll(async () => {
    await prisma.retentionRun.deleteMany({ where: { agencyId } });
    await prisma.retentionPolicyChange.deleteMany({ where: { agencyId } });
    await prisma.retentionPolicy.deleteMany({ where: { agencyId } });
    await prisma.notification.deleteMany({ where: { userId: personId } });
    await prisma.loginRecord.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({
      where: { agencyId, reportsToId: { not: null } },
    });
    await prisma.user.deleteMany({ where: { agencyId } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.delete({ where: { id: agencyId } });
    await app.close();
  });

  it('a new agency reads every class at its default, with no author and no last run', async () => {
    const all = await policies();
    expect(all.map((p) => p.dataClass)).toEqual([...RETENTION_CLASSES]);
    expect(all.every((p) => p.updatedByName === null)).toBe(true);
    expect(all.every((p) => p.lastRun === null)).toBe(true);
    expect((await runs()).total).toBe(0);
  });

  it('the Owner’s press records a run for every class, with their name, and a set keep time shows its author', async () => {
    await write('put', '/retention/policies/READ_NOTIFICATIONS', {
      days: 40,
    }).expect(200);
    const set = (await policies()).find(
      (p) => p.dataClass === 'READ_NOTIFICATIONS',
    )!;
    expect(set).toMatchObject({ days: 40, updatedByName: 'Deepa' });
    await readNotice(100);
    const purged = await write('post', '/retention/purge').expect(200);
    expect(
      (purged.body as { dataClass: string; deleted: number }[]).find(
        (p) => p.dataClass === 'READ_NOTIFICATIONS',
      )?.deleted,
    ).toBe(1);
    const page = await runs('?pageSize=100');
    expect(page.total).toBe(RETENTION_CLASSES.length);
    expect(page.items.every((r) => r.ranByName === 'Deepa')).toBe(true);
    const paged = await runs('?page=2&pageSize=2');
    expect(paged.items).toHaveLength(2);
    expect(paged.total).toBe(RETENTION_CLASSES.length);
    await get('/retention/runs?page=0').expect(400);
  });

  it('the hourly job leaves a run only for a class that deleted something, with no person, and adds agencies up', async () => {
    await readNotice(100);
    const spy = onlyMyAgency();
    let result: { dataClass: string; deleted: number }[];
    try {
      result = await retention.purge('AUTO');
    } finally {
      spy.mockRestore();
    }
    expect(result.map((r) => r.dataClass)).toEqual([...RETENTION_CLASSES]);
    expect(result.find((r) => r.dataClass === 'READ_NOTIFICATIONS')).toEqual({
      dataClass: 'READ_NOTIFICATIONS',
      deleted: 1,
    });
    const auto = (await runs('?pageSize=100')).items.filter(
      (r) => r.trigger === 'AUTO',
    );
    expect(auto).toHaveLength(1);
    expect(auto[0]).toMatchObject({
      dataClass: 'READ_NOTIFICATIONS',
      ranByName: null,
      deleted: 1,
    });
    const last = (await policies()).find(
      (p) => p.dataClass === 'READ_NOTIFICATIONS',
    )!;
    expect(last.lastRun).toMatchObject({ trigger: 'AUTO', deleted: 1 });
  });

  it('a class that fails is skipped by the hourly job and stops the Owner’s press with a 500', async () => {
    const agencies = onlyMyAgency(1);
    const tx = vi
      .spyOn(prisma, '$transaction')
      .mockRejectedValueOnce(new Error('lock timeout'))
      .mockRejectedValueOnce('not an error object');
    let result: { dataClass: string }[];
    try {
      result = await retention.purge('AUTO');
    } finally {
      tx.mockRestore();
      agencies.mockRestore();
    }
    expect(result.map((r) => r.dataClass)).toEqual(RETENTION_CLASSES.slice(2));
    const manual = vi
      .spyOn(prisma, '$transaction')
      .mockRejectedValueOnce(new Error('lock timeout'));
    try {
      await write('post', '/retention/purge').expect(500);
    } finally {
      manual.mockRestore();
    }
  });

  it('the timer starts once, runs the job at once, logs a failed run, and stops', async () => {
    const purge = vi.spyOn(retention, 'purge').mockResolvedValue([]);
    try {
      runner.start();
      runner.start();
      const tick = () =>
        (runner as unknown as { tick(): Promise<void> }).tick();
      await tick();
      expect(purge).toHaveBeenCalledWith('AUTO');
      purge.mockRejectedValueOnce(new Error('purge failed'));
      await tick();
      purge.mockRejectedValueOnce('purge failed too');
      await tick();
      runner.onModuleDestroy();
      runner.onModuleDestroy();
    } finally {
      purge.mockRestore();
    }
  });
});
