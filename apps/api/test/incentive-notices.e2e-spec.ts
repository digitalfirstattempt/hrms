import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { IncentiveNoticesService } from './../src/notifications/incentive-notices.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteOwnAgency,
  useOwnAgency,
  userIds,
} from './helpers.js';

const TODAY = indiaDay(new Date());

// T-2313 (FLOW-050, D-22313): incentive due and overdue notices, raised from the bell check.
describe('Incentive due and overdue notices (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let notices: IncentiveNoticesService;
  let boss: TestUser;
  let accounts: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let otherRecruiter: TestUser;
  let outsiderBoss: TestUser;
  let outsiderAgencyId: string;
  let ruleId: string;
  let monthCounter = 0;

  /** Every check uses a later `now` than the last, so the one-minute throttle never skips it. */
  let clock = Date.now();
  const tick = () => new Date((clock += 120_000));

  /** A SLAB incentive (no joining needed) for `recipient`, one month apart per row. */
  async function incentive(
    recipient: TestUser,
    over: { dueOn: string; status?: 'PENDING' | 'APPROVED'; held?: boolean },
  ) {
    monthCounter += 1;
    const month = `${2000 + monthCounter}-01-01`;
    const approved = over.status === 'APPROVED';
    const row = await prisma.incentive.create({
      data: {
        ruleId,
        recipientId: recipient.id,
        month: toDbDate(month),
        ruleName: 'Deepa slab',
        kind: 'SLAB',
        ratePaise: 250_000,
        joiningCount: 1,
        amountPaise: 250_000,
        dueOn: toDbDate(over.dueOn),
        status: over.status ?? 'APPROVED',
        ...(approved || over.status === undefined
          ? { approvedById: boss.id, approvedAt: new Date() }
          : {}),
        ...(over.held ? { heldAt: new Date(), holdReason: 'Dropped.' } : {}),
      },
      select: { id: true },
    });
    return row.id;
  }

  const told = (id: string) =>
    prisma.notification.findMany({
      where: {
        documentKey: { in: [`incentive-due:${id}`, `incentive-overdue:${id}`] },
      },
      select: { userId: true, kind: true },
    });

  async function checkAll(people: TestUser[]) {
    for (const person of people) {
      await notices.raiseFor(person, tick());
      // A second check later never writes a second notice.
      await notices.raiseFor(person, tick());
    }
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
    notices = app.get(IncentiveNoticesService);
    boss = await createDeepa('BOSS');
    accounts = await createDeepa('ACCOUNTS', boss.id);
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    const otherTl = await createDeepa('TL', otherManager.id);
    otherRecruiter = await createDeepa('RECRUITER', otherTl.id);
    const other = await prisma.agency.create({
      data: { name: 'Deepa Other Agency' },
    });
    outsiderAgencyId = other.id;
    outsiderBoss = await createDeepa('BOSS', null, {
      agencyId: outsiderAgencyId,
    });
    ruleId = (
      await prisma.incentiveRule.create({
        data: {
          agencyId,
          name: 'Deepa slab',
          roleScope: 'RECRUITER',
          kind: 'SLAB',
          activeFrom: toDbDate('2000-01-01'),
          createdById: boss.id,
        },
        select: { id: true },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.incentive.deleteMany({ where: { ruleId } });
    await prisma.incentiveRule.deleteMany({ where: { id: ruleId } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.delete({ where: { id: outsiderAgencyId } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  it('tells the Owner, Accounts and the recruiters Manager once, never the recruiter, another Manager or another agency', async () => {
    const id = await incentive(recruiter, { dueOn: addDays(TODAY, 2) });
    await checkAll([
      boss,
      accounts,
      manager,
      otherManager,
      tl,
      recruiter,
      outsiderBoss,
    ]);
    const rows = await told(id);
    expect(rows.map((n) => n.userId).sort()).toEqual(
      [boss.id, accounts.id, manager.id].sort(),
    );
    expect(rows.every((n) => n.kind === 'INCENTIVE_DUE')).toBe(true);
  });

  it('gives the overdue notice once the due day has passed, once per person', async () => {
    const id = await incentive(otherRecruiter, { dueOn: addDays(TODAY, -2) });
    await checkAll([boss, accounts, manager, otherManager]);
    const rows = await told(id);
    expect(rows.map((n) => n.userId).sort()).toEqual(
      [boss.id, accounts.id, otherManager.id].sort(),
    );
    expect(rows.every((n) => n.kind === 'INCENTIVE_OVERDUE')).toBe(true);
  });

  it('gives nothing for a held incentive or one due later than the lead time', async () => {
    const held = await incentive(recruiter, {
      dueOn: addDays(TODAY, -1),
      held: true,
    });
    const later = await incentive(recruiter, { dueOn: addDays(TODAY, 10) });
    await checkAll([boss, accounts, manager]);
    expect(await told(held)).toEqual([]);
    expect(await told(later)).toEqual([]);
  });

  it('tells Accounts only once the incentive is approved', async () => {
    const id = await incentive(recruiter, {
      dueOn: addDays(TODAY, 1),
      status: 'PENDING',
    });
    await checkAll([boss, accounts, manager]);
    expect((await told(id)).map((n) => n.userId).sort()).toEqual(
      [boss.id, manager.id].sort(),
    );
  });

  it('never tells the person whose own incentive it is, even a Manager', async () => {
    const id = await incentive(manager, { dueOn: addDays(TODAY, 1) });
    await checkAll([boss, accounts, manager, otherManager]);
    expect((await told(id)).map((n) => n.userId).sort()).toEqual(
      [boss.id, accounts.id].sort(),
    );
  });
});
