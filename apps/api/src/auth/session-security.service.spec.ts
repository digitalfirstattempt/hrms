import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SessionUser } from './dto/session-user.response.js';
import {
  END_THIS_DEVICE,
  SESSION_NOT_FOUND,
  SessionSecurityService,
} from './session-security.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const NOW = new Date('2026-11-13T06:00:00Z');
const caller = (over: Partial<SessionUser> = {}) =>
  ({ id: 'u1', role: 'BOSS', agencyId: AGENCY, platformAdmin: false, ...over }) as SessionUser;
const PAGE = { page: 2, pageSize: 10 } as never;

function setup() {
  const db = {
    $transaction: vi.fn(async (arg: Promise<unknown>[]) => Promise.all(arg)),
    userSession: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    loginRecord: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
  };
  return { service: new SessionSecurityService(db as unknown as PrismaService), db };
}

describe('listSessions', () => {
  it('lists only the caller own live devices and marks the one making the request', async () => {
    const { service, db } = setup();
    db.userSession.findMany.mockResolvedValue([
      { id: 's1', ip: '1.1.1.1', userAgent: 'Chrome', createdAt: NOW, lastSeenAt: NOW, expiresAt: NOW },
      { id: 's2', ip: null, userAgent: null, createdAt: NOW, lastSeenAt: NOW, expiresAt: NOW },
    ]);
    db.userSession.count.mockResolvedValue(2);
    const out = await service.listSessions(caller(), 's1', PAGE);
    const where = db.userSession.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ userId: 'u1', revokedAt: null });
    expect(where.expiresAt.gt).toBeInstanceOf(Date);
    expect(db.userSession.findMany.mock.calls[0][0].skip).toBe(10);
    expect(out.items.map((i) => i.current)).toEqual([true, false]);
    expect(out.items[0].createdAt).toBe(NOW.toISOString());
    expect(out.total).toBe(2);
  });
});

describe('revoke', () => {
  it('refuses to end the device making the request (it signs out through logout)', async () => {
    const { service, db } = setup();
    await expect(service.revoke(caller(), 's1', 's1')).rejects.toThrow(END_THIS_DEVICE);
    await expect(service.revoke(caller(), 's1', 's1')).rejects.toBeInstanceOf(BadRequestException);
    expect(db.userSession.updateMany).not.toHaveBeenCalled();
  });

  it('ends one of the caller own live devices by setting revokedAt, never deleting', async () => {
    const { service, db } = setup();
    await service.revoke(caller(), 's1', 's2');
    const arg = db.userSession.updateMany.mock.calls[0][0];
    expect(arg.where).toMatchObject({ id: 's2', userId: 'u1', revokedAt: null });
    expect(arg.data.revokedAt).toBeInstanceOf(Date);
  });

  it("is 404 for another person's device, one already signed out or one expired", async () => {
    const { service, db } = setup();
    db.userSession.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.revoke(caller(), 's1', 's9')).rejects.toThrow(SESSION_NOT_FOUND);
    await expect(service.revoke(caller(), 's1', 's9')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('revokeOthers', () => {
  it('signs out every other device of the caller and leaves this one and other people alone', async () => {
    const { service, db } = setup();
    await service.revokeOthers(caller(), 's1');
    const arg = db.userSession.updateMany.mock.calls[0][0];
    expect(arg.where).toEqual({ userId: 'u1', id: { not: 's1' }, revokedAt: null });
    expect(arg.data.revokedAt).toBeInstanceOf(Date);
  });
});

describe('login records', () => {
  const record = (over: Record<string, unknown> = {}) => ({
    id: 'l1', email: 'deepa@x.test', result: 'WRONG_PASSWORD', ip: '1.1.1.1', userAgent: 'Chrome', createdAt: NOW, user: { name: 'Deepa' }, ...over,
  });

  it('shows a person only the attempts on their own login, filtered by result', async () => {
    const { service, db } = setup();
    db.loginRecord.findMany.mockResolvedValue([record(), record({ id: 'l2', user: null })]);
    const out = await service.ownRecords(caller(), { ...(PAGE as object), result: 'WRONG_PASSWORD' } as never);
    expect(db.loginRecord.findMany.mock.calls[0][0].where).toEqual({ userId: 'u1', result: 'WRONG_PASSWORD' });
    expect(out.items.map((i) => i.userName)).toEqual(['Deepa', null]);
    expect(out.items[0].createdAt).toBe(NOW.toISOString());
    await service.ownRecords(caller(), PAGE);
    expect(db.loginRecord.findMany.mock.calls[1][0].where).toEqual({ userId: 'u1' });
  });

  it('shows an agency Owner only the attempts on their own agency people, never another agency or unknown emails', async () => {
    const { service, db } = setup();
    await service.allRecords(caller(), PAGE);
    expect(db.loginRecord.findMany.mock.calls[0][0].where).toEqual({ user: { agencyId: AGENCY } });
  });

  it('shows the platform operator the attempts for emails no person has as well', async () => {
    const { service, db } = setup();
    await service.allRecords(caller({ agencyId: PLATFORM_AGENCY_ID, platformAdmin: true }), PAGE);
    expect(db.loginRecord.findMany.mock.calls[0][0].where).toEqual({
      OR: [{ user: { agencyId: PLATFORM_AGENCY_ID } }, { userId: null }],
    });
  });

  it('does not give the unknown-email records to an Owner of the platform agency who is not flagged platform admin', async () => {
    const { service, db } = setup();
    await service.allRecords(caller({ agencyId: PLATFORM_AGENCY_ID, platformAdmin: false }), PAGE);
    expect(db.loginRecord.findMany.mock.calls[0][0].where).toEqual({ user: { agencyId: PLATFORM_AGENCY_ID } });
  });
});
