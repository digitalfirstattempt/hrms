import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

describe('Requirement payout terms (e2e, T-1733)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const clientIds: string[] = [];
  const http = () => request(app.getHttpServer());
  const url = (id: string, rest = '') => `/api/v1/requirements/${id}${rest}`;
  const send = (
    method: 'put' | 'delete',
    cookie: string,
    path: string,
    body?: object,
  ) => {
    const r = http()
      [method](path)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch');
    return body ? r.send(body) : r;
  };
  const get = (cookie: string, path: string) =>
    http().get(path).set('Cookie', cookie);

  async function setup() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec1 = await createDeepa('RECRUITER', tl.id);
    const rec2 = await createDeepa('RECRUITER', tl.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa Traders',
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true },
    });
    clientIds.push(client.id);
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: 'Telecaller',
        openings: 2,
        createdById: manager.id,
      },
      select: { id: true },
    });
    for (const u of [rec1, rec2]) {
      await prisma.requirementAssignment.create({
        data: {
          requirementId: requirement.id,
          userId: u.id,
          assignedById: manager.id,
        },
      });
    }
    return {
      boss,
      manager,
      rec1,
      rec2,
      requirementId: requirement.id,
      managerCookie: await sessionFor(manager),
      rec1Cookie: await sessionFor(rec1),
      rec2Cookie: await sessionFor(rec2),
      tlCookie: await sessionFor(tl),
    };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const where = { requirement: { clientId: { in: clientIds } } };
    await prisma.requirementPayoutTermChange.deleteMany({ where });
    await prisma.requirementPayoutTerm.deleteMany({ where });
    await prisma.requirementAssignmentChange.deleteMany({ where });
    await prisma.requirementAssignment.deleteMany({ where });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('two recruiters hold different incentives; each sees only their own; the Manager sees both', async () => {
    const s = await setup();
    await send(
      'put',
      s.managerCookie,
      url(s.requirementId, `/assignments/${s.rec1.id}/payout-term`),
      {
        kind: 'FLAT_PER_JOINING',
        amountPaise: 500000,
      },
    ).expect(200);
    await send(
      'put',
      s.managerCookie,
      url(s.requirementId, `/assignments/${s.rec2.id}/payout-term`),
      {
        kind: 'CLOSURE_SLAB',
        slabs: [
          { fromJoinings: 3, amountPaise: 800000 },
          { fromJoinings: 1, amountPaise: 400000 },
        ],
      },
    ).expect(200);

    const all = await get(
      s.managerCookie,
      url(s.requirementId, '/payout-terms'),
    ).expect(200);
    expect(all.body.total).toBe(2);

    const one = await get(
      s.rec1Cookie,
      url(s.requirementId, '/payout-terms'),
    ).expect(200);
    expect(one.body.total).toBe(1);
    expect(one.body.items[0]).toMatchObject({
      kind: 'FLAT_PER_JOINING',
      amountPaise: 500000,
      user: { id: s.rec1.id },
    });

    const two = await get(
      s.rec2Cookie,
      url(s.requirementId, '/payout-terms'),
    ).expect(200);
    expect(two.body.items[0].slabs).toEqual([
      { fromJoinings: 1, amountPaise: 400000 },
      { fromJoinings: 3, amountPaise: 800000 },
    ]);
  });

  it('a recruiter or a Team Lead cannot set or clear a term (403), and a bad term is 400', async () => {
    const s = await setup();
    const path = url(s.requirementId, `/assignments/${s.rec1.id}/payout-term`);
    await send('put', s.rec1Cookie, path, {
      kind: 'FLAT_PER_JOINING',
      amountPaise: 1,
    }).expect(403);
    await send('put', s.tlCookie, path, {
      kind: 'FLAT_PER_JOINING',
      amountPaise: 1,
    }).expect(403);
    await send('delete', s.tlCookie, path).expect(403);
    await send('put', s.managerCookie, path, {
      kind: 'FLAT_PER_JOINING',
      amountPaise: 1,
      basisPoints: 5,
    }).expect(400);
    await send('put', s.managerCookie, path, {
      kind: 'PERCENT_OF_REVENUE',
      basisPoints: 20000,
    }).expect(400);
  });

  it('a person not on the requirement is 400, and a change is logged and cleared with the assignment', async () => {
    const s = await setup();
    const stranger = await createDeepa('RECRUITER', s.manager.id);
    await send(
      'put',
      s.managerCookie,
      url(s.requirementId, `/assignments/${stranger.id}/payout-term`),
      {
        kind: 'FLAT_PER_JOINING',
        amountPaise: 1000,
      },
    ).expect(400);

    const path = url(s.requirementId, `/assignments/${s.rec1.id}/payout-term`);
    await send('put', s.managerCookie, path, {
      kind: 'FLAT_PER_JOINING',
      amountPaise: 1000,
    }).expect(200);
    await send('put', s.managerCookie, path, {
      kind: 'PERCENT_OF_REVENUE',
      basisPoints: 500,
    }).expect(200);
    const changes = await prisma.requirementPayoutTermChange.findMany({
      where: { requirementId: s.requirementId, userId: s.rec1.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(changes).toHaveLength(2);
    expect(changes[1].fromValue).toMatchObject({ amountPaise: 1000 });
    expect(changes[1].toValue).toMatchObject({ basisPoints: 500 });

    await send(
      'delete',
      s.managerCookie,
      url(s.requirementId, `/assignments/${s.rec1.id}`),
    ).expect(200);
    expect(
      await prisma.requirementPayoutTerm.count({
        where: { requirementId: s.requirementId, userId: s.rec1.id },
      }),
    ).toBe(0);
    const after = await prisma.requirementPayoutTermChange.count({
      where: { requirementId: s.requirementId, userId: s.rec1.id },
    });
    expect(after).toBe(3);
  });

  it('same for all sets every assigned recruiter, refuses a TL, and a recruiter sees no fee', async () => {
    const s = await setup();
    const path = url(s.requirementId, '/payout-terms/same');
    const term = { kind: 'FLAT_PER_JOINING', amountPaise: 700000 };
    await send('put', s.tlCookie, path, { ...term, applyTo: 'ALL' }).expect(
      403,
    );
    await send('put', s.managerCookie, path, { ...term, applyTo: 'x' }).expect(
      400,
    );
    const ok = await send('put', s.managerCookie, path, {
      ...term,
      applyTo: 'ALL',
    }).expect(200);
    expect(ok.body.updated).toBe(2);
    for (const c of [s.rec1Cookie, s.rec2Cookie]) {
      const r = await get(c, url(s.requirementId, '/payout-terms')).expect(200);
      expect(r.body.total).toBe(1);
      expect(r.body.items[0].amountPaise).toBe(700000);
    }
    const req = await get(s.rec1Cookie, url(s.requirementId)).expect(200);
    expect(req.body).not.toHaveProperty('feePaise');
    expect(req.body).not.toHaveProperty('feePercentBp');
  });

  it('a requirement outside the Manager scope is 404', async () => {
    const s = await setup();
    const other = await createDeepa('MANAGER', s.boss.id);
    await send(
      'put',
      await sessionFor(other),
      url(s.requirementId, `/assignments/${s.rec1.id}/payout-term`),
      {
        kind: 'FLAT_PER_JOINING',
        amountPaise: 1000,
      },
    ).expect(404);
  });

  it('a vendor term needs the requirement shared with that vendor, and a recruiter never sees it', async () => {
    const s = await setup();
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa Staffing',
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: '9876543210',
        ownerId: s.manager.id,
        createdById: s.manager.id,
      },
      select: { id: true },
    });
    const path = url(s.requirementId, `/vendors/${vendor.id}/payout-term`);
    await send('put', s.managerCookie, path, {
      kind: 'FLAT_PER_JOINING',
      amountPaise: 300000,
    }).expect(400);
    await prisma.vendorRequirement.create({
      data: {
        vendorId: vendor.id,
        requirementId: s.requirementId,
        assignedById: s.manager.id,
      },
    });
    // Shared with no term yet: the Manager's read lists the vendor for a first term; a recruiter's never (T-2124).
    const before = await get(
      s.managerCookie,
      url(s.requirementId, '/payout-terms'),
    ).expect(200);
    expect(before.body.unsetVendors).toEqual([
      { id: vendor.id, name: 'Deepa Staffing' },
    ]);
    const recBefore = await get(
      s.rec1Cookie,
      url(s.requirementId, '/payout-terms'),
    ).expect(200);
    expect(recBefore.body.unsetVendors).toEqual([]);
    await send('put', s.managerCookie, path, {
      kind: 'FLAT_PER_JOINING',
      amountPaise: 300000,
    }).expect(200);

    const m = await get(
      s.managerCookie,
      url(s.requirementId, '/payout-terms'),
    ).expect(200);
    expect(
      m.body.items.some(
        (i: { vendor: { id: string } | null }) => i.vendor?.id === vendor.id,
      ),
    ).toBe(true);
    expect(m.body.unsetVendors).toEqual([]);
    const r = await get(
      s.rec1Cookie,
      url(s.requirementId, '/payout-terms'),
    ).expect(200);
    expect(r.body.total).toBe(0);

    await prisma.requirementPayoutTermChange.deleteMany({
      where: { vendorId: vendor.id },
    });
    await prisma.requirementPayoutTerm.deleteMany({
      where: { vendorId: vendor.id },
    });
    await prisma.vendorRequirement.deleteMany({
      where: { vendorId: vendor.id },
    });
    await prisma.vendor.delete({ where: { id: vendor.id } });
  });
});
