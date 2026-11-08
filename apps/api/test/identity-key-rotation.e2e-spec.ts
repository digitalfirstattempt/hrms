import { randomBytes } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { MfaSecretRotation } from './../src/auth/mfa/mfa-secret-rotation.js';
import {
  decryptField,
  encryptField,
  parseKeyRing,
} from './../src/employees/identity/identity-crypto.js';
import { EmployeeIdentityService } from './../src/employees/employee-identity.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

// Test values only, never a real person's.
const VALUES = [
  { aadhaar: '234567890123', pan: 'ABCDE1234F', bankAccount: '123456789012' },
  { aadhaar: '345678901234', pan: 'BCDEF2345G', bankAccount: '987654321098' },
  { aadhaar: null, pan: 'CDEFG3456H', bankAccount: '555566667777' },
];
const FIELDS = [
  ['AADHAAR', 'aadhaar', 'aadhaarCipher'],
  ['PAN', 'pan', 'panCipher'],
  ['BANK_ACCOUNT', 'bankAccount', 'bankAccountCipher'],
] as const;

/** A key id no other spec writes with, so this file only ever rotates its own rows. */
const OLD_ID = 't763old';

// T-763 (D-096 rotation): rows written with an old key are re-encrypted with the writing key by
// `EmployeeIdentityService.rotateKeys` (`pnpm --filter @fa/api identity:rotate`). Afterwards no
// cipher starts with the old key id, every value still reveals through the API (which no longer
// knows the old key), and a second run changes nothing.
describe('Identity key rotation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let people: TestUser[];
  let bossCookie: string;
  /** The service the way it runs before the rotation: the old key writes. */
  let before: EmployeeIdentityService;
  /** The service the rotation script builds: the old key is still in the ring, the API's key writes. */
  let after: EmployeeIdentityService;

  const http = () => request(app.getHttpServer());
  const read = (employeeId: string) =>
    http()
      .get(`/api/v1/employees/${employeeId}/identity`)
      .set('Cookie', bossCookie);
  const reveal = (employeeId: string, field: string) =>
    http()
      .post(`/api/v1/employees/${employeeId}/identity/reveal`)
      .set('Cookie', bossCookie)
      .set('X-Requested-With', 'fetch')
      .send({ field });
  const rows = () =>
    prisma.employeeIdentity.findMany({
      where: { userId: { in: people.map((p) => p.id) } },
      orderBy: { userId: 'asc' },
    });
  const onOldKey = () =>
    prisma.employeeIdentity.count({
      where: {
        OR: FIELDS.map(([, , column]) => ({
          [column]: { startsWith: `${OLD_ID}.` },
        })),
      },
    });

  const serviceWith = (keys: string, writeKeyId: string) =>
    new EmployeeIdentityService(prisma, {
      getOrThrow: (key: string) =>
        ({
          FIELD_ENCRYPTION_KEYS: keys,
          FIELD_ENCRYPTION_KEY_ID: writeKeyId,
        })[key],
    } as unknown as ConfigService);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const config = app.get(ConfigService);
    const apiKeys = config.getOrThrow<string>('FIELD_ENCRYPTION_KEYS');
    const apiWriteKeyId = config.getOrThrow<string>('FIELD_ENCRYPTION_KEY_ID');
    const oldKey = `${OLD_ID}:${randomBytes(32).toString('base64')}`;
    before = serviceWith(`${oldKey},${apiKeys}`, OLD_ID);
    after = serviceWith(`${oldKey},${apiKeys}`, apiWriteKeyId);

    boss = await createDeepa('BOSS');
    bossCookie = await sessionFor(boss);
    people = [];
    for (const values of VALUES) {
      const person = await createDeepa('RECRUITER');
      people.push(person);
      await before.update(boss, person.id, values);
    }
  });

  afterAll(async () => {
    await prisma.employeeIdentityEvent.deleteMany({
      where: {
        OR: [{ employeeId: { in: userIds } }, { actorId: { in: userIds } }],
      },
    });
    await prisma.employeeIdentity.deleteMany({
      where: {
        OR: [{ userId: { in: userIds } }, { updatedById: { in: userIds } }],
      },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('rotates every old value to the writing key; each still reveals, updatedAt and the log unchanged', async () => {
    const stored = await rows();
    expect(stored).toHaveLength(3);
    expect(await onOldKey()).toBe(3);
    // The API does not know the old key, so it cannot read the rows yet.
    await read(people[0]!.id).expect(500);
    const eventsBefore = await prisma.employeeIdentityEvent.count({
      where: { employeeId: { in: people.map((p) => p.id) } },
    });

    // Batches of 1, so the cursor walks past other files' rows one at a time.
    const report = await after.rotateKeys(1);

    expect(report.writeKeyId).not.toBe(OLD_ID);
    expect(report.rotated).toBeGreaterThanOrEqual(8);
    expect(report.rowsByKeyId[OLD_ID]).toBeUndefined();
    expect(await onOldKey()).toBe(0);

    const rotated = await rows();
    for (const [i, row] of rotated.entries()) {
      const was = stored[i]!;
      expect(row.updatedAt).toEqual(was.updatedAt);
      expect(row.updatedById).toBe(was.updatedById);
      for (const [, , column] of FIELDS) {
        if (was[column] === null) {
          expect(row[column]).toBeNull();
        } else {
          expect(row[column]?.startsWith(`${report.writeKeyId}.`)).toBe(true);
          expect(row[column]).not.toBe(was[column]);
        }
      }
    }
    expect(
      await prisma.employeeIdentityEvent.count({
        where: { employeeId: { in: people.map((p) => p.id) } },
      }),
    ).toBe(eventsBefore);

    // Every value reveals through the API, which only has the writing key.
    for (const [i, person] of people.entries()) {
      const values = VALUES[i]!;
      const masked = await read(person.id).expect(200);
      expect(masked.body.pan).toBe(`XXXXXX${values.pan.slice(-4)}`);
      for (const [field, key] of FIELDS) {
        const plain = values[key];
        if (plain === null) {
          await reveal(person.id, field).expect(404);
          continue;
        }
        const res = await reveal(person.id, field).expect(200);
        expect(res.body).toEqual({ field, value: plain });
      }
    }
  });

  it('is idempotent: a second run leaves the rows exactly as they are', async () => {
    const first = await rows();
    const report = await after.rotateKeys();
    expect(report.rowsByKeyId[OLD_ID]).toBeUndefined();
    expect(await rows()).toEqual(first);
  });

  it('moves MFA secrets to the writing key too (T-866c) and leaves the rest of the user alone', async () => {
    const config = app.get(ConfigService);
    const apiKeys = config.getOrThrow<string>('FIELD_ENCRYPTION_KEYS');
    const writeId = config.getOrThrow<string>('FIELD_ENCRYPTION_KEY_ID');
    const oldKey = `${OLD_ID}:${randomBytes(32).toString('base64')}`;
    const ring = `${oldKey},${apiKeys}`;
    const oldRing = parseKeyRing(ring, OLD_ID);
    const newRing = parseKeyRing(ring, writeId);
    const person = people[0]!;
    const aad = `users.mfaSecret.${person.id}`;
    await prisma.user.update({
      where: { id: person.id },
      data: {
        mfaSecretEnc: encryptField(oldRing, 'JBSWY3DPEHPK3PXP', aad),
        mfaEnabledAt: new Date(),
        mfaLastStep: 42,
      },
    });
    const rotation = new MfaSecretRotation(prisma, {
      getOrThrow: (key: string) =>
        ({ FIELD_ENCRYPTION_KEYS: ring, FIELD_ENCRYPTION_KEY_ID: writeId })[
          key
        ],
    } as unknown as ConfigService);

    const report = await rotation.rotateKeys(1);
    expect(report.rotated).toBeGreaterThanOrEqual(1);
    expect(report.rowsByKeyId[OLD_ID]).toBeUndefined();

    const row = await prisma.user.findUniqueOrThrow({
      where: { id: person.id },
    });
    expect(row.mfaSecretEnc?.startsWith(`${writeId}.`)).toBe(true);
    expect(decryptField(newRing, row.mfaSecretEnc!, aad)).toBe(
      'JBSWY3DPEHPK3PXP',
    );
    expect(row.mfaLastStep).toBe(42);
    expect(row.mfaEnabledAt).not.toBeNull();
    const again = await rotation.rotateKeys();
    expect(again.rotated).toBe(0);
  });
});
