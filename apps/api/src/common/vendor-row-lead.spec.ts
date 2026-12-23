import { hiddenFromLead } from './vendor-row-lead.js';

describe('hiddenFromLead (T-2486a)', () => {
  const lead = { id: 'tl', role: 'TL' };
  const others = [{ userId: 'other' }];

  it('hides a vendor’s candidate from a Team Lead who is not on the job', () => {
    expect(hiddenFromLead(lead, { vendorId: 'v1', jobTeam: others })).toBe(
      true,
    );
    expect(hiddenFromLead(lead, { vendorId: 'v1', jobTeam: [] })).toBe(true);
  });

  it('does not hide it from one put on the job', () => {
    expect(
      hiddenFromLead(lead, {
        vendorId: 'v1',
        jobTeam: [...others, { userId: 'tl' }],
      }),
    ).toBe(false);
  });

  it('never hides a staff candidate', () => {
    expect(hiddenFromLead(lead, { vendorId: null, jobTeam: [] })).toBe(false);
  });

  it.each(['BOSS', 'MANAGER', 'RECRUITER', 'ACCOUNTS'])(
    'is not a rule for a %s',
    (role) => {
      expect(
        hiddenFromLead({ id: 'x', role }, { vendorId: 'v1', jobTeam: [] }),
      ).toBe(false);
    },
  );
});
