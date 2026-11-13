import {
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PLATFORM_AGENCY_ID, PLATFORM_BRANDING_DEFAULT } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { MailService } from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SubscriptionsService } from '../subscriptions/subscriptions.service.js';
import { AgencyRegistrationsService } from './agency-registrations.service.js';

const operator = {
  id: 'op-1',
  role: 'BOSS' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
};
const NOW = new Date('2026-11-13T06:30:00Z');
const ID = '00000000-0000-4000-8000-000000000001';

function dbRow(over: Record<string, unknown> = {}) {
  return {
    id: ID,
    code: 7,
    agencyName: 'Acme Staffing',
    ownerName: 'Deepa',
    email: 'deepa@acme.test',
    phone: null,
    status: 'APPROVED',
    verifiedAt: new Date('2026-11-12T00:00:00Z'),
    decidedAt: NOW,
    rejectionReason: null,
    createdAt: new Date('2026-11-11T00:00:00Z'),
    decidedBy: { id: 'op-1', name: 'Op' },
    agency: { id: 'ag-new', code: 'AGY-0002', name: 'Acme Staffing' },
    ...over,
  };
}

function setup() {
  const tx = {
    $queryRaw: vi.fn(),
    agencyRegistration: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    vendorUser: { findUnique: vi.fn().mockResolvedValue(null) },
    user: { count: vi.fn().mockResolvedValue(0), create: vi.fn() },
    agency: { create: vi.fn().mockResolvedValue({ id: 'ag-new' }) },
    leaveType: { create: vi.fn() },
    agencyBranding: { create: vi.fn() },
  };
  const db = {
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: unknown) => unknown)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
    agencyRegistration: { findMany: vi.fn(), count: vi.fn() },
  };
  const mail = { send: vi.fn().mockResolvedValue(undefined) };
  const config = { getOrThrow: vi.fn().mockReturnValue('https://hrms.test/') };
  const subs = { startTrial: vi.fn().mockResolvedValue(undefined) };
  const service = new AgencyRegistrationsService(
    db as unknown as PrismaService,
    mail as unknown as MailService,
    config as unknown as ConfigService,
    subs as unknown as SubscriptionsService,
  );
  return { service, db, tx, mail, subs };
}

/** Locked row the approve and reject read, then the response read after the write. */
function lock(tx: ReturnType<typeof setup>['tx'], over: Record<string, unknown> = {}) {
  tx.agencyRegistration.findUnique
    .mockResolvedValueOnce({
      status: 'PENDING_APPROVAL',
      email: 'deepa@acme.test',
      ownerName: 'Deepa',
      agencyName: 'Acme Staffing',
      passwordHash: 'hash',
      ...over,
    })
    .mockResolvedValue(dbRow());
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});

describe('platform gate', () => {
  it.each([
    ['an Owner of another agency', { ...operator, agencyId: 'ag-2' }],
    ['the platform Owner without the admin flag', { ...operator, platformAdmin: false }],
    ['a Manager of the platform agency', { ...operator, role: 'MANAGER' as const }],
  ])('refuses %s with 403 before any query', async (_n, caller) => {
    const { service, db, tx } = setup();
    await expect(service.list(caller, { page: 1, pageSize: 10 } as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.findOne(caller, ID)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.approve(caller, ID)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.reject(caller, ID, { reason: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
});

describe('list', () => {
  it('filters by status and searches name, owner and email, and counts the requests that wait', async () => {
    const { service, db } = setup();
    db.agencyRegistration.findMany.mockResolvedValue([dbRow({ verifiedAt: null, decidedAt: null, decidedBy: null, agency: null, status: 'PENDING_VERIFICATION' })]);
    db.agencyRegistration.count.mockResolvedValueOnce(3).mockResolvedValueOnce(2);
    const out = await service.list(operator, { page: 2, pageSize: 5, status: 'PENDING_APPROVAL', q: 'acme' } as never);
    const arg = db.agencyRegistration.findMany.mock.calls[0][0];
    expect(arg.where.AND[0]).toEqual({ status: 'PENDING_APPROVAL' });
    expect(arg.where.AND[1].OR).toHaveLength(3);
    expect(arg.skip).toBe(5);
    expect(out).toMatchObject({ total: 3, waitingCount: 2, page: 2, pageSize: 5 });
    expect(out.items[0]).toMatchObject({ verifiedAt: null, decidedAt: null, agency: null });
    expect(db.agencyRegistration.count.mock.calls[1][0]).toEqual({ where: { status: 'PENDING_APPROVAL' } });
  });

  it('applies no filter when none is given', async () => {
    const { service, db } = setup();
    db.agencyRegistration.findMany.mockResolvedValue([]);
    db.agencyRegistration.count.mockResolvedValue(0);
    await service.list(operator, { page: 1, pageSize: 10 } as never);
    expect(db.agencyRegistration.findMany.mock.calls[0][0].where).toEqual({ AND: [{}, {}] });
  });
});

describe('findOne', () => {
  it('answers 404 for an unknown request and the response for a known one', async () => {
    const { service, tx } = setup();
    tx.agencyRegistration.findUnique.mockResolvedValueOnce(null);
    await expect(service.findOne(operator, ID, tx as never)).rejects.toBeInstanceOf(NotFoundException);
    tx.agencyRegistration.findUnique.mockResolvedValueOnce(dbRow());
    const out = await service.findOne(operator, ID, tx as never);
    expect(out.verifiedAt).toBe('2026-11-12T00:00:00.000Z');
    expect(out.createdAt).toBe('2026-11-11T00:00:00.000Z');
  });
});

describe('approve', () => {
  it('creates a fresh agency, its first Owner, a leave type and the default branding, clears the secrets, starts the trial and mails the sign-in link', async () => {
    const { service, tx, mail, subs } = setup();
    lock(tx);
    const out = await service.approve(operator, ID, NOW);
    expect(tx.agency.create.mock.calls[0][0].data).toEqual({ name: 'Acme Staffing' });
    const user = tx.user.create.mock.calls[0][0].data;
    expect(user).toMatchObject({
      email: 'deepa@acme.test',
      role: 'BOSS',
      agencyId: 'ag-new',
      passwordHash: 'hash',
    });
    expect(user.joiningDate).toEqual(new Date('2026-11-13T00:00:00Z'));
    expect(tx.leaveType.create.mock.calls[0][0].data).toEqual({ agencyId: 'ag-new', name: 'General' });
    expect(tx.agencyBranding.create.mock.calls[0][0].data).toEqual({
      agencyId: 'ag-new',
      accentColor: PLATFORM_BRANDING_DEFAULT.accentColor,
      tagline: PLATFORM_BRANDING_DEFAULT.tagline,
      updatedById: 'op-1',
    });
    expect(tx.agencyRegistration.update.mock.calls[0][0].data).toMatchObject({
      status: 'APPROVED',
      decidedById: 'op-1',
      agencyId: 'ag-new',
      passwordHash: null,
      verifyTokenHash: null,
    });
    expect(subs.startTrial).toHaveBeenCalledWith('ag-new', NOW);
    const sent = mail.send.mock.calls[0][0];
    expect(sent.to).toBe('deepa@acme.test');
    expect(sent.text).toContain('https://hrms.test/login');
    expect(sent.text).not.toContain('hash');
    expect(out.code).toBe(7);
  });

  it('is 404 for an unknown request', async () => {
    const { service, tx } = setup();
    tx.agencyRegistration.findUnique.mockResolvedValueOnce(null);
    await expect(service.approve(operator, ID)).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each(['APPROVED', 'REJECTED'])('is 409 for a request already %s', async (status) => {
    const { service, tx } = setup();
    lock(tx, { status });
    await expect(service.approve(operator, ID)).rejects.toThrow('This request was already decided.');
    expect(tx.agency.create).not.toHaveBeenCalled();
  });

  it('is 409 while the applicant has not confirmed the email', async () => {
    const { service, tx } = setup();
    lock(tx, { status: 'PENDING_VERIFICATION' });
    await expect(service.approve(operator, ID)).rejects.toThrow('has not confirmed their email');
  });

  it('is 409 when the stored password hash is already gone', async () => {
    const { service, tx } = setup();
    lock(tx, { passwordHash: null });
    await expect(service.approve(operator, ID)).rejects.toThrow('already decided');
  });

  it('is 409 when the email already belongs to a vendor login or to the most staff rows allowed', async () => {
    const a = setup();
    lock(a.tx);
    a.tx.vendorUser.findUnique.mockResolvedValue({ id: 'v' });
    await expect(a.service.approve(operator, ID)).rejects.toThrow('already belongs to a sign-in');
    const b = setup();
    lock(b.tx);
    b.tx.user.count.mockResolvedValue(99);
    await expect(b.service.approve(operator, ID)).rejects.toBeInstanceOf(ConflictException);
    expect(b.tx.agency.create).not.toHaveBeenCalled();
  });

  it('turns a lost race on the unique email into the same 409', async () => {
    const { service, tx } = setup();
    lock(tx);
    tx.user.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' }));
    await expect(service.approve(operator, ID)).rejects.toBeInstanceOf(ConflictException);
  });

  it('rethrows any other database error', async () => {
    const { service, tx } = setup();
    lock(tx);
    tx.user.create.mockRejectedValue(new Error('connection lost'));
    await expect(service.approve(operator, ID)).rejects.toThrow('connection lost');
  });

  it('keeps the approval when the trial cannot start or the mail cannot go out', async () => {
    const { service, tx, mail, subs } = setup();
    lock(tx);
    subs.startTrial.mockRejectedValue(new TypeError('boom'));
    mail.send.mockRejectedValue(new Error('smtp down'));
    const out = await service.approve(operator, ID, NOW);
    expect(out.agency?.id).toBe('ag-new');
  });

  it('does not start a trial when the response carries no agency', async () => {
    const { service, tx, subs } = setup();
    tx.agencyRegistration.findUnique
      .mockResolvedValueOnce({ status: 'PENDING_APPROVAL', email: 'a@b.test', ownerName: 'Deepa', agencyName: 'A', passwordHash: 'h' })
      .mockResolvedValue(dbRow({ agency: null }));
    await service.approve(operator, ID, NOW);
    expect(subs.startTrial).not.toHaveBeenCalled();
  });
});

describe('reject', () => {
  it('records the reason and the decider, clears the secrets and mails the reason', async () => {
    const { service, tx, mail } = setup();
    lock(tx, { status: 'PENDING_VERIFICATION', passwordHash: 'h' });
    await service.reject(operator, ID, { reason: 'Not a real agency' }, NOW);
    expect(tx.agencyRegistration.update.mock.calls[0][0].data).toEqual({
      status: 'REJECTED',
      decidedById: 'op-1',
      decidedAt: NOW,
      rejectionReason: 'Not a real agency',
      passwordHash: null,
      verifyTokenHash: null,
    });
    expect(mail.send.mock.calls[0][0].text).toContain('Reason: Not a real agency');
  });

  it('is 409 for a request already decided and 404 for an unknown one', async () => {
    const { service, tx } = setup();
    lock(tx, { status: 'REJECTED' });
    await expect(service.reject(operator, ID, { reason: 'x' })).rejects.toBeInstanceOf(ConflictException);
    tx.agencyRegistration.findUnique.mockReset().mockResolvedValueOnce(null);
    await expect(service.reject(operator, ID, { reason: 'x' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('keeps the rejection when the mail cannot be sent', async () => {
    const { service, tx, mail } = setup();
    lock(tx);
    mail.send.mockRejectedValue('nope');
    await expect(service.reject(operator, ID, { reason: 'x' })).resolves.toBeDefined();
  });
});
