import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  MAX_OPEN_REGISTRATION_DRAFTS_PER_LINK,
  VENDOR_DRAFT_IDLE_DAYS,
} from '@fa/shared';
import { isStaffEmail } from '../auth/login-identity.js';
import {
  hashOnboardingToken,
  LINK_NOT_AVAILABLE,
  newOnboardingToken,
} from '../client-onboarding/onboarding-token.js';
import {
  clearExpiredDrafts,
  DAY_MS,
  openWhere,
} from '../vendors/vendor-drafts.service.js';
import {
  publicPageResumeLink,
  resumeLinkMail,
} from './registration-draft-mail.js';
import {
  openRegistrationDraftWhere,
  resumeLinkExpiry,
} from './registration-drafts.js';
import { VendorRegistrationDraftsService } from './vendor-registration-drafts.service.js';

vi.mock('../auth/login-identity.js', () => ({ isStaffEmail: vi.fn() }));
vi.mock('../vendors/vendor-drafts.service.js', async (original) => ({
  ...(await original<object>()),
  clearExpiredDrafts: vi.fn(),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const now = new Date('2026-12-06T10:00:00Z');
const idle = new Date(now.getTime() + VENDOR_DRAFT_IDLE_DAYS * DAY_MS);
const linkToken = newOnboardingToken();
const pageToken = newOnboardingToken();
const resumeToken = newOnboardingToken();

const link = {
  id: 'link-1',
  ownerId: 'issuer-owner',
  expiresAt: new Date('2026-12-08T00:00:00Z'),
};
const agency = { agencyId: AGENCY, agencyName: 'Acme', ownerId: 'owner-1' };

function setup() {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    vendorOnboardingDraft: {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
    },
  };
  const order: string[] = [];
  tx.$executeRaw.mockImplementation(() => {
    order.push('lock');
    return Promise.resolve(1);
  });
  tx.vendorOnboardingDraft.count.mockImplementation(() => {
    order.push('count');
    return Promise.resolve(0);
  });
  tx.vendorOnboardingDraft.create.mockImplementation(
    (args: { data: { linkExpiresAt: Date; data: unknown } }) => {
      order.push('create');
      return Promise.resolve({
        data: args.data.data,
        linkExpiresAt: args.data.linkExpiresAt,
      });
    },
  );
  const prisma = {
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    vendorOnboardingDraft: { findFirst: vi.fn(), updateMany: vi.fn() },
  };
  const registration = {
    open: vi.fn().mockResolvedValue(link),
    openAgency: vi.fn().mockResolvedValue(agency),
  };
  const mail = { isSetUp: vi.fn().mockReturnValue(true), send: vi.fn() };
  const config = {
    getOrThrow: vi.fn().mockReturnValue('https://app.example.test'),
  };
  const service = new VendorRegistrationDraftsService(
    prisma as never,
    registration as never,
    mail as never,
    config as never,
  );
  const warn = vi
    .spyOn(
      (service as unknown as { logger: { warn: (message: string) => void } })
        .logger,
      'warn',
    )
    .mockImplementation(() => undefined);
  return { service, prisma, tx, order, registration, mail, config, warn };
}

const draftDto = (data: object = {}) =>
  ({
    data: {
      name: 'Deepa Staffing',
      contactEmail: 'deepa@example.test',
      ...data,
    },
  }) as never;

beforeEach(() => {
  vi.mocked(clearExpiredDrafts).mockReset().mockResolvedValue();
  vi.mocked(isStaffEmail).mockReset().mockResolvedValue(false);
});

describe('create on a shared link', () => {
  it('clears expired drafts, locks, counts, then creates with the link owner and home', async () => {
    const s = setup();
    const created = await s.service.create(linkToken, draftDto(), now);
    expect(s.registration.open).toHaveBeenCalledWith(linkToken, now);
    expect(clearExpiredDrafts).toHaveBeenCalledWith(s.prisma, now);
    expect(s.order).toEqual(['lock', 'count', 'create']);
    expect(s.tx.vendorOnboardingDraft.count).toHaveBeenCalledWith({
      where: { registrationLinkId: 'link-1', ...openWhere(now) },
    });
    const { data, select } = s.tx.vendorOnboardingDraft.create.mock.calls[0][0];
    expect(select).toEqual({ data: true, linkExpiresAt: true });
    expect(data).toEqual({
      ownerId: 'issuer-owner',
      registrationLinkId: 'link-1',
      data: { name: 'Deepa Staffing', contactEmail: 'deepa@example.test' },
      expiresAt: idle,
      linkTokenHash: hashOnboardingToken(created.token),
      linkExpiresAt: resumeLinkExpiry(now, idle, link.expiresAt),
    });
    // The shared link closes in 2 days, sooner than the 7-day resume link.
    expect(data.linkExpiresAt).toEqual(link.expiresAt);
    expect(created.expiresAt).toBe(link.expiresAt.toISOString());
    expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('stores no identity number even when the data carries one', async () => {
    const s = setup();
    await s.service.create(
      linkToken,
      draftDto({ pan: 'ABCDE1234F', bankAccount: '1234567890' }),
      now,
    );
    const stored = s.tx.vendorOnboardingDraft.create.mock.calls[0][0].data.data;
    expect(stored).not.toHaveProperty('pan');
    expect(stored).not.toHaveProperty('bankAccount');
  });

  it('drops undefined keys from the stored JSON', async () => {
    const s = setup();
    await s.service.create(linkToken, draftDto({ city: undefined }), now);
    expect(
      s.tx.vendorOnboardingDraft.create.mock.calls[0][0].data.data,
    ).not.toHaveProperty('city');
  });

  it('creates at one below the cap and refuses at the cap with the link sentence', async () => {
    const below = setup();
    below.tx.vendorOnboardingDraft.count.mockResolvedValue(
      MAX_OPEN_REGISTRATION_DRAFTS_PER_LINK - 1,
    );
    await expect(
      below.service.create(linkToken, draftDto(), now),
    ).resolves.toBeDefined();
    expect(below.tx.vendorOnboardingDraft.create).toHaveBeenCalledTimes(1);

    const full = setup();
    full.tx.vendorOnboardingDraft.count.mockResolvedValue(
      MAX_OPEN_REGISTRATION_DRAFTS_PER_LINK,
    );
    const error = await full.service
      .create(linkToken, draftDto(), now)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toContain(
      'Too many forms are saved on this link.',
    );
    expect(full.tx.vendorOnboardingDraft.create).not.toHaveBeenCalled();
  });

  it('writes nothing for a closed link', async () => {
    const s = setup();
    s.registration.open.mockRejectedValue(
      new NotFoundException(LINK_NOT_AVAILABLE),
    );
    await expect(
      s.service.create(linkToken, draftDto(), now),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
    expect(clearExpiredDrafts).not.toHaveBeenCalled();
  });

  it('never mails', async () => {
    const s = setup();
    await s.service.create(linkToken, draftDto(), now);
    expect(s.mail.send).not.toHaveBeenCalled();
    expect(isStaffEmail).not.toHaveBeenCalled();
  });
});

describe('createOnPage (T-2150a)', () => {
  it.each([
    ['no email', {}],
    ['a blank email', { contactEmail: '   ' }],
    ['a malformed email', { contactEmail: 'not-an-email' }],
  ])('refuses %s before any database call', async (_, data) => {
    const s = setup();
    const error = await s.service
      .createOnPage(pageToken, { data: { name: 'X', ...data } } as never, now)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(
      'Type your email address, so we can send you the link to finish later.',
    );
    expect(s.registration.openAgency).not.toHaveBeenCalled();
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
    expect(s.mail.send).not.toHaveBeenCalled();
  });

  it('saves under the page home and owner, then mails the resume link and says so', async () => {
    const s = setup();
    s.mail.send.mockResolvedValue(undefined);
    const result = await s.service.createOnPage(
      pageToken,
      draftDto({ contactEmail: '  Deepa@Example.test ' }),
      now,
    );
    expect(s.tx.vendorOnboardingDraft.count).toHaveBeenCalledWith({
      where: { publicPageAgencyId: AGENCY, ...openWhere(now) },
    });
    const data = s.tx.vendorOnboardingDraft.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      ownerId: 'owner-1',
      publicPageAgencyId: AGENCY,
    });
    expect(data).not.toHaveProperty('registrationLinkId');
    // The public page never closes: the resume link is 7 days from the save.
    expect(data.linkExpiresAt).toEqual(resumeLinkExpiry(now, idle, null));
    expect(result.emailed).toBe(true);
    expect(result.token).toBeDefined();
    expect(s.mail.send).toHaveBeenCalledTimes(1);
    expect(s.mail.send).toHaveBeenCalledWith(
      resumeLinkMail(
        'deepa@example.test',
        'Acme',
        publicPageResumeLink(
          'https://app.example.test',
          pageToken,
          result.token,
        ),
        new Date(result.expiresAt),
      ),
    );
    expect(isStaffEmail).toHaveBeenCalledWith(s.prisma, 'deepa@example.test');
  });

  it('refuses at the cap with the page sentence and sends no mail', async () => {
    const s = setup();
    s.tx.vendorOnboardingDraft.count.mockResolvedValue(
      MAX_OPEN_REGISTRATION_DRAFTS_PER_LINK,
    );
    const error = await s.service
      .createOnPage(pageToken, draftDto(), now)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toContain(
      'Too many forms are saved on this page.',
    );
    expect(s.mail.send).not.toHaveBeenCalled();
  });

  it('answers emailed false without checking staff when mail is not set up', async () => {
    const s = setup();
    s.mail.isSetUp.mockReturnValue(false);
    const result = await s.service.createOnPage(pageToken, draftDto(), now);
    expect(result.emailed).toBe(false);
    expect(isStaffEmail).not.toHaveBeenCalled();
    expect(s.mail.send).not.toHaveBeenCalled();
  });

  it('answers emailed true but sends nothing to a staff address', async () => {
    const s = setup();
    vi.mocked(isStaffEmail).mockResolvedValue(true);
    const result = await s.service.createOnPage(pageToken, draftDto(), now);
    expect(result.emailed).toBe(true);
    expect(s.mail.send).not.toHaveBeenCalled();
  });

  it('answers emailed false and logs only the error name when the send fails', async () => {
    const s = setup();
    s.mail.send.mockRejectedValue(new TypeError('smtp down for secret@x.test'));
    const result = await s.service.createOnPage(pageToken, draftDto(), now);
    expect(result.emailed).toBe(false);
    expect(s.warn).toHaveBeenCalledTimes(1);
    const logged = String(s.warn.mock.calls[0][0]);
    expect(logged).toContain('TypeError');
    expect(logged).not.toContain('deepa@example.test');
    expect(logged).not.toContain('secret@x.test');
    expect(logged).not.toContain(pageToken);
    expect(logged).not.toContain(result.token);
  });

  it('logs "unknown error" for a thrown non-Error', async () => {
    const s = setup();
    s.mail.send.mockRejectedValue('boom');
    await s.service.createOnPage(pageToken, draftDto(), now);
    expect(String(s.warn.mock.calls[0][0])).toContain('unknown error');
  });

  it('keeps the save and answers emailed false when the staff-address check fails', async () => {
    const s = setup();
    vi.mocked(isStaffEmail).mockRejectedValue(new Error('db down'));
    const result = await s.service.createOnPage(pageToken, draftDto(), now);
    expect(result.emailed).toBe(false);
    expect(s.tx.vendorOnboardingDraft.create).toHaveBeenCalledTimes(1);
    expect(s.mail.send).not.toHaveBeenCalled();
  });
});

describe('resume', () => {
  const row = {
    data: { name: 'Deepa Staffing' },
    linkExpiresAt: new Date('2026-12-10T00:00:00Z'),
  };

  it('opens the draft of this link by the token and returns the saved data', async () => {
    const s = setup();
    s.prisma.vendorOnboardingDraft.findFirst.mockResolvedValue(row);
    await expect(
      s.service.resume(linkToken, resumeToken, now),
    ).resolves.toEqual({
      data: row.data,
      expiresAt: '2026-12-10T00:00:00.000Z',
    });
    expect(s.prisma.vendorOnboardingDraft.findFirst).toHaveBeenCalledWith({
      where: openRegistrationDraftWhere(
        { registrationLinkId: 'link-1' },
        resumeToken,
        now,
      ),
      select: { data: true, linkExpiresAt: true },
    });
  });

  it('falls back to now when the stored link expiry is null', async () => {
    const s = setup();
    s.prisma.vendorOnboardingDraft.findFirst.mockResolvedValue({
      data: {},
      linkExpiresAt: null,
    });
    await expect(
      s.service.resume(linkToken, resumeToken, now),
    ).resolves.toMatchObject({ expiresAt: now.toISOString() });
  });

  it('gives the 404 without a query for a malformed token', async () => {
    const s = setup();
    await expect(s.service.resume(linkToken, 'short', now)).rejects.toThrow(
      LINK_NOT_AVAILABLE,
    );
    expect(s.prisma.vendorOnboardingDraft.findFirst).not.toHaveBeenCalled();
  });

  it('gives the 404 when no open draft matches', async () => {
    const s = setup();
    s.prisma.vendorOnboardingDraft.findFirst.mockResolvedValue(null);
    await expect(
      s.service.resume(linkToken, resumeToken, now),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('resumeOnPage looks only in the agency page home, never in a link', async () => {
    const s = setup();
    s.prisma.vendorOnboardingDraft.findFirst.mockResolvedValue(row);
    await s.service.resumeOnPage(pageToken, resumeToken, now);
    const where =
      s.prisma.vendorOnboardingDraft.findFirst.mock.calls[0][0].where;
    expect(where).toEqual(
      openRegistrationDraftWhere(
        { publicPageAgencyId: AGENCY },
        resumeToken,
        now,
      ),
    );
    expect(JSON.stringify(where)).not.toContain('registrationLinkId');
    expect(s.registration.open).not.toHaveBeenCalled();
  });

  it('resume on a link never looks at a page home', async () => {
    const s = setup();
    s.prisma.vendorOnboardingDraft.findFirst.mockResolvedValue(row);
    await s.service.resume(linkToken, resumeToken, now);
    const where =
      s.prisma.vendorOnboardingDraft.findFirst.mock.calls[0][0].where;
    expect(JSON.stringify(where)).not.toContain('publicPageAgencyId');
    expect(s.registration.openAgency).not.toHaveBeenCalled();
  });
});

describe('save', () => {
  const update = (data: object = {}) =>
    ({
      token: resumeToken,
      data: { name: 'Deepa Staffing', ...data },
    }) as never;

  it('replaces the text and restarts both expiries when exactly one draft matches', async () => {
    const s = setup();
    s.prisma.vendorOnboardingDraft.updateMany.mockResolvedValue({ count: 1 });
    const result = await s.service.save(linkToken, update({ pan: 'X' }), now);
    expect(s.prisma.vendorOnboardingDraft.updateMany).toHaveBeenCalledWith({
      where: openRegistrationDraftWhere(
        { registrationLinkId: 'link-1' },
        resumeToken,
        now,
      ),
      data: {
        data: { name: 'Deepa Staffing' },
        expiresAt: idle,
        linkExpiresAt: link.expiresAt,
      },
    });
    expect(result.expiresAt).toBe(link.expiresAt.toISOString());
    expect(result.data).toMatchObject({ name: 'Deepa Staffing' });
  });

  it('on the page the resume link runs 7 days from the save', async () => {
    const s = setup();
    s.prisma.vendorOnboardingDraft.updateMany.mockResolvedValue({ count: 1 });
    const result = await s.service.saveOnPage(pageToken, update(), now);
    const expected = resumeLinkExpiry(now, idle, null);
    expect(
      s.prisma.vendorOnboardingDraft.updateMany.mock.calls[0][0].data
        .linkExpiresAt,
    ).toEqual(expected);
    expect(result.expiresAt).toBe(expected.toISOString());
    expect(
      JSON.stringify(
        s.prisma.vendorOnboardingDraft.updateMany.mock.calls[0][0].where,
      ),
    ).toContain(AGENCY);
  });

  it('gives the 404 without a write for a malformed token', async () => {
    const s = setup();
    await expect(
      s.service.save(linkToken, { token: 'nope', data: {} } as never, now),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(s.prisma.vendorOnboardingDraft.updateMany).not.toHaveBeenCalled();
  });

  it.each([0, 2])('gives the 404 when %i rows were written', async (count) => {
    const s = setup();
    s.prisma.vendorOnboardingDraft.updateMany.mockResolvedValue({ count });
    await expect(
      s.service.save(linkToken, update(), now),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('never mails, on the link or the page', async () => {
    const s = setup();
    s.prisma.vendorOnboardingDraft.updateMany.mockResolvedValue({ count: 1 });
    await s.service.save(linkToken, update(), now);
    await s.service.saveOnPage(pageToken, update(), now);
    expect(s.mail.send).not.toHaveBeenCalled();
    expect(isStaffEmail).not.toHaveBeenCalled();
  });
});

describe('save answers with the text as stored (T-2340)', () => {
  const update = (data: object) => ({ token: resumeToken, data }) as never;

  it.each([
    ['a shared link', 'link'],
    ['the agency page', 'page'],
  ])(
    'on %s the reply holds no identity number, like a resume',
    async (_, kind) => {
      const s = setup();
      s.prisma.vendorOnboardingDraft.updateMany.mockResolvedValue({ count: 1 });
      const input = {
        name: 'Deepa Staffing',
        pan: 'ABCDE1234F',
        bankAccount: '1234567890',
      };
      const result =
        kind === 'link'
          ? await s.service.save(linkToken, update(input), now)
          : await s.service.saveOnPage(pageToken, update(input), now);
      const written =
        s.prisma.vendorOnboardingDraft.updateMany.mock.calls[0][0].data.data;
      expect(written).toEqual({ name: 'Deepa Staffing' });
      expect(result.data).toEqual(written);
      expect(JSON.stringify(result)).not.toContain('ABCDE1234F');
      expect(JSON.stringify(result)).not.toContain('1234567890');
    },
  );
});

describe('save and resume on the agency page (T-2150a)', () => {
  const update = (token: string) => ({ token, data: { name: 'X' } }) as never;

  it('gives the 404 when the conditional write touches no row, and the where is bound to this agency', async () => {
    const s = setup();
    s.prisma.vendorOnboardingDraft.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      s.service.saveOnPage(pageToken, update(resumeToken), now),
    ).rejects.toThrow(LINK_NOT_AVAILABLE);
    expect(s.prisma.vendorOnboardingDraft.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: openRegistrationDraftWhere(
          { publicPageAgencyId: AGENCY },
          resumeToken,
          now,
        ),
      }),
    );
  });

  it('gives the 404 without a write for a malformed token', async () => {
    const s = setup();
    await expect(
      s.service.saveOnPage(pageToken, update('nope'), now),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(s.prisma.vendorOnboardingDraft.updateMany).not.toHaveBeenCalled();
  });

  it('gives the 404 and no write when the page is closed', async () => {
    const s = setup();
    s.registration.openAgency.mockRejectedValue(
      new NotFoundException(LINK_NOT_AVAILABLE),
    );
    await expect(
      s.service.saveOnPage(pageToken, update(resumeToken), now),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(s.prisma.vendorOnboardingDraft.updateMany).not.toHaveBeenCalled();
    await expect(
      s.service.resumeOnPage(pageToken, resumeToken, now),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(s.prisma.vendorOnboardingDraft.findFirst).not.toHaveBeenCalled();
  });

  it('resume looks only for a resume link that has not expired and a draft still open', async () => {
    const s = setup();
    s.prisma.vendorOnboardingDraft.findFirst.mockResolvedValue(null);
    await expect(s.service.resume(linkToken, resumeToken, now)).rejects.toThrow(
      LINK_NOT_AVAILABLE,
    );
    const where =
      s.prisma.vendorOnboardingDraft.findFirst.mock.calls[0][0].where;
    expect(where.AND).toContainEqual({ linkExpiresAt: { gt: now } });
    expect(where.AND).toContainEqual({
      linkTokenHash: hashOnboardingToken(resumeToken),
    });
    expect(where.AND).toContainEqual(openWhere(now));
  });
});

describe('createOnPage mail edge cases (T-2150a)', () => {
  it('keeps the save and answers emailed false when WEB_ORIGIN is missing, logging only the error name', async () => {
    const s = setup();
    s.config.getOrThrow.mockImplementation(() => {
      throw new Error('WEB_ORIGIN is not set for deepa@example.test');
    });
    const result = await s.service.createOnPage(pageToken, draftDto(), now);
    expect(result.emailed).toBe(false);
    expect(s.tx.vendorOnboardingDraft.create).toHaveBeenCalledTimes(1);
    expect(s.mail.send).not.toHaveBeenCalled();
    expect(s.warn).toHaveBeenCalledTimes(1);
    const logged = String(s.warn.mock.calls[0][0]);
    expect(logged).toContain('Error');
    expect(logged).not.toContain('deepa@example.test');
  });

  it('at the cap sends no mail and checks no staff address, even with mail set up', async () => {
    const s = setup();
    s.tx.vendorOnboardingDraft.count.mockResolvedValue(
      MAX_OPEN_REGISTRATION_DRAFTS_PER_LINK,
    );
    await expect(
      s.service.createOnPage(pageToken, draftDto(), now),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(s.mail.isSetUp).not.toHaveBeenCalled();
    expect(isStaffEmail).not.toHaveBeenCalled();
    expect(s.mail.send).not.toHaveBeenCalled();
  });

  it('takes the page lock key of the agency, not of a link', async () => {
    const s = setup();
    await s.service.createOnPage(pageToken, draftDto(), now);
    expect(s.tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(s.tx.$executeRaw.mock.calls[0])).toContain(
      `vendor-page-draft:${AGENCY}`,
    );
  });
});
