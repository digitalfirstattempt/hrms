import { Logger, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  AGENCY_VERIFICATION_HOURS,
  AGENCY_VERIFICATION_RESEND_SECONDS,
} from '@fa/shared';
import { hashOnboardingToken } from '../client-onboarding/onboarding-token.js';
import { Prisma } from '../generated/prisma/client.js';
import type { MailService } from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AgencyRegistrationNoticesService } from './agency-registration-notices.service.js';
import {
  AgencyRegistrationPublicService,
  LINK_NOT_VALID,
  RECEIPT_MESSAGE,
} from './agency-registration-public.service.js';

vi.mock('../auth/password.js', () => ({
  hashPassword: vi.fn().mockResolvedValue('argon-hash'),
}));

const NOW = new Date('2026-11-13T06:00:00Z');
const dto = {
  agencyName: 'Acme',
  ownerName: 'Deepa',
  email: 'deepa@acme.test',
  password: 'a-long-password',
} as never;

function setup() {
  const db = {
    agencyRegistration: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ code: 5 }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ code: 5, email: 'deepa@acme.test', ownerName: 'Deepa' }),
    },
    user: { findFirst: vi.fn().mockResolvedValue(null) },
    vendorUser: { findUnique: vi.fn().mockResolvedValue(null) },
  };
  const mail = { send: vi.fn().mockResolvedValue(undefined) };
  const config = { getOrThrow: vi.fn().mockReturnValue('https://hrms.test/') };
  const notices = { confirmed: vi.fn() };
  const service = new AgencyRegistrationPublicService(
    db as unknown as PrismaService,
    mail as unknown as MailService,
    config as unknown as ConfigService,
    notices as unknown as AgencyRegistrationNoticesService,
  );
  return { service, db, mail, notices };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

describe('register', () => {
  it('stores only the hash of the password and of the link token and mails the link once', async () => {
    const { service, db, mail } = setup();
    const out = await service.register(dto, NOW);
    expect(out).toEqual({ message: RECEIPT_MESSAGE });
    const data = db.agencyRegistration.create.mock.calls[0][0].data;
    expect(data.passwordHash).toBe('argon-hash');
    expect(data.phone).toBeNull();
    expect(data.verifyExpiresAt).toEqual(new Date(NOW.getTime() + AGENCY_VERIFICATION_HOURS * 3_600_000));
    const text: string = mail.send.mock.calls[0][0].text;
    const token = /\/register\/verify\/([A-Za-z0-9_-]{43})/.exec(text)?.[1] ?? '';
    expect(hashOnboardingToken(token)).toBe(data.verifyTokenHash);
    expect(text).toContain('https://hrms.test/register/verify/');
    expect(JSON.stringify(data)).not.toContain(token);
  });

  it('answers the same receipt for an email that is a staff or a vendor login and sends nothing', async () => {
    const a = setup();
    a.db.user.findFirst.mockResolvedValue({ id: 'u' });
    expect(await a.service.register(dto, NOW)).toEqual({ message: RECEIPT_MESSAGE });
    const b = setup();
    b.db.vendorUser.findUnique.mockResolvedValue({ id: 'v' });
    expect(await b.service.register(dto, NOW)).toEqual({ message: RECEIPT_MESSAGE });
    for (const s of [a, b]) {
      expect(s.db.agencyRegistration.create).not.toHaveBeenCalled();
      expect(s.mail.send).not.toHaveBeenCalled();
    }
  });

  it('sends a fresh link for an open request waiting for its email, without overwriting what was typed first', async () => {
    const { service, db, mail } = setup();
    db.agencyRegistration.findFirst.mockResolvedValue({ id: 'r1', status: 'PENDING_VERIFICATION' });
    const out = await service.register(dto, NOW);
    expect(out.message).toBe(RECEIPT_MESSAGE);
    expect(db.agencyRegistration.create).not.toHaveBeenCalled();
    expect(db.agencyRegistration.updateMany.mock.calls[0][0].where).toMatchObject({ id: 'r1', status: 'PENDING_VERIFICATION' });
    expect(mail.send).toHaveBeenCalledOnce();
  });

  it('does nothing more for a request already waiting for approval', async () => {
    const { service, db, mail } = setup();
    db.agencyRegistration.findFirst.mockResolvedValue({ id: 'r1', status: 'PENDING_APPROVAL' });
    expect((await service.register(dto, NOW)).message).toBe(RECEIPT_MESSAGE);
    expect(db.agencyRegistration.updateMany).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('gives the same receipt when a racing signup hits the unique index, and rethrows other errors', async () => {
    const a = setup();
    a.db.agencyRegistration.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' }));
    expect((await a.service.register(dto, NOW)).message).toBe(RECEIPT_MESSAGE);
    const b = setup();
    b.db.agencyRegistration.create.mockRejectedValue(new Error('db down'));
    await expect(b.service.register(dto, NOW)).rejects.toThrow('db down');
  });

  it('still gives the receipt when the mail cannot be sent', async () => {
    const { service, mail } = setup();
    mail.send.mockRejectedValue(new Error('smtp'));
    expect((await service.register({ ...(dto as object), phone: '9999999999' } as never, NOW)).message).toBe(RECEIPT_MESSAGE);
  });
});

describe('resend', () => {
  it('looks only at requests still waiting for their email and gives the same receipt either way', async () => {
    const { service, db, mail } = setup();
    expect((await service.resend({ email: 'x@y.test' } as never, NOW)).message).toBe(RECEIPT_MESSAGE);
    expect(db.agencyRegistration.findFirst.mock.calls[0][0].where).toEqual({ email: 'x@y.test', status: 'PENDING_VERIFICATION' });
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('sends one link per wait window: a second request inside it claims nothing and sends nothing', async () => {
    const { service, db, mail } = setup();
    db.agencyRegistration.findFirst.mockResolvedValue({ id: 'r1' });
    db.agencyRegistration.updateMany.mockResolvedValue({ count: 0 });
    await service.resend({ email: 'x@y.test' } as never, NOW);
    const or = db.agencyRegistration.updateMany.mock.calls[0][0].where.OR;
    expect(or[1].verifySentAt.lte).toEqual(new Date(NOW.getTime() - AGENCY_VERIFICATION_RESEND_SECONDS * 1000));
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('sends the link when the window has passed', async () => {
    const { service, db, mail } = setup();
    db.agencyRegistration.findFirst.mockResolvedValue({ id: 'r1' });
    await service.resend({ email: 'x@y.test' } as never, NOW);
    expect(mail.send).toHaveBeenCalledOnce();
  });
});

describe('verify', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'r1',
    code: 5,
    agencyName: 'Acme',
    status: 'PENDING_VERIFICATION',
    verifyExpiresAt: new Date(NOW.getTime() + 1000),
    ...over,
  });

  it('looks the link up by the hash of the token', async () => {
    const { service, db } = setup();
    db.agencyRegistration.findUnique.mockResolvedValue(null);
    await expect(service.verify({ token: 'tok' } as never, NOW)).rejects.toThrow(LINK_NOT_VALID);
    expect(db.agencyRegistration.findUnique.mock.calls[0][0].where).toEqual({ verifyTokenHash: hashOnboardingToken('tok') });
  });

  it.each([
    ['expired', { verifyExpiresAt: new Date(NOW.getTime() - 1) }],
    ['without an expiry', { verifyExpiresAt: null }],
    ['already rejected', { status: 'REJECTED' }],
  ])('refuses a link that is %s with the same 404 sentence', async (_n, over) => {
    const { service, db } = setup();
    db.agencyRegistration.findUnique.mockResolvedValue(row(over));
    await expect(service.verify({ token: 't' } as never, NOW)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('treats a second click as fine and does not tell the platform again', async () => {
    const { service, db, notices } = setup();
    db.agencyRegistration.findUnique.mockResolvedValue(row({ status: 'PENDING_APPROVAL' }));
    expect(await service.verify({ token: 't' } as never, NOW)).toEqual({ agencyName: 'Acme', status: 'PENDING_APPROVAL' });
    expect(db.agencyRegistration.updateMany).not.toHaveBeenCalled();
    expect(notices.confirmed).not.toHaveBeenCalled();
  });

  it('moves the request to waiting for approval and tells the platform once', async () => {
    const { service, db, notices } = setup();
    db.agencyRegistration.findUnique.mockResolvedValue(row());
    expect(await service.verify({ token: 't' } as never, NOW)).toEqual({ agencyName: 'Acme', status: 'PENDING_APPROVAL' });
    expect(db.agencyRegistration.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', status: 'PENDING_VERIFICATION' },
      data: { status: 'PENDING_APPROVAL', verifiedAt: NOW },
    });
    expect(notices.confirmed).toHaveBeenCalledOnce();
  });

  it('does not tell the platform when a racing click moved nothing', async () => {
    const { service, db, notices } = setup();
    db.agencyRegistration.findUnique.mockResolvedValue(row());
    db.agencyRegistration.updateMany.mockResolvedValue({ count: 0 });
    await service.verify({ token: 't' } as never, NOW);
    expect(notices.confirmed).not.toHaveBeenCalled();
  });
});
