import { Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { AttendanceService } from '../attendance/attendance.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuthService } from './auth.service.js';
import { Clock, LoginThrottle } from './login-throttle.js';
import type { MfaService } from './mfa/mfa.service.js';
import { hashPassword } from './password.js';

const SID = '0b5e8c1a-7d44-4a39-8f6e-1c2d3e4f5a6b';
const USER = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const jwt = new JwtService({ secret: 'unit-test-secret', signOptions: { expiresIn: 60 } });
const client = { ip: '203.0.113.7', userAgent: 'Test/1.0' };

function setup() {
  const prisma = {
    user: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null), update: vi.fn() },
    userSession: { create: vi.fn(), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    loginRecord: { create: vi.fn().mockResolvedValue({}) },
    $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
  };
  const service = new AuthService(
    prisma as unknown as PrismaService,
    jwt,
    new LoginThrottle(new Clock()),
    { autoCheckIn: vi.fn() } as unknown as AttendanceService,
    new ConfigService({ JWT_EXPIRES_IN: '60' }),
    { stepFor: vi.fn().mockReturnValue('NONE') } as unknown as MfaService,
  );
  return { service, prisma };
}

beforeEach(() => {
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('login with a typed agency code', () => {
  it('looks up only the agency with that code, and an unparseable code matches nobody (same 401 as a wrong password)', async () => {
    const a = setup();
    await expect(a.service.login('Deepa@X.test', 'pw', client, 'AGY-0002')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(a.prisma.user.findMany.mock.calls[0][0].where).toMatchObject({ email: 'deepa@x.test', archivedAt: null, agency: { code: 2 } });
    const b = setup();
    await expect(b.service.login('deepa@x.test', 'pw', client, 'not-a-code')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(b.prisma.user.findMany.mock.calls[0][0].where.id).toEqual({ in: [] });
    const c = setup();
    await expect(c.service.login('deepa@x.test', 'pw', client)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(c.prisma.user.findMany.mock.calls[0][0].where).not.toHaveProperty('agency');
    expect(c.prisma.user.findMany.mock.calls[0][0].where).not.toHaveProperty('id');
  });

  it('records the wrong password against the person only when exactly one holds the email, and never against nobody in particular otherwise', async () => {
    const a = setup();
    a.prisma.user.findMany.mockResolvedValue([{ id: USER, passwordHash: await hashPassword('right-password') }]);
    await expect(a.service.login('deepa@x.test', 'wrong-password', client)).rejects.toThrow('Email or password is incorrect.');
    expect(a.prisma.loginRecord.create.mock.calls[0][0].data).toMatchObject({ userId: USER, result: 'WRONG_PASSWORD', email: 'deepa@x.test' });
    const b = setup();
    await expect(b.service.login('ghost@x.test', 'pw', client)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(b.prisma.loginRecord.create.mock.calls[0][0].data.userId).toBeNull();
  });

  it('a failed audit write never changes the answer and is logged by error name only', async () => {
    const { service, prisma } = setup();
    prisma.loginRecord.create.mockRejectedValue(new TypeError('secret detail'));
    await expect(service.login('ghost@x.test', 'pw', client)).rejects.toBeInstanceOf(UnauthorizedException);
    const logged = String(vi.mocked(Logger.prototype.error).mock.calls[0][0]);
    expect(logged).toContain('TypeError');
    expect(logged).not.toContain('secret detail');
    prisma.loginRecord.create.mockRejectedValue('plain');
    await expect(service.login('ghost2@x.test', 'pw', client)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(String(vi.mocked(Logger.prototype.error).mock.calls[1][0])).toContain('unknown error');
  });

  it('cuts a huge typed email and user agent before they reach the log table', async () => {
    const { service, prisma } = setup();
    const long = `${'a'.repeat(400)}@x.test`;
    await expect(service.login(long, 'pw', { ip: '1.1.1.1', userAgent: 'u'.repeat(1000) })).rejects.toBeInstanceOf(UnauthorizedException);
    const data = prisma.loginRecord.create.mock.calls[0][0].data;
    expect(data.email.length).toBeLessThan(400);
    expect(data.userAgent.length).toBeLessThan(1000);
  });
});

describe('authenticate refuses every token that is not a live staff device session', () => {
  const sign = (payload: Record<string, unknown>) => jwt.signAsync(payload);

  it.each([
    ['a token with no device session id', { sub: USER }],
    ['a token whose subject is not a string', { sub: 5, sid: SID }],
    ['a vendor session token, whatever id it carries', { sub: USER, sid: SID, typ: 'vendor' }],
    ['an MFA challenge token', { sub: USER, sid: SID, typ: 'mfa' }],
  ])('%s', async (_n, payload) => {
    const { service, prisma } = setup();
    expect(await service.authenticate(await sign(payload))).toBeNull();
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('refuses a token that is garbage or signed with another secret', async () => {
    const { service, prisma } = setup();
    expect(await service.authenticate('not.a.jwt')).toBeNull();
    const forged = await new JwtService({ secret: 'other-secret' }).signAsync({ sub: USER, sid: SID });
    expect(await service.authenticate(forged)).toBeNull();
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });
});

describe('endSession', () => {
  const sign = (payload: Record<string, unknown>) => jwt.signAsync(payload);

  it('revokes only the device named in a valid staff token, for that person', async () => {
    const { service, prisma } = setup();
    await service.endSession(await sign({ sub: USER, sid: SID }));
    expect(prisma.userSession.updateMany).toHaveBeenCalledWith({
      where: { id: SID, userId: USER, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it.each([
    ['a token with no device id', { sub: USER }],
    ['a token with no subject', { sid: SID }],
    ['a vendor token', { sub: USER, sid: SID, typ: 'vendor' }],
  ])('does nothing for %s', async (_n, payload) => {
    const { service, prisma } = setup();
    await service.endSession(await sign(payload));
    expect(prisma.userSession.updateMany).not.toHaveBeenCalled();
  });

  it('does nothing for a token that is invalid or expired, so an expired session can still sign out', async () => {
    const { service, prisma } = setup();
    await expect(service.endSession('garbage')).resolves.toBeUndefined();
    expect(prisma.userSession.updateMany).not.toHaveBeenCalled();
  });
});
