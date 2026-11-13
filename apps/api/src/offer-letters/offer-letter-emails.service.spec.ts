import { BadGatewayException, BadRequestException, Logger } from '@nestjs/common';
import type { AgencyBrandingService } from '../agency-branding/agency-branding.service.js';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import { MailSendError, type MailService } from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const mailBuilder = vi.hoisted(() => vi.fn());
vi.mock('../mail/offer-letter-mail.js', () => ({ offerLetterMail: mailBuilder }));

import { NO_CANDIDATE_EMAIL, OfferLetterEmailsService } from './offer-letter-emails.service.js';
import type { OfferLettersService } from './offer-letters.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const recruiter = { id: 'rec', role: 'RECRUITER' as const, agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');
const letterResponse = { id: 'o1', version: 2 };

function setup(email: string | null = 'deepa@x.test') {
  const prisma = {
    $transaction: vi.fn(async (arg: Promise<unknown>[]) => Promise.all(arg)),
    offerLetter: { findUniqueOrThrow: vi.fn().mockResolvedValue({ submission: { candidate: { email } } }) },
    offerLetterEmail: {
      findMany: vi.fn().mockResolvedValue([{ id: 'e1', status: 'SENT', createdAt: NOW, offerLetter: { version: 2 } }]),
      count: vi.fn().mockResolvedValue(1),
      create: vi.fn().mockResolvedValue({ id: 'e1', status: 'SENT', createdAt: NOW, offerLetter: { version: 2 } }),
    },
  };
  const letters = { findOne: vi.fn().mockResolvedValue(letterResponse) };
  const mail = { send: vi.fn().mockResolvedValue({ messageId: 'mid-1' }) };
  const settings = { get: vi.fn(async (k: string) => `setting:${k}`) };
  const branding = {
    wording: vi.fn().mockResolvedValue({ agencyName: '  Acme   Staffing ', subject: 'Offer from {{agencyName}}', body: 'Hello from {{agencyName}}' }),
    invoiceBranding: vi.fn().mockResolvedValue(null),
  };
  const service = new OfferLetterEmailsService(
    prisma as unknown as PrismaService,
    letters as unknown as OfferLettersService,
    mail as unknown as MailService,
    settings as unknown as AppSettingsService,
    branding as unknown as AgencyBrandingService,
  );
  return { service, prisma, letters, mail, settings, branding };
}

beforeEach(() => {
  mailBuilder.mockReset().mockImplementation((_l: unknown, to: string) => ({ to, subject: 'Your offer', text: 'x' }));
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('list', () => {
  it('checks the letter is in the caller scope first, then lists its attempts latest first with the version', async () => {
    const { service, letters, prisma } = setup();
    const out = await service.list(recruiter, 'o1', { page: 1, pageSize: 10 } as never);
    expect(letters.findOne).toHaveBeenCalledWith(recruiter, 'o1');
    expect(prisma.offerLetterEmail.findMany.mock.calls[0][0].where.AND[0]).toEqual({ offerLetterId: 'o1' });
    expect(out.items[0]).toMatchObject({ version: 2, createdAt: NOW.toISOString() });
    expect(out.items[0]).not.toHaveProperty('offerLetter');
  });

  it('is refused for a letter outside the scope, before any list read', async () => {
    const { service, letters, prisma } = setup();
    letters.findOne.mockRejectedValue(new Error('404'));
    await expect(service.list(recruiter, 'o9', { page: 1, pageSize: 10 } as never)).rejects.toThrow('404');
    expect(prisma.offerLetterEmail.findMany).not.toHaveBeenCalled();
  });
});

describe('send', () => {
  it('reads the letter with the write scope and refuses a candidate with no usable email, sending nothing and logging nothing', async () => {
    for (const email of [null, '', '   ', 'not-an-address']) {
      const { service, letters, mail, prisma } = setup(email);
      await expect(service.send(recruiter, 'o1')).rejects.toThrow(NO_CANDIDATE_EMAIL);
      expect(letters.findOne).toHaveBeenCalledWith(recruiter, 'o1', true);
      expect(mail.send).not.toHaveBeenCalled();
      expect(prisma.offerLetterEmail.create).not.toHaveBeenCalled();
    }
    const { service } = setup('x');
    await expect(service.send(recruiter, 'o1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('fills the agency template with the one-line agency name, mails the candidate and logs a SENT row with the provider id and the sender', async () => {
    const { service, mail, prisma, branding, settings } = setup(' deepa@x.test ');
    const out = await service.send(recruiter, 'o1');
    expect(settings.get).toHaveBeenCalledWith('offerLetters.emailSubject', AGENCY);
    expect(branding.wording).toHaveBeenCalledWith(recruiter, 'OFFER_LETTER_EMAIL', { subject: 'setting:offerLetters.emailSubject', body: 'setting:offerLetters.emailText' });
    const [letter, to, wording] = mailBuilder.mock.calls[0];
    expect(letter).toBe(letterResponse);
    expect(to).toBe('deepa@x.test');
    expect(wording).toEqual({ subject: 'Offer from Acme Staffing', body: 'Hello from Acme Staffing' });
    expect(mail.send).toHaveBeenCalledOnce();
    expect(prisma.offerLetterEmail.create.mock.calls[0][0].data).toEqual({
      offerLetterId: 'o1', toEmail: 'deepa@x.test', subject: 'Your offer', sentById: 'rec', status: 'SENT', providerMessageId: 'mid-1',
    });
    expect(out.version).toBe(2);
  });

  it('a relay refusal is logged as a FAILED row with the relay sentence and answered 502 with a plain one', async () => {
    const { service, mail, prisma } = setup();
    mail.send.mockRejectedValue(new MailSendError('Relay said no.'));
    const error = await service.send(recruiter, 'o1').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadGatewayException);
    expect(String((error as Error).message)).not.toContain('Relay said no.');
    expect(prisma.offerLetterEmail.create.mock.calls[0][0].data).toMatchObject({ status: 'FAILED', error: 'Relay said no.' });
  });

  it('mail that is not set up is not an attempt: no row, the error passes through', async () => {
    const { service, mail, prisma } = setup();
    mail.send.mockRejectedValue(new Error('Email is not set up.'));
    await expect(service.send(recruiter, 'o1')).rejects.toThrow('Email is not set up.');
    expect(prisma.offerLetterEmail.create).not.toHaveBeenCalled();
  });

  it('when the mail went out but its log row could not be written, it logs that and rethrows', async () => {
    const { service, prisma } = setup();
    prisma.offerLetterEmail.create.mockRejectedValue(new Error('db down'));
    await expect(service.send(recruiter, 'o1')).rejects.toThrow('db down');
    expect(String(vi.mocked(Logger.prototype.error).mock.calls[0][0])).toContain('was sent but its log row was not written');
  });
});
