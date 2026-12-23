import { hiddenFromLead, jobTeamOf, putOnJob } from './vendor-row-lead.js';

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

describe('the people put on a job, a temporary cover left out (T-2486a)', () => {
  it('drops the covering person from the assignments and keeps the rest', () => {
    const assignments = [{ userId: 'rec' }, { userId: 'cover' }];
    expect(jobTeamOf({ assignments, covers: [] })).toEqual(assignments);
    expect(jobTeamOf({ assignments, covers: [{ toUserId: 'cover' }] })).toEqual(
      [{ userId: 'rec' }],
    );
    expect(jobTeamOf({ assignments: [], covers: [] })).toEqual([]);
  });

  it('asks for an assignment and no active cover by the same person', () => {
    expect(putOnJob('me')).toEqual({
      assignments: { some: { userId: 'me' } },
      covers: { none: { status: 'ACTIVE', toUserId: 'me' } },
    });
  });
});
