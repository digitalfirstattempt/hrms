import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { RateEscalationNoticesService } from './../src/clients/rate-escalation-notices.service.js';
import { addDays, indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

// T-1121 (F-175, D-641, follow-up of D-363): the due-to-propose notice of a rate escalation schedule.
describe('Rate escalation due notices (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let job: RateEscalationNoticesService;
  const today = indiaDay(new Date());

  const post = (cookie: string, url: string, body: object = {}) =>
    request(app.getHttpServer())
      .post(url)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const other = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Mills ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: manager.id,
        commercialModel: 'FLAT',
        feePaise: 1_000_000,
      },
      select: { id: true, name: true },
    });
    return { boss, manager, other, tl, accounts, client };
  }
  const schedule = async (
    u: TestUser,
    clientId: string,
    nextOn: string,
    extra: object = {},
  ) => {
    const res = await post(
      await sessionFor(u),
      `/api/v1/clients/${clientId}/rate-escalations`,
      {
        kind: 'PERCENT',
        basisPoints: 500,
        nextOn,
        reason: 'Annual rate review.',
        ...extra,
      },
    );
    expect(res.status).toBe(201);
    return res.body.id as string;
  };
  // Every Owner of the client's agency is told of every ready schedule, so a case reads the notices about its own client.
  const noticesFor = (userId: string, clientName: string) =>
    prisma.notification.findMany({
      where: {
        userId,
        kind: 'RATE_ESCALATION_DUE',
        message: { contains: clientName },
      },
      select: { message: true, documentKey: true },
    });
  const run = (now = new Date()) => job.raiseDue(now);
  const agencyIds: string[] = [];

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    job = app.get(RateEscalationNoticesService);
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    await prisma.clientAgreement.deleteMany({ where: { client: owned } });
    await prisma.clientRateEscalationChange.deleteMany({
      where: { escalation: { client: owned } },
    });
    await prisma.clientRateEscalation.deleteMany({ where: { client: owned } });
    await prisma.clientFeeRevision.deleteMany({ where: { client: owned } });
    await prisma.clientCommercialSnapshot.deleteMany({
      where: { client: owned },
    });
    await prisma.client.deleteMany({ where: owned });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
  });

  it('tells the client Manager and every Owner once when the propose day is reached, and nobody else', async () => {
    const o = await org();
    const id = await schedule(o.boss, o.client.id, addDays(today, 5)); // lead 14 days by default: ready now
    await run();
    const expectedKey = `${id}:${addDays(today, 5)}`;
    for (const person of [o.boss, o.manager]) {
      const rows = await noticesFor(person.id, o.client.name);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.documentKey).toBe(expectedKey);
      expect(rows[0]!.message).toContain(o.client.name);
      expect(rows[0]!.message).not.toMatch(/\d+(\.\d+)?\s?%|₹|INR|basis/i);
    }
    for (const person of [o.other, o.tl, o.accounts]) {
      expect(await noticesFor(person.id, o.client.name)).toHaveLength(0);
    }
    // Any number of later runs write nothing more, and no revision or schedule change was made.
    await run();
    await run(new Date(Date.now() + 60 * 60_000));
    expect(await noticesFor(o.manager.id, o.client.name)).toHaveLength(1);
    expect(await noticesFor(o.boss.id, o.client.name)).toHaveLength(1);
    expect(
      await prisma.clientFeeRevision.count({
        where: { clientId: o.client.id, status: 'PENDING' },
      }),
    ).toBe(0);
    const row = await prisma.clientRateEscalation.findUniqueOrThrow({
      where: { id },
      select: { status: true, nextOn: true },
    });
    expect(row.status).toBe('ACTIVE');
    expect(row.nextOn.toISOString().slice(0, 10)).toBe(addDays(today, 5));
    expect(
      await prisma.clientRateEscalationChange.count({
        where: { escalationId: id },
      }),
    ).toBe(1); // only the CREATED row
  });

  it('waits for the propose day, and uses the clock it is given', async () => {
    const o = await org();
    await schedule(o.boss, o.client.id, addDays(today, 40)); // proposeFrom = today + 26
    await run();
    expect(await noticesFor(o.manager.id, o.client.name)).toHaveLength(0);
    const later = new Date(`${addDays(today, 27)}T06:00:00Z`);
    await run(later);
    expect(await noticesFor(o.manager.id, o.client.name)).toHaveLength(1);
  });

  it('does not tell about an ended or archived client, or one with a revision waiting, until it clears', async () => {
    const ended = await org();
    const endedId = await schedule(
      ended.boss,
      ended.client.id,
      addDays(today, 3),
    );
    await post(
      await sessionFor(ended.manager),
      `/api/v1/clients/${ended.client.id}/rate-escalations/${endedId}/end`,
    );
    const archived = await org();
    await schedule(archived.boss, archived.client.id, addDays(today, 3));
    await prisma.client.update({
      where: { id: archived.client.id },
      data: { archivedAt: new Date() },
    });
    const waiting = await org();
    await schedule(waiting.boss, waiting.client.id, addDays(today, 3));
    const revision = await post(
      await sessionFor(waiting.manager),
      `/api/v1/clients/${waiting.client.id}/fee-revisions`,
      {
        effectiveFrom: addDays(today, 30),
        model: 'FLAT',
        feePaise: 1_200_000,
        reason: 'Asked by the client.',
      },
    );
    expect(revision.status).toBe(201);

    await run();
    expect(await noticesFor(ended.manager.id, ended.client.name)).toHaveLength(
      0,
    );
    expect(
      await noticesFor(archived.manager.id, archived.client.name),
    ).toHaveLength(0);
    expect(
      await noticesFor(waiting.manager.id, waiting.client.name),
    ).toHaveLength(0);

    await post(
      await sessionFor(waiting.manager),
      `/api/v1/clients/${waiting.client.id}/fee-revisions/${revision.body.id}/cancel`,
    );
    await run();
    expect(
      await noticesFor(waiting.manager.id, waiting.client.name),
    ).toHaveLength(1);
  });

  it('tells again for the next day of a repeating schedule, not for the same one', async () => {
    const o = await org();
    const id = await schedule(o.boss, o.client.id, addDays(today, 2), {
      repeatMonths: 12,
    });
    await run();
    expect(await noticesFor(o.manager.id, o.client.name)).toHaveLength(1);
    const proposed = await post(
      await sessionFor(o.manager),
      `/api/v1/clients/${o.client.id}/rate-escalations/${id}/propose`,
    );
    expect(proposed.status).toBe(200);
    // The revision waits for a decision, so the next occurrence is not ready; skip is not needed: nothing is told.
    await run();
    expect(await noticesFor(o.manager.id, o.client.name)).toHaveLength(1);
    const nextOn = proposed.body.nextOn as string;
    await prisma.clientFeeRevision.updateMany({
      where: { clientId: o.client.id, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    await run(new Date(`${addDays(nextOn, -14)}T06:00:00Z`));
    const rows = await noticesFor(o.manager.id, o.client.name);
    expect(rows.map((r) => r.documentKey).sort()).toEqual(
      [`${id}:${addDays(today, 2)}`, `${id}:${nextOn}`].sort(),
    );
  });

  it('does not write a notice to a person who muted the kind, and never to an archived Manager', async () => {
    const o = await org();
    await prisma.user.update({
      where: { id: o.manager.id },
      data: { mutedNotificationKinds: ['RATE_ESCALATION_DUE'] },
    });
    const gone = await org();
    await schedule(o.boss, o.client.id, addDays(today, 3));
    await schedule(gone.boss, gone.client.id, addDays(today, 3));
    await prisma.user.update({
      where: { id: gone.manager.id },
      data: { archivedAt: new Date() },
    });
    await run();
    expect(await noticesFor(o.manager.id, o.client.name)).toHaveLength(0);
    expect(await noticesFor(o.boss.id, o.client.name)).toHaveLength(1);
    expect(await noticesFor(gone.manager.id, gone.client.name)).toHaveLength(0);
    expect(await noticesFor(gone.boss.id, gone.client.name)).toHaveLength(1);
  });

  it('never tells the Owner of another agency (D-600)', async () => {
    const o = await org();
    const agency = await prisma.agency.create({
      data: { name: 'Deepa Other Agency' },
    });
    agencyIds.push(agency.id);
    const foreign = await createDeepa('BOSS', null, { agencyId: agency.id });
    await schedule(o.boss, o.client.id, addDays(today, 3));
    await run();
    expect(await noticesFor(o.boss.id, o.client.name)).toHaveLength(1);
    expect(await noticesFor(foreign.id, o.client.name)).toHaveLength(0);
  });

  // T-1490 (D-891): the renewal notice of agreements.
  describe('agreement renewal notices', () => {
    const agreementNotices = (userId: string, clientName: string) =>
      prisma.notification.findMany({
        where: {
          userId,
          kind: 'AGREEMENT_RENEWAL_DUE',
          message: { contains: clientName },
        },
        select: { message: true, documentKey: true },
      });
    const agreement = (clientId: string, expiresOn: string, extra = {}) =>
      prisma.clientAgreement.create({
        data: {
          clientId,
          kind: 'MSA',
          title: 'Deepa master agreement',
          status: 'ACTIVE',
          effectiveOn: new Date('2026-01-01'),
          expiresOn: new Date(expiresOn),
          ...extra,
        },
        select: { id: true },
      });

    it('tells the Manager and Owners once when the window is reached, waits before it, and tells again when the day moves', async () => {
      const o = await org();
      const far = await agreement(o.client.id, addDays(today, 30));
      await run();
      expect(await job.raiseAgreementsDue()).toBeGreaterThanOrEqual(0);
      expect(await agreementNotices(o.manager.id, o.client.name)).toHaveLength(
        0,
      );
      const soon = addDays(today, 5);
      await prisma.clientAgreement.update({
        where: { id: far.id },
        data: { expiresOn: new Date(soon) },
      });
      await job.raiseAgreementsDue();
      await job.raiseAgreementsDue(new Date(Date.now() + 60 * 60_000));
      for (const person of [o.boss, o.manager]) {
        const rows = await agreementNotices(person.id, o.client.name);
        expect(rows).toHaveLength(1);
        expect(rows[0]!.documentKey).toBe(`agreement:${far.id}:${soon}`);
        expect(rows[0]!.message).toContain('Deepa master agreement');
      }
      for (const person of [o.other, o.tl, o.accounts]) {
        expect(await agreementNotices(person.id, o.client.name)).toHaveLength(
          0,
        );
      }
      // A renewal moves the day (and clears nothing here): the new day is told once more.
      const moved = addDays(today, 3);
      await prisma.clientAgreement.update({
        where: { id: far.id },
        data: { expiresOn: new Date(moved) },
      });
      await job.raiseAgreementsDue();
      await job.raiseAgreementsDue();
      const keys = (await agreementNotices(o.manager.id, o.client.name))
        .map((r) => r.documentKey)
        .sort();
      expect(keys).toEqual(
        [`agreement:${far.id}:${soon}`, `agreement:${far.id}:${moved}`].sort(),
      );
    });

    it('skips terminated, decided, archived and archived-client agreements, and an archived Manager', async () => {
      const o = await org();
      const day = addDays(today, 2);
      await agreement(o.client.id, day, { status: 'TERMINATED' });
      await agreement(o.client.id, day, { renewalStatus: 'NOT_RENEWING' });
      await agreement(o.client.id, day, { archivedAt: new Date() });
      const gone = await org();
      await agreement(gone.client.id, day);
      await prisma.user.update({
        where: { id: gone.manager.id },
        data: { archivedAt: new Date() },
      });
      await job.raiseAgreementsDue();
      expect(await agreementNotices(o.manager.id, o.client.name)).toHaveLength(
        0,
      );
      expect(await agreementNotices(o.boss.id, o.client.name)).toHaveLength(0);
      expect(
        await agreementNotices(gone.manager.id, gone.client.name),
      ).toHaveLength(0);
      expect(
        await agreementNotices(gone.boss.id, gone.client.name),
      ).toHaveLength(1);
    });

    it('never tells the Owner of another agency', async () => {
      const o = await org();
      const agency = await prisma.agency.create({
        data: { name: 'Deepa Third Agency' },
      });
      agencyIds.push(agency.id);
      const foreign = await createDeepa('BOSS', null, { agencyId: agency.id });
      await agreement(o.client.id, addDays(today, 2));
      await job.raiseAgreementsDue();
      expect(await agreementNotices(o.boss.id, o.client.name)).toHaveLength(1);
      expect(await agreementNotices(foreign.id, o.client.name)).toHaveLength(0);
    });
  });
});
