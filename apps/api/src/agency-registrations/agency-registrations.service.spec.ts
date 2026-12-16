import {
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLATFORM_AGENCY_ID, PLATFORM_BRANDING_DEFAULT } from '@fa/shared';
import { emailHoldersFull } from '../auth/login-identity.js';
import { Prisma } from '../generated/prisma/client.js';
import type { MailService } from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SubscriptionsService } from '../subscriptions/subscriptions.service.js';
import { AgencyRegistrationsService } from './agency-registrations.service.js';

vi.mock('../auth/login-identity.js', () => ({
  emailHoldersFull: vi.fn(),
}));

const platform = {
  id: 'p1',
  role: 'BOSS' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
};
const NOT_PLATFORM = 'Only the platform owner reviews agency requests.';
const NOW = new Date('2026-12-05T20:00:00Z');
const ALREADY_DECIDED = 'This request was already decided.';
const EMAIL_IN_USE =
  'This email already belongs to a sign-in. Reject the request or ask the applicant to use another email.';

const response = (status: string, over: Record<string, unknown> = {}) => ({
  id: 'r1',
  code: 7,
  agencyName: 'Deepa Staffing',
  ownerName: 'Deepa',
  email: 'deepa@example.test',
  phone: null,
  status,
  verifiedAt: null,
  decidedAt: null,
  rejectionReason: null,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  decidedBy: null,
  agency: null,
  ...over,
});

function lockRow(status: string, passwordHash: string | null = 'hash') {
  return {
    status,
    email: 'deepa@example.test',
    ownerName: 'Deepa',
    agencyName: 'Deepa Staffing',
    passwordHash,
  };
}

function rig() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    agencyRegistration: {
      findUnique: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
    },
    vendorUser: { findUnique: vi.fn().mockResolvedValue(null) },
    agency: { create: vi.fn().mockResolvedValue({ id: 'new-agency' }) },
    user: { create: vi.fn().mockResolvedValue({ id: 'new-owner' }) },
    leaveType: { create: vi.fn().mockResolvedValue({ id: 'lt' }) },
    agencyBranding: { create: vi.fn().mockResolvedValue({ id: 'b' }) },
  };
  /** The locked read selects `passwordHash`; the response read does not. */
  let locked = lockRow('PENDING_APPROVAL');
  let after = response('APPROVED', {
    agency: { id: 'new-agency', code: 'AGY-0009', name: 'Deepa Staffing' },
  });
  tx.agencyRegistration.findUnique.mockImplementation(
    (args: { select: Record<string, unknown> }) =>
      Promise.resolve('passwordHash' in args.select ? locked : after),
  );
  const prisma = {
    agencyRegistration: {
      findUnique: vi.fn().mockResolvedValue(response('PENDING_APPROVAL')),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    $transaction: vi.fn(
      (arg: ((t: typeof tx) => Promise<unknown>) | Promise<unknown>[]) =>
        typeof arg === 'function' ? arg(tx) : Promise.all(arg),
    ),
  };
  const mail = { send: vi.fn().mockResolvedValue({}) };
  const config = {
    getOrThrow: vi.fn().mockReturnValue('http://localhost/'),
  };
  const subscriptions = { startTrial: vi.fn().mockResolvedValue(undefined) };
  const service = new AgencyRegistrationsService(
    prisma as unknown as PrismaService,
    mail as unknown as MailService,
    config as unknown as ConfigService,
    subscriptions as unknown as SubscriptionsService,
  );
  return {
    service,
    prisma,
    tx,
    mail,
    config,
    subscriptions,
    setLocked: (row: ReturnType<typeof lockRow>) => {
      locked = row;
    },
    setAfter: (row: ReturnType<typeof response>) => {
      after = row;
    },
  };
}

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.mocked(emailHoldersFull).mockReset();
  vi.mocked(emailHoldersFull).mockResolvedValue(false);
  warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  error = vi
    .spyOn(Logger.prototype, 'error')
    .mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('AgencyRegistrationsService platform guard', () => {
  const callers = [
    ['an Owner of another agency', { ...platform, agencyId: 'agency-2' }],
    [
      'a Manager of the platform agency',
      { ...platform, role: 'MANAGER' as const },
    ],
    [
      'an Owner without the platform flag',
      { ...platform, platformAdmin: false },
    ],
  ] as const;

  it.each(callers)(
    'refuses %s on every route before any read',
    async (_n, who) => {
      const r = rig();
      const query = { page: 1, pageSize: 20 };
      await expect(r.service.list(who, query)).rejects.toThrow(
        new ForbiddenException(NOT_PLATFORM),
      );
      await expect(r.service.findOne(who, 'r1')).rejects.toThrow(
        ForbiddenException,
      );
      await expect(r.service.approve(who, 'r1', NOW)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        r.service.reject(who, 'r1', { reason: 'No' }, NOW),
      ).rejects.toThrow(ForbiddenException);
      expect(r.prisma.agencyRegistration.findMany).not.toHaveBeenCalled();
      expect(r.prisma.agencyRegistration.findUnique).not.toHaveBeenCalled();
      expect(r.prisma.$transaction).not.toHaveBeenCalled();
    },
  );
});

describe('AgencyRegistrationsService.list and findOne', () => {
  it('filters by status and a case-insensitive search over the three text fields', async () => {
    const r = rig();
    r.prisma.agencyRegistration.count
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(9);
    r.prisma.agencyRegistration.findMany.mockResolvedValue([
      response('PENDING_APPROVAL'),
    ]);
    const page = await r.service.list(platform, {
      page: 2,
      pageSize: 10,
      status: 'PENDING_APPROVAL',
      q: 'dee',
    });
    const where = {
      AND: [
        { status: 'PENDING_APPROVAL' },
        {
          OR: [
            { agencyName: { contains: 'dee', mode: 'insensitive' } },
            { ownerName: { contains: 'dee', mode: 'insensitive' } },
            { email: { contains: 'dee', mode: 'insensitive' } },
          ],
        },
      ],
    };
    expect(r.prisma.agencyRegistration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 10,
        take: 10,
      }),
    );
    expect(r.prisma.agencyRegistration.count).toHaveBeenNthCalledWith(1, {
      where,
    });
    expect(page).toMatchObject({
      total: 3,
      waitingCount: 9,
      page: 2,
      pageSize: 10,
    });
    expect(page.items[0]?.createdAt).toBe('2026-12-01T00:00:00.000Z');
  });

  it('adds no filter term without status or search, and counts the waiting requests regardless of filters', async () => {
    const r = rig();
    await r.service.list(platform, { page: 1, pageSize: 20 });
    expect(
      r.prisma.agencyRegistration.findMany.mock.calls[0]?.[0].where,
    ).toEqual({ AND: [{}, {}] });
    expect(r.prisma.agencyRegistration.count).toHaveBeenNthCalledWith(2, {
      where: { status: 'PENDING_APPROVAL' },
    });
  });

  it('is 404 for an unknown request', async () => {
    const r = rig();
    r.prisma.agencyRegistration.findUnique.mockResolvedValue(null);
    await expect(r.service.findOne(platform, 'nope')).rejects.toThrow(
      new NotFoundException('This agency request was not found.'),
    );
  });

  it('returns the request as the response shape', async () => {
    const r = rig();
    r.prisma.agencyRegistration.findUnique.mockResolvedValue(
      response('APPROVED', {
        verifiedAt: new Date('2026-12-02T00:00:00Z'),
        decidedAt: NOW,
      }),
    );
    await expect(r.service.findOne(platform, 'r1')).resolves.toMatchObject({
      id: 'r1',
      verifiedAt: '2026-12-02T00:00:00.000Z',
      decidedAt: NOW.toISOString(),
    });
  });
});

describe('AgencyRegistrationsService.approve', () => {
  it('creates the agency, its Owner, the General leave type and the default look, then marks it approved', async () => {
    const r = rig();
    const result = await r.service.approve(platform, 'r1', NOW);
    expect(r.tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(r.tx.agency.create).toHaveBeenCalledWith({
      data: { name: 'Deepa Staffing' },
      select: { id: true },
    });
    expect(r.tx.user.create).toHaveBeenCalledWith({
      data: {
        name: 'Deepa',
        email: 'deepa@example.test',
        passwordHash: 'hash',
        role: 'BOSS',
        agencyId: 'new-agency',
        joiningDate: new Date('2026-12-06T00:00:00.000Z'),
      },
      select: { id: true },
    });
    expect(r.tx.leaveType.create).toHaveBeenCalledWith({
      data: { agencyId: 'new-agency', name: 'General' },
      select: { id: true },
    });
    expect(r.tx.agencyBranding.create).toHaveBeenCalledWith({
      data: {
        agencyId: 'new-agency',
        accentColor: PLATFORM_BRANDING_DEFAULT.accentColor,
        tagline: PLATFORM_BRANDING_DEFAULT.tagline,
        updatedById: 'p1',
      },
      select: { id: true },
    });
    expect(r.tx.agencyRegistration.update).toHaveBeenCalledWith({
      where: { id: 'r1' },
      data: {
        status: 'APPROVED',
        decidedById: 'p1',
        decidedAt: NOW,
        agencyId: 'new-agency',
        passwordHash: null,
        verifyTokenHash: null,
      },
    });
    expect(result.status).toBe('APPROVED');
  });

  it('dates the Owner’s joining day by the India business day, not the UTC day', async () => {
    const r = rig();
    // 20:00 UTC on 5 December is 01:30 on 6 December in India.
    await r.service.approve(platform, 'r1', new Date('2026-12-05T20:00:00Z'));
    expect(r.tx.user.create.mock.calls[0]?.[0].data.joiningDate).toEqual(
      new Date('2026-12-06T00:00:00.000Z'),
    );
    // 18:29 UTC is 23:59 India, still the 5th.
    await r.service.approve(platform, 'r1', new Date('2026-12-05T18:29:00Z'));
    expect(r.tx.user.create.mock.calls[1]?.[0].data.joiningDate).toEqual(
      new Date('2026-12-05T00:00:00.000Z'),
    );
  });

  it('is 409 with its own sentence for a request whose email is not confirmed', async () => {
    const r = rig();
    r.setLocked(lockRow('PENDING_VERIFICATION'));
    await expect(r.service.approve(platform, 'r1', NOW)).rejects.toThrow(
      new ConflictException('The applicant has not confirmed their email yet.'),
    );
    expect(r.tx.agency.create).not.toHaveBeenCalled();
  });

  it.each(['APPROVED', 'REJECTED'])(
    'is 409 for a request already %s',
    async (status) => {
      const r = rig();
      r.setLocked(lockRow(status));
      await expect(r.service.approve(platform, 'r1', NOW)).rejects.toThrow(
        new ConflictException(ALREADY_DECIDED),
      );
      expect(r.tx.agency.create).not.toHaveBeenCalled();
    },
  );

  it('is 409 for a waiting request whose password hash was already cleared', async () => {
    const r = rig();
    r.setLocked(lockRow('PENDING_APPROVAL', null));
    await expect(r.service.approve(platform, 'r1', NOW)).rejects.toThrow(
      new ConflictException(ALREADY_DECIDED),
    );
    expect(r.tx.agency.create).not.toHaveBeenCalled();
  });

  it('is 404 for an unknown request after taking the row lock', async () => {
    const r = rig();
    r.tx.agencyRegistration.findUnique.mockResolvedValue(null);
    await expect(r.service.approve(platform, 'nope', NOW)).rejects.toThrow(
      new NotFoundException('This agency request was not found.'),
    );
    expect(r.tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('is 409 when the email already signs in as a vendor', async () => {
    const r = rig();
    r.tx.vendorUser.findUnique.mockResolvedValue({ id: 'v1' });
    await expect(r.service.approve(platform, 'r1', NOW)).rejects.toThrow(
      new ConflictException(EMAIL_IN_USE),
    );
    expect(r.tx.vendorUser.findUnique).toHaveBeenCalledWith({
      where: { email: 'deepa@example.test' },
      select: { id: true },
    });
    expect(r.tx.agency.create).not.toHaveBeenCalled();
  });

  it('is 409 when the email already has the most staff holders', async () => {
    const r = rig();
    vi.mocked(emailHoldersFull).mockResolvedValue(true);
    await expect(r.service.approve(platform, 'r1', NOW)).rejects.toThrow(
      new ConflictException(EMAIL_IN_USE),
    );
    expect(emailHoldersFull).toHaveBeenCalledWith(r.tx, 'deepa@example.test');
    expect(r.tx.agency.create).not.toHaveBeenCalled();
  });

  it('turns a unique violation at the write into the in-use sentence', async () => {
    const r = rig();
    r.tx.user.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
        meta: { target: ['agencyId', 'email'] },
      }),
    );
    await expect(r.service.approve(platform, 'r1', NOW)).rejects.toThrow(
      new ConflictException(EMAIL_IN_USE),
    );
    expect(r.mail.send).not.toHaveBeenCalled();
    expect(r.subscriptions.startTrial).not.toHaveBeenCalled();
  });

  it('rethrows a unique violation on another constraint instead of blaming the email', async () => {
    const r = rig();
    const clash = new Prisma.PrismaClientKnownRequestError('dup', {
      code: 'P2002',
      clientVersion: 'test',
      meta: { target: ['agencyId'] },
    });
    r.tx.agencyBranding.create.mockRejectedValue(clash);
    await expect(r.service.approve(platform, 'r1', NOW)).rejects.toBe(clash);
    expect(r.mail.send).not.toHaveBeenCalled();
  });

  it('rethrows any other database error unchanged', async () => {
    const r = rig();
    const failure = new RangeError('connection lost');
    r.tx.user.create.mockRejectedValue(failure);
    await expect(r.service.approve(platform, 'r1', NOW)).rejects.toBe(failure);
  });

  it('starts the trial and mails the sign-in link with one slash', async () => {
    const r = rig();
    await r.service.approve(platform, 'r1', NOW);
    expect(r.subscriptions.startTrial).toHaveBeenCalledWith('new-agency', NOW);
    expect(r.config.getOrThrow).toHaveBeenCalledWith('WEB_ORIGIN');
    const message = r.mail.send.mock.calls[0]?.[0];
    expect(message.to).toBe('deepa@example.test');
    expect(message.subject).toBe('Deepa Staffing is approved');
    expect(message.text).toContain('http://localhost/login');
    expect(message.text).not.toContain('//login');
  });

  it('still returns the approval when the trial cannot start, logging only the error class', async () => {
    const r = rig();
    r.subscriptions.startTrial.mockRejectedValue(new TypeError('secret'));
    await expect(r.service.approve(platform, 'r1', NOW)).resolves.toMatchObject(
      { status: 'APPROVED' },
    );
    expect(error).toHaveBeenCalledWith(
      'Trial for registration 7 was not started: TypeError.',
    );
    expect(r.mail.send).toHaveBeenCalledTimes(1);
  });

  it('starts no trial when the response carries no agency', async () => {
    const r = rig();
    r.setAfter(response('APPROVED'));
    await r.service.approve(platform, 'r1', NOW);
    expect(r.subscriptions.startTrial).not.toHaveBeenCalled();
  });

  it('still returns the approval when the mail fails, logging only the error class', async () => {
    const r = rig();
    r.mail.send.mockRejectedValue(new TypeError('smtp secret'));
    await expect(r.service.approve(platform, 'r1', NOW)).resolves.toMatchObject(
      { status: 'APPROVED' },
    );
    expect(warn).toHaveBeenCalledWith(
      'Decision mail for registration 7 was not sent: TypeError.',
    );
  });

  it('names a non-Error mail failure as unknown', async () => {
    const r = rig();
    r.mail.send.mockRejectedValue('boom');
    await r.service.approve(platform, 'r1', NOW);
    expect(warn).toHaveBeenCalledWith(
      'Decision mail for registration 7 was not sent: unknown error.',
    );
  });
});

describe('AgencyRegistrationsService.reject', () => {
  it.each(['PENDING_VERIFICATION', 'PENDING_APPROVAL'])(
    'rejects a %s request with the reason and clears its secrets',
    async (status) => {
      const r = rig();
      r.setLocked(lockRow(status));
      r.setAfter(response('REJECTED', { rejectionReason: 'Not a fit' }));
      const result = await r.service.reject(
        platform,
        'r1',
        { reason: 'Not a fit' },
        NOW,
      );
      expect(r.tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(r.tx.agencyRegistration.update).toHaveBeenCalledWith({
        where: { id: 'r1' },
        data: {
          status: 'REJECTED',
          decidedById: 'p1',
          decidedAt: NOW,
          rejectionReason: 'Not a fit',
          passwordHash: null,
          verifyTokenHash: null,
        },
      });
      expect(r.tx.agency.create).not.toHaveBeenCalled();
      expect(result.status).toBe('REJECTED');
      const message = r.mail.send.mock.calls[0]?.[0];
      expect(message.to).toBe('deepa@example.test');
      expect(message.text).toContain('Reason: Not a fit');
    },
  );

  it.each(['APPROVED', 'REJECTED'])(
    'is 409 for a request already %s, with no write and no mail',
    async (status) => {
      const r = rig();
      r.setLocked(lockRow(status));
      await expect(
        r.service.reject(platform, 'r1', { reason: 'No' }, NOW),
      ).rejects.toThrow(new ConflictException(ALREADY_DECIDED));
      expect(r.tx.agencyRegistration.update).not.toHaveBeenCalled();
      expect(r.mail.send).not.toHaveBeenCalled();
    },
  );

  it('is 404 for an unknown request, after the lock query', async () => {
    const r = rig();
    r.tx.agencyRegistration.findUnique.mockResolvedValue(null);
    await expect(
      r.service.reject(platform, 'nope', { reason: 'No' }, NOW),
    ).rejects.toThrow(
      new NotFoundException('This agency request was not found.'),
    );
    expect(r.tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(r.tx.agencyRegistration.update).not.toHaveBeenCalled();
  });

  it('keeps the rejection when the mail fails', async () => {
    const r = rig();
    r.setAfter(response('REJECTED'));
    r.mail.send.mockRejectedValue(new TypeError('smtp'));
    await expect(
      r.service.reject(platform, 'r1', { reason: 'No' }, NOW),
    ).resolves.toMatchObject({ status: 'REJECTED' });
    expect(warn).toHaveBeenCalledWith(
      'Decision mail for registration 7 was not sent: TypeError.',
    );
  });
});

describe('AgencyRegistrationsService extra branches', () => {
  it('list with only a search adds the OR term and an empty status term', async () => {
    const r = rig();
    await r.service.list(platform, { page: 1, pageSize: 20, q: 'dee' });
    const where = r.prisma.agencyRegistration.findMany.mock.calls[0]?.[0].where;
    expect(where.AND[0]).toEqual({});
    expect(where.AND[1]).toEqual({
      OR: [
        { agencyName: { contains: 'dee', mode: 'insensitive' } },
        { ownerName: { contains: 'dee', mode: 'insensitive' } },
        { email: { contains: 'dee', mode: 'insensitive' } },
      ],
    });
  });

  it('list with only a status adds the status term and an empty search term, and still counts waiting', async () => {
    const r = rig();
    r.prisma.agencyRegistration.count
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(4);
    const page = await r.service.list(platform, {
      page: 1,
      pageSize: 20,
      status: 'APPROVED',
    });
    const where = r.prisma.agencyRegistration.findMany.mock.calls[0]?.[0].where;
    expect(where).toEqual({ AND: [{ status: 'APPROVED' }, {}] });
    expect(page.waitingCount).toBe(4);
  });

  it('names a non-Error trial failure as unknown', async () => {
    const r = rig();
    r.subscriptions.startTrial.mockRejectedValue('boom');
    await expect(r.service.approve(platform, 'r1', NOW)).resolves.toMatchObject(
      { status: 'APPROVED' },
    );
    expect(error).toHaveBeenCalledWith(
      'Trial for registration 7 was not started: unknown error.',
    );
  });

  it('names a non-Error mail failure on a rejection as unknown and keeps the rejection', async () => {
    const r = rig();
    r.setAfter(response('REJECTED'));
    r.mail.send.mockRejectedValue('boom');
    await expect(
      r.service.reject(platform, 'r1', { reason: 'No' }, NOW),
    ).resolves.toMatchObject({ status: 'REJECTED' });
    expect(warn).toHaveBeenCalledWith(
      'Decision mail for registration 7 was not sent: unknown error.',
    );
  });

  it('refuses before anything is written when the web address is not configured, never after a committed approval', async () => {
    const r = rig();
    r.config.getOrThrow.mockImplementation(() => {
      throw new Error('Configuration key "WEB_ORIGIN" does not exist');
    });
    await expect(r.service.approve(platform, 'r1', NOW)).rejects.toThrow(
      'WEB_ORIGIN',
    );
    expect(r.prisma.$transaction).not.toHaveBeenCalled();
    expect(r.tx.agency.create).not.toHaveBeenCalled();
    expect(r.subscriptions.startTrial).not.toHaveBeenCalled();
  });

  it('findOne without a transaction client reads through the service prisma', async () => {
    const r = rig();
    await r.service.findOne(platform, 'r1');
    expect(r.prisma.agencyRegistration.findUnique).toHaveBeenCalledWith({
      where: { id: 'r1' },
      select: expect.any(Object),
    });
  });
});
