import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { hashPassword } from './../src/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  acceptedAgreement,
} from './helpers.js';

const PASSWORD = 'vendor-horse-battery';
const NEW_PASSWORD = 'seat-new-password-1';

function randomPhone(): string {
  return `6${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

type Seat = {
  id: string;
  name: string;
  email: string;
  disabled: boolean;
  submissionsCount: number;
};
type SeatEvent = {
  seatId: string;
  seatName: string;
  kind: string;
  actorKind: 'VENDOR' | 'STAFF';
  actorName: string;
};

// T-1140 (D-430 to D-432): staff (Owner, Manager in `vendorScope`) see a vendor's recruiter seats, switch one off and
// on, reset its password and read the seat audit trail; a vendor candidate names the seat that added it.
describe('Staff view of vendor recruiter seats (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const vendorIds: string[] = [];
  const http = () => request(app.getHttpServer());

  /** A vendor owned by `ownerId` with a main login and `seats` recruiter seats made the way the portal does. */
  async function vendorWithSeats(ownerId: string, seatNames: string[]) {
    const mainEmail = `main+${randomUUID()}@agency.test`;
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId,
        createdById: ownerId,
        agreementAcceptances: await acceptedAgreement(prisma, ownerId),
        logins: {
          create: {
            email: mainEmail,
            isMain: true,
            passwordHash: await hashPassword(PASSWORD),
            createdById: ownerId,
          },
        },
      },
      select: { id: true, logins: { select: { id: true } } },
    });
    vendorIds.push(vendor.id);
    const mainId = vendor.logins[0].id;
    const main = (await portalSignIn(mainEmail)).cookie;
    const seats: { id: string; email: string; name: string }[] = [];
    for (const name of seatNames) {
      const email = `seat+${randomUUID()}@agency.test`;
      const res = await portalPost(main, '/seats', {
        name,
        email,
        password: PASSWORD,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      seats.push({ id: (res.body as Seat).id, email, name });
    }
    return { id: vendor.id, mainId, mainEmail, main, seats };
  }

  async function portalSignIn(email: string, password = PASSWORD) {
    const res = await http()
      .post('/api/v1/vendor-portal/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password });
    if (res.status !== 200) return { status: res.status, cookie: '' };
    const header = res.headers['set-cookie'] as unknown as string[];
    return {
      status: 200,
      cookie: header
        .find((c) => c.startsWith('fa_vendor_session='))!
        .split(';')[0],
    };
  }
  const portalPost = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1/vendor-portal${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  const staffGet = async (user: { id: string; email: string }, path: string) =>
    http()
      .get(`/api/v1/vendors${path}`)
      .set('Cookie', await sessionFor(user));
  const staffPost = async (
    user: { id: string; email: string },
    path: string,
    body: object = {},
  ) =>
    http()
      .post(`/api/v1/vendors${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send(body);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const candidates = await prisma.candidate.findMany({
      where: { vendorId: { in: vendorIds } },
      select: { id: true },
    });
    await prisma.candidate.deleteMany({
      where: { id: { in: candidates.map((c) => c.id) } },
    });
    await prisma.vendorSeatEvent.deleteMany({
      where: { seat: { vendorId: { in: vendorIds } } },
    });
    await prisma.vendorUser.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendorAgreementAcceptance.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('the Owner and the vendor’s Manager list its seats, paged, with no hash; a vendor with no seats gets an empty page', async () => {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const v = await vendorWithSeats(manager.id, ['One', 'Two']);
    const empty = await vendorWithSeats(manager.id, []);

    for (const who of [boss, manager]) {
      const res = await staffGet(who, `/${v.id}/seats?pageSize=1`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ total: 2, page: 1, pageSize: 1 });
      expect(res.body.items).toHaveLength(1);
      expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|argon/);
    }
    const second = await staffGet(boss, `/${v.id}/seats?page=2&pageSize=1`);
    expect(second.body.items).toHaveLength(1);
    const all = await staffGet(boss, `/${v.id}/seats?q=two`);
    expect((all.body as { items: Seat[] }).items.map((s) => s.name)).toEqual([
      'Two',
    ]);
    // The vendor's main login is not a seat.
    const everything = await staffGet(boss, `/${v.id}/seats`);
    expect(
      (everything.body as { items: Seat[] }).items.some(
        (s) => s.email === v.mainEmail,
      ),
    ).toBe(false);

    const none = await staffGet(manager, `/${empty.id}/seats`);
    expect(none.body).toMatchObject({ items: [], total: 0 });
    const noEvents = await staffGet(manager, `/${empty.id}/seats/events`);
    expect(noEvents.body).toMatchObject({ items: [], total: 0 });
  });

  it('a Manager of another vendor gets 404 on every route and nothing changes', async () => {
    const boss = await createDeepa('BOSS');
    const mine = await createDeepa('MANAGER', boss.id);
    const other = await createDeepa('MANAGER', boss.id);
    const v = await vendorWithSeats(mine.id, ['One']);
    const seat = v.seats[0];

    expect((await staffGet(other, `/${v.id}/seats`)).status).toBe(404);
    expect((await staffGet(other, `/${v.id}/seats/events`)).status).toBe(404);
    for (const verb of ['disable', 'enable']) {
      expect(
        (await staffPost(other, `/${v.id}/seats/${seat.id}/${verb}`)).status,
        verb,
      ).toBe(404);
    }
    expect(
      (
        await staffPost(other, `/${v.id}/seats/${seat.id}/password`, {
          password: NEW_PASSWORD,
        })
      ).status,
    ).toBe(404);
    expect((await portalSignIn(seat.email)).status).toBe(200);
    expect(
      await prisma.vendorSeatEvent.count({
        where: { seatId: seat.id, staffActorId: { not: null } },
      }),
    ).toBe(0);
  });

  it('a seat is only reachable through its own vendor; the main login id and a made-up id are 404', async () => {
    const boss = await createDeepa('BOSS');
    const a = await vendorWithSeats(boss.id, ['A']);
    const b = await vendorWithSeats(boss.id, ['B']);
    // vendor A's path with vendor B's seat
    expect(
      (await staffPost(boss, `/${a.id}/seats/${b.seats[0].id}/disable`)).status,
    ).toBe(404);
    expect(
      (await staffPost(boss, `/${a.id}/seats/${a.mainId}/disable`)).status,
    ).toBe(404);
    expect(
      (await staffPost(boss, `/${a.id}/seats/${randomUUID()}/enable`)).status,
    ).toBe(404);
    expect((await staffGet(boss, `/${randomUUID()}/seats`)).status).toBe(404);
    expect((await staffGet(boss, `/not-a-uuid/seats`)).status).toBe(400);
    expect(
      (await prisma.vendorUser.findUniqueOrThrow({ where: { id: a.mainId } }))
        .disabledAt,
    ).toBeNull();
    expect(
      (
        await prisma.vendorUser.findUniqueOrThrow({
          where: { id: b.seats[0].id },
        })
      ).disabledAt,
    ).toBeNull();
    // The audit filter only shows a seat of the path's vendor.
    const events = await staffGet(
      boss,
      `/${a.id}/seats/events?seatId=${b.seats[0].id}`,
    );
    expect(events.body.total).toBe(0);
  });

  it('Team Lead, Recruiter and Accounts are refused (403) on every route', async () => {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const v = await vendorWithSeats(manager.id, ['One']);
    const seat = v.seats[0];
    for (const who of [tl, recruiter, accounts]) {
      expect((await staffGet(who, `/${v.id}/seats`)).status).toBe(403);
      expect((await staffGet(who, `/${v.id}/seats/events`)).status).toBe(403);
      for (const verb of ['disable', 'enable']) {
        expect(
          (await staffPost(who, `/${v.id}/seats/${seat.id}/${verb}`)).status,
        ).toBe(403);
      }
      expect(
        (
          await staffPost(who, `/${v.id}/seats/${seat.id}/password`, {
            password: NEW_PASSWORD,
          })
        ).status,
      ).toBe(403);
    }
    expect((await portalSignIn(seat.email)).status).toBe(200);
  });

  it('writes need X-Requested-With and a valid password', async () => {
    const boss = await createDeepa('BOSS');
    const v = await vendorWithSeats(boss.id, ['One']);
    const cookie = await sessionFor(boss);
    await http()
      .post(`/api/v1/vendors/${v.id}/seats/${v.seats[0].id}/disable`)
      .set('Cookie', cookie)
      .expect(403);
    const short = await staffPost(
      boss,
      `/${v.id}/seats/${v.seats[0].id}/password`,
      { password: 'short' },
    );
    expect(short.status).toBe(400);
    const extra = await staffPost(
      boss,
      `/${v.id}/seats/${v.seats[0].id}/password`,
      { password: NEW_PASSWORD, vendorId: randomUUID() },
    );
    expect(extra.status).toBe(400);
  });

  it('switching a seat off ends its session and sign-in; switching it on restores sign-in; each writes a staff event', async () => {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const v = await vendorWithSeats(manager.id, ['One', 'Two']);
    const [one, two] = v.seats;
    const oneCookie = (await portalSignIn(one.email)).cookie;
    const twoCookie = (await portalSignIn(two.email)).cookie;
    await http()
      .get('/api/v1/vendor-portal/submissions')
      .set('Cookie', oneCookie)
      .expect(200);

    const off = await staffPost(manager, `/${v.id}/seats/${one.id}/disable`);
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ id: one.id, disabled: true });
    // Its open session ends, it cannot sign in, the other seat and the main login are untouched.
    await http()
      .get('/api/v1/vendor-portal/submissions')
      .set('Cookie', oneCookie)
      .expect(401);
    expect((await portalSignIn(one.email)).status).toBe(401);
    await http()
      .get('/api/v1/vendor-portal/submissions')
      .set('Cookie', twoCookie)
      .expect(200);
    expect((await portalSignIn(v.mainEmail)).status).toBe(200);

    const on = await staffPost(boss, `/${v.id}/seats/${one.id}/enable`);
    expect(on.body).toMatchObject({ id: one.id, disabled: false });
    expect((await portalSignIn(one.email)).status).toBe(200);

    const rows = await prisma.vendorSeatEvent.findMany({
      where: { seatId: one.id, staffActorId: { not: null } },
      orderBy: { createdAt: 'asc' },
    });
    expect(rows.map((r) => [r.kind, r.staffActorId, r.actorId])).toEqual([
      ['DISABLED', manager.id, null],
      ['ENABLED', boss.id, null],
    ]);
  });

  it('a password reset ends the seat’s sessions, the old password stops working and the new one works', async () => {
    const boss = await createDeepa('BOSS');
    const v = await vendorWithSeats(boss.id, ['One']);
    const seat = v.seats[0];
    const cookie = (await portalSignIn(seat.email)).cookie;
    const res = await staffPost(boss, `/${v.id}/seats/${seat.id}/password`, {
      password: NEW_PASSWORD,
    });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain(NEW_PASSWORD);
    await http()
      .get('/api/v1/vendor-portal/submissions')
      .set('Cookie', cookie)
      .expect(401);
    expect((await portalSignIn(seat.email, PASSWORD)).status).toBe(401);
    expect((await portalSignIn(seat.email, NEW_PASSWORD)).status).toBe(200);
    const event = await prisma.vendorSeatEvent.findFirstOrThrow({
      where: { seatId: seat.id, kind: 'PASSWORD_RESET' },
    });
    expect(event).toMatchObject({ staffActorId: boss.id, actorId: null });
  });

  it('the audit trail lists vendor and staff actions newest first, paged, filterable by seat', async () => {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const v = await vendorWithSeats(manager.id, ['One', 'Two']);
    const [one, two] = v.seats;
    await staffPost(manager, `/${v.id}/seats/${one.id}/disable`).then((r) =>
      expect(r.status).toBe(200),
    );
    await portalPost(v.main, `/seats/${two.id}/password`, {
      password: NEW_PASSWORD,
    }).then((r) => expect(r.status).toBe(200));

    const res = await staffGet(manager, `/${v.id}/seats/events?pageSize=10`);
    expect(res.status).toBe(200);
    const items = (res.body as { items: SeatEvent[] }).items;
    expect(res.body.total).toBe(4);
    expect(items.map((e) => [e.seatName, e.kind, e.actorKind])).toEqual([
      ['Two', 'PASSWORD_RESET', 'VENDOR'],
      ['One', 'DISABLED', 'STAFF'],
      ['Two', 'CREATED', 'VENDOR'],
      ['One', 'CREATED', 'VENDOR'],
    ]);
    expect(items[0].actorName).toBe(v.mainEmail);
    expect(items[1].actorName).toBe('Deepa');

    const paged = await staffGet(
      boss,
      `/${v.id}/seats/events?pageSize=3&page=2`,
    );
    expect(paged.body).toMatchObject({ total: 4, page: 2, pageSize: 3 });
    expect(paged.body.items).toHaveLength(1);
    const one_ = await staffGet(boss, `/${v.id}/seats/events?seatId=${one.id}`);
    expect(
      (one_.body as { items: SeatEvent[] }).items.map((e) => e.kind),
    ).toEqual(['DISABLED', 'CREATED']);
  });

  it('a staff switch-off shows in the Audit Center with the staff member as actor', async () => {
    const boss = await createDeepa('BOSS');
    const v = await vendorWithSeats(boss.id, ['One']);
    await staffPost(boss, `/${v.id}/seats/${v.seats[0].id}/disable`).then((r) =>
      expect(r.status).toBe(200),
    );
    const res = await http()
      .get(`/api/v1/audit-events?area=VENDORS&actorId=${boss.id}`)
      .set('Cookie', await sessionFor(boss))
      .expect(200);
    const rows = (
      res.body as { items: { action: string; actorId: string | null }[] }
    ).items;
    expect(rows.some((r) => r.action === 'Vendor seat disabled')).toBe(true);
  });

  it('an archived vendor’s seats can be read but not changed', async () => {
    const boss = await createDeepa('BOSS');
    const v = await vendorWithSeats(boss.id, ['One']);
    await prisma.vendor.update({
      where: { id: v.id },
      data: { archivedAt: new Date() },
    });
    expect((await staffGet(boss, `/${v.id}/seats`)).body.total).toBe(1);
    expect(
      (await staffPost(boss, `/${v.id}/seats/${v.seats[0].id}/disable`)).status,
    ).toBe(404);
  });

  it('a vendor candidate names the seat that added it; the main login’s and staff candidates have none', async () => {
    const boss = await createDeepa('BOSS');
    const v = await vendorWithSeats(boss.id, ['Seat Deepa']);
    const seatCookie = (await portalSignIn(v.seats[0].email)).cookie;
    const submit = (cookie: string) =>
      portalPost(cookie, '/submissions', {
        name: 'Deepa',
        phone: randomPhone(),
        email: `deepa+${randomUUID()}@candidate.test`,
        currentLocation: 'Pune',
        experienceMonths: 30,
        currentCtcPaise: 24_000_000,
        expectedCtcPaise: 30_000_000,
        noticePeriodDays: 15,
        consent: true,
      });
    const bySeat = await submit(seatCookie);
    const byMain = await submit(v.main);
    expect(bySeat.status, JSON.stringify(bySeat.body)).toBe(201);
    expect(byMain.status).toBe(201);

    const owner = await sessionFor(boss);
    const read = async (id: string) =>
      http().get(`/api/v1/candidates/${id}`).set('Cookie', owner).expect(200);
    expect((await read(bySeat.body.id)).body.vendorSeat).toEqual({
      id: v.seats[0].id,
      name: 'Seat Deepa',
    });
    expect((await read(byMain.body.id)).body.vendorSeat).toBeNull();
    const list = await http()
      .get(`/api/v1/candidates?q=${encodeURIComponent('Deepa')}&pageSize=100`)
      .set('Cookie', owner)
      .expect(200);
    const found = (
      list.body as {
        items: { id: string; vendorSeat: { name: string } | null }[];
      }
    ).items.find((c) => c.id === bySeat.body.id);
    expect(found?.vendorSeat?.name).toBe('Seat Deepa');
    // A candidate staff added has none.
    const own = await http()
      .post('/api/v1/candidates')
      .set('Cookie', owner)
      .set('X-Requested-With', 'fetch')
      .send({
        name: 'Deepa',
        phone: randomPhone(),
        email: `deepa+${randomUUID()}@candidate.test`,
      });
    expect(own.status, JSON.stringify(own.body)).toBe(201);
    expect(own.body.vendorSeat).toBeNull();
    await prisma.candidate.delete({ where: { id: own.body.id } });
  });

  it('only the Owner and Manager see the seat on a candidate; Team Lead and Recruiter get null', async () => {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const v = await vendorWithSeats(manager.id, ['Seat Deepa']);
    const seatCookie = (await portalSignIn(v.seats[0].email)).cookie;
    const submit = async () => {
      const res = await portalPost(seatCookie, '/submissions', {
        name: 'Deepa',
        phone: randomPhone(),
        email: `deepa+${randomUUID()}@candidate.test`,
        currentLocation: 'Pune',
        experienceMonths: 30,
        currentCtcPaise: 24_000_000,
        expectedCtcPaise: 30_000_000,
        noticePeriodDays: 15,
        consent: true,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return (res.body as { id: string }).id;
    };
    // One candidate stays with the vendor's Manager (who owns it), one is handed to the Recruiter.
    const managed = await submit();
    const handed = await submit();
    await prisma.candidate.update({
      where: { id: handed },
      data: { ownerId: recruiter.id },
    });
    const read = async (user: { id: string; email: string }, id: string) =>
      http()
        .get(`/api/v1/candidates/${id}`)
        .set('Cookie', await sessionFor(user));
    for (const who of [boss, manager]) {
      const res = await read(who, managed);
      expect(res.status).toBe(200);
      expect(res.body.vendorSeat).toEqual({
        id: v.seats[0].id,
        name: 'Seat Deepa',
      });
    }
    expect((await read(boss, handed)).body.vendorSeat).toMatchObject({
      name: 'Seat Deepa',
    });
    for (const who of [tl, recruiter]) {
      const res = await read(who, handed);
      expect(res.status).toBe(200);
      expect(res.body.vendor).toMatchObject({ id: v.id });
      expect(res.body.vendorSeat).toBeNull();
      expect(JSON.stringify(res.body)).not.toContain('Seat Deepa');
      const list = await http()
        .get(`/api/v1/candidates?pageSize=100`)
        .set('Cookie', await sessionFor(who))
        .expect(200);
      const row = (
        list.body as { items: { id: string; vendorSeat: unknown }[] }
      ).items.find((c) => c.id === handed);
      expect(row?.vendorSeat).toBeNull();
    }
  });
});
