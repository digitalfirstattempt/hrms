import { Logger, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AGENCY_VERIFICATION_HOURS,
  AGENCY_VERIFICATION_RESEND_SECONDS,
} from '@fa/shared';
import { isStaffEmail, isVendorLoginEmail } from '../auth/login-identity.js';
import { hashPassword } from '../auth/password.js';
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

vi.mock('../auth/login-identity.js', () => ({
  isStaffEmail: vi.fn(),
  isVendorLoginEmail: vi.fn(),
}));
vi.mock('../auth/password.js', () => ({ hashPassword: vi.fn() }));

const NOW = new Date('2026-12-05T10:00:00Z');
const HOUR = 60 * 60 * 1000;
const dto = {
  agencyName: 'Deepa Staffing',
  ownerName: 'Deepa',
  email: 'deepa@example.test',
  password: 'a-long-test-password',
};

function rig() {
  const agencyRegistration = {
    findFirst: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue({ code: 7 }),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    findUniqueOrThrow: vi.fn().mockResolvedValue({
      code: 7,
      email: 'deepa@example.test',
      ownerName: 'Deepa',
    }),
    findUnique: vi.fn().mockResolvedValue(null),
  };
  const prisma = { agencyRegistration };
  const mail = { send: vi.fn().mockResolvedValue({}) };
  const config = {
    getOrThrow: vi.fn().mockReturnValue('http://localhost/'),
  };
  const notices = { confirmed: vi.fn().mockResolvedValue(undefined) };
  const service = new AgencyRegistrationPublicService(
    prisma as unknown as PrismaService,
    mail as unknown as MailService,
    config as unknown as ConfigService,
    notices as unknown as AgencyRegistrationNoticesService,
  );
  return { service, agencyRegistration, mail, config, notices };
}

/** The token in a verification mail's link. */
function tokenOf(message: { text?: string }): string {
  const match = /\/register\/verify\/([A-Za-z0-9_-]+)/.exec(message.text ?? '');
  if (!match?.[1]) throw new Error('No link in the mail.');
  return match[1];
}

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.mocked(isStaffEmail).mockReset();
  vi.mocked(isStaffEmail).mockResolvedValue(false);
  vi.mocked(isVendorLoginEmail).mockReset();
  vi.mocked(isVendorLoginEmail).mockResolvedValue(false);
  vi.mocked(hashPassword).mockReset();
  vi.mocked(hashPassword).mockImplementation((p: string) =>
    Promise.resolve(`hashed:${p}`),
  );
  warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('AgencyRegistrationPublicService.register', () => {
  it('answers the same receipt for a staff email, with no row and no mail', async () => {
    const r = rig();
    vi.mocked(isStaffEmail).mockResolvedValue(true);
    await expect(r.service.register(dto, NOW)).resolves.toEqual({
      message: RECEIPT_MESSAGE,
    });
    expect(r.agencyRegistration.create).not.toHaveBeenCalled();
    expect(r.mail.send).not.toHaveBeenCalled();
  });

  it('answers the same receipt for a vendor login email, with no row and no mail', async () => {
    const r = rig();
    vi.mocked(isVendorLoginEmail).mockResolvedValue(true);
    await expect(r.service.register(dto, NOW)).resolves.toEqual({
      message: RECEIPT_MESSAGE,
    });
    expect(r.agencyRegistration.create).not.toHaveBeenCalled();
    expect(r.mail.send).not.toHaveBeenCalled();
  });

  it('hashes the password before it looks anything up', async () => {
    const r = rig();
    const order: string[] = [];
    vi.mocked(hashPassword).mockImplementation(() => {
      order.push('hash');
      return Promise.resolve('h');
    });
    r.agencyRegistration.findFirst.mockImplementation(() => {
      order.push('lookup');
      return Promise.resolve({ id: 'r1', status: 'PENDING_APPROVAL' });
    });
    await r.service.register(dto, NOW);
    expect(order).toEqual(['hash', 'lookup']);
  });

  it('looks for an open request of the same email', async () => {
    const r = rig();
    await r.service.register(dto, NOW);
    expect(r.agencyRegistration.findFirst).toHaveBeenCalledWith({
      where: {
        email: 'deepa@example.test',
        status: { in: ['PENDING_VERIFICATION', 'PENDING_APPROVAL'] },
      },
      select: { id: true, status: true },
    });
  });

  it('sends a fresh link only, for an open request still waiting for its email check', async () => {
    const r = rig();
    r.agencyRegistration.findFirst.mockResolvedValue({
      id: 'r1',
      status: 'PENDING_VERIFICATION',
    });
    await expect(r.service.register(dto, NOW)).resolves.toEqual({
      message: RECEIPT_MESSAGE,
    });
    expect(r.agencyRegistration.create).not.toHaveBeenCalled();
    expect(r.agencyRegistration.updateMany).toHaveBeenCalledTimes(1);
    expect(r.agencyRegistration.updateMany.mock.calls[0]?.[0].where.id).toBe(
      'r1',
    );
    expect(r.mail.send).toHaveBeenCalledTimes(1);
    expect(isStaffEmail).not.toHaveBeenCalled();
  });

  it('sends nothing for a request already waiting for approval', async () => {
    const r = rig();
    r.agencyRegistration.findFirst.mockResolvedValue({
      id: 'r1',
      status: 'PENDING_APPROVAL',
    });
    await expect(r.service.register(dto, NOW)).resolves.toEqual({
      message: RECEIPT_MESSAGE,
    });
    expect(r.agencyRegistration.updateMany).not.toHaveBeenCalled();
    expect(r.agencyRegistration.create).not.toHaveBeenCalled();
    expect(r.mail.send).not.toHaveBeenCalled();
  });

  it('creates a pending row with the hashed password, a hashed token and the verify window', async () => {
    const r = rig();
    await r.service.register({ ...dto, phone: '9876543210' }, NOW);
    const args = r.agencyRegistration.create.mock.calls[0]?.[0];
    const message = r.mail.send.mock.calls[0]?.[0];
    const token = tokenOf(message);
    expect(args.data).toEqual({
      agencyName: 'Deepa Staffing',
      ownerName: 'Deepa',
      email: 'deepa@example.test',
      phone: '9876543210',
      passwordHash: 'hashed:a-long-test-password',
      verifyTokenHash: hashOnboardingToken(token),
      verifyExpiresAt: new Date(
        NOW.getTime() + AGENCY_VERIFICATION_HOURS * HOUR,
      ),
      verifySentAt: NOW,
    });
    expect(args.data.verifyTokenHash).not.toBe(token);
    expect(JSON.stringify(args.data)).not.toContain(token);
    expect(args.select).toEqual({ code: true });
  });

  it('stores no phone as null', async () => {
    const r = rig();
    await r.service.register(dto, NOW);
    expect(
      r.agencyRegistration.create.mock.calls[0]?.[0].data.phone,
    ).toBeNull();
  });

  it('mails the verification link under the web origin with one slash', async () => {
    const r = rig();
    await r.service.register(dto, NOW);
    const message = r.mail.send.mock.calls[0]?.[0];
    expect(message.to).toBe('deepa@example.test');
    expect(message.text).toContain('http://localhost/register/verify/');
    expect(message.text).not.toContain('//register');
    expect(r.config.getOrThrow).toHaveBeenCalledWith('WEB_ORIGIN');
  });

  it('answers the receipt when the mail fails, logging neither the link nor the address', async () => {
    const r = rig();
    r.mail.send.mockRejectedValue(new TypeError('smtp'));
    await expect(r.service.register(dto, NOW)).resolves.toEqual({
      message: RECEIPT_MESSAGE,
    });
    expect(warn).toHaveBeenCalledWith(
      'Verification mail for registration 7 was not sent: TypeError.',
    );
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain('deepa@example.test');
    expect(logged).not.toContain('/register/verify');
  });

  it('treats a racing duplicate email as the receipt', async () => {
    const r = rig();
    r.agencyRegistration.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(r.service.register(dto, NOW)).resolves.toEqual({
      message: RECEIPT_MESSAGE,
    });
    expect(r.mail.send).not.toHaveBeenCalled();
  });

  it('rethrows any other database error unchanged', async () => {
    const r = rig();
    const failure = new RangeError('connection lost');
    r.agencyRegistration.create.mockRejectedValue(failure);
    await expect(r.service.register(dto, NOW)).rejects.toBe(failure);
  });
});

describe('AgencyRegistrationPublicService.resend', () => {
  it('answers the receipt and sends nothing when no request waits for its email check', async () => {
    const r = rig();
    await expect(
      r.service.resend({ email: 'deepa@example.test' }, NOW),
    ).resolves.toEqual({ message: RECEIPT_MESSAGE });
    expect(r.agencyRegistration.findFirst).toHaveBeenCalledWith({
      where: { email: 'deepa@example.test', status: 'PENDING_VERIFICATION' },
      select: { id: true },
    });
    expect(r.mail.send).not.toHaveBeenCalled();
  });

  it('sends one new link for a request waiting for its email check', async () => {
    const r = rig();
    r.agencyRegistration.findFirst.mockResolvedValue({ id: 'r1' });
    await expect(
      r.service.resend({ email: 'deepa@example.test' }, NOW),
    ).resolves.toEqual({ message: RECEIPT_MESSAGE });
    expect(r.mail.send).toHaveBeenCalledTimes(1);
  });
});

describe('AgencyRegistrationPublicService link throttle and rotation', () => {
  const resend = (r: ReturnType<typeof rig>) => {
    r.agencyRegistration.findFirst.mockResolvedValue({ id: 'r1' });
    return r.service.resend({ email: 'deepa@example.test' }, NOW);
  };

  it('claims only a request never sent a link or last sent one at least the wait ago', async () => {
    const r = rig();
    await resend(r);
    const where = r.agencyRegistration.updateMany.mock.calls[0]?.[0].where;
    expect(where).toEqual({
      id: 'r1',
      status: 'PENDING_VERIFICATION',
      OR: [
        { verifySentAt: null },
        {
          verifySentAt: {
            lte: new Date(
              NOW.getTime() - AGENCY_VERIFICATION_RESEND_SECONDS * 1000,
            ),
          },
        },
      ],
    });
    // The edge is inclusive: a link sent exactly one wait ago may be replaced, one second later may not.
    expect(AGENCY_VERIFICATION_RESEND_SECONDS).toBe(60);
    expect(where.OR[1].verifySentAt.lte).toEqual(
      new Date('2026-12-05T09:59:00Z'),
    );
  });

  it('sends nothing and reads nothing more when the claim is refused', async () => {
    const r = rig();
    r.agencyRegistration.updateMany.mockResolvedValue({ count: 0 });
    await resend(r);
    expect(r.agencyRegistration.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(r.mail.send).not.toHaveBeenCalled();
  });

  it('rotates the token and resets the expiry, then mails the new link to the stored address', async () => {
    const r = rig();
    await resend(r);
    const data = r.agencyRegistration.updateMany.mock.calls[0]?.[0].data;
    const token = tokenOf(r.mail.send.mock.calls[0]?.[0]);
    expect(data).toEqual({
      verifyTokenHash: hashOnboardingToken(token),
      verifyExpiresAt: new Date(
        NOW.getTime() + AGENCY_VERIFICATION_HOURS * HOUR,
      ),
      verifySentAt: NOW,
    });
    expect(r.agencyRegistration.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 'r1' },
      select: { code: true, email: true, ownerName: true },
    });
    expect(r.mail.send.mock.calls[0]?.[0].to).toBe('deepa@example.test');
  });
});

describe('AgencyRegistrationPublicService.verify', () => {
  const pending = (over: Record<string, unknown> = {}) => ({
    id: 'r1',
    code: 7,
    agencyName: 'Deepa Staffing',
    status: 'PENDING_VERIFICATION',
    verifyExpiresAt: new Date(NOW.getTime() + HOUR),
    ...over,
  });

  it('is 404 for an unknown token, looked up by its hash', async () => {
    const r = rig();
    await expect(r.service.verify({ token: 'tok' }, NOW)).rejects.toThrow(
      new NotFoundException(LINK_NOT_VALID),
    );
    expect(r.agencyRegistration.findUnique).toHaveBeenCalledWith({
      where: { verifyTokenHash: hashOnboardingToken('tok') },
      select: {
        id: true,
        code: true,
        agencyName: true,
        status: true,
        verifyExpiresAt: true,
      },
    });
  });

  it('answers an already confirmed request without writing or notifying', async () => {
    const r = rig();
    r.agencyRegistration.findUnique.mockResolvedValue(
      pending({ status: 'PENDING_APPROVAL', verifyExpiresAt: null }),
    );
    await expect(r.service.verify({ token: 'tok' }, NOW)).resolves.toEqual({
      agencyName: 'Deepa Staffing',
      status: 'PENDING_APPROVAL',
    });
    expect(r.agencyRegistration.updateMany).not.toHaveBeenCalled();
    expect(r.notices.confirmed).not.toHaveBeenCalled();
  });

  it.each(['APPROVED', 'REJECTED'])(
    'is 404 for a %s request',
    async (status) => {
      const r = rig();
      r.agencyRegistration.findUnique.mockResolvedValue(pending({ status }));
      await expect(r.service.verify({ token: 'tok' }, NOW)).rejects.toThrow(
        new NotFoundException(LINK_NOT_VALID),
      );
      expect(r.agencyRegistration.updateMany).not.toHaveBeenCalled();
    },
  );

  it('is 404 for an expired link, one that expires this instant, and one with no expiry', async () => {
    const r = rig();
    for (const verifyExpiresAt of [new Date(NOW.getTime() - 1), NOW, null]) {
      r.agencyRegistration.findUnique.mockResolvedValue(
        pending({ verifyExpiresAt }),
      );
      await expect(r.service.verify({ token: 'tok' }, NOW)).rejects.toThrow(
        new NotFoundException(LINK_NOT_VALID),
      );
    }
    expect(r.agencyRegistration.updateMany).not.toHaveBeenCalled();
  });

  it('accepts a link that expires one millisecond after now', async () => {
    const r = rig();
    r.agencyRegistration.findUnique.mockResolvedValue(
      pending({ verifyExpiresAt: new Date(NOW.getTime() + 1) }),
    );
    await expect(r.service.verify({ token: 'tok' }, NOW)).resolves.toEqual({
      agencyName: 'Deepa Staffing',
      status: 'PENDING_APPROVAL',
    });
  });

  it('moves the request to waiting for approval and tells the platform once', async () => {
    const r = rig();
    const row = pending();
    r.agencyRegistration.findUnique.mockResolvedValue(row);
    await expect(r.service.verify({ token: 'tok' }, NOW)).resolves.toEqual({
      agencyName: 'Deepa Staffing',
      status: 'PENDING_APPROVAL',
    });
    expect(r.agencyRegistration.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', status: 'PENDING_VERIFICATION' },
      data: { status: 'PENDING_APPROVAL', verifiedAt: NOW },
    });
    expect(r.notices.confirmed).toHaveBeenCalledTimes(1);
    expect(r.notices.confirmed).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'r1',
        code: 7,
        agencyName: 'Deepa Staffing',
      }),
    );
  });

  it('does not notify again when a racing second click moved nothing', async () => {
    const r = rig();
    r.agencyRegistration.findUnique.mockResolvedValue(pending());
    r.agencyRegistration.updateMany.mockResolvedValue({ count: 0 });
    await expect(r.service.verify({ token: 'tok' }, NOW)).resolves.toEqual({
      agencyName: 'Deepa Staffing',
      status: 'PENDING_APPROVAL',
    });
    expect(r.notices.confirmed).not.toHaveBeenCalled();
  });
});

describe('AgencyRegistrationPublicService extra branches', () => {
  it('names a non-Error mail failure as unknown and still answers the receipt', async () => {
    const r = rig();
    r.mail.send.mockRejectedValue('boom');
    await expect(r.service.register(dto, NOW)).resolves.toEqual({
      message: RECEIPT_MESSAGE,
    });
    expect(warn).toHaveBeenCalledWith(
      'Verification mail for registration 7 was not sent: unknown error.',
    );
  });

  it('answers the receipt, not a 500, when the web address is missing after the row was created', async () => {
    const r = rig();
    r.config.getOrThrow.mockImplementation(() => {
      throw new Error('Configuration key "WEB_ORIGIN" does not exist');
    });
    await expect(r.service.register(dto, NOW)).resolves.toEqual({
      message: RECEIPT_MESSAGE,
    });
    expect(r.agencyRegistration.create).toHaveBeenCalledTimes(1);
    expect(r.mail.send).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      'Verification mail for registration 7 was not sent: Error.',
    );
  });

  it('stores a phone as given', async () => {
    const r = rig();
    await r.service.register({ ...dto, phone: '9876543210' }, NOW);
    expect(r.agencyRegistration.create.mock.calls[0]?.[0].data.phone).toBe(
      '9876543210',
    );
  });

  it('resend for an email with no waiting request writes and mails nothing', async () => {
    const r = rig();
    await expect(
      r.service.resend({ email: 'nobody@example.test' }, NOW),
    ).resolves.toEqual({ message: RECEIPT_MESSAGE });
    expect(r.agencyRegistration.findFirst).toHaveBeenCalledWith({
      where: { email: 'nobody@example.test', status: 'PENDING_VERIFICATION' },
      select: { id: true },
    });
    expect(r.agencyRegistration.updateMany).not.toHaveBeenCalled();
    expect(r.mail.send).not.toHaveBeenCalled();
  });

  it('a second verify click with the same token answers waiting for approval and notifies once', async () => {
    const r = rig();
    const row = {
      id: 'r1',
      code: 7,
      agencyName: 'Deepa Staffing',
      status: 'PENDING_VERIFICATION',
      verifyExpiresAt: new Date(NOW.getTime() + HOUR),
    };
    r.agencyRegistration.findUnique
      .mockResolvedValueOnce(row)
      .mockResolvedValueOnce({ ...row, status: 'PENDING_APPROVAL' });
    await r.service.verify({ token: 'tok' }, NOW);
    await expect(r.service.verify({ token: 'tok' }, NOW)).resolves.toEqual({
      agencyName: 'Deepa Staffing',
      status: 'PENDING_APPROVAL',
    });
    expect(r.notices.confirmed).toHaveBeenCalledTimes(1);
    expect(r.agencyRegistration.updateMany).toHaveBeenCalledTimes(1);
  });
});
