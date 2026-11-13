import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  changeBehindLock,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

const LEAD_PHONE_TAKEN = 'A lead with this phone number already exists.';
const randomPhone = () =>
  `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

type Imported = {
  imported: number;
  rejected: { row: number; phone: string; reason: string; code?: string }[];
};

/** Leads: CSV edge cases, row validation, the phone rule on edit and the races on edit and convert. */
describe('Leads coverage (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let tl: TestUser;
  let otherTl: TestUser;
  let recruiter: TestUser;
  let accounts: TestUser;
  const c: Record<string, string> = {};

  const http = () => request(app.getHttpServer());
  const send = (
    method: 'get' | 'post' | 'patch',
    cookie: string,
    path: string,
    body?: object,
  ) => {
    const req = http()[method](`/api/v1${path}`).set('Cookie', cookie);
    return method === 'get'
      ? req
      : req.set('X-Requested-With', 'fetch').send(body ?? {});
  };
  const importCsv = (cookie: string, content: string | Buffer) =>
    http()
      .post('/api/v1/leads/import')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', Buffer.from(content), 'leads.csv');

  async function makeLead(owner: TestUser, phone = randomPhone()) {
    return prisma.lead.create({
      data: {
        agencyId,
        name: 'Deepa',
        phone,
        source: 'NAUKRI',
        ownerId: owner.id,
      },
      select: { id: true, phone: true },
    });
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = (
      await prisma.agency.create({
        data: { name: `Deepa Leads Coverage ${randomUUID().slice(0, 8)}` },
      })
    ).id;
    const here = { agencyId };
    boss = await createDeepa('BOSS', null, here);
    manager = await createDeepa('MANAGER', boss.id, here);
    tl = await createDeepa('TL', manager.id, here);
    otherTl = await createDeepa('TL', manager.id, here);
    recruiter = await createDeepa('RECRUITER', tl.id, here);
    accounts = await createDeepa('ACCOUNTS', manager.id, here);
    c.boss = await sessionFor(boss);
    c.manager = await sessionFor(manager);
    c.tl = await sessionFor(tl);
    c.otherTl = await sessionFor(otherTl);
    c.recruiter = await sessionFor(recruiter);
    c.accounts = await sessionFor(accounts);
  });

  afterAll(async () => {
    const leads = await prisma.lead.findMany({
      where: { agencyId },
      select: { candidateId: true },
    });
    await prisma.lead.deleteMany({ where: { agencyId } });
    await prisma.candidate.deleteMany({
      where: {
        id: {
          in: leads.flatMap((l) => (l.candidateId ? [l.candidateId] : [])),
        },
      },
    });
    await prisma.candidate.deleteMany({ where: { agencyId } });
    for (const role of ['RECRUITER', 'ACCOUNTS', 'TL', 'MANAGER'] as const) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.delete({ where: { id: agencyId } });
    await app.close();
  });

  describe('import files', () => {
    it('refuses an empty file, a header with no rows, an unclosed quote and missing columns, each with 400', async () => {
      const empty = await importCsv(c.tl, '').expect(400);
      expect(empty.body.message).toEqual(expect.stringContaining('no'));
      const headerOnly = await importCsv(c.tl, 'name,phone,source').expect(400);
      expect(headerOnly.body.message).toEqual(empty.body.message);
      const unclosed = await importCsv(
        c.tl,
        `name,phone,source\n"Deepa,${randomPhone()},Naukri`,
      ).expect(400);
      expect(unclosed.body.message).not.toEqual(empty.body.message);
      const one = await importCsv(
        c.tl,
        `name,phone\nDeepa,${randomPhone()}`,
      ).expect(400);
      expect(one.body.message).toContain('missing column: source.');
      const several = await importCsv(c.tl, 'email,notes\nx,y').expect(400);
      expect(several.body.message).toContain(
        'missing columns: name, phone, source.',
      );
      expect(await prisma.lead.count({ where: { ownerId: tl.id } })).toBe(0);
    });

    it('reads a file with a byte-order mark, blank lines and short rows, and says what is wrong with each bad row', async () => {
      const good = randomPhone();
      const short = randomPhone();
      const body = Buffer.concat([
        Buffer.from([0xef, 0xbb, 0xbf]),
        Buffer.from(
          [
            'Name,Phone,Source,Experience_Months',
            '',
            `Deepa,${good},Naukri,18`,
            `Deepa,${short},LinkedIn`,
            'Deepa,12345,Naukri,',
            `Deepa,${randomPhone()},Billboard,`,
            `Deepa,${randomPhone()},,`,
            `Deepa,${randomPhone()},Naukri,many`,
            `Deepa,${randomPhone()},Naukri,-4`,
          ].join('\n'),
        ),
      ]);
      const res = await importCsv(c.tl, body).expect(200);
      const out = res.body as Imported;
      expect(out.imported).toBe(2);
      const byRow = new Map(out.rejected.map((r) => [r.row, r]));
      expect(byRow.get(5)).toMatchObject({ code: 'INVALID_PHONE' });
      expect(byRow.get(6)!.reason).toContain(
        '"Billboard" is not a known source.',
      );
      expect(byRow.get(7)!.reason).toContain('The source is empty.');
      expect(byRow.get(8)!.reason.length).toBeGreaterThan(0);
      expect(byRow.get(9)!.reason.length).toBeGreaterThan(0);
      const saved = await prisma.lead.findMany({
        where: { ownerId: tl.id, phone: { in: [good, short] } },
        select: { phone: true, experienceMonths: true },
      });
      expect(saved.find((l) => l.phone === good)!.experienceMonths).toBe(18);
      expect(saved.find((l) => l.phone === short)!.experienceMonths).toBeNull();
    });

    it('reports a phone twice in one file and a phone another lead holds, and refuses TL-less roles', async () => {
      const dup = randomPhone();
      const held = (await makeLead(otherTl)).phone;
      const res = await importCsv(
        c.tl,
        [
          'name,phone,source',
          `Deepa,${dup},Naukri`,
          `Deepa,${dup},Naukri`,
          `Deepa,${held},Naukri`,
        ].join('\n'),
      ).expect(200);
      const out = res.body as Imported;
      expect(out.imported).toBe(1);
      expect(out.rejected.map((r) => r.row).sort()).toEqual([3, 4]);
      expect(out.rejected.find((r) => r.row === 4)!.reason).toBe(
        LEAD_PHONE_TAKEN,
      );
      for (const role of ['recruiter', 'accounts']) {
        await importCsv(c[role]!, 'name,phone,source\nDeepa,9,Naukri').expect(
          403,
        );
      }
    });
  });

  describe('edit and convert', () => {
    it("keeps a lead's own phone on edit, refuses another lead's (409) and one that is not a phone (400)", async () => {
      const mine = await makeLead(tl);
      const theirs = await makeLead(otherTl);
      await send('patch', c.tl, `/leads/${mine.id}`, {
        phone: mine.phone,
        name: 'Deepa Renamed',
      }).expect(200);
      const clash = await send('patch', c.tl, `/leads/${mine.id}`, {
        phone: theirs.phone,
      }).expect(409);
      expect(clash.body.message).toBe(LEAD_PHONE_TAKEN);
      await send('patch', c.tl, `/leads/${mine.id}`, { phone: '123' }).expect(
        400,
      );
      await send('patch', c.tl, `/leads/${mine.id}`, {
        name: 'Deepa Again',
      }).expect(200);
      expect(
        (await prisma.lead.findUniqueOrThrow({ where: { id: mine.id } })).phone,
      ).toBe(mine.phone);
      await send('patch', c.otherTl, `/leads/${mine.id}`, {
        name: 'No',
      }).expect(404);
      await send('post', c.tl, '/leads', {
        name: 'Deepa',
        phone: theirs.phone,
        source: 'NAUKRI',
      }).expect(409);
    });

    it('an edit that loses the race to a conversion is 409 and changes nothing', async () => {
      const lead = await makeLead(tl);
      const candidate = await prisma.candidate.create({
        data: {
          agencyId,
          name: 'Deepa Converted',
          phone: randomPhone(),
          ownerId: tl.id,
        },
        select: { id: true },
      });
      const res = await changeBehindLock(
        prisma,
        'leads',
        lead.id,
        (tx) =>
          tx.lead.update({
            where: { id: lead.id },
            data: {
              candidateId: candidate.id,
              convertedAt: new Date(),
              convertedById: tl.id,
            },
          }),
        () => send('patch', c.tl, `/leads/${lead.id}`, { name: 'Late edit' }),
      );
      expect(res.status).toBe(409);
      const after = await prisma.lead.findUniqueOrThrow({
        where: { id: lead.id },
        select: { name: true, candidateId: true },
      });
      expect(after).toEqual({ name: 'Deepa', candidateId: candidate.id });
    });

    it('a conversion that loses the race to an archive is 404 and makes no candidate', async () => {
      const lead = await makeLead(tl);
      const before = await prisma.candidate.count({ where: { agencyId } });
      const res = await changeBehindLock(
        prisma,
        'leads',
        lead.id,
        (tx) =>
          tx.lead.update({
            where: { id: lead.id },
            data: { archivedAt: new Date() },
          }),
        () => send('post', c.tl, `/leads/${lead.id}/convert`),
      );
      expect(res.status).toBe(404);
      expect(await prisma.candidate.count({ where: { agencyId } })).toBe(
        before,
      );
      const after = await prisma.lead.findUniqueOrThrow({
        where: { id: lead.id },
        select: { candidateId: true },
      });
      expect(after.candidateId).toBeNull();
    });
  });
});
