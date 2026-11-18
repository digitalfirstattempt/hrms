import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { OFFER_LETTER_DEFAULT_BODY, ROLES, type Stage } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  logInterested,
  sessionFor,
  userIds,
} from './helpers.js';

type Letter = {
  id: string;
  submissionId: string;
  version: number;
  joiningDate: string;
  designation: string;
  annualCtcPaise: number;
  candidateName: string;
  clientName: string;
  jobTitle: string;
  body: string;
  renderedBody: string;
  createdBy: { id: string; name: string };
  createdAt: string;
};

function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

function uniqueName(): string {
  return `Deepa ${randomUUID().slice(0, 8)}`;
}

const JOINING = '2099-01-05';
const CTC = 60_000_000;

// T-785 (D-120): offer letters for selected candidates, versioned, as PDF, scoped like the submission.
describe('Offer letters (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function setup() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const otherTl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const otherRec = await createDeepa('RECRUITER', otherTl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `${uniqueName()} Textiles`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        createdById: manager.id,
        assignments: {
          create: [
            { userId: rec.id, assignedById: manager.id },
            { userId: otherRec.id, assignedById: manager.id },
          ],
        },
      },
      select: { id: true },
    });
    return {
      client,
      requirement,
      cookies: {
        boss: await sessionFor(boss),
        manager: await sessionFor(manager),
        otherManager: await sessionFor(otherManager),
        tl: await sessionFor(tl),
        otherTl: await sessionFor(otherTl),
        rec: await sessionFor(rec),
        otherRec: await sessionFor(otherRec),
        accounts: await sessionFor(accounts),
      },
    };
  }

  /** `rec`'s candidate put forward and moved to `stage`. */
  async function submitted(stage: Stage = 'SELECTED') {
    const s = await setup();
    const name = uniqueName();
    const candidate = await post(s.cookies.rec, '/candidates', {
      name,
      phone: randomPhone(),
    });
    expect(candidate.status, JSON.stringify(candidate.body)).toBe(201);
    await logInterested(prisma, candidate.body.id);
    const res = await post(s.cookies.rec, '/submissions', {
      candidateId: candidate.body.id,
      requirementId: s.requirement.id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const submissionId = res.body.id as string;
    await post(s.cookies.tl, `/submissions/${submissionId}/move`, {
      stage,
    }).expect(200);
    return {
      ...s,
      submissionId,
      candidateId: candidate.body.id as string,
      name,
    };
  }

  const body = (submissionId: string, over: object = {}) => ({
    submissionId,
    joiningDate: JOINING,
    designation: 'Senior telecaller',
    annualCtcPaise: CTC,
    ...over,
  });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.offerLetter.deleteMany({ where: { submission: mine } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.candidateContact.deleteMany({
      where: { candidate: { ownerId: { in: userIds } } },
    });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirementAssignment.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { managerId: { in: userIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('POST /offer-letters', () => {
    it('a Manager prepares a letter for a selected candidate: saved with who and when, standard text filled (201)', async () => {
      const s = await submitted();
      const res = await post(
        s.cookies.manager,
        '/offer-letters',
        body(s.submissionId),
      );
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const letter = res.body as Letter;
      expect(letter).toMatchObject({
        submissionId: s.submissionId,
        version: 1,
        joiningDate: JOINING,
        designation: 'Senior telecaller',
        annualCtcPaise: CTC,
        candidateName: s.name,
        body: OFFER_LETTER_DEFAULT_BODY,
      });
      expect(letter.createdBy.name).toBe('Deepa');
      expect(Date.parse(letter.createdAt)).not.toBeNaN();
      expect(letter.clientName).toContain('Textiles');
      expect(letter.renderedBody).toContain(`Dear ${s.name},`);
      expect(letter.renderedBody).toContain('5 Jan 2099');
      expect(letter.renderedBody).toContain('INR 6,00,000.00');
      expect(letter.renderedBody).not.toContain('{{');
    });

    it('keeps the earlier version when it is edited: version 2, both listed newest first', async () => {
      const s = await submitted();
      const first = await post(
        s.cookies.manager,
        '/offer-letters',
        body(s.submissionId),
      );
      expect(first.status).toBe(201);
      const second = await post(
        s.cookies.manager,
        '/offer-letters',
        body(s.submissionId, {
          designation: 'Team leader',
          annualCtcPaise: 72_000_000,
          body: 'Hello {{candidateName}}, you are {{designation}} at {{ctc}}.',
        }),
      );
      expect(second.status, JSON.stringify(second.body)).toBe(201);
      expect(second.body.version).toBe(2);
      expect(second.body.renderedBody).toBe(
        `Hello ${s.name}, you are Team leader at INR 7,20,000.00.`,
      );

      const list = await get(
        s.cookies.manager,
        `/offer-letters?submissionId=${s.submissionId}`,
      ).expect(200);
      expect(list.body.total).toBe(2);
      expect((list.body.items as Letter[]).map((l) => l.version)).toEqual([
        2, 1,
      ]);
      const kept = (list.body.items as Letter[])[1]!;
      expect(kept.designation).toBe('Senior telecaller');
      expect(kept.annualCtcPaise).toBe(CTC);
      expect(kept.id).toBe(first.body.id);
    });

    it('a rename afterwards does not change a letter already made', async () => {
      const s = await submitted();
      const made = await post(
        s.cookies.manager,
        '/offer-letters',
        body(s.submissionId),
      );
      expect(made.status).toBe(201);
      await prisma.candidate.update({
        where: { id: s.candidateId },
        data: { name: 'Deepa Renamed' },
      });
      const again = await get(
        s.cookies.manager,
        `/offer-letters/${made.body.id}`,
      ).expect(200);
      expect(again.body.candidateName).toBe(s.name);
      expect(again.body.renderedBody).toContain(`Dear ${s.name},`);
    });

    it('two saves at once take two version numbers (201 and 201)', async () => {
      const s = await submitted();
      const [a, b] = await Promise.all([
        post(
          s.cookies.manager,
          '/offer-letters',
          body(s.submissionId, { designation: 'First' }),
        ),
        post(
          s.cookies.tl,
          '/offer-letters',
          body(s.submissionId, { designation: 'Second' }),
        ),
      ]);
      expect([a.status, b.status]).toEqual([201, 201]);
      expect([a.body.version, b.body.version].sort()).toEqual([1, 2]);
    });

    it('refuses a candidate who is not selected (400)', async () => {
      const s = await submitted('SCREENING');
      const res = await post(
        s.cookies.manager,
        '/offer-letters',
        body(s.submissionId),
      );
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        'An offer letter can be prepared only for a selected candidate.',
      );
    });

    it('refuses a save that changes nothing, and a joining date in the past (400)', async () => {
      const s = await submitted();
      await post(
        s.cookies.manager,
        '/offer-letters',
        body(s.submissionId),
      ).expect(201);
      const same = await post(
        s.cookies.manager,
        '/offer-letters',
        body(s.submissionId),
      );
      expect(same.status).toBe(400);
      expect(same.body.message).toContain('Nothing changed since version 1');
      const past = await post(
        s.cookies.manager,
        '/offer-letters',
        body(s.submissionId, { joiningDate: '2020-01-01' }),
      );
      expect(past.status).toBe(400);
      expect(past.body.message).toBe("The joining date can't be in the past.");
    });

    it('validates the body: bad CTC, empty designation, unknown placeholder, extra field (400)', async () => {
      const s = await submitted();
      const bad = await post(
        s.cookies.manager,
        '/offer-letters',
        body(s.submissionId, {
          annualCtcPaise: 0,
          designation: '  ',
          body: 'Pay {{salary}}',
        }),
      );
      expect(bad.status).toBe(400);
      expect(bad.body.fields.annualCtcPaise).toBeDefined();
      expect(bad.body.fields.designation).toEqual(['Enter the designation.']);
      expect(bad.body.fields.body[0]).toContain('{{salary}}');
      const extra = await post(
        s.cookies.manager,
        '/offer-letters',
        body(s.submissionId, { createdById: randomUUID() }),
      );
      expect(extra.status).toBe(400);
    });

    it('is 404 for an unknown candidate', async () => {
      const s = await submitted();
      await post(
        s.cookies.manager,
        '/offer-letters',
        body(randomUUID()),
      ).expect(404);
    });
  });

  describe('access', () => {
    it("a Recruiter prepares one for their own candidate but not for someone else's (201, 404)", async () => {
      const s = await submitted();
      const own = await post(
        s.cookies.rec,
        '/offer-letters',
        body(s.submissionId),
      );
      expect(own.status, JSON.stringify(own.body)).toBe(201);
      const other = await post(
        s.cookies.otherRec,
        '/offer-letters',
        body(s.submissionId),
      );
      expect(other.status).toBe(404);
      expect(other.body.message).toBe(
        'This candidate was not found in the pipeline.',
      );
      await get(s.cookies.otherRec, `/offer-letters/${own.body.id}`).expect(
        404,
      );
      await get(s.cookies.otherRec, `/offer-letters/${own.body.id}/pdf`).expect(
        404,
      );
      const list = await get(
        s.cookies.otherRec,
        `/offer-letters?submissionId=${s.submissionId}`,
      ).expect(200);
      expect(list.body.total).toBe(0);
    });

    it('follows the submission scope for TL, Manager and Owner; Accounts is 403', async () => {
      const s = await submitted();
      const made = await post(
        s.cookies.manager,
        '/offer-letters',
        body(s.submissionId),
      );
      expect(made.status).toBe(201);
      for (const who of ['boss', 'manager', 'tl', 'rec'] as const) {
        await get(s.cookies[who], `/offer-letters/${made.body.id}`).expect(200);
      }
      // Another team lead's team, and another Manager's clients, are out of scope.
      await get(s.cookies.otherTl, `/offer-letters/${made.body.id}`).expect(
        404,
      );
      await get(
        s.cookies.otherManager,
        `/offer-letters/${made.body.id}`,
      ).expect(404);
      await post(
        s.cookies.otherManager,
        '/offer-letters',
        body(s.submissionId),
      ).expect(404);
      await post(
        s.cookies.otherTl,
        '/offer-letters',
        body(s.submissionId),
      ).expect(404);
      // Accounts has no part in offer letters.
      await get(s.cookies.accounts, `/offer-letters/${made.body.id}`).expect(
        403,
      );
      await get(
        s.cookies.accounts,
        `/offer-letters?submissionId=${s.submissionId}`,
      ).expect(403);
      await post(
        s.cookies.accounts,
        '/offer-letters',
        body(s.submissionId),
      ).expect(403);
    });

    it('needs a session and the X-Requested-With header', async () => {
      const s = await submitted();
      await http()
        .get(`/api/v1/offer-letters?submissionId=${s.submissionId}`)
        .expect(401);
      await http()
        .post('/api/v1/offer-letters')
        .set('Cookie', s.cookies.manager)
        .send(body(s.submissionId))
        .expect(403);
    });
  });

  describe('GET /offer-letters/:id/pdf', () => {
    it('downloads the letter as a PDF that prints its values', async () => {
      const s = await submitted();
      const made = await post(
        s.cookies.manager,
        '/offer-letters',
        body(s.submissionId),
      );
      expect(made.status).toBe(201);
      const res = await get(
        s.cookies.manager,
        `/offer-letters/${made.body.id}/pdf`,
      )
        .buffer(true)
        .parse((response, callback) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => callback(null, Buffer.concat(chunks)));
        });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('application/pdf');
      expect(res.headers['content-disposition']).toMatch(
        /^attachment; filename="offer-letter-deepa-[a-z0-9-]+-v1\.pdf"/,
      );
      const pdf = (res.body as Buffer).toString('latin1');
      expect(pdf.startsWith('%PDF-')).toBe(true);
      expect(pdf).toContain('(INR 6,00,000.00)');
      expect(pdf).toContain('(Senior telecaller)');
      expect(pdf).toContain('(5 Jan 2099)');
    });

    it('is 404 for an unknown letter', async () => {
      const s = await submitted();
      await get(s.cookies.manager, `/offer-letters/${randomUUID()}/pdf`).expect(
        404,
      );
    });
  });
});
