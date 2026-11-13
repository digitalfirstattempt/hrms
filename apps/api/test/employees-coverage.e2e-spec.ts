import { randomBytes, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import {
  blindIndex,
  blindIndexCandidates,
  blindIndexKeyIdOf,
  decryptField,
  encryptField,
  IdentityDecryptError,
  keyIdOf,
  parseKeyRing,
} from './../src/employees/identity/identity-crypto.js';
import {
  formatRotationReport,
  mergeReports,
  rotationComplete,
} from './../src/employees/identity-rotate.js';
import {
  buildOrgTree,
  reportingLineError,
} from './../src/employees/employees.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

const key = () => randomBytes(32).toString('base64');

describe('Employees: pure rules and key ring (e2e suite)', () => {
  it('reportingLineError names every invalid line', () => {
    const manager = { id: 'm', role: 'MANAGER' as const, archivedAt: null };
    expect(reportingLineError({ role: 'BOSS' }, null, [])).toBeNull();
    expect(reportingLineError({ role: 'BOSS' }, manager, [])).toBe(
      'The Owner reports to no one.',
    );
    expect(reportingLineError({ role: 'TL' }, null, [])).toBe(
      'A Team Lead must report to a Manager.',
    );
    expect(reportingLineError({ id: 'm', role: 'TL' }, manager, [])).toContain(
      "can't report to themselves",
    );
    expect(
      reportingLineError({ id: 'x', role: 'TL' }, manager, ['q', 'x']),
    ).toContain("can't report to themselves");
    expect(
      reportingLineError(
        { role: 'TL' },
        { ...manager, archivedAt: new Date() },
        [],
      ),
    ).toBe('That reporting manager has been archived. Choose someone active.');
    expect(
      reportingLineError({ role: 'TL' }, { ...manager, role: 'RECRUITER' }, []),
    ).toBe('A Team Lead must report to a Manager.');
    expect(reportingLineError({ role: 'TL' }, manager, [])).toBeNull();
    expect(
      reportingLineError({ id: 'z', role: 'TL' }, manager, ['q']),
    ).toBeNull();
  });

  it('buildOrgTree makes roots of people whose manager is missing and sorts siblings by role then name', () => {
    const tree = buildOrgTree([
      {
        id: 'a',
        name: 'Deepa B',
        role: 'TL',
        designation: null,
        reportsToId: 'gone',
      },
      {
        id: 'b',
        name: 'Deepa A',
        role: 'TL',
        designation: null,
        reportsToId: null,
      },
      {
        id: 'c',
        name: 'Deepa Z',
        role: 'RECRUITER',
        designation: 'x',
        reportsToId: 'a',
      },
      {
        id: 'd',
        name: 'Deepa C',
        role: 'TL',
        designation: null,
        reportsToId: 'a',
      },
    ]);
    expect(tree.map((n) => n.id)).toEqual(['b', 'a']);
    expect(tree[1].reports.map((n) => n.id)).toEqual(['d', 'c']);
  });

  it('parses a key ring and refuses every bad shape with one sentence', () => {
    const ring = parseKeyRing(`1:${key()},old_2:${key()}`, 'old_2');
    expect(ring.writeKeyId).toBe('old_2');
    expect(ring.keys.size).toBe(2);
    expect(() => parseKeyRing(`change-me:${key()}`, 'change-me')).toThrow(
      /placeholder/,
    );
    expect(() => parseKeyRing('nokeyhere', '1')).toThrow(/comma-separated/);
    expect(() => parseKeyRing(`bad id:${key()}`, 'bad id')).toThrow(
      /comma-separated/,
    );
    expect(() => parseKeyRing('1:c2hvcnQ=', '1')).toThrow(/exactly 32 bytes/);
    const same = key();
    expect(() => parseKeyRing(`1:${same},1:${same}`, '1')).toThrow(/twice/);
    expect(() => parseKeyRing(`1:${key()}`, '2')).toThrow(
      /FIELD_ENCRYPTION_KEY_ID/,
    );
  });

  it('encrypts, decrypts and fails the same way for every bad value', () => {
    const ring = parseKeyRing(`1:${key()}`, '1');
    const stored = encryptField(ring, 'ABCDE1234F', 'aad');
    expect(keyIdOf(stored)).toBe('1');
    expect(keyIdOf('not.stored')).toBeNull();
    expect(keyIdOf('.a.b.c')).toBeNull();
    expect(decryptField(ring, stored, 'aad')).toBe('ABCDE1234F');
    const [id, iv, tag, body] = stored.split('.');
    for (const bad of [
      'nonsense',
      `other.${iv}.${tag}.${body}`,
      `${id}.${iv}.${tag}`,
      `${id}.AA.${tag}.${body}`,
      `${id}.${iv}.AA.${body}`,
      `${id}.${iv}.${tag}.${Buffer.from('tampered!').toString('base64')}`,
    ]) {
      expect(() => decryptField(ring, bad, 'aad')).toThrow(
        IdentityDecryptError,
      );
    }
    expect(() => decryptField(ring, stored, 'other aad')).toThrow(
      IdentityDecryptError,
    );
    const lost = { keys: new Map<string, Buffer>(), writeKeyId: '1' };
    expect(() => encryptField(lost, 'x', 'aad')).toThrow(/writing key/);
    expect(() => blindIndex(lost, 'x', 'ctx')).toThrow(/not in the key ring/);
  });

  it('blind indexes are keyed, contextual and listed under every key', () => {
    const ring = parseKeyRing(`1:${key()},2:${key()}`, '2');
    const a = blindIndex(ring, 'ABCDE1234F', 'agency:pan');
    expect(a).toMatch(/^2\.[0-9a-f]{64}$/);
    expect(blindIndex(ring, 'ABCDE1234F', 'other:pan')).not.toBe(a);
    expect(blindIndexCandidates(ring, 'ABCDE1234F', 'agency:pan')).toHaveLength(
      2,
    );
    expect(blindIndexKeyIdOf(a)).toBe('2');
    expect(blindIndexKeyIdOf('x')).toBeNull();
    expect(blindIndexKeyIdOf('.abc')).toBeNull();
    expect(blindIndexKeyIdOf('a.b.c')).toBeNull();
  });

  it('merges and prints rotation reports, and says when the old keys can go', () => {
    const a = {
      writeKeyId: '2',
      rotated: 2,
      skipped: 0,
      failed: 0,
      rowsByKeyId: { '2': 3 },
    };
    const b = {
      writeKeyId: '2',
      rotated: 1,
      skipped: 0,
      failed: 0,
      rowsByKeyId: { '2': 1, '1': 0 },
    };
    const merged = mergeReports(a, b);
    expect(merged).toEqual({
      writeKeyId: '2',
      rotated: 3,
      skipped: 0,
      failed: 0,
      rowsByKeyId: { '2': 4, '1': 0 },
    });
    expect(rotationComplete(merged)).toBe(true);
    expect(formatRotationReport(merged)).toEqual([
      'Writing key: 2',
      'Re-encrypted 3 value(s); 0 row(s) changed during the run and were skipped; 0 value(s) could not be decrypted.',
      'Rows left per key id:',
      '  1: 0',
      '  2: 4 (writing key)',
      'Done: every value is on the writing key. Keys other than it can be removed from FIELD_ENCRYPTION_KEYS.',
    ]);
    const left = { ...merged, rowsByKeyId: { '1': 2, '2': 1 } };
    expect(rotationComplete(left)).toBe(false);
    expect(formatRotationReport(left).at(-1)).toContain(
      'run the command again',
    );
    const failed = { ...merged, failed: 1 };
    expect(rotationComplete(failed)).toBe(false);
    expect(formatRotationReport(failed).at(-1)).toContain(
      'could not be decrypted',
    );
    const skipped = { ...merged, skipped: 1 };
    expect(rotationComplete(skipped)).toBe(false);
    const empty = {
      writeKeyId: '1',
      rotated: 0,
      skipped: 0,
      failed: 0,
      rowsByKeyId: {},
    };
    expect(formatRotationReport(empty)).toContain('  (no stored values)');
  });
});

describe('Employees: rules through the API (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  let accounts: TestUser;
  let loneTl: TestUser;
  let archived: TestUser;
  let foreign: TestUser;
  let foreignAgencyId: string;
  const clientIds: string[] = [];
  const vendorIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const call = async (
    user: TestUser,
    method: 'get' | 'post' | 'patch',
    path: string,
    body?: object,
  ) => {
    const req = http()
      [method](`/api/v1/employees${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch');
    return body ? req.send(body) : req;
  };
  const newPerson = (over: object = {}) => ({
    name: 'Deepa',
    email: `deepa+${randomUUID()}@example.test`,
    password: 'correct-horse-battery',
    role: 'RECRUITER',
    reportsToId: tl.id,
    employeeType: 'FULL_TIME',
    paymentFrequency: 'MONTHLY',
    ...over,
  });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const own = await prisma.agency.create({
      data: { name: 'Deepa Employees Staffing' },
      select: { id: true },
    });
    agencyId = own.id;
    const elsewhere = await prisma.agency.create({
      data: { name: 'Deepa Employees Elsewhere' },
      select: { id: true },
    });
    foreignAgencyId = elsewhere.id;
    const mk = (
      role: (typeof ROLES)[number],
      reportsToId: string | null,
      extra: object = {},
    ) => createDeepa(role, reportsToId, { agencyId, ...extra });
    boss = await mk('BOSS', null);
    manager = await mk('MANAGER', boss.id);
    otherManager = await mk('MANAGER', boss.id);
    tl = await mk('TL', manager.id);
    recruiter = await mk('RECRUITER', tl.id);
    accounts = await mk('ACCOUNTS', manager.id);
    loneTl = await mk('TL', manager.id);
    archived = await mk('RECRUITER', tl.id, { archivedAt: new Date() });
    foreign = await createDeepa('MANAGER', null, { agencyId: foreignAgencyId });
  });

  afterAll(async () => {
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    const ids = await prisma.user.findMany({
      where: { agencyId: { in: [agencyId, foreignAgencyId] } },
      select: { id: true },
    });
    const all = ids.map((u) => u.id);
    await prisma.permissionChange.deleteMany({
      where: { userId: { in: all } },
    });
    await prisma.permissionOverride.deleteMany({
      where: { userId: { in: all } },
    });
    await prisma.recordScopeChange.deleteMany({
      where: { userId: { in: all } },
    });
    await prisma.userChange.deleteMany({ where: { userId: { in: all } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: all }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: all } } });
    userIds.length = 0;
    await deleteAgencySubscriptions(prisma, [agencyId, foreignAgencyId]);
    await prisma.agency.deleteMany({
      where: { id: { in: [agencyId, foreignAgencyId] } },
    });
    await app.close();
  });

  it('filters the directory by role and text, and the archived view follows the caller’s scope', async () => {
    const tls = await call(boss, 'get', '?role=TL&pageSize=50');
    expect(tls.status).toBe(200);
    expect(tls.body.items.map((i: { id: string }) => i.id).sort()).toEqual(
      [tl.id, loneTl.id].sort(),
    );
    const text = await call(
      recruiter,
      'get',
      `?q=${accounts.email.split('+')[1].slice(0, 13)}`,
    );
    expect(text.body.items.map((i: { id: string }) => i.id)).toContain(
      accounts.id,
    );
    const hidden = await call(boss, 'get', '?pageSize=50');
    expect(hidden.body.items.map((i: { id: string }) => i.id)).not.toContain(
      archived.id,
    );
    const owner = await call(boss, 'get', '?archived=true&pageSize=50');
    expect(owner.body.items.map((i: { id: string }) => i.id)).toContain(
      archived.id,
    );
    const mgr = await call(manager, 'get', '?archived=true&pageSize=50');
    expect(mgr.body.items.map((i: { id: string }) => i.id)).toContain(
      archived.id,
    );
    const rec = await call(recruiter, 'get', '?archived=true&pageSize=50');
    expect(rec.body.items).toEqual([]);
    const other = await call(otherManager, 'get', '?archived=true&pageSize=50');
    expect(other.body.items.map((i: { id: string }) => i.id)).not.toContain(
      archived.id,
    );
    expect((await call(boss, 'get', `/${foreign.id}`)).status).toBe(404);
    expect((await call(boss, 'get', '?role=NOPE')).status).toBe(400);
  });

  it('shows the org tree of the caller’s agency only', async () => {
    const res = await call(recruiter, 'get', '/org-tree');
    expect(res.status).toBe(200);
    const flat = JSON.stringify(res.body);
    expect(flat).toContain(boss.id);
    expect(flat).not.toContain(foreign.id);
    expect(flat).not.toContain(archived.id);
  });

  describe('create', () => {
    it('refuses wrong lines (400), a duplicate email (409) and roles the caller may not give (403)', async () => {
      const noLine = await call(
        boss,
        'post',
        '',
        newPerson({ reportsToId: null }),
      );
      expect(noLine.status).toBe(400);
      expect(noLine.body.message).toBe(
        'A Recruiter must report to a Team Lead.',
      );
      const ownerLine = await call(
        boss,
        'post',
        '',
        newPerson({ role: 'BOSS', reportsToId: manager.id }),
      );
      expect(ownerLine.status).toBe(400);
      expect(ownerLine.body.message).toBe('The Owner reports to no one.');
      const wrongBoss = await call(
        boss,
        'post',
        '',
        newPerson({ reportsToId: manager.id }),
      );
      expect(wrongBoss.status).toBe(400);
      const archivedBoss = await call(
        boss,
        'post',
        '',
        newPerson({ reportsToId: archived.id }),
      );
      expect(archivedBoss.status).toBe(400);
      const outside = await call(
        boss,
        'post',
        '',
        newPerson({ reportsToId: foreign.id }),
      );
      expect(outside.status).toBe(400);
      const dup = await call(
        boss,
        'post',
        '',
        newPerson({ email: recruiter.email }),
      );
      expect(dup.status).toBe(409);
      expect(dup.body.message).toBe('Someone with this email already exists.');
      const owner = await call(
        manager,
        'post',
        '',
        newPerson({ role: 'BOSS', reportsToId: null }),
      );
      expect(owner.status).toBe(403);
      for (const body of [
        newPerson({ name: '' }),
        newPerson({ email: 'nope' }),
        newPerson({ password: 'short' }),
        newPerson({ role: 'CEO' }),
        newPerson({ joiningDate: '2026-02-30' }),
        newPerson({ shiftStart: '9am' }),
        newPerson({ employeeType: 'X' }),
      ]) {
        expect((await call(boss, 'post', '', body)).status).toBe(400);
      }
      for (const who of [tl, recruiter, accounts]) {
        expect((await call(who, 'post', '', newPerson())).status).toBe(403);
      }
    });

    it('creates a person in the caller’s agency with the first password hashed', async () => {
      const email = `deepa+${randomUUID()}@example.test`;
      const res = await call(
        manager,
        'post',
        '',
        newPerson({
          email,
          joiningDate: '2026-04-01',
          shiftStart: '09:00',
          shiftEnd: '18:00',
        }),
      );
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({
        email,
        joiningDate: '2026-04-01',
        shiftStart: '09:00',
        shiftEnd: '18:00',
      });
      userIds.push(res.body.id);
      const row = await prisma.user.findUniqueOrThrow({
        where: { id: res.body.id },
        select: { agencyId: true, passwordHash: true },
      });
      expect(row.agencyId).toBe(agencyId);
      expect(row.passwordHash.startsWith('$argon2')).toBe(true);
    });
  });

  describe('update and archive', () => {
    it('refuses to change one’s own line, a role with people under it, and a role that gives up clients or vendors', async () => {
      const own = await call(boss, 'patch', `/${boss.id}`, { role: 'MANAGER' });
      expect(own.status).toBe(400);
      const hasReports = await call(boss, 'patch', `/${tl.id}`, {
        role: 'ACCOUNTS',
      });
      expect(hasReports.status).toBe(400);

      const client = await prisma.client.create({
        data: {
          agencyId,
          name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
          managerId: otherManager.id,
          createdById: boss.id,
        },
        select: { id: true },
      });
      clientIds.push(client.id);
      const owns = await call(boss, 'patch', `/${otherManager.id}`, {
        role: 'ACCOUNTS',
      });
      expect(owns.status).toBe(400);
      expect(owns.body.message).toContain('clients and vendors');
      const archiveOwner = await call(
        boss,
        'post',
        `/${otherManager.id}/archive`,
      );
      expect(archiveOwner.status).toBe(400);
      expect(archiveOwner.body.message).toContain('clients and vendors');
      expect(
        (
          await prisma.user.findUniqueOrThrow({
            where: { id: otherManager.id },
          })
        ).archivedAt,
      ).toBeNull();

      const vendor = await prisma.vendor.create({
        data: {
          agencyId,
          name: `Deepa Vendor ${randomUUID().slice(0, 8)}`,
          city: 'Pune',
          contactName: 'Deepa',
          contactPhone: '9876500001',
          ownerId: accounts.id,
          createdById: boss.id,
        },
        select: { id: true },
      });
      vendorIds.push(vendor.id);
      const vendorOwner = await call(boss, 'post', `/${accounts.id}/archive`);
      expect(vendorOwner.status).toBe(400);
      expect(vendorOwner.body.message).toContain('clients and vendors');
    });

    it('refuses an email that is taken (409), an unknown person (404) and another agency’s person (404)', async () => {
      const taken = await call(boss, 'patch', `/${recruiter.id}`, {
        email: accounts.email,
      });
      expect(taken.status).toBe(409);
      expect(
        (await call(boss, 'patch', `/${randomUUID()}`, { name: 'Deepa' }))
          .status,
      ).toBe(404);
      expect(
        (await call(boss, 'patch', `/${foreign.id}`, { name: 'Deepa' })).status,
      ).toBe(404);
      expect((await call(boss, 'post', `/${foreign.id}/archive`)).status).toBe(
        404,
      );
      expect(
        (await call(boss, 'patch', `/${recruiter.id}`, { role: null })).status,
      ).toBe(400);
      for (const who of [tl, recruiter, accounts]) {
        expect(
          (await call(who, 'patch', `/${recruiter.id}`, { name: 'Deepa' }))
            .status,
        ).toBe(403);
        expect(
          (await call(who, 'post', `/${recruiter.id}/archive`)).status,
        ).toBe(403);
      }
    });

    it('a role change clears the record scope, branch and personal permission overrides, each with its log row', async () => {
      const person = await createDeepa('RECRUITER', tl.id, {
        agencyId,
        recordScope: 'BRANCH',
        branch: 'Pune',
      });
      await prisma.permissionOverride.create({
        data: {
          agencyId,
          userId: person.id,
          module: 'candidates',
          action: 'export',
          effect: 'GRANT',
          updatedById: boss.id,
        },
      });
      const res = await call(boss, 'patch', `/${person.id}`, {
        role: 'ACCOUNTS',
        reportsToId: manager.id,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.role).toBe('ACCOUNTS');
      const row = await prisma.user.findUniqueOrThrow({
        where: { id: person.id },
        select: { recordScope: true, branch: true },
      });
      expect(row).toEqual({ recordScope: null, branch: null });
      expect(
        await prisma.recordScopeChange.findFirst({
          where: { userId: person.id },
        }),
      ).toMatchObject({
        fromScope: 'BRANCH',
        toScope: null,
        fromBranch: 'Pune',
        toBranch: null,
        changedById: boss.id,
      });
      expect(
        await prisma.permissionOverride.count({ where: { userId: person.id } }),
      ).toBe(0);
      expect(
        await prisma.permissionChange.findFirst({
          where: { userId: person.id },
        }),
      ).toMatchObject({
        fromEffect: 'GRANT',
        toEffect: null,
        changedById: boss.id,
      });
      const kinds = await prisma.userChange.findMany({
        where: { userId: person.id },
        select: { kind: true },
      });
      expect(kinds.map((k) => k.kind).sort()).toEqual([
        'REPORTING_LINE',
        'ROLE',
      ]);
    });

    it('archives a person with nobody under them, logs it, and a person with reports is refused', async () => {
      const reports = await call(boss, 'post', `/${tl.id}/archive`);
      expect(reports.status).toBe(400);
      const self = await call(boss, 'post', `/${boss.id}/archive`);
      expect(self.status).toBe(400);
      expect(self.body.message).toBe("You can't archive yourself.");
      const res = await call(manager, 'post', `/${loneTl.id}/archive`);
      expect(res.status).toBe(200);
      expect(res.body.archivedAt).not.toBeNull();
      expect(
        await prisma.userChange.findFirst({
          where: { userId: loneTl.id, kind: 'ARCHIVE' },
        }),
      ).toMatchObject({ changedById: manager.id });
      const again = await call(manager, 'post', `/${loneTl.id}/archive`);
      expect(again.status).toBe(404);
      const sessionStops = await http()
        .get('/api/v1/auth/me')
        .set('Cookie', await sessionFor(loneTl).catch(() => ''));
      expect(sessionStops.status).toBe(401);
    });
  });
});
