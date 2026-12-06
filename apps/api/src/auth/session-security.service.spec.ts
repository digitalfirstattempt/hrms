import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SessionUser } from './dto/session-user.response.js';
import {
  END_THIS_DEVICE,
  SESSION_NOT_FOUND,
  SessionSecurityService,
} from './session-security.service.js';

const AGENCY_ID = '00000000-0000-4000-8000-000000000001';
const caller: SessionUser = {
  agencyId: AGENCY_ID,
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'BOSS',
  reportsToId: null,
  platformAdmin: false,
};
const CURRENT = '0b5e8c1a-7d44-4a39-8f6e-1c2d3e4f5a6b';
const OTHER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const NOW = new Date('2026-11-05T10:00:00.000Z');

function setup() {
  const userSession = {
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
  const loginRecord = {
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
  };
  const prisma = {
    userSession,
    loginRecord,
    $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  } as unknown as PrismaService;
  return {
    service: new SessionSecurityService(prisma),
    userSession,
    loginRecord,
    prisma,
  };
}

describe('SessionSecurityService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  describe('listSessions', () => {
    const row = (id: string, minutes: number) => ({
      id,
      ip: '203.0.113.7',
      userAgent: 'Test/1.0',
      createdAt: new Date('2026-11-01T08:00:00.000Z'),
      lastSeenAt: new Date(NOW.getTime() - minutes * 60_000),
      expiresAt: new Date('2026-11-06T08:00:00.000Z'),
    });

    it('reads only the caller live sessions with one where for the rows and the count', async () => {
      const { service, userSession, prisma } = setup();
      await service.listSessions(caller, CURRENT, { page: 2, pageSize: 25 });
      const where = {
        userId: caller.id,
        revokedAt: null,
        expiresAt: { gt: NOW },
      };
      expect(userSession.findMany).toHaveBeenCalledWith({
        where,
        select: {
          id: true,
          ip: true,
          userAgent: true,
          createdAt: true,
          lastSeenAt: true,
          expiresAt: true,
        },
        orderBy: [{ lastSeenAt: 'desc' }, { id: 'asc' }],
        skip: 25,
        take: 25,
      });
      expect(userSession.count).toHaveBeenCalledWith({ where });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('marks only the request device as current and sends dates as ISO strings', async () => {
      const { service, userSession } = setup();
      userSession.findMany.mockResolvedValue([row(CURRENT, 1), row(OTHER, 90)]);
      userSession.count.mockResolvedValue(2);
      const page = await service.listSessions(caller, CURRENT, {
        page: 1,
        pageSize: 20,
      });
      expect(page).toEqual({
        items: [
          {
            id: CURRENT,
            ip: '203.0.113.7',
            userAgent: 'Test/1.0',
            createdAt: '2026-11-01T08:00:00.000Z',
            lastSeenAt: '2026-11-05T09:59:00.000Z',
            expiresAt: '2026-11-06T08:00:00.000Z',
            current: true,
          },
          expect.objectContaining({
            id: OTHER,
            lastSeenAt: '2026-11-05T08:30:00.000Z',
            current: false,
          }),
        ],
        total: 2,
        page: 1,
        pageSize: 20,
      });
      expect(page.items[0]).not.toHaveProperty('userId');
    });

    it('answers no items but the true total for a page past the end', async () => {
      const { service, userSession } = setup();
      userSession.count.mockResolvedValue(3);
      await expect(
        service.listSessions(caller, CURRENT, { page: 99, pageSize: 20 }),
      ).resolves.toEqual({ items: [], total: 3, page: 99, pageSize: 20 });
      expect(userSession.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 98 * 20, take: 20 }),
      );
    });
  });

  describe('revoke', () => {
    it('refuses the request own device before any write', async () => {
      const { service, userSession } = setup();
      await expect(service.revoke(caller, CURRENT, CURRENT)).rejects.toThrow(
        new BadRequestException(END_THIS_DEVICE),
      );
      expect(userSession.updateMany).not.toHaveBeenCalled();
    });

    it('is a 404 for a foreign or unknown device, because the where holds the caller id', async () => {
      const { service, userSession } = setup();
      userSession.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.revoke(caller, CURRENT, OTHER)).rejects.toThrow(
        new NotFoundException(SESSION_NOT_FOUND),
      );
      expect(userSession.updateMany).toHaveBeenCalledWith({
        where: {
          id: OTHER,
          userId: caller.id,
          revokedAt: null,
          expiresAt: { gt: NOW },
        },
        data: { revokedAt: NOW },
      });
    });

    it('ends one of the caller other live devices', async () => {
      const { service, userSession } = setup();
      await expect(
        service.revoke(caller, CURRENT, OTHER),
      ).resolves.toBeUndefined();
      expect(userSession.updateMany).toHaveBeenCalledWith({
        where: {
          id: OTHER,
          userId: caller.id,
          revokedAt: null,
          expiresAt: { gt: NOW },
        },
        data: { revokedAt: NOW },
      });
    });
  });

  describe('revokeOthers', () => {
    it('ends every other live session of the caller and keeps the current one', async () => {
      const { service, userSession } = setup();
      await service.revokeOthers(caller, CURRENT);
      expect(userSession.updateMany).toHaveBeenCalledWith({
        where: {
          userId: caller.id,
          id: { not: CURRENT },
          revokedAt: null,
        },
        data: { revokedAt: NOW },
      });
    });

    it('does not throw when there is no other device', async () => {
      const { service, userSession } = setup();
      userSession.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.revokeOthers(caller, CURRENT),
      ).resolves.toBeUndefined();
    });
  });

  describe('login records', () => {
    const record = (over: Record<string, unknown> = {}) => ({
      id: 'r1',
      email: 'deepa@example.com',
      result: 'SUCCESS',
      ip: '203.0.113.7',
      userAgent: 'Test/1.0',
      createdAt: new Date('2026-11-05T09:00:00.000Z'),
      user: { name: 'Deepa' },
      ...over,
    });

    it('ownRecords scopes to the caller own user id and adds no result key without a filter', async () => {
      const { service, loginRecord } = setup();
      await service.ownRecords(caller, { page: 1, pageSize: 50 });
      expect(loginRecord.findMany).toHaveBeenCalledWith({
        where: { userId: caller.id },
        select: {
          id: true,
          email: true,
          result: true,
          ip: true,
          userAgent: true,
          createdAt: true,
          user: { select: { name: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 0,
        take: 50,
      });
      expect(loginRecord.count).toHaveBeenCalledWith({
        where: { userId: caller.id },
      });
    });

    it('adds the result filter to rows and count only when it is given', async () => {
      const { service, loginRecord } = setup();
      await service.ownRecords(caller, {
        page: 1,
        pageSize: 50,
        result: 'WRONG_PASSWORD',
      });
      const filtered = {
        userId: caller.id,
        result: 'WRONG_PASSWORD',
      };
      expect(loginRecord.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ where: filtered }),
      );
      expect(loginRecord.count).toHaveBeenLastCalledWith({ where: filtered });
      await service.ownRecords(caller, {
        page: 1,
        pageSize: 50,
        result: undefined,
      });
      expect(loginRecord.count).toHaveBeenLastCalledWith({
        where: { userId: caller.id },
      });
    });

    it('allRecords for an agency Owner uses only the agency filter and leaves unattributed attempts out', async () => {
      const { service, loginRecord } = setup();
      await service.allRecords(caller, { page: 1, pageSize: 50 });
      expect(loginRecord.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { user: { agencyId: AGENCY_ID } } }),
      );
      expect(loginRecord.count).toHaveBeenCalledWith({
        where: { user: { agencyId: AGENCY_ID } },
      });
    });

    it('allRecords never adds the unattributed branch for a platformAdmin flag on another agency', async () => {
      const { service, loginRecord } = setup();
      const other = '00000000-0000-4000-8000-0000000000bb';
      await service.allRecords(
        { ...caller, agencyId: other, platformAdmin: true },
        { page: 1, pageSize: 50 },
      );
      expect(loginRecord.count).toHaveBeenCalledWith({
        where: { user: { agencyId: other } },
      });
    });

    it('allRecords for the platform operator adds the attempts that belong to no person', async () => {
      const { service, loginRecord } = setup();
      const operator = {
        ...caller,
        agencyId: PLATFORM_AGENCY_ID,
        platformAdmin: true,
      };
      await service.allRecords(operator, {
        page: 3,
        pageSize: 10,
        result: 'OUTSIDE_SHIFT',
      });
      const where = {
        OR: [{ user: { agencyId: PLATFORM_AGENCY_ID } }, { userId: null }],
        result: 'OUTSIDE_SHIFT',
      };
      expect(loginRecord.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where, skip: 20, take: 10 }),
      );
      expect(loginRecord.count).toHaveBeenCalledWith({ where });
    });

    it('maps a missing person to userName null, keeps the person name otherwise and drops the user object', async () => {
      const { service, loginRecord } = setup();
      loginRecord.findMany.mockResolvedValue([
        record(),
        record({ id: 'r2', user: null, email: 'nobody@example.com' }),
      ]);
      loginRecord.count.mockResolvedValue(2);
      const page = await service.ownRecords(caller, { page: 1, pageSize: 50 });
      expect(page.items).toEqual([
        {
          id: 'r1',
          email: 'deepa@example.com',
          result: 'SUCCESS',
          ip: '203.0.113.7',
          userAgent: 'Test/1.0',
          userName: 'Deepa',
          createdAt: '2026-11-05T09:00:00.000Z',
        },
        expect.objectContaining({
          id: 'r2',
          userName: null,
          createdAt: '2026-11-05T09:00:00.000Z',
        }),
      ]);
      expect(page.items[0]).not.toHaveProperty('user');
      expect(page).toMatchObject({ total: 2, page: 1, pageSize: 50 });
    });

    it('maps a person with a null name to userName null and keeps no user key', async () => {
      const { service, loginRecord } = setup();
      loginRecord.findMany.mockResolvedValue([
        record({ user: { name: null } }),
      ]);
      loginRecord.count.mockResolvedValue(1);
      const page = await service.ownRecords(caller, { page: 1, pageSize: 50 });
      expect(page.items[0]).toMatchObject({ userName: null });
      expect(page.items[0]).not.toHaveProperty('user');
    });

    it('answers no items but the true total for a records page past the end', async () => {
      const { service, loginRecord } = setup();
      loginRecord.count.mockResolvedValue(7);
      await expect(
        service.ownRecords(caller, { page: 9, pageSize: 20 }),
      ).resolves.toEqual({ items: [], total: 7, page: 9, pageSize: 20 });
      expect(loginRecord.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 160, take: 20 }),
      );
    });

    it('the Owner of an agency sees only that agency even with a result filter', async () => {
      const { service, loginRecord } = setup();
      await service.allRecords(caller, {
        page: 3,
        pageSize: 50,
        result: 'WRONG_PASSWORD',
      });
      const where = {
        user: { agencyId: AGENCY_ID },
        result: 'WRONG_PASSWORD',
      };
      expect(loginRecord.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where, skip: 100, take: 50 }),
      );
      expect(loginRecord.count).toHaveBeenCalledWith({ where });
    });

    it('reads rows and count in one transaction', async () => {
      const { service, prisma } = setup();
      await service.allRecords(caller, { page: 1, pageSize: 50 });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });
  });
});
