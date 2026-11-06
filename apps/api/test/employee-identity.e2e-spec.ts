import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import {
  canManageEmployeeIdentity,
  IDENTITY_SECRET_FIELDS,
  ROLES,
  type Role,
} from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

// Test values only, never a real person's. The Aadhaar starts with 2 to 9, the PAN and IFSC
// follow the published formats.
const AADHAAR = '234567890123';
const PAN = 'ABCDE1234F';
const ACCOUNT = '123456789012';
// T-1180 (D-440): a 12-digit UAN and a 10-digit ESIC number.
const UAN = '100123456789';
const ESIC_NUMBER = '5551234567';
const BANK = 'Deepa Test Bank';
const IFSC = 'TEST0001234';
const SECRETS = [AADHAAR, PAN, ACCOUNT, UAN, ESIC_NUMBER];

const MASKED = {
  aadhaar: 'XXXX XXXX 0123',
  pan: 'XXXXXX234F',
  bankAccount: 'XXXXXX9012',
  uan: 'XXXXXXXX6789',
  esicNumber: 'XXXXXX4567',
};

// T-407 (D-096): employee Aadhaar, PAN and bank account. Encrypted in the database (AES-256-GCM,
// own table), masked in every response, revealed one at a time with an audit row, never logged.
// The Owner and Accounts read, reveal and write any employee's (Accounts never their own); an
// employee reads and reveals their own, read only; Manager, TL and Recruiter get 403 on others'.
describe('Employee identity (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let otherRecruiter: TestUser;
  let accounts: TestUser;
  let cookies: Record<Role, string>;
  const byRole = (role: Role) =>
    ({
      BOSS: boss,
      MANAGER: manager,
      TL: tl,
      RECRUITER: recruiter,
      ACCOUNTS: accounts,
    })[role];

  const http = () => request(app.getHttpServer());
  const url = (employeeId: string, tail = '') =>
    `/api/v1/employees/${employeeId}/identity${tail}`;
  const read = (cookie: string, employeeId: string) =>
    http().get(url(employeeId)).set('Cookie', cookie);
  const write = (
    cookie: string,
    employeeId: string,
    body: Record<string, unknown>,
  ) =>
    http()
      .patch(url(employeeId))
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const reveal = (cookie: string, employeeId: string, field: unknown) =>
    http()
      .post(url(employeeId, '/reveal'))
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({ field });
  const events = (employeeId: string) =>
    prisma.employeeIdentityEvent.findMany({
      where: { employeeId },
      orderBy: [{ createdAt: 'asc' }, { field: 'asc' }],
    });
  const fillAll = (employeeId: string) =>
    write(cookies.BOSS, employeeId, {
      aadhaar: AADHAAR,
      pan: PAN,
      bankAccount: ACCOUNT,
      uan: UAN,
      esicNumber: ESIC_NUMBER,
      bankName: BANK,
      ifsc: IFSC,
      accountHolderName: 'Deepa',
    }).expect(200);

  /** Everything written to stdout and stderr while `run` ran. */
  async function captureOutput(run: () => Promise<unknown>) {
    const chunks: string[] = [];
    const grab =
      (original: typeof process.stdout.write) =>
      (chunk: unknown, ...rest: unknown[]) => {
        chunks.push(String(chunk));
        return (original as (...a: unknown[]) => boolean)(chunk, ...rest);
      };
    const out = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(grab(process.stdout.write.bind(process.stdout)));
    const err = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation(grab(process.stderr.write.bind(process.stderr)));
    try {
      await run();
    } finally {
      out.mockRestore();
      err.mockRestore();
    }
    return chunks.join('');
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    otherRecruiter = await createDeepa('RECRUITER', tl.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    cookies = {
      BOSS: await sessionFor(boss),
      MANAGER: await sessionFor(manager),
      TL: await sessionFor(tl),
      RECRUITER: await sessionFor(recruiter),
      ACCOUNTS: await sessionFor(accounts),
    };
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
    // Lowest rung first: reportsToId restricts deletes.
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('starts empty: every field null (Aadhaar is optional), 200 not 404', async () => {
    const res = await read(cookies.BOSS, recruiter.id).expect(200);
    expect(res.body).toEqual({
      aadhaar: null,
      pan: null,
      bankAccount: null,
      uan: null,
      esicNumber: null,
      bankName: null,
      ifsc: null,
      accountHolderName: null,
      updatedAt: null,
    });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('the Owner saves everything; responses are masked and the database holds ciphertext only', async () => {
    const res = await fillAll(recruiter.id);
    expect(res.body).toEqual({
      ...MASKED,
      bankName: BANK,
      ifsc: IFSC,
      accountHolderName: 'Deepa',
      updatedAt: expect.any(String),
    });
    expect(res.headers['cache-control']).toBe('no-store');
    for (const secret of SECRETS)
      expect(JSON.stringify(res.body)).not.toContain(secret);

    const row = await prisma.employeeIdentity.findUniqueOrThrow({
      where: { userId: recruiter.id },
    });
    expect(row.updatedById).toBe(boss.id);
    for (const cipher of [
      row.aadhaarCipher,
      row.panCipher,
      row.bankAccountCipher,
      row.uanCipher,
      row.esicNumberCipher,
    ]) {
      expect(cipher).toMatch(
        /^1\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$/,
      );
      for (const secret of SECRETS) expect(cipher).not.toContain(secret);
    }
    // The two statutory IDs have their own columns, never a plain one.
    expect(row.uanCipher).not.toBe(row.esicNumberCipher);
    // A raw dump of the table holds none of the values either.
    const dump = JSON.stringify(
      await prisma.$queryRaw`SELECT * FROM "employee_identities" WHERE "userId" = ${recruiter.id}`,
    );
    for (const secret of SECRETS) expect(dump).not.toContain(secret);
  });

  it('a field left out keeps its value; null and empty text clear it, Aadhaar included', async () => {
    const id = (await createDeepa('RECRUITER', tl.id)).id;
    await fillAll(id);
    const kept = await write(cookies.ACCOUNTS, id, {
      bankName: 'Other Bank',
    }).expect(200);
    expect(kept.body).toMatchObject({ ...MASKED, bankName: 'Other Bank' });
    const cleared = await write(cookies.ACCOUNTS, id, {
      aadhaar: null,
      ifsc: '',
    }).expect(200);
    expect(cleared.body).toMatchObject({
      aadhaar: null,
      pan: MASKED.pan,
      ifsc: null,
    });
    await reveal(cookies.BOSS, id, 'AADHAAR').expect(404);
  });

  describe('UAN and ESIC number (T-1180, D-440)', () => {
    it('accepts a 10 or a 17 digit ESIC number, stores each encrypted, and clears one with null or empty text', async () => {
      const person = await createDeepa('RECRUITER', tl.id);
      const seventeen = '12345678901234567';
      const saved = await write(cookies.ACCOUNTS, person.id, {
        uan: UAN,
        esicNumber: seventeen,
      }).expect(200);
      expect(saved.body).toMatchObject({
        uan: 'XXXXXXXX6789',
        esicNumber: 'XXXXXX4567',
      });
      const row = await prisma.employeeIdentity.findUniqueOrThrow({
        where: { userId: person.id },
      });
      for (const cipher of [row.uanCipher ?? '', row.esicNumberCipher ?? '']) {
        expect(cipher).toMatch(/^1\./);
        expect(cipher).not.toContain(UAN);
        expect(cipher).not.toContain(seventeen);
      }
      expect(
        (await reveal(cookies.BOSS, person.id, 'ESIC_NUMBER').expect(200)).body,
      ).toEqual({ field: 'ESIC_NUMBER', value: seventeen });
      await write(cookies.BOSS, person.id, { esicNumber: ESIC_NUMBER }).expect(
        200,
      );
      const cleared = await write(cookies.BOSS, person.id, {
        uan: '',
        esicNumber: null,
      }).expect(200);
      expect(cleared.body).toMatchObject({ uan: null, esicNumber: null });
      await reveal(cookies.BOSS, person.id, 'UAN').expect(404);
      expect(
        (await events(person.id)).map((e) => [e.field, e.kind]).sort(),
      ).toEqual(
        [
          ['UAN', 'CHANGED'],
          ['ESIC_NUMBER', 'CHANGED'],
          ['ESIC_NUMBER', 'CHANGED'],
          ['ESIC_NUMBER', 'REVEALED'],
          ['UAN', 'CHANGED'],
          ['ESIC_NUMBER', 'CHANGED'],
        ].sort(),
      );
    });

    it('a Manager, Team Lead or Recruiter can not write or reveal them on someone else', async () => {
      const person = await createDeepa('RECRUITER', tl.id);
      await fillAll(person.id);
      for (const role of ['MANAGER', 'TL', 'RECRUITER'] as const) {
        await write(cookies[role], person.id, { uan: '999999999999' }).expect(
          403,
        );
        await reveal(cookies[role], person.id, 'UAN').expect(403);
      }
      expect((await read(cookies.BOSS, person.id)).body.uan).toBe(MASKED.uan);
    });
  });

  describe('role matrix on someone else', () => {
    it.each(ROLES)('%s: read, reveal and write', async (role) => {
      await fillAll(otherRecruiter.id);
      const caller = cookies[role];
      const allowed = canManageEmployeeIdentity(role);
      const results = [
        await read(caller, otherRecruiter.id),
        await reveal(caller, otherRecruiter.id, 'PAN'),
        await write(caller, otherRecruiter.id, { bankName: `By ${role}` }),
      ];
      if (allowed) {
        expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
        expect(results[1]?.body).toEqual({ field: 'PAN', value: PAN });
      } else {
        expect(results.map((r) => r.status)).toEqual([403, 403, 403]);
        // No key and no value comes back.
        for (const res of results) {
          expect(res.body).toEqual({
            statusCode: 403,
            message: expect.any(String),
            error: 'Forbidden',
          });
          for (const secret of SECRETS) expect(res.text).not.toContain(secret);
        }
      }
    });

    it('a 403 for another person does not depend on whether they exist', async () => {
      for (const role of ['MANAGER', 'TL', 'RECRUITER'] as const) {
        const missing = await read(cookies[role], randomUUID()).expect(403);
        const real = await read(cookies[role], accounts.id).expect(403);
        expect(missing.body).toEqual(real.body);
      }
    });

    it('401 without a session, 403 without X-Requested-With on writes', async () => {
      await http().get(url(recruiter.id)).expect(401);
      await http()
        .patch(url(recruiter.id))
        .set('Cookie', cookies.BOSS)
        .send({ bankName: 'x' })
        .expect(403);
      await http()
        .post(url(recruiter.id, '/reveal'))
        .set('Cookie', cookies.BOSS)
        .send({ field: 'PAN' })
        .expect(403);
    });

    it('404 for an unknown person, for the Owner and Accounts', async () => {
      for (const role of ['BOSS', 'ACCOUNTS'] as const) {
        await read(cookies[role], randomUUID()).expect(404);
        await write(cookies[role], randomUUID(), { bankName: 'x' }).expect(404);
        await reveal(cookies[role], randomUUID(), 'PAN').expect(404);
      }
      await http()
        .get(url('not-a-uuid'))
        .set('Cookie', cookies.BOSS)
        .expect(400);
    });
  });

  describe('your own', () => {
    it.each(ROLES)(
      '%s reads and reveals their own, and nobody reads theirs through another id',
      async (role) => {
        const me = byRole(role);
        await fillAll(me.id);
        const res = await read(cookies[role], me.id).expect(200);
        expect(res.body).toMatchObject(MASKED);
        const shown = await reveal(cookies[role], me.id, 'BANK_ACCOUNT').expect(
          200,
        );
        expect(shown.body).toEqual({ field: 'BANK_ACCOUNT', value: ACCOUNT });
        expect(shown.headers['cache-control']).toBe('no-store');
      },
    );

    it.each(['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'] as const)(
      '%s can not write their own',
      async (role) => {
        const before = await read(cookies.BOSS, byRole(role).id);
        await write(cookies[role], byRole(role).id, {
          bankAccount: '999999999999',
        }).expect(403);
        const after = await read(cookies.BOSS, byRole(role).id);
        expect(after.body).toEqual(before.body);
      },
    );

    it('Accounts get a sentence that names the reason', async () => {
      const res = await write(cookies.ACCOUNTS, accounts.id, {
        bankName: 'x',
      }).expect(403);
      expect(res.body.message).toBe(
        "You can't change your own identity and bank details.",
      );
    });

    it('the Owner may write their own', async () => {
      await write(cookies.BOSS, boss.id, { bankName: 'Owner Bank' }).expect(
        200,
      );
    });

    it('another recruiter in the same team can not read or reveal theirs', async () => {
      await fillAll(recruiter.id);
      await read(cookies.RECRUITER, otherRecruiter.id).expect(403);
      await reveal(cookies.RECRUITER, otherRecruiter.id, 'PAN').expect(403);
    });
  });

  describe('reveal', () => {
    it('returns one plain value with no-store and writes a REVEALED row first', async () => {
      const person = await createDeepa('RECRUITER', tl.id);
      await fillAll(person.id);
      const before = (await events(person.id)).length;
      const res = await reveal(cookies.ACCOUNTS, person.id, 'AADHAAR').expect(
        200,
      );
      expect(res.body).toEqual({ field: 'AADHAAR', value: AADHAAR });
      expect(res.headers['cache-control']).toBe('no-store');
      const after = await events(person.id);
      expect(after).toHaveLength(before + 1);
      expect(after.at(-1)).toMatchObject({
        employeeId: person.id,
        field: 'AADHAAR',
        kind: 'REVEALED',
        actorId: accounts.id,
      });
    });

    it('logs every reveal, an employee revealing their own and a repeat included', async () => {
      const person = await createDeepa('RECRUITER', tl.id);
      const personCookie = await sessionFor(person);
      await fillAll(person.id);
      await reveal(personCookie, person.id, 'PAN').expect(200);
      await reveal(personCookie, person.id, 'PAN').expect(200);
      await reveal(cookies.BOSS, person.id, 'BANK_ACCOUNT').expect(200);
      const revealed = (await events(person.id)).filter(
        (e) => e.kind === 'REVEALED',
      );
      expect(revealed.map((e) => [e.field, e.actorId])).toEqual([
        ['PAN', person.id],
        ['PAN', person.id],
        ['BANK_ACCOUNT', boss.id],
      ]);
    });

    it('reveals each of the five secret fields', async () => {
      const person = await createDeepa('RECRUITER', tl.id);
      await fillAll(person.id);
      const values: Record<string, string> = {};
      for (const field of IDENTITY_SECRET_FIELDS) {
        const res = await reveal(cookies.BOSS, person.id, field).expect(200);
        values[field] = res.body.value;
      }
      expect(values).toEqual({
        AADHAAR,
        PAN,
        BANK_ACCOUNT: ACCOUNT,
        UAN,
        ESIC_NUMBER,
      });
    });

    it('400 for a field that is not secret or not known, 404 with no event when nothing is stored', async () => {
      const person = await createDeepa('RECRUITER', tl.id);
      await reveal(cookies.BOSS, person.id, 'IFSC').expect(400);
      await reveal(cookies.BOSS, person.id, 'nope').expect(400);
      await reveal(cookies.BOSS, person.id, undefined).expect(400);
      await reveal(cookies.BOSS, person.id, 'PAN').expect(404);
      expect(await events(person.id)).toEqual([]);
    });

    it('gives no value when the log row can not be written (same transaction)', async () => {
      const person = await createDeepa('RECRUITER', tl.id);
      await fillAll(person.id);
      const before = await events(person.id);
      // A trigger that refuses the log insert: the reveal must fail and return nothing.
      await prisma.$executeRawUnsafe(
        `CREATE OR REPLACE FUNCTION t407_refuse_event() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'log refused'; END; $$ LANGUAGE plpgsql`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE TRIGGER t407_refuse_event BEFORE INSERT ON "employee_identity_events" FOR EACH ROW EXECUTE FUNCTION t407_refuse_event()`,
      );
      let res: request.Response;
      try {
        res = await reveal(cookies.BOSS, person.id, 'PAN');
      } finally {
        await prisma.$executeRawUnsafe(
          `DROP TRIGGER t407_refuse_event ON "employee_identity_events"`,
        );
        await prisma.$executeRawUnsafe(`DROP FUNCTION t407_refuse_event()`);
      }
      expect(res.status).toBe(500);
      for (const secret of SECRETS) expect(res.text).not.toContain(secret);
      expect(await events(person.id)).toHaveLength(before.length);
      // With the trigger gone the same reveal works and is logged.
      await reveal(cookies.BOSS, person.id, 'PAN').expect(200);
      expect(await events(person.id)).toHaveLength(before.length + 1);
    });
  });

  describe('change log', () => {
    it('writes one CHANGED row per changed field and none for an unchanged value', async () => {
      const person = await createDeepa('RECRUITER', tl.id);
      await write(cookies.BOSS, person.id, {
        pan: PAN,
        bankName: BANK,
      }).expect(200);
      let rows = await events(person.id);
      expect(rows.map((e) => [e.field, e.kind, e.actorId]).sort()).toEqual(
        [
          ['BANK_NAME', 'CHANGED', boss.id],
          ['PAN', 'CHANGED', boss.id],
        ].sort(),
      );
      // The same values again change nothing.
      await write(cookies.ACCOUNTS, person.id, {
        pan: PAN,
        bankName: BANK,
      }).expect(200);
      expect(await events(person.id)).toHaveLength(2);
      // A new value and a clear each log their field, by whoever did it.
      await write(cookies.ACCOUNTS, person.id, {
        pan: 'ZZZZZ9999Z',
        bankName: null,
      }).expect(200);
      rows = await events(person.id);
      expect(rows).toHaveLength(4);
      expect(
        rows
          .slice(2)
          .map((e) => [e.field, e.actorId])
          .sort(),
      ).toEqual(
        [
          ['BANK_NAME', accounts.id],
          ['PAN', accounts.id],
        ].sort(),
      );
    });

    it('holds no value in any column of a log row', async () => {
      const person = await createDeepa('RECRUITER', tl.id);
      await fillAll(person.id);
      await reveal(cookies.BOSS, person.id, 'PAN').expect(200);
      const dump = JSON.stringify(
        await prisma.$queryRaw`SELECT * FROM "employee_identity_events" WHERE "employeeId" = ${person.id}`,
      );
      for (const secret of [...SECRETS, BANK, IFSC])
        expect(dump).not.toContain(secret);
      const columns = Object.keys((await events(person.id))[0] ?? {}).sort();
      expect(columns).toEqual(
        [
          'actorId',
          'createdAt',
          'employeeId',
          'field',
          'id',
          'kind',
          'updatedAt',
        ].sort(),
      );
    });

    it('a write on a locked-out role writes no event', async () => {
      const person = await createDeepa('RECRUITER', tl.id);
      await write(cookies.MANAGER, person.id, { bankName: 'x' }).expect(403);
      expect(await events(person.id)).toEqual([]);
      expect(
        await prisma.employeeIdentity.findUnique({
          where: { userId: person.id },
        }),
      ).toBeNull();
    });
  });

  describe('validation (400)', () => {
    it.each([
      ['aadhaar', '123456789012'],
      ['aadhaar', '2345'],
      ['pan', 'ABCDE12345'],
      ['bankAccount', '12345'],
      ['bankAccount', 'abcdefghijk'],
      ['uan', '12345678901'],
      ['uan', '1234567890123'],
      ['uan', 'ABCDEFGHIJKL'],
      ['esicNumber', '123456789'],
      ['esicNumber', '12345678901'],
      ['esicNumber', '1234567890123456'],
      ['esicNumber', '123456789012345678'],
      ['esicNumber', 'ABCDEFGHIJ'],
      ['ifsc', 'HDFC1001234'],
      ['bankName', 'x'.repeat(81)],
      ['accountHolderName', 'x'.repeat(121)],
      ['salaryPaise', 1],
      ['aadhaar', 234567890123],
    ])('refuses %s = %j and keeps the stored values', async (field, value) => {
      const person = await createDeepa('RECRUITER', tl.id);
      await fillAll(person.id);
      const res = await write(cookies.BOSS, person.id, {
        [field]: value,
      }).expect(400);
      expect(res.body.fields).toHaveProperty(field);
      expect(res.text).not.toContain(String(value));
      const after = await read(cookies.BOSS, person.id).expect(200);
      expect(after.body).toMatchObject(MASKED);
    });

    it('normalises spaces, hyphens and case', async () => {
      const person = await createDeepa('RECRUITER', tl.id);
      const res = await write(cookies.BOSS, person.id, {
        aadhaar: '2345 6789 0123',
        pan: ' abcde1234f ',
        bankAccount: '1234-5678-9012',
        uan: '1001 2345 6789',
        esicNumber: '55512-34567',
        ifsc: 'test0001234',
      }).expect(200);
      expect(res.body).toMatchObject({ ...MASKED, ifsc: IFSC });
      const shown = await reveal(cookies.BOSS, person.id, 'PAN').expect(200);
      expect(shown.body.value).toBe(PAN);
    });

    it('an empty body changes nothing and creates no row', async () => {
      const person = await createDeepa('RECRUITER', tl.id);
      await write(cookies.BOSS, person.id, {}).expect(200);
      expect(
        await prisma.employeeIdentity.findUnique({
          where: { userId: person.id },
        }),
      ).toBeNull();
    });
  });

  describe('an archived person', () => {
    it('is still readable by the Owner and Accounts but can not be written', async () => {
      const person = await createDeepa('RECRUITER', tl.id);
      await fillAll(person.id);
      await prisma.user.update({
        where: { id: person.id },
        data: { archivedAt: new Date() },
      });
      await read(cookies.ACCOUNTS, person.id).expect(200);
      await reveal(cookies.BOSS, person.id, 'PAN').expect(200);
      await write(cookies.BOSS, person.id, { bankName: 'x' }).expect(404);
    });
  });

  describe('tamper and key binding', () => {
    it('a ciphertext moved to another person or column does not decrypt, and the error holds nothing', async () => {
      const a = await createDeepa('RECRUITER', tl.id);
      const b = await createDeepa('RECRUITER', tl.id);
      await fillAll(a.id);
      await fillAll(b.id);
      const rowA = await prisma.employeeIdentity.findUniqueOrThrow({
        where: { userId: a.id },
      });
      // A's PAN ciphertext pasted into B's Aadhaar column and into B's own PAN column.
      await prisma.employeeIdentity.update({
        where: { userId: b.id },
        data: { aadhaarCipher: rowA.panCipher, panCipher: rowA.panCipher },
      });
      for (const field of ['AADHAAR', 'PAN'] as const) {
        const res = await reveal(cookies.BOSS, b.id, field);
        expect(res.status).toBe(500);
        expect(res.text).not.toContain(PAN);
        expect(res.text).not.toContain(rowA.panCipher ?? 'x');
      }
      expect((await read(cookies.BOSS, b.id)).status).toBe(500);
      // Writing fresh values repairs it.
      await write(cookies.BOSS, b.id, { aadhaar: AADHAAR, pan: PAN }).expect(
        200,
      );
      expect(
        (await reveal(cookies.BOSS, b.id, 'PAN').expect(200)).body.value,
      ).toBe(PAN);
    });

    it('a flipped byte in the stored text does not decrypt', async () => {
      const person = await createDeepa('RECRUITER', tl.id);
      await fillAll(person.id);
      const row = await prisma.employeeIdentity.findUniqueOrThrow({
        where: { userId: person.id },
      });
      const parts = (row.aadhaarCipher ?? '').split('.');
      const body = Buffer.from(parts[3] ?? '', 'base64');
      body[0] = (body[0] ?? 0) ^ 1;
      parts[3] = body.toString('base64');
      await prisma.employeeIdentity.update({
        where: { userId: person.id },
        data: { aadhaarCipher: parts.join('.') },
      });
      await reveal(cookies.BOSS, person.id, 'AADHAAR').expect(500);
      expect(
        await events(person.id).then((rows) =>
          rows.filter((e) => e.kind === 'REVEALED'),
        ),
      ).toEqual([]);
    });
  });

  describe('nothing leaks', () => {
    it('no value, ciphertext or key reaches a log line, a 4xx or a 5xx', async () => {
      const person = await createDeepa('RECRUITER', tl.id);
      const bodies: string[] = [];
      const output = await captureOutput(async () => {
        const note = (res: request.Response) => bodies.push(res.text);
        note(await fillAll(person.id));
        note(await read(cookies.BOSS, person.id));
        note(await reveal(cookies.BOSS, person.id, 'AADHAAR'));
        note(
          await write(cookies.BOSS, person.id, {
            aadhaar: '1111',
            pan: 'bad',
            bankAccount: '12',
          }),
        );
        note(await write(cookies.MANAGER, person.id, { aadhaar: AADHAAR }));
        note(await reveal(cookies.TL, person.id, 'PAN'));
        // A broken row: an error path that logs.
        await prisma.employeeIdentity.update({
          where: { userId: person.id },
          data: { panCipher: '1.AAAA.AAAA.AAAA' },
        });
        note(await reveal(cookies.BOSS, person.id, 'PAN'));
        note(await read(cookies.BOSS, person.id));
      });
      const row = await prisma.employeeIdentity.findUniqueOrThrow({
        where: { userId: person.id },
      });
      const needles = [
        ...SECRETS,
        row.aadhaarCipher ?? '',
        process.env.FIELD_ENCRYPTION_KEYS?.split(':')[1] ?? '',
      ].filter(Boolean);
      // The Owner's reveal answers with the one value on purpose; every other body and all output must be clean.
      expect(output).not.toBe('');
      for (const needle of needles) {
        expect(output).not.toContain(needle);
        bodies.slice(3).forEach((body) => expect(body).not.toContain(needle));
      }
      // The error was logged, by field, without a value.
      expect(output).toContain('could not be decrypted');
    });

    it('the employee directory and detail never carry identity keys, for any role', async () => {
      await fillAll(recruiter.id);
      for (const role of ROLES) {
        const list = await http()
          .get('/api/v1/employees?pageSize=100')
          .set('Cookie', cookies[role])
          .expect(200);
        const detail = await http()
          .get(`/api/v1/employees/${recruiter.id}`)
          .set('Cookie', cookies[role])
          .expect(200);
        for (const text of [list.text, detail.text]) {
          for (const secret of SECRETS) expect(text).not.toContain(secret);
          expect(text).not.toMatch(
            /aadhaar|"pan"|bankAccount|"uan"|esicNumber|Cipher/i,
          );
        }
      }
    });
  });
});
