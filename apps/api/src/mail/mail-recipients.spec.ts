import { describe, expect, it } from 'vitest';
import { mailRecipients } from './mail-recipients.js';

const live = (email: string) => ({ email, archivedAt: null });
const gone = (email: string) => ({ email, archivedAt: new Date('2026-01-01') });

/** The recruiter's Team Lead, who is put on the job in `base`. */
const lead = (over: { role?: string; archivedAt?: Date } = {}) => ({
  id: 'tl',
  role: 'TL',
  ...live('tl@x.in'),
  ...over,
});

const base = {
  owner: { email: 'rec@x.in', reportsTo: lead() },
  vendorId: 'v1' as string | null,
  jobTeam: [{ userId: 'tl' }],
  vendor: { contactEmail: 'v@x.in', recruiter: live('map@x.in') },
  clientManager: live('cm@x.in'),
};

describe('mailRecipients', () => {
  it('uses the reporting manager, mapped recruiter and vendor', () => {
    expect(mailRecipients(base)).toEqual({
      recruiterEmail: 'rec@x.in',
      vendorEmail: 'v@x.in',
      mappedRecruiterEmail: 'map@x.in',
      managerEmail: 'tl@x.in',
    });
  });

  it('falls back to the client manager without a reporting manager', () => {
    const r = mailRecipients({
      ...base,
      owner: { email: 'rec@x.in', reportsTo: null },
    });
    expect(r.managerEmail).toBe('cm@x.in');
  });

  it('falls back to the client manager when the reporting manager is archived', () => {
    const r = mailRecipients({
      ...base,
      owner: {
        email: 'rec@x.in',
        reportsTo: lead({ archivedAt: new Date('2026-01-01') }),
      },
    });
    expect(r.managerEmail).toBe('cm@x.in');
  });

  it('copies the client manager in place of a Team Lead who is not on the job of a vendor’s candidate (T-2486a)', () => {
    const other = [{ userId: 'someone' }];
    expect(mailRecipients({ ...base, jobTeam: other }).managerEmail).toBe(
      'cm@x.in',
    );
    // A staff candidate's Team Lead, and a Manager above the recruiter, are copied as before.
    expect(
      mailRecipients({ ...base, jobTeam: other, vendorId: null, vendor: null })
        .managerEmail,
    ).toBe('tl@x.in');
    expect(
      mailRecipients({
        ...base,
        jobTeam: other,
        owner: { email: 'rec@x.in', reportsTo: lead({ role: 'MANAGER' }) },
      }).managerEmail,
    ).toBe('tl@x.in');
  });

  it('copies nobody when the fallback client manager is archived', () => {
    const r = mailRecipients({
      ...base,
      owner: { email: 'rec@x.in', reportsTo: null },
      clientManager: gone('cm@x.in'),
    });
    expect(r.managerEmail).toBeNull();
  });

  it('prefers a live reporting manager over an archived client manager', () => {
    const r = mailRecipients({ ...base, clientManager: gone('cm@x.in') });
    expect(r.managerEmail).toBe('tl@x.in');
  });

  it('drops an archived mapped recruiter', () => {
    const r = mailRecipients({
      ...base,
      vendor: { contactEmail: 'v@x.in', recruiter: gone('map@x.in') },
    });
    expect(r.mappedRecruiterEmail).toBeNull();
    expect(r.vendorEmail).toBe('v@x.in');
  });

  it('handles no vendor, no contact email and no mapped recruiter', () => {
    expect(mailRecipients({ ...base, vendor: null })).toMatchObject({
      vendorEmail: null,
      mappedRecruiterEmail: null,
    });
    expect(
      mailRecipients({
        ...base,
        vendor: { contactEmail: null, recruiter: null },
      }),
    ).toMatchObject({ vendorEmail: null, mappedRecruiterEmail: null });
  });
});
