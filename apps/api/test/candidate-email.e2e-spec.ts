import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { normalizeEmail } from './../src/auth/email.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, testPasswordHash } from './helpers.js';

/** A random Indian mobile number in its stored form (10 digits, D-025, CHECK candidates_phone_mobile). */
function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-110 (D-009): candidate emails are stored lower-case. There is no candidates
// API yet (T-302), so these tests write through Prisma like the API will.
describe('Candidate email (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ownerId: string;
  const candidateIds: string[] = [];

  async function createCandidate(email: string | null) {
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: randomPhone(),
        email,
        ownerId,
      },
      select: { id: true, email: true },
    });
    candidateIds.push(candidate.id);
    return candidate;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());

    const owner = await prisma.user.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        email: `deepa+${randomUUID()}@example.test`,
        passwordHash: await testPasswordHash(),
        role: 'RECRUITER',
      },
      select: { id: true },
    });
    ownerId = owner.id;
  });

  afterAll(async () => {
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    await prisma.user.deleteMany({ where: { id: ownerId } });
    await app.close();
  });

  it('a candidate whose email differs only by case is rejected as a duplicate', async () => {
    const email = `deepa.${randomUUID()}@example.test`;
    await createCandidate(normalizeEmail(email));

    await expect(
      createCandidate(normalizeEmail(` ${email.toUpperCase()} `)),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('the database rejects a mixed-case candidate email', async () => {
    await expect(
      createCandidate(`Deepa.${randomUUID()}@Example.test`),
    ).rejects.toThrow(/candidates_email_lowercase/);
  });

  it('candidates without an email are still allowed', async () => {
    const a = await createCandidate(null);
    const b = await createCandidate(null);
    expect([a.email, b.email]).toEqual([null, null]);
  });
});
