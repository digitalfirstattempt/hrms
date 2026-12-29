import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { AgencyBrandingService } from '../agency-branding/agency-branding.service.js';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import { offerLetterMail } from '../mail/offer-letter-mail.js';
import {
  MAIL_SEND_FAILED,
  MailSendError,
  type MailService,
} from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  NO_CANDIDATE_EMAIL,
  OfferLetterEmailsService,
} from './offer-letter-emails.service.js';
import type { OfferLettersService } from './offer-letters.service.js';

vi.mock('../mail/offer-letter-mail.js', () => ({
  offerLetterMail: vi.fn((_: unknown, to: string) => ({
    to,
    subject: 'Your offer letter',
    text: 'Hello',
    attachments: [],
  })),
}));

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const LETTER = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const MANAGER = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role: 'MANAGER' as const,
};

const sentRow = {
  id: 'row',
  offerLetterId: LETTER,
  offerLetter: { version: 2 },
  toEmail: 'deepa@example.test',
  subject: 'Your offer letter',
  status: 'SENT',
  error: null as string | null,
  createdAt: new Date('2026-10-29T07:00:00Z'),
  sentBy: {
    agencyId: MANAGER.agencyId,
    id: ME,
    name: 'Deepa',
    role: 'MANAGER',
  },
};

function setup(
  options: {
    found?: boolean;
    email?: string | null;
    send?: () => Promise<{ messageId: string | null }>;
  } = {},
) {
  const prisma = {
    offerLetter: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        submission: {
          candidate: {
            email:
              options.email === undefined
                ? ' deepa@example.test '
                : options.email,
          },
        },
      }),
    },
    offerLetterEmail: {
      create: vi.fn().mockResolvedValue(sentRow),
      findMany: vi.fn().mockResolvedValue([sentRow]),
      count: vi.fn().mockResolvedValue(1),
    },
    $transaction: vi.fn((arg: Promise<unknown>[]) => Promise.all(arg)),
  };
  const letters = {
    findOne: vi.fn(() =>
      options.found === false
        ? Promise.reject(
            new NotFoundException('This offer letter was not found.'),
          )
        : Promise.resolve({ id: LETTER, version: 2 }),
    ),
  };
  const mail = {
    send: vi.fn(
      options.send ?? (() => Promise.resolve({ messageId: '<id@relay>' })),
    ),
  };
  const settings = { get: vi.fn().mockResolvedValue('S') };
  const branding = {
    wording: vi.fn().mockResolvedValue({
      agencyName: 'First Attempt',
      subject: 'S',
      body: 'B',
    }),
    invoiceBranding: vi.fn().mockResolvedValue(null),
  };
  const service = new OfferLetterEmailsService(
    prisma as unknown as PrismaService,
    letters as unknown as OfferLettersService,
    mail as unknown as MailService,
    settings as unknown as AppSettingsService,
    branding as unknown as AgencyBrandingService,
  );
  return { service, prisma, letters, mail, branding };
}

describe('OfferLetterEmailsService.send', () => {
  it('mails the candidate and logs a SENT row with the relay id and the caller', async () => {
    const { service, prisma, letters } = setup();
    const out = await service.send(MANAGER, LETTER);
    expect(letters.findOne).toHaveBeenCalledWith(MANAGER, LETTER, true);
    expect(prisma.offerLetterEmail.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          offerLetterId: LETTER,
          toEmail: 'deepa@example.test',
          subject: 'Your offer letter',
          sentById: ME,
          status: 'SENT',
          providerMessageId: '<id@relay>',
        },
      }),
    );
    expect(out).toMatchObject({ version: 2, error: null, status: 'SENT' });
  });

  it("gives the mail the agency's name for its PDF and fills it in the wording (T-2508d)", async () => {
    const { service, branding } = setup();
    branding.wording.mockResolvedValue({
      agencyName: 'Deepa\n Staffing ',
      subject: 'Your offer letter from {{agencyName}}',
      body: 'Thank you, {{agencyName}}',
    });
    await service.send(MANAGER, LETTER);
    expect(offerLetterMail).toHaveBeenLastCalledWith(
      { id: LETTER, version: 2 },
      'deepa@example.test',
      {
        agencyName: 'Deepa Staffing',
        subject: 'Your offer letter from Deepa Staffing',
        body: 'Thank you, Deepa Staffing',
      },
      null,
    );
  });

  it('is 404 out of scope, before any mail', async () => {
    const { service, mail, prisma } = setup({ found: false });
    await expect(service.send(MANAGER, LETTER)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(mail.send).not.toHaveBeenCalled();
    expect(prisma.offerLetterEmail.create).not.toHaveBeenCalled();
  });

  it.each([null, '', 'not-an-email'])(
    'is 400 when the candidate email is %j',
    async (email) => {
      const { service, mail } = setup({ email });
      await expect(service.send(MANAGER, LETTER)).rejects.toThrow(
        new BadRequestException(NO_CANDIDATE_EMAIL),
      );
      expect(mail.send).not.toHaveBeenCalled();
    },
  );

  it('stores the plain sentence on a relay refusal, never the host, port or driver text (T-2414)', async () => {
    const { service, prisma } = setup({
      send: () =>
        Promise.reject(
          new MailSendError('connect ECONNREFUSED 127.0.0.1:2599'),
        ),
    });
    await expect(service.send(MANAGER, LETTER)).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    expect(prisma.offerLetterEmail.create).toHaveBeenCalledTimes(1);
    const data = prisma.offerLetterEmail.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({ status: 'FAILED', error: MAIL_SEND_FAILED });
    expect(data.error).toBe('The email could not be sent.');
    expect(JSON.stringify(data)).not.toMatch(/ECONNREFUSED|127\.0\.0\.1|2599/);
  });

  it('still throws the 502 when the FAILED history row cannot be written', async () => {
    const { service, prisma } = setup({
      send: () => Promise.reject(new MailSendError('relay down')),
    });
    prisma.offerLetterEmail.create.mockRejectedValue(new Error('db down'));
    await expect(service.send(MANAGER, LETTER)).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    expect(prisma.offerLetterEmail.create).toHaveBeenCalledTimes(1);
  });

  it('returns success when the mail went out but the SENT row cannot be written', async () => {
    const { service, prisma } = setup();
    prisma.offerLetterEmail.create.mockRejectedValue(new Error('db down'));
    const out = await service.send(MANAGER, LETTER);
    expect(out).toMatchObject({
      offerLetterId: LETTER,
      version: 2,
      toEmail: 'deepa@example.test',
      subject: 'Your offer letter',
      status: 'SENT',
      error: null,
      sentBy: { id: ME, role: 'MANAGER' },
    });
  });

  it('writes no row when mail is not set up (409 passes through)', async () => {
    const { service, prisma } = setup({
      send: () => Promise.reject(new ConflictException('Email is not set up.')),
    });
    await expect(service.send(MANAGER, LETTER)).rejects.toThrow(
      new ConflictException('Email is not set up.'),
    );
    expect(prisma.offerLetterEmail.create).not.toHaveBeenCalled();
  });
});

describe('OfferLetterEmailsService.list', () => {
  const query = { page: 1, pageSize: 10 };

  it('reads under the letter scope, newest first, one page', async () => {
    const { service, prisma, letters } = setup();
    const page = await service.list(MANAGER, LETTER, query);
    expect(letters.findOne).toHaveBeenCalledWith(MANAGER, LETTER);
    expect(page).toMatchObject({ total: 1, page: 1, pageSize: 10 });
    expect(prisma.offerLetterEmail.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 0,
        take: 10,
      }),
    );
  });

  it('shows an old row raw relay reason as the plain sentence (T-2414)', async () => {
    const { service, prisma } = setup();
    prisma.offerLetterEmail.findMany.mockResolvedValue([
      {
        ...sentRow,
        id: 'old',
        status: 'FAILED',
        error: 'connect ECONNREFUSED 127.0.0.1:2599',
      },
      sentRow,
    ]);
    const page = await service.list(MANAGER, LETTER, query);
    expect(page.items.map((i) => i.error)).toEqual([MAIL_SEND_FAILED, null]);
    expect(JSON.stringify(page)).not.toMatch(/ECONNREFUSED|127\.0\.0\.1/);
  });

  it('is 404 for a letter the caller cannot see, with no read of attempts', async () => {
    const { service, prisma } = setup({ found: false });
    await expect(service.list(MANAGER, LETTER, query)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.offerLetterEmail.findMany).not.toHaveBeenCalled();
  });
});
