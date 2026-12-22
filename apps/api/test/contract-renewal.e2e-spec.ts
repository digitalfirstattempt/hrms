import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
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

const PDF = Buffer.from('%PDF-1.7\nDeepa renewal v2\n%%EOF\n');
const TEXT = Buffer.from('not a pdf');

// T-908 (F-175, D-363 to D-365): agreement renewal and scheduled rate escalation.
describe('Contract renewal and rate escalation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let uploadDir: string;
  // A private agency (T-1932, as T-963): a revision request tells every Owner of the agency, so in the shared one an
  // Owner another spec deletes mid-request broke the notice insert (a foreign-key 409).
  let agencyId: string;
  const previousUploadDir = process.env.UPLOAD_DIR;
  const today = indiaDay(new Date());

  const http = () => request(app.getHttpServer());
  const post = (cookie: string, url: string, body: object = {}) =>
    http()
      .post(url)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const get = (cookie: string, url: string) =>
    http().get(url).set('Cookie', cookie);

  async function org() {
    const boss = await createDeepa('BOSS', null, { agencyId });
    const manager = await createDeepa('MANAGER', boss.id, { agencyId });
    const other = await createDeepa('MANAGER', boss.id, { agencyId });
    const tl = await createDeepa('TL', manager.id, { agencyId });
    const accounts = await createDeepa('ACCOUNTS', manager.id, { agencyId });
    const rec = await createDeepa('RECRUITER', tl.id, { agencyId });
    const client = await prisma.client.create({
      data: {
        agencyId,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: manager.id,
        commercialModel: 'FLAT',
        feePaise: 1_000_000,
      },
      select: { id: true, name: true },
    });
    const c = async (u: TestUser) => sessionFor(u);
    return {
      client,
      boss: await c(boss),
      manager: await c(manager),
      other: await c(other),
      tl: await c(tl),
      accounts: await c(accounts),
      rec: await c(rec),
    };
  }

  const agreementUrl = (clientId: string, id = '') =>
    `/api/v1/clients/${clientId}/agreements${id ? `/${id}` : ''}`;
  const makeAgreement = async (
    cookie: string,
    clientId: string,
    body: object = {},
  ) => {
    const res = await post(cookie, agreementUrl(clientId), {
      kind: 'MSA',
      title: 'Master services agreement',
      status: 'ACTIVE',
      effectiveOn: addDays(today, -300),
      expiresOn: addDays(today, 3),
      ...body,
    });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };
  const renew = (
    cookie: string,
    clientId: string,
    id: string,
    fields: Record<string, string>,
    file: Buffer | null = PDF,
    name = 'renewal.pdf',
  ) => {
    let req = http()
      .post(`${agreementUrl(clientId, id)}/renew`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch');
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    if (file) req = req.attach('file', file, name);
    return req;
  };
  const worklist = (cookie: string, query = '') =>
    get(cookie, `/api/v1/agreement-renewals${query}`);

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'fa-t908-uploads-'));
    process.env.UPLOAD_DIR = uploadDir;
    ({ app, prisma } = await bootApp());
    agencyId = (
      await prisma.agency.create({
        data: { name: `Deepa Renewals ${randomUUID().slice(0, 8)}` },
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
    await prisma.clientAgreementVersion.deleteMany({
      where: { agreement: { client: owned } },
    });
    await prisma.clientAgreement.deleteMany({ where: { client: owned } });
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
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
    await rm(uploadDir, { recursive: true, force: true });
  });

  describe('agreement renewal', () => {
    it('lists agreements ending soon in each role scope and hides them from a Recruiter', async () => {
      const o = await org();
      const id = await makeAgreement(o.manager, o.client.id);
      for (const cookie of [o.boss, o.manager, o.tl, o.accounts]) {
        const res = await worklist(
          cookie,
          `?q=${encodeURIComponent(o.client.name)}`,
        );
        expect(res.status).toBe(200);
        expect(res.body.total).toBe(1);
        expect(res.body.items[0]).toMatchObject({
          agreement: { id, renewalStatus: null },
          client: { id: o.client.id, name: o.client.name },
          expiry: { state: 'EXPIRING', daysLeft: 3 },
        });
      }
      const none = await worklist(
        o.other,
        `?q=${encodeURIComponent(o.client.name)}`,
      );
      expect(none.body.total).toBe(0);
      expect((await worklist(o.rec)).status).toBe(403);
    });

    it('leaves out an agreement ending far away, a terminated one and an archived one', async () => {
      const o = await org();
      await makeAgreement(o.manager, o.client.id, {
        expiresOn: addDays(today, 400),
      });
      await makeAgreement(o.manager, o.client.id, { status: 'TERMINATED' });
      const archived = await makeAgreement(o.manager, o.client.id);
      await post(o.manager, `${agreementUrl(o.client.id, archived)}/archive`);
      const res = await worklist(
        o.boss,
        `?q=${encodeURIComponent(o.client.name)}`,
      );
      expect(res.body.total).toBe(0);
    });

    it('renews with a new PDF version and dates, and records the step', async () => {
      const o = await org();
      const id = await makeAgreement(o.manager, o.client.id);
      const newEnd = addDays(today, 365);
      const res = await renew(o.manager, o.client.id, id, {
        expiresOn: newEnd,
        note: 'Signed for another year.',
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        id,
        expiresOn: newEnd,
        renewalStatus: 'RENEWED',
        versionCount: 1,
        currentVersion: { version: 1 },
      });
      expect(res.body.expiry.state).toBe('OK');
      const open = await worklist(
        o.boss,
        `?q=${encodeURIComponent(o.client.name)}`,
      );
      expect(open.body.total).toBe(0);
      const done = await worklist(
        o.boss,
        `?view=RENEWED&q=${encodeURIComponent(o.client.name)}`,
      );
      expect(done.body.total).toBe(1);
      const trail = await get(
        o.accounts,
        `${agreementUrl(o.client.id, id)}/renewal-changes`,
      );
      expect(trail.status).toBe(200);
      expect(trail.body.items[0]).toMatchObject({
        fromStatus: null,
        toStatus: 'RENEWED',
        newExpiresOn: newEnd,
        previousEffectiveOn: addDays(today, -300),
        newEffectiveOn: addDays(today, -300),
        versionNumber: 1,
        note: 'Signed for another year.',
      });
    });

    it('numbers the renewal as the next version of an agreement that already has files', async () => {
      const o = await org();
      const id = await makeAgreement(o.manager, o.client.id);
      await http()
        .post(`${agreementUrl(o.client.id, id)}/versions`)
        .set('Cookie', o.manager)
        .set('X-Requested-With', 'fetch')
        .attach('file', PDF, 'v1.pdf')
        .expect(201);
      const res = await renew(o.boss, o.client.id, id, {
        expiresOn: addDays(today, 365),
        effectiveOn: today,
      });
      expect(res.status).toBe(201);
      expect(res.body.versionCount).toBe(2);
      expect(res.body.effectiveOn).toBe(today);
    });

    it('refuses a bad renewal and leaves no new file, version or date behind', async () => {
      const o = await org();
      const id = await makeAgreement(o.manager, o.client.id);
      const before = (await readdir(uploadDir)).length;
      const notLater = await renew(o.manager, o.client.id, id, {
        expiresOn: addDays(today, 3),
      });
      expect(notLater.status).toBe(400);
      const wrongType = await renew(
        o.manager,
        o.client.id,
        id,
        { expiresOn: addDays(today, 365) },
        TEXT,
        'x.txt',
      );
      expect(wrongType.status).toBe(400);
      const noFile = await renew(
        o.manager,
        o.client.id,
        id,
        { expiresOn: addDays(today, 365) },
        null,
      );
      expect(noFile.status).toBe(400);
      const noDate = await renew(o.manager, o.client.id, id, {});
      expect(noDate.status).toBe(400);
      expect((await readdir(uploadDir)).length).toBe(before);
      const row = await prisma.clientAgreement.findUniqueOrThrow({
        where: { id },
        select: { renewalStatus: true, _count: { select: { versions: true } } },
      });
      expect(row).toEqual({ renewalStatus: null, _count: { versions: 0 } });
    });

    it('refuses a terminated agreement and keeps writes to the Owner and the client Manager', async () => {
      const o = await org();
      const id = await makeAgreement(o.manager, o.client.id);
      const fields = { expiresOn: addDays(today, 365) };
      expect((await renew(o.tl, o.client.id, id, fields)).status).toBe(403);
      expect((await renew(o.accounts, o.client.id, id, fields)).status).toBe(
        403,
      );
      expect((await renew(o.other, o.client.id, id, fields)).status).toBe(404);
      const ended = await makeAgreement(o.manager, o.client.id, {
        status: 'TERMINATED',
        expiresOn: addDays(today, 2),
      });
      expect((await renew(o.manager, o.client.id, ended, fields)).status).toBe(
        409,
      );
      for (const cookie of [o.tl, o.accounts]) {
        const res = await post(
          cookie,
          `${agreementUrl(o.client.id, id)}/renewal-status`,
          { status: 'NOT_RENEWING', note: 'x' },
        );
        expect(res.status).toBe(403);
      }
    });

    it('marks not renewing with a reason, moves it out of the open list, and refuses a repeat', async () => {
      const o = await org();
      const id = await makeAgreement(o.manager, o.client.id);
      const url = `${agreementUrl(o.client.id, id)}/renewal-status`;
      expect(
        (await post(o.manager, url, { status: 'NOT_RENEWING' })).status,
      ).toBe(400);
      expect(
        (await post(o.manager, url, { status: 'RENEWED', note: 'x' })).status,
      ).toBe(400);
      const res = await post(o.manager, url, {
        status: 'NOT_RENEWING',
        note: 'Client moves in-house.',
      });
      expect(res.status).toBe(200);
      expect(res.body.renewalStatus).toBe('NOT_RENEWING');
      expect(
        (await post(o.manager, url, { status: 'NOT_RENEWING', note: 'again' }))
          .status,
      ).toBe(409);
      const q = encodeURIComponent(o.client.name);
      expect((await worklist(o.boss, `?q=${q}`)).body.total).toBe(0);
      expect(
        (await worklist(o.boss, `?view=NOT_RENEWING&q=${q}`)).body.total,
      ).toBe(1);
    });

    it('marks lapsed only after the expiry day, and a lapsed agreement can still be renewed', async () => {
      const o = await org();
      const soon = await makeAgreement(o.manager, o.client.id);
      const late = await makeAgreement(o.manager, o.client.id, {
        expiresOn: addDays(today, -2),
      });
      const status = (id: string) =>
        `${agreementUrl(o.client.id, id)}/renewal-status`;
      expect(
        (await post(o.manager, status(soon), { status: 'LAPSED', note: 'x' }))
          .status,
      ).toBe(409);
      const lapsed = await post(o.manager, status(late), {
        status: 'LAPSED',
        note: 'Nobody replied.',
      });
      expect(lapsed.status).toBe(200);
      const open = await worklist(
        o.boss,
        `?q=${encodeURIComponent(o.client.name)}`,
      );
      expect(
        open.body.items.map(
          (i: { agreement: { id: string } }) => i.agreement.id,
        ),
      ).toEqual([soon]);
      const back = await renew(o.boss, o.client.id, late, {
        expiresOn: addDays(today, 365),
      });
      expect(back.status).toBe(201);
      expect(back.body.renewalStatus).toBe('RENEWED');
      const trail = await get(
        o.boss,
        `${agreementUrl(o.client.id, late)}/renewal-changes`,
      );
      expect(
        trail.body.items.map((i: { toStatus: string }) => i.toStatus),
      ).toEqual(['RENEWED', 'LAPSED']);
      expect(trail.body.items[0].fromStatus).toBe('LAPSED');
    });

    // T-1122 (D-640): renewing can also move the client's own contract end date (T-773).
    describe('also moving the client contract end date', () => {
      const clientRow = (id: string) =>
        prisma.client.findUniqueOrThrow({
          where: { id },
          select: { contractStartsOn: true, contractEndsOn: true },
        });
      const changes = (clientId: string) =>
        prisma.clientChange.findMany({
          where: { clientId },
          orderBy: { createdAt: 'asc' },
        });
      const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

      it('moves the agreement and the client together, each with its audit row', async () => {
        const o = await org();
        await prisma.client.update({
          where: { id: o.client.id },
          data: { contractEndsOn: new Date(`${addDays(today, 3)}T00:00:00Z`) },
        });
        const id = await makeAgreement(o.manager, o.client.id);
        const newEnd = addDays(today, 365);
        const res = await renew(o.manager, o.client.id, id, {
          expiresOn: newEnd,
          alsoMoveClientContractEnd: 'true',
        });
        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({ expiresOn: newEnd });
        expect(day((await clientRow(o.client.id)).contractEndsOn)).toBe(newEnd);
        const rows = await changes(o.client.id);
        expect(rows).toHaveLength(1);
        expect(day(rows[0]!.fromContractEndsOn)).toBe(addDays(today, 3));
        expect(day(rows[0]!.toContractEndsOn)).toBe(newEnd);
        expect(rows[0]).toMatchObject({
          fromManagerId: rows[0]!.toManagerId,
          fromStatus: rows[0]!.toStatus,
        });
        const trail = await get(
          o.manager,
          `${agreementUrl(o.client.id, id)}/renewal-changes`,
        );
        expect(trail.body.total).toBe(1);
        // The Owner may do it too.
        const second = await makeAgreement(o.boss, o.client.id);
        const later = addDays(today, 730);
        const again = await renew(o.boss, o.client.id, second, {
          expiresOn: later,
          alsoMoveClientContractEnd: 'true',
        });
        expect(again.status).toBe(201);
        expect(day((await clientRow(o.client.id)).contractEndsOn)).toBe(later);
        expect(await changes(o.client.id)).toHaveLength(2);
      });

      it('leaves the client alone without the choice, or when it already ends that day', async () => {
        const o = await org();
        const id = await makeAgreement(o.manager, o.client.id);
        const plain = await renew(o.manager, o.client.id, id, {
          expiresOn: addDays(today, 100),
          alsoMoveClientContractEnd: 'false',
        });
        expect(plain.status).toBe(201);
        expect((await clientRow(o.client.id)).contractEndsOn).toBeNull();
        expect(await changes(o.client.id)).toHaveLength(0);

        const same = addDays(today, 200);
        await prisma.client.update({
          where: { id: o.client.id },
          data: { contractEndsOn: new Date(`${same}T00:00:00Z`) },
        });
        const second = await renew(o.manager, o.client.id, id, {
          expiresOn: same,
          alsoMoveClientContractEnd: 'true',
        });
        expect(second.status).toBe(201);
        expect(second.body.expiresOn).toBe(same);
        expect(await changes(o.client.id)).toHaveLength(0);
      });

      it('refuses a client contract that would end before it starts and renews nothing', async () => {
        const o = await org();
        await prisma.client.update({
          where: { id: o.client.id },
          data: {
            contractStartsOn: new Date(`${addDays(today, 400)}T00:00:00Z`),
            contractEndsOn: new Date(`${addDays(today, 500)}T00:00:00Z`),
          },
        });
        const id = await makeAgreement(o.manager, o.client.id);
        const before = (await readdir(uploadDir)).length;
        const res = await renew(o.manager, o.client.id, id, {
          expiresOn: addDays(today, 365),
          alsoMoveClientContractEnd: 'true',
        });
        expect(res.status).toBe(400);
        expect((await readdir(uploadDir)).length).toBe(before);
        const row = await prisma.clientAgreement.findUniqueOrThrow({
          where: { id },
          select: {
            renewalStatus: true,
            _count: { select: { versions: true } },
          },
        });
        expect(row).toEqual({ renewalStatus: null, _count: { versions: 0 } });
        expect(day((await clientRow(o.client.id)).contractEndsOn)).toBe(
          addDays(today, 500),
        );
        expect(await changes(o.client.id)).toHaveLength(0);
      });

      it('keeps the roles and scope of renewing, and refuses a value that is not true or false', async () => {
        const o = await org();
        const id = await makeAgreement(o.manager, o.client.id);
        const fields = {
          expiresOn: addDays(today, 365),
          alsoMoveClientContractEnd: 'true',
        };
        expect((await renew(o.tl, o.client.id, id, fields)).status).toBe(403);
        expect((await renew(o.accounts, o.client.id, id, fields)).status).toBe(
          403,
        );
        expect((await renew(o.rec, o.client.id, id, fields)).status).toBe(403);
        expect((await renew(o.other, o.client.id, id, fields)).status).toBe(
          404,
        );
        const bad = await renew(o.manager, o.client.id, id, {
          ...fields,
          alsoMoveClientContractEnd: 'maybe',
        });
        expect(bad.status).toBe(400);
        expect((await clientRow(o.client.id)).contractEndsOn).toBeNull();
        expect(await changes(o.client.id)).toHaveLength(0);
      });
    });
  });

  describe('rate escalation', () => {
    const url = (clientId: string, id = '', tail = '') =>
      `/api/v1/clients/${clientId}/rate-escalations${id ? `/${id}` : ''}${tail}`;
    const percent = (nextOn: string, extra: object = {}) => ({
      kind: 'PERCENT',
      basisPoints: 500,
      nextOn,
      reason: 'Annual rate review.',
      ...extra,
    });

    it('schedules a percentage rise, shows when it is due and lists it for every reading role', async () => {
      const o = await org();
      const res = await post(
        o.manager,
        url(o.client.id),
        percent(addDays(today, 10)),
      );
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        kind: 'PERCENT',
        basisPoints: 500,
        status: 'ACTIVE',
        leadDays: 30,
        dueState: 'DUE',
        terms: null,
        lastProposal: null,
      });
      for (const cookie of [o.boss, o.manager, o.tl, o.accounts]) {
        const list = await get(cookie, url(o.client.id));
        expect(list.status).toBe(200);
        expect(list.body.total).toBe(1);
      }
      expect((await get(o.other, url(o.client.id))).status).toBe(404);
      expect((await get(o.rec, url(o.client.id))).status).toBe(403);
      const wl = await get(
        o.accounts,
        `/api/v1/rate-escalations?due=true&q=${encodeURIComponent(o.client.name)}`,
      );
      expect(wl.body.total).toBe(1);
      expect(wl.body.items[0].client.id).toBe(o.client.id);
    });

    it('a TL reads the schedule without the rise or the new terms (T-1767, D-2172, FLOW-016)', async () => {
      const o = await org();
      const made = await post(o.boss, url(o.client.id), {
        kind: 'FIXED_TERMS',
        nextOn: addDays(today, 40),
        reason: 'New rate card.',
        terms: { model: 'FLAT', feePaise: 4200000 },
      });
      expect(made.status).toBe(201);
      expect(made.body.terms).toMatchObject({ feePaise: 4200000 });
      const tlList = await get(o.tl, url(o.client.id));
      expect(tlList.status).toBe(200);
      expect(tlList.body.items[0]).toMatchObject({
        kind: 'FIXED_TERMS',
        basisPoints: null,
        terms: null,
        status: 'ACTIVE',
      });
      const tlWorklist = await get(
        o.tl,
        `/api/v1/rate-escalations?q=${encodeURIComponent(o.client.name)}`,
      );
      expect(tlWorklist.status).toBe(200);
      expect(tlWorklist.body.items[0]).toMatchObject({
        basisPoints: null,
        terms: null,
      });
      expect(JSON.stringify(tlWorklist.body)).not.toContain('4200000');
      for (const cookie of [o.manager, o.accounts]) {
        const list = await get(cookie, url(o.client.id));
        expect(list.body.items[0].terms).toMatchObject({ feePaise: 4200000 });
      }
      expect((await get(o.rec, url(o.client.id))).status).toBe(403);
      expect((await get(o.rec, `/api/v1/rate-escalations`)).status).toBe(403);
    });

    it('keeps scheduling to the Owner and the client Manager, one active schedule per client', async () => {
      const o = await org();
      const body = percent(addDays(today, 40));
      expect((await post(o.accounts, url(o.client.id), body)).status).toBe(403);
      expect((await post(o.tl, url(o.client.id), body)).status).toBe(403);
      expect((await post(o.other, url(o.client.id), body)).status).toBe(404);
      expect((await post(o.boss, url(o.client.id), body)).status).toBe(201);
      expect((await post(o.manager, url(o.client.id), body)).status).toBe(409);
    });

    it('refuses a schedule that does not fit its kind or starts in the past', async () => {
      const o = await org();
      const day = addDays(today, 40);
      const bad = [
        percent(addDays(today, -1)),
        { ...percent(day), basisPoints: undefined },
        { ...percent(day), basisPoints: 20_000 },
        { ...percent(day), terms: { model: 'FLAT', feePaise: 1 } },
        { kind: 'FIXED_TERMS', nextOn: day, reason: 'x' },
        {
          kind: 'FIXED_TERMS',
          nextOn: day,
          reason: 'x',
          terms: { model: 'FLAT', feePaise: 1_100_000 },
          repeatMonths: 12,
        },
        { ...percent(day), reason: '  ' },
      ];
      for (const body of bad) {
        const res = await post(o.manager, url(o.client.id), body);
        expect([res.status, JSON.stringify(body)]).toEqual([
          400,
          JSON.stringify(body),
        ]);
      }
      expect((await get(o.boss, url(o.client.id))).body.total).toBe(0);
    });

    it('keys each refusal of fixed terms by the property so a form shows it by the field (T-1120)', async () => {
      const o = await org();
      const day = addDays(today, 40);
      const fixed = (terms: object) => ({
        kind: 'FIXED_TERMS',
        nextOn: day,
        reason: 'x',
        terms,
      });
      const cases: [object, string][] = [
        [{ model: 'RETAINER' }, 'terms.feePaise'],
        [{ model: 'MARKUP', feeBasisPoints: 500 }, 'terms.feeBase'],
        [{ model: 'COST_PLUS', feeBase: 'GROSS_PAY' }, 'terms.feeBasisPoints'],
        [{ model: 'SLAB', slabs: [] }, 'terms.slabs'],
        [
          {
            model: 'MILESTONE',
            feePaise: 100,
            milestones: [{ label: 'a', afterDays: 0, shareBasisPoints: 5000 }],
          },
          'terms.milestones',
        ],
      ];
      for (const [terms, field] of cases) {
        const res = await post(o.manager, url(o.client.id), fixed(terms));
        expect([res.status, Object.keys(res.body.fields ?? {})]).toEqual([
          400,
          [field],
        ]);
      }
      const ok = await post(
        o.manager,
        url(o.client.id),
        fixed({
          model: 'MILESTONE',
          feePaise: 100_000,
          milestones: [
            { label: 'Joining', afterDays: 0, shareBasisPoints: 5000 },
            { label: 'After 90 days', afterDays: 90, shareBasisPoints: 5000 },
          ],
        }),
      );
      expect(ok.status).toBe(201);
    });

    it('proposes a PENDING revision from the schedule day without touching the rate in force, then moves a repeating schedule on', async () => {
      const o = await org();
      const day = addDays(today, 10);
      const made = await post(
        o.manager,
        url(o.client.id),
        percent(day, { repeatMonths: 12 }),
      );
      const res = await post(
        o.manager,
        url(o.client.id, made.body.id, '/propose'),
      );
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ACTIVE');
      expect(res.body.nextOn).toBe(
        `${Number(day.slice(0, 4)) + 1}${day.slice(4)}`,
      );
      expect(res.body.lastProposal).toMatchObject({ effectiveFrom: day });

      const revisions = await get(
        o.boss,
        `/api/v1/clients/${o.client.id}/fee-revisions?status=PENDING`,
      );
      expect(revisions.body.total).toBe(1);
      expect(revisions.body.items[0]).toMatchObject({
        id: res.body.lastProposal.revisionId,
        effectiveFrom: day,
        feePaise: 1_050_000,
        status: 'PENDING',
        requestedBy: { id: expect.any(String) },
      });
      // Nothing changed yet: the fee in force on the day is still the old one.
      const before = await get(
        o.boss,
        `/api/v1/clients/${o.client.id}/fee-revisions/in-force?on=${day}`,
      );
      expect(before.body.terms.feePaise).toBe(1_000_000);
      const client = await prisma.client.findUniqueOrThrow({
        where: { id: o.client.id },
        select: { feePaise: true },
      });
      expect(client.feePaise).toBe(1_000_000);

      // A person decides it; only then does the rate follow, from the day and not before.
      const approved = await post(
        o.boss,
        `/api/v1/clients/${o.client.id}/fee-revisions/${revisions.body.items[0].id}/approve`,
      );
      expect(approved.status).toBe(200);
      const onDay = await get(
        o.boss,
        `/api/v1/clients/${o.client.id}/fee-revisions/in-force?on=${day}`,
      );
      const dayBefore = await get(
        o.boss,
        `/api/v1/clients/${o.client.id}/fee-revisions/in-force?on=${addDays(day, -1)}`,
      );
      expect(onDay.body.terms.feePaise).toBe(1_050_000);
      expect(dayBefore.body.terms.feePaise).toBe(1_000_000);

      const trail = await get(
        o.manager,
        url(o.client.id, made.body.id, '/changes'),
      );
      expect(trail.body.items.map((i: { action: string }) => i.action)).toEqual(
        ['PROPOSED', 'CREATED'],
      );
      expect(trail.body.items[0].revisionId).toBe(
        res.body.lastProposal.revisionId,
      );
    });

    it('proposes fixed terms once and ends the schedule', async () => {
      const o = await org();
      const day = addDays(today, 5);
      const made = await post(o.boss, url(o.client.id), {
        kind: 'FIXED_TERMS',
        nextOn: day,
        reason: 'New rate card agreed.',
        terms: { model: 'FLAT', feePaise: 1_300_000 },
      });
      expect(made.status).toBe(201);
      expect(made.body.terms).toMatchObject({
        model: 'FLAT',
        feePaise: 1_300_000,
      });
      const res = await post(
        o.boss,
        url(o.client.id, made.body.id, '/propose'),
      );
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ENDED');
      expect(res.body.dueState).toBeNull();
      expect(
        (await post(o.boss, url(o.client.id, made.body.id, '/propose'))).status,
      ).toBe(409);
      const revisions = await get(
        o.boss,
        `/api/v1/clients/${o.client.id}/fee-revisions?status=PENDING`,
      );
      expect(revisions.body.items[0]).toMatchObject({
        feePaise: 1_300_000,
        effectiveFrom: day,
      });
      // The ended schedule is out of the default worklist and a new one may be scheduled.
      expect(
        (await post(o.boss, url(o.client.id), percent(addDays(today, 90))))
          .status,
      ).toBe(201);
    });

    it('refuses to propose before the lead window, with a revision already waiting, or for a day gone', async () => {
      const o = await org();
      const far = await post(
        o.manager,
        url(o.client.id),
        percent(addDays(today, 100)),
      );
      const early = await post(
        o.manager,
        url(o.client.id, far.body.id, '/propose'),
      );
      expect(early.status).toBe(409);
      expect(early.body.message).toMatch(/Not due yet/);
      expect(far.body.dueState).toBe('SCHEDULED');
      await post(o.manager, url(o.client.id, far.body.id, '/end'), {});

      const made = await post(
        o.manager,
        url(o.client.id),
        percent(addDays(today, 10)),
      );
      // A person's own revision is waiting, so the schedule cannot add a second.
      await post(o.manager, `/api/v1/clients/${o.client.id}/fee-revisions`, {
        model: 'FLAT',
        feePaise: 1_200_000,
        effectiveFrom: addDays(today, 20),
        reason: 'Manual ask.',
      }).expect(201);
      const blocked = await post(
        o.manager,
        url(o.client.id, made.body.id, '/propose'),
      );
      expect(blocked.status).toBe(409);
      expect(blocked.body.message).toMatch(/waiting for a decision/);
      const stillActive = await get(o.boss, url(o.client.id));
      expect(
        stillActive.body.items.find(
          (i: { id: string }) => i.id === made.body.id,
        ).nextOn,
      ).toBe(addDays(today, 10));
    });

    it('refuses an effective date earlier than the schedule day', async () => {
      const o = await org();
      const day = addDays(today, 10);
      const made = await post(o.manager, url(o.client.id), percent(day));
      const early = await post(
        o.manager,
        url(o.client.id, made.body.id, '/propose'),
        { effectiveFrom: addDays(today, 2) },
      );
      expect(early.status).toBe(400);
      expect(early.body.message).toMatch(/earlier than the schedule/);
      const later = await post(
        o.manager,
        url(o.client.id, made.body.id, '/propose'),
        { effectiveFrom: addDays(day, 3) },
      );
      expect(later.status).toBe(200);
    });

    it('does not list a schedule as ready while a revision waits for a decision', async () => {
      const o = await org();
      await post(o.manager, url(o.client.id), percent(addDays(today, 10)));
      const q = encodeURIComponent(o.client.name);
      const before = await get(
        o.boss,
        `/api/v1/rate-escalations?due=true&q=${q}`,
      );
      expect(before.body.total).toBe(1);
      await post(o.manager, `/api/v1/clients/${o.client.id}/fee-revisions`, {
        model: 'FLAT',
        feePaise: 1_200_000,
        effectiveFrom: addDays(today, 20),
        reason: 'Manual ask.',
      }).expect(201);
      const after = await get(
        o.boss,
        `/api/v1/rate-escalations?due=true&q=${q}`,
      );
      expect(after.body.total).toBe(0);
    });

    it('lets an overdue schedule propose from a day not in the past, and refuses a past day', async () => {
      const o = await org();
      const made = await post(
        o.manager,
        url(o.client.id),
        percent(addDays(today, 10)),
      );
      await prisma.clientRateEscalation.update({
        where: { id: made.body.id },
        data: {
          nextOn: new Date(`${addDays(today, -3)}T00:00:00Z`),
          proposeFrom: new Date(`${addDays(today, -33)}T00:00:00Z`),
        },
      });
      const overdue = await get(o.boss, url(o.client.id));
      expect(overdue.body.items[0].dueState).toBe('OVERDUE');
      const past = await post(
        o.manager,
        url(o.client.id, made.body.id, '/propose'),
      );
      expect(past.status).toBe(400);
      const ok = await post(
        o.manager,
        url(o.client.id, made.body.id, '/propose'),
        { effectiveFrom: addDays(today, 1) },
      );
      expect(ok.status).toBe(200);
      expect(ok.body.lastProposal.effectiveFrom).toBe(addDays(today, 1));
    });

    it('skips one occurrence or ends the schedule, each with an audit row, and refuses a second end', async () => {
      const o = await org();
      const day = addDays(today, 10);
      const made = await post(
        o.manager,
        url(o.client.id),
        percent(day, { repeatMonths: 6 }),
      );
      const skipped = await post(
        o.manager,
        url(o.client.id, made.body.id, '/skip'),
        { note: 'Client asked to wait.' },
      );
      expect(skipped.status).toBe(200);
      expect(skipped.body.status).toBe('ACTIVE');
      expect(skipped.body.nextOn > day).toBe(true);
      expect(
        await prisma.clientFeeRevision.count({
          where: { clientId: o.client.id, status: 'PENDING' },
        }),
      ).toBe(0);
      expect(
        (await post(o.accounts, url(o.client.id, made.body.id, '/end'))).status,
      ).toBe(403);
      const ended = await post(
        o.manager,
        url(o.client.id, made.body.id, '/end'),
        { note: 'Contract ended.' },
      );
      expect(ended.body.status).toBe('ENDED');
      expect(
        (await post(o.manager, url(o.client.id, made.body.id, '/end'))).status,
      ).toBe(409);
      const trail = await get(
        o.boss,
        url(o.client.id, made.body.id, '/changes'),
      );
      expect(trail.body.items.map((i: { action: string }) => i.action)).toEqual(
        ['ENDED', 'SKIPPED', 'CREATED'],
      );
    });

    it('rejects a rise that changes nothing in the terms in force', async () => {
      const o = await org();
      await prisma.client.update({
        where: { id: o.client.id },
        data: { feePaise: 10 },
      });
      const res = await post(
        o.manager,
        url(o.client.id),
        percent(addDays(today, 10), { basisPoints: 1 }),
      );
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/does not change/);
    });
  });
});
