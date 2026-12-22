import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { vi } from 'vitest';
import { addDays, indiaDay } from './../src/common/date-only.js';
import { FeeRevisionsService } from './../src/clients/fee-revisions.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

describe('Fee revisions (e2e)', () => {
  let app: INestApplication;
  // A private agency (T-1931, as T-963): a revision's notices go to every Owner of the agency, so in the shared one an
  // Owner another spec deletes mid-request broke the notice insert (a foreign-key 409).
  let agencyId: string;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const today = indiaDay(new Date());
  const later = addDays(today, 60);
  const laterStill = addDays(today, 120);

  function build(
    cookie: string,
    method: 'get' | 'post' | 'put' | 'patch',
    path: string,
    body?: object,
  ): request.Test {
    const test = http()[method](`/api/v1${path}`).set('Cookie', cookie);
    return method === 'get'
      ? test
      : test.set('X-Requested-With', 'fetch').send(body ?? {});
  }

  /** Signs in first (a supertest request is a thenable); `await` it for the response or call `expect(status)`. */
  const send = (
    user: TestUser,
    method: 'get' | 'post' | 'put' | 'patch',
    path: string,
    body?: object,
  ) => ({
    expect: async (status: number) =>
      build(await sessionFor(user), method, path, body).expect(status),
    then: (
      resolve: (res: request.Response) => unknown,
      reject: (error: unknown) => unknown,
    ) =>
      sessionFor(user)
        .then((cookie) => build(cookie, method, path, body))
        .then(resolve, reject),
  });

  async function org() {
    const boss = await createDeepa('BOSS', null, { agencyId });
    const manager = await createDeepa('MANAGER', boss.id, { agencyId });
    const otherManager = await createDeepa('MANAGER', boss.id, { agencyId });
    const tl = await createDeepa('TL', manager.id, { agencyId });
    const accounts = await createDeepa('ACCOUNTS', manager.id, { agencyId });
    const recruiter = await createDeepa('RECRUITER', tl.id, { agencyId });
    return { boss, manager, otherManager, tl, accounts, recruiter };
  }

  async function seedClient(manager: TestUser) {
    return prisma.client.create({
      data: {
        agencyId,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        // Both services, so retainer and placement terms are both allowed (T-2344a).
        serviceType: 'BOTH',
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true, name: true },
    });
  }

  const retainer = (feePaise: number) => ({ model: 'RETAINER', feePaise });

  async function ask(
    user: TestUser,
    clientId: string,
    from: string,
    terms: object,
  ) {
    return send(user, 'post', `/clients/${clientId}/fee-revisions`, {
      ...terms,
      effectiveFrom: from,
      reason: 'Annual rate review.',
    });
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = (
      await prisma.agency.create({
        data: { name: `Deepa Fee Revisions ${randomUUID().slice(0, 8)}` },
      })
    ).id;
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    await prisma.clientRateEscalationChange.deleteMany({
      where: { escalation: { client: owned } },
    });
    await prisma.clientRateEscalation.deleteMany({ where: { client: owned } });
    await prisma.clientCommercialSnapshot.deleteMany({
      where: { client: owned },
    });
    await prisma.clientChange.deleteMany({ where: { client: owned } });
    await prisma.client.deleteMany({ where: owned });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.deleteMany({ where: { id: agencyId } });
    await app.close();
  });

  it('a Manager asks, the Owner approves, and the rate is in force from its day while the old rate keeps the days before', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);
    const base = `/clients/${client.id}/fee-revisions`;
    await send(
      boss,
      'put',
      `/clients/${client.id}/commercial-terms`,
      retainer(5000000),
    ).expect(200);

    const asked = await ask(manager, client.id, later, retainer(6000000)).then(
      (r) => {
        expect(r.status).toBe(201);
        return r.body;
      },
    );
    expect(asked).toMatchObject({
      status: 'PENDING',
      effectiveFrom: later,
      effectiveTo: null,
      feePaise: 6000000,
      requestedBy: { id: manager.id },
      decidedBy: null,
    });

    // A pending revision changes nothing.
    const pending = await send(
      manager,
      'get',
      `${base}/in-force?on=${later}`,
    ).expect(200);
    expect(pending.body.terms.feePaise).toBe(5000000);

    // Nobody but the Owner decides their own request; the Manager did not ask for the next one.
    await send(manager, 'post', `${base}/${asked.id}/approve`).expect(403);
    const approved = await send(boss, 'post', `${base}/${asked.id}/approve`, {
      note: 'Agreed on the call.',
    }).expect(200);
    expect(approved.body).toMatchObject({
      status: 'APPROVED',
      decisionNote: 'Agreed on the call.',
      decidedBy: { id: boss.id },
      effectiveTo: null,
    });

    const before = await send(
      manager,
      'get',
      `${base}/in-force?on=${addDays(later, -1)}`,
    ).expect(200);
    const from = await send(
      manager,
      'get',
      `${base}/in-force?on=${later}`,
    ).expect(200);
    expect(before.body.terms.feePaise).toBe(5000000);
    expect(before.body.effectiveTo).toBe(addDays(later, -1));
    expect(from.body).toMatchObject({
      effectiveFrom: later,
      effectiveTo: null,
      revisionId: asked.id,
    });
    expect(from.body.terms.feePaise).toBe(6000000);

    // Today the live terms are still the old ones; the history shows both with their end dates.
    const live = await send(
      manager,
      'get',
      `/clients/${client.id}/commercial-terms`,
    ).expect(200);
    expect(live.body.feePaise).toBe(5000000);
    const list = await send(manager, 'get', base).expect(200);
    expect(list.body.total).toBe(3);
    expect(
      list.body.items.map(
        (i: { effectiveFrom: string; effectiveTo: string | null }) => [
          i.effectiveFrom,
          i.effectiveTo,
        ],
      )[0],
    ).toEqual([later, null]);
    const old = list.body.items.find(
      (i: { feePaise: number; status: string; effectiveTo: string | null }) =>
        i.feePaise === 5000000 && i.effectiveTo === addDays(later, -1),
    );
    expect(old).toBeDefined();
  });

  it('prices a staffing month on the terms in force then, and the live row follows once the day arrives', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);
    const base = `/clients/${client.id}/fee-revisions`;
    const terms = `/clients/${client.id}/commercial-terms`;
    await send(boss, 'put', terms, retainer(5000000)).expect(200);
    const asked = await ask(boss, client.id, later, retainer(6000000)).then(
      (r) => r.body,
    );
    // The Owner may decide their own request.
    await send(boss, 'post', `${base}/${asked.id}/approve`).expect(200);

    const month = (d: string) => d.slice(0, 7);
    const old = await send(
      boss,
      'get',
      `${terms}/staffing-quote?month=${month(addDays(later, -62))}`,
    ).expect(200);
    expect(old.body.feePaise).toBe(5000000);
    expect(old.body.revisionId).not.toBe(asked.id);
    const next = await send(
      boss,
      'get',
      `${terms}/staffing-quote?month=${month(laterStill)}`,
    ).expect(200);
    expect(next.body).toMatchObject({
      feePaise: 6000000,
      revisionId: asked.id,
    });

    // Move the day to today (the clock cannot be moved): the next read puts the terms on the row once.
    await prisma.clientFeeRevision.update({
      where: { id: asked.id },
      data: { effectiveFrom: new Date(`${today}T00:00:00.000Z`) },
    });
    const first = await send(boss, 'get', terms).expect(200);
    const second = await send(boss, 'get', terms).expect(200);
    expect(first.body.feePaise).toBe(6000000);
    expect(second.body.version).toBe(first.body.version);
  });

  it('refuses a past day, terms that do not add up, no change and a second waiting revision', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);
    await send(
      boss,
      'put',
      `/clients/${client.id}/commercial-terms`,
      retainer(5000000),
    ).expect(200);

    await ask(manager, client.id, addDays(today, -1), retainer(6000000)).then(
      (r) => expect(r.status).toBe(400),
    );
    await ask(manager, client.id, later, { model: 'RETAINER' }).then((r) =>
      expect(r.status).toBe(400),
    );
    await ask(manager, client.id, later, retainer(5000000)).then((r) => {
      expect(r.status).toBe(400);
      expect(r.body.message).toMatch(/already in force/);
    });
    await send(manager, 'post', `/clients/${client.id}/fee-revisions`, {
      ...retainer(6000000),
      effectiveFrom: later,
    }).expect(400);
    await send(manager, 'post', `/clients/${client.id}/fee-revisions`, {
      ...retainer(6000000),
      effectiveFrom: '2026-02-31',
      reason: 'x',
    }).expect(400);

    await ask(manager, client.id, later, retainer(6000000)).then((r) =>
      expect(r.status).toBe(201),
    );
    await ask(manager, client.id, laterStill, retainer(7000000)).then((r) =>
      expect(r.status).toBe(409),
    );
  });

  it('rejects with a reason, cancels only by the requester, and a decided revision cannot be decided again', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);
    const base = `/clients/${client.id}/fee-revisions`;
    const one = await ask(manager, client.id, later, retainer(6000000)).then(
      (r) => r.body,
    );
    await send(boss, 'post', `${base}/${one.id}/reject`, {}).expect(400);
    await send(boss, 'post', `${base}/${one.id}/cancel`).expect(403);
    const cancelled = await send(
      manager,
      'post',
      `${base}/${one.id}/cancel`,
    ).expect(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    await send(boss, 'post', `${base}/${one.id}/approve`).expect(409);

    const two = await ask(manager, client.id, later, retainer(7000000)).then(
      (r) => r.body,
    );
    const rejected = await send(boss, 'post', `${base}/${two.id}/reject`, {
      note: 'Too steep.',
    }).expect(200);
    expect(rejected.body).toMatchObject({
      status: 'REJECTED',
      decisionNote: 'Too steep.',
      effectiveTo: null,
    });
    await send(boss, 'post', `${base}/${two.id}/reject`, {
      note: 'Again',
    }).expect(409);

    const changes = await prisma.clientFeeRevisionChange.findMany({
      where: { revisionId: { in: [one.id, two.id] } },
      select: { fromStatus: true, toStatus: true },
      orderBy: { createdAt: 'asc' },
    });
    expect(changes).toHaveLength(4);
    expect(changes.map((c) => c.toStatus).sort()).toEqual([
      'CANCELLED',
      'PENDING',
      'PENDING',
      'REJECTED',
    ]);
  });

  it('will not approve a revision whose day has passed', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);
    const base = `/clients/${client.id}/fee-revisions`;
    const asked = await ask(manager, client.id, today, retainer(6000000)).then(
      (r) => r.body,
    );
    await prisma.clientFeeRevision.update({
      where: { id: asked.id },
      data: {
        effectiveFrom: new Date(`${addDays(today, -1)}T00:00:00.000Z`),
      },
    });
    const refused = await send(
      boss,
      'post',
      `${base}/${asked.id}/approve`,
    ).expect(409);
    expect(refused.body.message).toMatch(/has passed/);
  });

  it('a revision starting today becomes the live terms and a snapshot at once', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);
    const base = `/clients/${client.id}/fee-revisions`;
    const asked = await ask(manager, client.id, today, retainer(6000000)).then(
      (r) => r.body,
    );
    await send(boss, 'post', `${base}/${asked.id}/approve`).expect(200);
    const live = await send(
      manager,
      'get',
      `/clients/${client.id}/commercial-terms`,
    ).expect(200);
    expect(live.body).toMatchObject({
      model: 'RETAINER',
      feePaise: 6000000,
      version: 1,
    });
  });

  it('answers null for a day before the client had terms, and the live terms for a client never revised', async () => {
    const { boss, manager } = await org();
    const fresh = await seedClient(manager);
    const never = await send(
      manager,
      'get',
      `/clients/${fresh.id}/fee-revisions/in-force?on=${today}`,
    ).expect(200);
    expect(never.body).toMatchObject({
      revisionId: null,
      terms: { model: 'FLAT' },
    });

    await send(
      boss,
      'put',
      `/clients/${fresh.id}/commercial-terms`,
      retainer(5000000),
    ).expect(200);
    const early = await send(
      manager,
      'get',
      `/clients/${fresh.id}/fee-revisions/in-force?on=2020-01-01`,
    ).expect(200);
    expect(early.body).toMatchObject({ revisionId: null, terms: null });
  });

  it('enforces roles and scope', async () => {
    const { boss, manager, otherManager, tl, accounts, recruiter } =
      await org();
    const client = await seedClient(manager);
    const base = `/clients/${client.id}/fee-revisions`;
    await send(
      boss,
      'put',
      `/clients/${client.id}/commercial-terms`,
      retainer(5000000),
    ).expect(200);
    const asked = await ask(manager, client.id, later, retainer(6000000)).then(
      (r) => r.body,
    );

    for (const user of [boss, manager, accounts]) {
      await send(user, 'get', base).expect(200);
      await send(user, 'get', `${base}/in-force?on=${today}`).expect(200);
    }
    // No client rate for a TL or a Recruiter (T-1805, D-2170, Excel FLOW-016).
    for (const user of [tl, recruiter]) {
      await send(user, 'get', base).expect(403);
      await send(user, 'get', `${base}/in-force?on=${today}`).expect(403);
    }
    for (const user of [tl, accounts, recruiter]) {
      await ask(user, client.id, laterStill, retainer(7000000)).then((r) =>
        expect(r.status).toBe(403),
      );
      await send(user, 'post', `${base}/${asked.id}/approve`).expect(403);
      await send(user, 'post', `${base}/${asked.id}/cancel`).expect(403);
    }
    // Another Manager's client does not exist for them.
    await send(otherManager, 'get', base).expect(404);
    await send(otherManager, 'get', `${base}/in-force?on=${today}`).expect(404);
    await ask(otherManager, client.id, laterStill, retainer(7000000)).then(
      (r) => expect(r.status).toBe(404),
    );
    await send(otherManager, 'post', `${base}/${asked.id}/approve`).expect(404);

    await prisma.client.update({
      where: { id: client.id },
      data: { archivedAt: new Date() },
    });
    await send(boss, 'post', `${base}/${asked.id}/approve`).expect(404);
    await send(boss, 'get', base).expect(200);
  });

  it('pages the history on the server', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);
    const base = `/clients/${client.id}/fee-revisions`;
    for (const [i, from] of [later, laterStill].entries()) {
      const r = await ask(manager, client.id, from, retainer(6000000 + i)).then(
        (res) => res.body,
      );
      await send(boss, 'post', `${base}/${r.id}/approve`).expect(200);
    }
    const page = await send(manager, 'get', `${base}?pageSize=1&page=2`).expect(
      200,
    );
    expect(page.body).toMatchObject({ total: 3, page: 2, pageSize: 1 });
    expect(page.body.items).toHaveLength(1);
    expect(page.body.items[0]).toMatchObject({
      effectiveFrom: later,
      effectiveTo: addDays(laterStill, -1),
    });
  });

  it('backfills a client with two snapshots one revision each, so a past day answers with the terms then', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);
    const snapshot = (version: number, at: string, feePaise: number) => ({
      clientId: client.id,
      version,
      model: 'RETAINER' as const,
      feePaise,
      changedById: boss.id,
      createdAt: new Date(at),
    });
    await prisma.clientCommercialSnapshot.createMany({
      data: [
        snapshot(1, '2026-03-10T08:00:00.000Z', 4000000),
        snapshot(2, '2026-08-20T08:00:00.000Z', 5000000),
      ],
    });
    await prisma.client.update({
      where: { id: client.id },
      data: {
        commercialModel: 'RETAINER',
        feePaise: 5000000,
        createdAt: new Date('2026-03-01T08:00:00.000Z'),
      },
    });
    // Run the migration's backfill (guarded: it only touches clients with no revision yet).
    const sql = readFileSync(
      new URL(
        '../prisma/migrations/20261105195000_client_fee_revisions/migration.sql',
        import.meta.url,
      ),
      'utf8',
    ).split('-- BACKFILL')[1]!;
    // The migration's statements run over every client, which would also give the clients of specs running in
    // parallel a revision (and break their cleanup with a foreign key error, T-1250): each is narrowed to this client.
    const scopeColumns = ['s."clientId"', 'c."id"', 'r."clientId"'];
    const statements = sql.split(/;\s*\n/).filter((t) => /INSERT/.test(t));
    expect(statements).toHaveLength(scopeColumns.length);
    for (const [i, statement] of statements.entries()) {
      const insert = statement.slice(statement.indexOf('INSERT'));
      await prisma.$executeRawUnsafe(
        insert.replace(
          /\nWHERE /,
          `\nWHERE ${scopeColumns[i]!} = '${client.id}' AND `,
        ),
      );
    }
    const on = async (day: string) =>
      (
        await send(
          manager,
          'get',
          `/clients/${client.id}/fee-revisions/in-force?on=${day}`,
        ).expect(200)
      ).body;
    // The first snapshot's terms run from the day the client was created.
    expect((await on('2026-03-01')).terms.feePaise).toBe(4000000);
    expect((await on('2026-08-19')).terms.feePaise).toBe(4000000);
    const later = await on('2026-08-20');
    expect(later.terms.feePaise).toBe(5000000);
    expect(later.effectiveFrom).toBe('2026-08-20');
    expect((await on('2026-08-19')).effectiveTo).toBe('2026-08-19');
    expect((await on('2026-02-28')).terms).toBeNull();
    expect(
      await prisma.clientFeeRevision.count({ where: { clientId: client.id } }),
    ).toBe(2);
  });

  it('a revision replaced by a later decision for the same day is superseded, and the list and the lookup agree', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);
    const base = `/clients/${client.id}/fee-revisions`;
    const first = await ask(manager, client.id, later, retainer(6000000)).then(
      (r) => r.body,
    );
    await send(boss, 'post', `${base}/${first.id}/approve`).expect(200);
    const second = await ask(manager, client.id, later, retainer(7000000)).then(
      (r) => r.body,
    );
    await send(boss, 'post', `${base}/${second.id}/approve`).expect(200);

    const list = await send(manager, 'get', base).expect(200);
    const byId = new Map(
      list.body.items.map(
        (i: {
          id: string;
          superseded: boolean;
          effectiveTo: string | null;
        }) => [i.id, i],
      ),
    );
    expect(byId.get(first.id)).toMatchObject({
      superseded: true,
      effectiveTo: null,
    });
    expect(byId.get(second.id)).toMatchObject({
      superseded: false,
      effectiveTo: null,
    });
    const inForce = await send(
      manager,
      'get',
      `${base}/in-force?on=${later}`,
    ).expect(200);
    expect(inForce.body.revisionId).toBe(second.id);
    // The baseline now ends the day before they start.
    const baseline = list.body.items.find(
      (i: { reason: string }) =>
        i.reason === 'Terms in place when dated revisions began.',
    );
    expect(baseline.effectiveTo).toBe(addDays(later, -1));
  });

  it('reading the terms never writes, even when an approved revision is due and not on the row', async () => {
    const { boss, manager, accounts } = await org();
    const client = await seedClient(manager);
    await send(
      boss,
      'put',
      `/clients/${client.id}/commercial-terms`,
      retainer(5000000),
    ).expect(200);
    await prisma.clientFeeRevision.create({
      data: {
        clientId: client.id,
        effectiveFrom: new Date(`${today}T00:00:00.000Z`),
        model: 'RETAINER',
        feePaise: 6000000,
        status: 'APPROVED',
        reason: 'Due today, never synced.',
        requestedById: boss.id,
        decidedById: boss.id,
        decidedAt: new Date(),
      },
    });
    const snapshots = () =>
      prisma.clientCommercialSnapshot.count({ where: { clientId: client.id } });
    const before = await snapshots();
    const read = await send(
      accounts,
      'get',
      `/clients/${client.id}/commercial-terms`,
    ).expect(200);
    expect(read.body.feePaise).toBe(6000000);
    expect(await snapshots()).toBe(before);
    expect(
      (
        await prisma.client.findUniqueOrThrow({
          where: { id: client.id },
          select: { feePaise: true },
        })
      ).feePaise,
    ).toBe(5000000);
    // A write path syncs first, so it compares against what is in force.
    await send(
      boss,
      'put',
      `/clients/${client.id}/commercial-terms`,
      retainer(6000000),
    ).expect(200);
    expect(await snapshots()).toBe(before + 1);
  });

  it('the daily sync puts a due revision on the client row once, leaves a future one and an archived client alone (T-1041)', async () => {
    const { boss, manager } = await org();
    const due = await seedClient(manager);
    const future = await seedClient(manager);
    const archived = await seedClient(manager);
    const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
    for (const c of [due, future, archived]) {
      await send(
        boss,
        'put',
        `/clients/${c.id}/commercial-terms`,
        retainer(5000000),
      ).expect(200);
    }
    const revise = (clientId: string, from: string) =>
      prisma.clientFeeRevision.create({
        data: {
          clientId,
          effectiveFrom: day(from),
          model: 'RETAINER',
          feePaise: 6000000,
          status: 'APPROVED',
          reason: 'Deepa revision.',
          requestedById: boss.id,
          decidedById: boss.id,
          decidedAt: new Date(),
        },
      });
    await revise(due.id, today);
    await revise(future.id, later);
    await revise(archived.id, today);
    await prisma.client.update({
      where: { id: archived.id },
      data: { archivedAt: new Date() },
    });
    const fee = async (id: string) =>
      (
        await prisma.client.findUniqueOrThrow({
          where: { id },
          select: { feePaise: true },
        })
      ).feePaise;
    const sync = app.get(FeeRevisionsService);
    expect((await sync.syncDue()).updated).toBeGreaterThanOrEqual(1);
    expect(await fee(due.id)).toBe(6000000);
    expect(await fee(future.id)).toBe(5000000);
    expect(await fee(archived.id)).toBe(5000000);
    const snapshots = () =>
      prisma.clientCommercialSnapshot.count({ where: { clientId: due.id } });
    const before = await snapshots();
    await sync.syncDue();
    expect(await snapshots()).toBe(before);
    // The list shows it with no read of the sheet in between.
    const list = await send(boss, 'get', `/clients?q=${due.name}`).expect(200);
    expect(
      list.body.items.find((c: { id: string }) => c.id === due.id).feePaise,
    ).toBe(6000000);
  });

  it('syncDue pages through every due client and one failing client does not stop the rest', async () => {
    const { boss, manager } = await org();
    const clients = [];
    for (let i = 0; i < 5; i += 1) clients.push(await seedClient(manager));
    for (const c of clients) {
      await send(
        boss,
        'put',
        `/clients/${c.id}/commercial-terms`,
        retainer(5000000),
      ).expect(200);
      await prisma.clientFeeRevision.create({
        data: {
          clientId: c.id,
          effectiveFrom: new Date(`${today}T00:00:00.000Z`),
          model: 'RETAINER',
          feePaise: 6100000,
          status: 'APPROVED',
          reason: 'Deepa revision.',
          requestedById: boss.id,
          decidedById: boss.id,
          decidedAt: new Date(),
        },
      });
    }
    const fee = async (id: string) =>
      (
        await prisma.client.findUniqueOrThrow({
          where: { id },
          select: { feePaise: true },
        })
      ).feePaise;
    type Syncer = {
      syncTodayAt: (id: string, day: string) => Promise<boolean>;
    };
    const sync = app.get(FeeRevisionsService);
    const inner = sync as unknown as Syncer;
    const real = inner.syncTodayAt.bind(sync);
    const failing = clients[2].id;
    const spy = vi
      .spyOn(inner, 'syncTodayAt')
      .mockImplementation(async (id, day) => {
        if (id === failing) throw new Error('boom');
        return real(id, day);
      });
    try {
      // Page size 2 makes the cursor walk several pages.
      const result = await sync.syncDue(new Date(), { pageSize: 2 });
      expect(result.failed).toBe(1);
      expect(result.updated).toBeGreaterThanOrEqual(4);
    } finally {
      spy.mockRestore();
    }
    for (const c of clients) {
      expect(await fee(c.id)).toBe(c.id === failing ? 5000000 : 6100000);
    }
    const again = await sync.syncDue(new Date(), { pageSize: 2 });
    expect(again.failed).toBe(0);
    expect(await fee(failing)).toBe(6100000);
  });

  it('a flat fee changed on the client record is a revision too, so billing follows it', async () => {
    const { boss, manager } = await org();
    const client = await seedClient(manager);
    await send(boss, 'patch', `/clients/${client.id}`, {
      feePaise: 4200000,
    }).expect(200);
    const inForce = await send(
      manager,
      'get',
      `/clients/${client.id}/fee-revisions/in-force?on=${today}`,
    ).expect(200);
    expect(inForce.body.terms.feePaise).toBe(4200000);
    expect(
      await prisma.clientFeeRevision.count({ where: { clientId: client.id } }),
    ).toBe(2);
  });
  describe('notices (T-1016, D-470)', () => {
    const notices = (user: TestUser, clientId: string) =>
      prisma.notification.findMany({
        where: { userId: user.id, clientId },
        select: { kind: true, message: true, clientId: true, readAt: true },
      });

    it('a Manager asks: the Owner is told, the Manager is not, another Manager and the other roles hear nothing', async () => {
      const { boss, manager, otherManager, tl, accounts, recruiter } =
        await org();
      const client = await seedClient(manager);
      expect(
        (await ask(manager, client.id, later, retainer(6000000))).status,
      ).toBe(201);

      const told = await notices(boss, client.id);
      expect(told).toHaveLength(1);
      expect(told[0]).toMatchObject({
        kind: 'FEE_REVISION_ASKED',
        clientId: client.id,
        readAt: null,
      });
      expect(told[0].message).toContain(manager.name);
      expect(told[0].message).toContain('Deepa Textiles');
      // No amount: once the client name and the day are taken out, no digit, rupee sign or number is left.
      const rest = told[0].message
        .replace(client.name, '')
        .replace(/\d{1,2} [A-Z][a-z]{2} \d{4}/, '');
      expect(rest).not.toMatch(/[\d₹]|INR|Rs/);
      for (const other of [manager, otherManager, tl, accounts, recruiter]) {
        expect(await notices(other, client.id)).toEqual([]);
      }
    });

    it('the Owner asks: the client Manager is told, once, and the Owner is not', async () => {
      const { boss, manager, otherManager } = await org();
      const client = await seedClient(manager);
      expect(
        (await ask(boss, client.id, later, retainer(6000000))).status,
      ).toBe(201);
      expect(await notices(manager, client.id)).toEqual([
        expect.objectContaining({
          kind: 'FEE_REVISION_ASKED',
          clientId: client.id,
        }),
      ]);
      expect(await notices(boss, client.id)).toEqual([]);
      expect(await notices(otherManager, client.id)).toEqual([]);
    });

    it('a refused request tells nobody', async () => {
      const { boss, manager } = await org();
      const client = await seedClient(manager);
      expect(
        (await ask(manager, client.id, later, retainer(6000000))).status,
      ).toBe(201);
      const before = await prisma.notification.count({
        where: { clientId: client.id },
      });
      expect(
        (await ask(manager, client.id, later, retainer(7000000))).status,
      ).toBe(409);
      expect(
        await prisma.notification.count({ where: { clientId: client.id } }),
      ).toBe(before);
      expect(await notices(boss, client.id)).toHaveLength(1);
    });

    it('a decision tells the requester, with the reason, and nobody else', async () => {
      const { boss, manager, otherManager } = await org();
      const client = await seedClient(manager);
      const base = `/clients/${client.id}/fee-revisions`;
      const first = await ask(manager, client.id, later, retainer(6000000));
      await send(boss, 'post', `${base}/${first.body.id}/reject`, {
        note: 'Too steep for this year.',
      }).expect(200);
      const second = await ask(
        manager,
        client.id,
        laterStill,
        retainer(5500000),
      );
      await send(boss, 'post', `${base}/${second.body.id}/approve`, {}).expect(
        200,
      );

      const told = (await notices(manager, client.id)).sort((a, b) =>
        a.message.localeCompare(b.message),
      );
      expect(told.map((n) => n.kind)).toEqual([
        'FEE_REVISION_DECIDED',
        'FEE_REVISION_DECIDED',
      ]);
      expect(told.map((n) => n.message).join(' ')).toMatch(/approved/);
      expect(told.map((n) => n.message).join(' ')).toMatch(
        /rejected.*Too steep for this year\./,
      );
      // The Owner only got the two asks; the other Manager nothing.
      expect((await notices(boss, client.id)).map((n) => n.kind)).toEqual([
        'FEE_REVISION_ASKED',
        'FEE_REVISION_ASKED',
      ]);
      expect(await notices(otherManager, client.id)).toEqual([]);
    });

    it('cancelling tells nobody; a solo Owner who asks and decides is told nothing', async () => {
      const { boss, manager } = await org();
      const client = await seedClient(manager);
      const base = `/clients/${client.id}/fee-revisions`;
      const own = await ask(boss, client.id, later, retainer(6000000));
      expect(own.status, JSON.stringify(own.body)).toBe(201);
      const managerNotices = await notices(manager, client.id);
      const decided = await send(
        boss,
        'post',
        `${base}/${own.body.id}/approve`,
      );
      expect(decided.status, JSON.stringify(decided.body)).toBe(200);
      expect(await notices(boss, client.id)).toEqual([]);
      expect(await notices(manager, client.id)).toEqual(managerNotices);

      const asked = await ask(
        manager,
        client.id,
        laterStill,
        retainer(7000000),
      );
      expect(asked.status, JSON.stringify(asked.body)).toBe(201);
      const afterAsk = await prisma.notification.count({
        where: { clientId: client.id },
      });
      const cancelled = await send(
        manager,
        'post',
        `${base}/${asked.body.id}/cancel`,
      );
      expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
      expect(
        await prisma.notification.count({ where: { clientId: client.id } }),
      ).toBe(afterAsk);
    });

    it('a rate escalation that proposes a revision announces it like a request: the Owner is told, the Manager who proposed is not', async () => {
      const { boss, manager, otherManager } = await org();
      const client = await prisma.client.create({
        data: {
          agencyId,
          name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
          managerId: manager.id,
          createdById: manager.id,
          commercialModel: 'FLAT',
          feePaise: 1000000,
        },
        select: { id: true },
      });
      const base = `/clients/${client.id}/rate-escalations`;
      const made = await send(manager, 'post', base, {
        kind: 'PERCENT',
        basisPoints: 500,
        nextOn: addDays(today, 10),
        reason: 'Annual rate review.',
      });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const proposed = await send(
        manager,
        'post',
        `${base}/${made.body.id}/propose`,
      );
      expect(proposed.status, JSON.stringify(proposed.body)).toBe(200);
      expect((await notices(boss, client.id)).map((n) => n.kind)).toEqual([
        'FEE_REVISION_ASKED',
      ]);
      expect(await notices(manager, client.id)).toEqual([]);
      expect(await notices(otherManager, client.id)).toEqual([]);
    });

    it('an archived Owner or an archived client Manager is not told', async () => {
      const { boss } = await org();
      const oldOwner = await createDeepa('BOSS', null, {
        agencyId,
        archivedAt: new Date(),
      });
      const oldManager = await createDeepa('MANAGER', boss.id, {
        agencyId,
        archivedAt: new Date(),
      });
      const client = await seedClient(oldManager);
      expect(
        (await ask(boss, client.id, later, retainer(6000000))).status,
      ).toBe(201);
      expect(await notices(oldOwner, client.id)).toEqual([]);
      expect(await notices(oldManager, client.id)).toEqual([]);
    });

    it('an archived requester is not told the decision', async () => {
      const { boss, manager } = await org();
      const client = await seedClient(manager);
      const asked = await ask(manager, client.id, later, retainer(6000000));
      await prisma.user.update({
        where: { id: manager.id },
        data: { archivedAt: new Date() },
      });
      const done = await send(
        boss,
        'post',
        `/clients/${client.id}/fee-revisions/${asked.body.id}/approve`,
      );
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      expect(await notices(manager, client.id)).toEqual([]);
    });

    it('one person who is both an Owner and the client Manager gets exactly one notice', async () => {
      const { boss } = await org();
      const otherOwner = await createDeepa('BOSS', null, { agencyId });
      const client = await seedClient(boss);
      expect(
        (await ask(otherOwner, client.id, later, retainer(6000000))).status,
      ).toBe(201);
      expect(await notices(boss, client.id)).toHaveLength(1);
      expect(await notices(otherOwner, client.id)).toEqual([]);
    });

    it('a Manager who decides an Owner-requested revision tells the Owner', async () => {
      const { boss, manager } = await org();
      const client = await seedClient(manager);
      const asked = await ask(boss, client.id, later, retainer(6000000));
      const done = await send(
        manager,
        'post',
        `/clients/${client.id}/fee-revisions/${asked.body.id}/reject`,
        { note: 'Not this quarter.' },
      );
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      const told = await notices(boss, client.id);
      expect(told).toHaveLength(1);
      expect(told[0]).toMatchObject({ kind: 'FEE_REVISION_DECIDED' });
      expect(told[0].message).toContain('rejected');
      expect(told[0].message).toContain('Not this quarter.');
    });

    it("an Owner who decides another Owner's request tells that Owner", async () => {
      const { boss, manager } = await org();
      const otherOwner = await createDeepa('BOSS', null, { agencyId });
      const client = await seedClient(manager);
      const asked = await ask(otherOwner, client.id, later, retainer(6000000));
      const done = await send(
        boss,
        'post',
        `/clients/${client.id}/fee-revisions/${asked.body.id}/approve`,
      );
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      expect((await notices(otherOwner, client.id)).map((n) => n.kind)).toEqual(
        ['FEE_REVISION_DECIDED'],
      );
    });

    it('a requester who no longer runs the client is not told the decision; an Owner requester always is', async () => {
      const { boss, manager, otherManager } = await org();
      const client = await seedClient(manager);
      const fromManager = await ask(
        manager,
        client.id,
        later,
        retainer(6000000),
      );
      await prisma.client.update({
        where: { id: client.id },
        data: { managerId: otherManager.id },
      });
      const base = `/clients/${client.id}/fee-revisions`;
      expect(
        (await send(boss, 'post', `${base}/${fromManager.body.id}/approve`))
          .status,
      ).toBe(200);
      expect(await notices(manager, client.id)).toEqual([]);

      const otherOwner = await createDeepa('BOSS', null, { agencyId });
      const fromOwner = await ask(
        otherOwner,
        client.id,
        laterStill,
        retainer(7000000),
      );
      expect(
        (await send(boss, 'post', `${base}/${fromOwner.body.id}/approve`))
          .status,
      ).toBe(200);
      expect((await notices(otherOwner, client.id)).map((n) => n.kind)).toEqual(
        ['FEE_REVISION_DECIDED'],
      );
    });

    it('the notice reaches the bell with the client to open', async () => {
      const { boss, manager } = await org();
      const client = await seedClient(manager);
      expect(
        (await ask(manager, client.id, later, retainer(6000000))).status,
      ).toBe(201);
      const bell = await send(boss, 'get', '/notifications?pageSize=50').expect(
        200,
      );
      expect(bell.body.items).toContainEqual(
        expect.objectContaining({
          kind: 'FEE_REVISION_ASKED',
          clientId: client.id,
        }),
      );
    });
  });
});
