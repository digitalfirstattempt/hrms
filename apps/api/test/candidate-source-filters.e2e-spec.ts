import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, yearsBefore } from '@fa/shared';
import request from 'supertest';
import { indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/**
 * Candidate source, gender and age (T-2056, audit FLOW-027): the source saves and filters, a vendor's candidate is a
 * vendor candidate for good, gender and age narrow the list, and the import maps the three new columns.
 */
describe('Candidate source, gender and age (e2e, T-2056)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const vendorIds: string[] = [];
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.candidateConsentEvent.deleteMany({ where: mine });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  async function recruiter() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    return { boss, manager, rec, cookie: await sessionFor(rec) };
  }

  function add(cookie: string, body: object) {
    return http()
      .post('/api/v1/candidates')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({ name: 'Deepa', phone: randomPhone(), ...body });
  }

  async function ids(cookie: string, query: string): Promise<string[]> {
    const res = await http()
      .get(`/api/v1/candidates?pageSize=100&${query}`)
      .set('Cookie', cookie);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return (res.body.items as { id: string }[]).map((c) => c.id).sort();
  }

  it('saves, edits and filters by source', async () => {
    const { cookie } = await recruiter();
    const referral = await add(cookie, { source: 'REFERRAL' }).expect(201);
    expect(referral.body.source).toBe('REFERRAL');
    const none = await add(cookie, {}).expect(201);
    expect(none.body.source).toBeNull();
    expect(await ids(cookie, 'source=REFERRAL')).toEqual([referral.body.id]);
    const edited = await http()
      .patch(`/api/v1/candidates/${none.body.id}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({ source: 'WALK_IN' })
      .expect(200);
    expect(edited.body.source).toBe('WALK_IN');
    expect(await ids(cookie, 'source=WALK_IN')).toEqual([none.body.id]);
    await add(cookie, { source: 'NEWSPAPER' }).expect(400);
  });

  it('keeps a vendor’s candidate on Vendor', async () => {
    const { boss, manager, rec, cookie } = await recruiter();
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    vendorIds.push(vendor.id);
    const sent = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: randomPhone(),
        ownerId: rec.id,
        vendorId: vendor.id,
        vendorConsentAt: new Date(),
        source: 'VENDOR',
      },
      select: { id: true },
    });
    const res = await http()
      .patch(`/api/v1/candidates/${sent.id}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({ source: 'REFERRAL' })
      .expect(400);
    expect(res.body.message).toBe(
      'A candidate a vendor sent keeps Vendor as the source.',
    );
    expect(await ids(cookie, 'source=VENDOR')).toEqual([sent.id]);
  });

  it('filters by gender and by age on today’s India day', async () => {
    const { cookie } = await recruiter();
    const today = indiaDay(new Date());
    // Exactly 25 today, 25 tomorrow (so 24 today), and 40.
    const turned25 = await add(cookie, {
      gender: 'FEMALE',
      dateOfBirth: yearsBefore(today, 25),
    }).expect(201);
    const day = new Date(`${yearsBefore(today, 25)}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() + 1);
    const still24 = await add(cookie, {
      gender: 'MALE',
      dateOfBirth: day.toISOString().slice(0, 10),
    }).expect(201);
    const forty = await add(cookie, {
      gender: 'FEMALE',
      dateOfBirth: yearsBefore(today, 40),
    }).expect(201);
    const unknown = await add(cookie, { gender: 'OTHER' }).expect(201);
    const sorted = (...v: string[]) => [...v].sort();

    expect(await ids(cookie, 'gender=FEMALE')).toEqual(
      sorted(turned25.body.id, forty.body.id),
    );
    expect(await ids(cookie, 'gender=OTHER')).toEqual([unknown.body.id]);
    expect(await ids(cookie, 'minAge=25')).toEqual(
      sorted(turned25.body.id, forty.body.id),
    );
    expect(await ids(cookie, 'maxAge=24')).toEqual([still24.body.id]);
    expect(await ids(cookie, 'minAge=25&maxAge=25')).toEqual([
      turned25.body.id,
    ]);
    expect(await ids(cookie, 'minAge=20&maxAge=30&gender=FEMALE')).toEqual([
      turned25.body.id,
    ]);
    const upsideDown = await http()
      .get('/api/v1/candidates?minAge=40&maxAge=30')
      .set('Cookie', cookie)
      .expect(400);
    expect(upsideDown.body.fields.maxAge).toEqual([
      'The lowest age cannot be above the highest age.',
    ]);
    await http()
      .get('/api/v1/candidates?minAge=-1')
      .set('Cookie', cookie)
      .expect(400);
    await http()
      .get('/api/v1/candidates?gender=X')
      .set('Cookie', cookie)
      .expect(400);
  });

  it('imports date of birth, gender and source, and rejects a bad cell', async () => {
    const { cookie } = await recruiter();
    const good = randomPhone();
    const bad = randomPhone();
    const csv = [
      'Name,Mobile,DOB,Gender,Source',
      `Deepa,${good},10/03/1995,F,Walk-in`,
      `Deepa,${bad},10/03/1995,F,Newspaper`,
    ].join('\n');
    const res = await http()
      .post('/api/v1/candidates/import')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .field(
        'mapping',
        JSON.stringify({
          name: 'Name',
          phone: 'Mobile',
          dateOfBirth: 'DOB',
          gender: 'Gender',
          source: 'Source',
        }),
      )
      .attach('file', Buffer.from(csv), 'candidates.csv');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.imported).toBe(1);
    expect(res.body.rejected).toMatchObject([
      { row: 3, code: 'INVALID', reason: expect.stringMatching(/Source/) },
    ]);
    const saved = await prisma.candidate.findFirstOrThrow({
      where: { phone: good, agencyId: BOOTSTRAP_AGENCY_ID },
      select: { dateOfBirth: true, gender: true, source: true },
    });
    expect(saved).toMatchObject({ gender: 'FEMALE', source: 'WALK_IN' });
    expect(saved.dateOfBirth?.toISOString().slice(0, 10)).toBe('1995-03-10');

    const preview = await http()
      .post('/api/v1/candidates/import/preview')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', Buffer.from(csv), 'candidates.csv')
      .expect(200);
    expect(preview.body.suggestedMapping).toMatchObject({
      dateOfBirth: 'DOB',
      gender: 'Gender',
      source: 'Source',
    });
  });
});
