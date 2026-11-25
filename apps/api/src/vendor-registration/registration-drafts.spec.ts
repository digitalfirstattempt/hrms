import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { intakeKind } from '../client-onboarding/intake-throttle.guard.js';
import { newOnboardingToken } from '../client-onboarding/onboarding-token.js';
import { SaveVendorRegistrationDraftDto } from './dto/vendor-registration.dto.js';
import {
  openRegistrationDraftWhere,
  resumeLinkExpiry,
  withoutIdentityNumbers,
} from './registration-drafts.js';

const DAY = 86_400_000;
const now = new Date('2026-11-19T19:00:00Z');

async function problems(body: unknown): Promise<string[]> {
  const errors = await validate(
    plainToInstance(SaveVendorRegistrationDraftDto, body),
    { whitelist: true, forbidNonWhitelisted: true },
  );
  const flat = (list: typeof errors): string[] =>
    list.flatMap((e) => [
      ...Object.values(e.constraints ?? {}),
      ...flat(e.children ?? []),
    ]);
  return flat(errors);
}

describe('resumeLinkExpiry (T-2150, D-2430)', () => {
  it('is 7 days from the save when the draft and the shared link last longer', () => {
    expect(
      resumeLinkExpiry(
        now,
        new Date(now.getTime() + 14 * DAY),
        new Date(now.getTime() + 30 * DAY),
      ),
    ).toEqual(new Date(now.getTime() + 7 * DAY));
  });

  it('never outlives the shared link or the draft', () => {
    const linkEnds = new Date(now.getTime() + 2 * DAY);
    expect(
      resumeLinkExpiry(now, new Date(now.getTime() + 14 * DAY), linkEnds),
    ).toEqual(linkEnds);
    const draftEnds = new Date(now.getTime() + DAY);
    expect(resumeLinkExpiry(now, draftEnds, linkEnds)).toEqual(draftEnds);
  });
});

describe('resumeLinkExpiry on the public page (T-2150a, D-22150a)', () => {
  it("has no page expiry: 7 days, or the draft's idle expiry when sooner", () => {
    expect(
      resumeLinkExpiry(now, new Date(now.getTime() + 14 * DAY), null),
    ).toEqual(new Date(now.getTime() + 7 * DAY));
    const draftEnds = new Date(now.getTime() + DAY);
    expect(resumeLinkExpiry(now, draftEnds, null)).toEqual(draftEnds);
  });
});

describe('openRegistrationDraftWhere', () => {
  it('matches nothing for a malformed token, before any query', () => {
    expect(
      openRegistrationDraftWhere({ registrationLinkId: 'link' }, 'short', now),
    ).toBeNull();
    expect(
      openRegistrationDraftWhere({ publicPageAgencyId: 'a' }, '', now),
    ).toBeNull();
  });

  it('binds the token to its shared link, an unexpired link and an open draft', () => {
    const where = openRegistrationDraftWhere(
      { registrationLinkId: 'link-1' },
      newOnboardingToken(),
      now,
    );
    const terms = (where?.AND ?? []) as object[];
    expect(terms).toContainEqual({ registrationLinkId: 'link-1' });
    expect(terms).toContainEqual({ linkExpiresAt: { gt: now } });
    expect(terms).toContainEqual({
      submittedAt: null,
      discardedAt: null,
      expiresAt: { gt: now },
    });
  });
});

describe('openRegistrationDraftWhere on the public page (T-2150a)', () => {
  it('binds the token to the agency whose page it was saved on, not to any shared link', () => {
    const where = openRegistrationDraftWhere(
      { publicPageAgencyId: 'agency-1' },
      newOnboardingToken(),
      now,
    );
    const terms = (where?.AND ?? []) as object[];
    expect(terms).toContainEqual({ publicPageAgencyId: 'agency-1' });
    expect(terms).not.toContainEqual(
      expect.objectContaining({ registrationLinkId: expect.anything() }),
    );
  });
});

describe('SaveVendorRegistrationDraftDto', () => {
  it('keeps half-typed text without checking it as a vendor', async () => {
    expect(
      await problems({
        data: {
          name: 'Deepa Staff',
          contactPhone: '98765',
          basePin: '41',
          workingLocations: [{ city: 'Pune' }],
        },
      }),
    ).toEqual([]);
  });

  it('refuses the commercial terms, the status and any unknown field', async () => {
    for (const data of [
      { payoutKind: 'PERCENT' },
      { status: 'ACTIVE' },
      { payoutPercent: '8' },
      { maxActiveJobs: '5' },
      { ownerId: 'x' },
    ]) {
      expect(await problems({ data })).not.toEqual([]);
    }
  });

  it('refuses text over 500 characters', async () => {
    expect(await problems({ data: { name: 'x'.repeat(501) } })).toEqual([
      'At most 500 characters.',
    ]);
  });
});

describe('intakeKind', () => {
  const base = '/api/v1/vendor-registration/public/abc';

  it('counts saving or opening a vendor draft as a plain request, not a submit', () => {
    expect(intakeKind('POST', `${base}/drafts`)).toBe('request');
    expect(intakeKind('POST', `${base}/drafts/resume`)).toBe('request');
    expect(intakeKind('PUT', `${base}/drafts`)).toBe('request');
  });

  it('counts the first save on the agency page as a submit, since it sends a mail (T-2150a); saving again and opening are plain', () => {
    const page = '/api/v1/vendor-registration/agency/abc';
    expect(intakeKind('POST', `${page}/drafts`)).toBe('submit');
    expect(intakeKind('PUT', `${page}/drafts`)).toBe('request');
    expect(intakeKind('POST', `${page}/drafts/resume`)).toBe('request');
  });

  it('still counts the registration and other forms as submits, uploads as uploads', () => {
    expect(intakeKind('POST', base)).toBe('submit');
    expect(intakeKind('POST', '/api/v1/vendor-registration/agency/abc')).toBe(
      'submit',
    );
    expect(
      intakeKind('POST', '/api/v1/client-onboarding/public/x/documents'),
    ).toBe('upload');
    expect(intakeKind('GET', base)).toBe('request');
  });
});

describe('identity numbers never reach a draft (T-2340, D-22340)', () => {
  it('refuses them in the draft body, like any unknown key', async () => {
    expect(
      await problems({
        data: { name: 'Deepa Staffing', pan: 'ABCDE1234F' },
      }),
    ).toEqual(['property pan should not exist']);
    expect(
      await problems({ data: { bankAccount: '123456789012' } }),
    ).toHaveLength(1);
  });

  it('strips them before the text is stored', () => {
    expect(
      withoutIdentityNumbers({
        name: 'Deepa Staffing',
        aadhaar: '234567890123',
        pan: 'ABCDE1234F',
        companyPan: 'ABCDE1234G',
        bankAccount: '123456789012',
        ifsc: 'HDFC0001234',
        accountHolderName: 'Deepa',
        bankName: 'Deepa Bank',
        authorizedPersonName: 'Deepa',
      }),
    ).toEqual({ name: 'Deepa Staffing' });
  });
});
