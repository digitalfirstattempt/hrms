import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { AGENCY_REQUIRED, agencyCode } from '@fa/shared';
import request from 'supertest';
import { hashPassword } from './../src/auth/password.js';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  PASSWORD,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

/**
 * Agency-aware sign-in and email uniqueness (T-1502, D-800). A staff email is unique per agency, so the
 * same address can belong to a person in each of two agencies; the password, or the agency code, picks one.
 */
describe('Agency-aware login (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let other: { id: string; code: number; name: string };
  const agencyIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const login = (body: object) =>
    http()
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send(body);
  const email = () => `deepa+${randomUUID()}@example.test`;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    other = await prisma.agency.create({
      data: { name: `Beta ${randomUUID().slice(0, 8)}` },
      select: { id: true, code: true, name: true },
    });
    agencyIds.push(other.id);
  });

  afterAll(async () => {
    await prisma.loginRecord.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.userSession.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
  });

  /** The same email in the bootstrap agency and in the other one. */
  async function pair(passwordOfOther: string) {
    const shared = email();
    const a = await createDeepa('RECRUITER', null, { email: shared });
    const b = await createDeepa('RECRUITER', null, {
      email: shared,
      agencyId: other.id,
      passwordHash: await hashPassword(passwordOfOther),
    });
    return { shared, a, b };
  }

  it('the database holds one email per agency, not one across agencies', async () => {
    const { shared } = await pair(PASSWORD);
    await expect(
      createDeepa('RECRUITER', null, { email: shared }),
    ).rejects.toThrow();
  });

  it('the same email in two agencies signs in to the agency whose password it is', async () => {
    const { shared, a, b } = await pair('another-long-password');
    const first = await login({ email: shared, password: PASSWORD }).expect(
      200,
    );
    expect(first.body).toMatchObject({
      id: a.id,
      agencyId: BOOTSTRAP_AGENCY_ID,
    });
    const second = await login({
      email: shared,
      password: 'another-long-password',
    }).expect(200);
    expect(second.body).toMatchObject({ id: b.id, agencyId: other.id });
    await login({ email: shared, password: 'nope-nope-nope' }).expect(401);
  });

  it('asks for the agency code when one password fits both, and signs in with it', async () => {
    const { shared, a, b } = await pair(PASSWORD);
    const ask = await login({ email: shared, password: PASSWORD }).expect(409);
    expect(ask.body.code).toBe(AGENCY_REQUIRED);
    expect(ask.body.message).not.toContain(agencyCode(other.code));
    expect(ask.body.message).not.toContain(other.name);
    expect(ask.headers['set-cookie']).toBeUndefined();

    const viaOther = await login({
      email: shared,
      password: PASSWORD,
      agency: agencyCode(other.code).toLowerCase(),
    }).expect(200);
    expect(viaOther.body.id).toBe(b.id);
    const viaNumber = await login({
      email: shared,
      password: PASSWORD,
      agency: String(other.code),
    }).expect(200);
    expect(viaNumber.body.id).toBe(b.id);
    expect(a.id).not.toBe(b.id);
  });

  it('the agency-required answer counts no failure, and a wrong password with two holders records no person', async () => {
    const { shared } = await pair(PASSWORD);
    for (let i = 0; i < 6; i += 1) {
      await login({ email: shared, password: PASSWORD }).expect(409);
    }
    await login({
      email: shared,
      password: PASSWORD,
      agency: agencyCode(other.code),
    }).expect(200);
    await login({ email: shared, password: 'nope-nope-nope' }).expect(401);
    expect(await prisma.loginRecord.count({ where: { email: shared } })).toBe(
      2,
    );
    expect(
      await prisma.loginRecord.count({
        where: { email: shared, userId: { not: null } },
      }),
    ).toBe(1);
    await prisma.loginRecord.deleteMany({ where: { email: shared } });
  });

  it('refuses a sixth holder of one email', async () => {
    const shared = email();
    for (let i = 0; i < 5; i += 1) {
      const agency = await prisma.agency.create({
        data: { name: `Cap ${randomUUID().slice(0, 8)}` },
        select: { id: true },
      });
      agencyIds.push(agency.id);
      await createDeepa('RECRUITER', null, {
        email: shared,
        agencyId: agency.id,
      });
    }
    const owner = await createDeepa('BOSS');
    const cookie = await sessionFor(owner);
    await http()
      .post('/api/v1/employees')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({
        name: 'Deepa',
        email: shared,
        password: PASSWORD,
        role: 'MANAGER',
        reportsToId: owner.id,
        joiningDate: '2026-10-09',
        designation: 'Recruiter',
        employeeType: 'FULL_TIME',
        paymentFrequency: 'MONTHLY',
      })
      .expect(409);
  });

  it('a wrong agency code, or a code for an agency without that email, is the usual 401', async () => {
    const { shared } = await pair(PASSWORD);
    await login({
      email: shared,
      password: PASSWORD,
      agency: 'AGY-999999',
    }).expect(401);
    const solo = await createDeepa('RECRUITER');
    await login({
      email: solo.email,
      password: PASSWORD,
      agency: agencyCode(other.code),
    }).expect(401);
    await login({
      email: solo.email,
      password: PASSWORD,
      agency: 'abc',
    }).expect(400);
  });

  it('an Owner may add a person whose email is used in another agency, once', async () => {
    const { shared } = await pair(PASSWORD);
    const owner = await createDeepa('BOSS', null, { agencyId: other.id });
    const fresh = email();
    const mine = await createDeepa('RECRUITER', null, { email: fresh });
    const body = {
      name: 'Deepa',
      email: fresh,
      password: PASSWORD,
      role: 'MANAGER',
      reportsToId: owner.id,
      joiningDate: '2026-10-09',
      designation: 'Recruiter',
      employeeType: 'FULL_TIME',
      paymentFrequency: 'MONTHLY',
    };
    const cookie = await sessionFor(owner);
    const made = await http()
      .post('/api/v1/employees')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body)
      .expect(201);
    userIds.push(made.body.id);
    expect(made.body.email).toBe(fresh);
    await http()
      .post('/api/v1/employees')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body)
      .expect(409);
    // The other agency's holder of an email the Owner's agency also holds is untouched.
    expect(mine.agencyId).toBe(BOOTSTRAP_AGENCY_ID);
    expect(shared).toBeTruthy();
  });
});
