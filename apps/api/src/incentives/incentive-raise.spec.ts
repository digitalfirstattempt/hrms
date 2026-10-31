import { creatorCovers, recipientOf } from './incentive-raise.service.js';

const tl = {
  id: 'tl',
  role: 'TL' as const,
  archivedAt: null,
  reportsToId: 'manager',
};
const recruiter = (
  over: Partial<{ role: 'RECRUITER' | 'TL'; archivedAt: Date | null }> = {},
) => ({
  id: 'rec',
  role: 'RECRUITER' as const,
  archivedAt: null,
  reportsToId: 'tl',
  reportsTo: tl,
  ...over,
});

describe('recipientOf', () => {
  it('is the submission owner for a Recruiter rule', () => {
    expect(recipientOf('RECRUITER', recruiter())?.id).toBe('rec');
  });

  it("is the owner's Team Lead for a TL rule", () => {
    expect(recipientOf('TL', recruiter())?.id).toBe('tl');
  });

  it('is nobody when the owner is not a Recruiter', () => {
    const owner = recruiter({ role: 'TL' });
    expect(recipientOf('RECRUITER', owner)).toBeNull();
    expect(recipientOf('TL', owner)).toBeNull();
  });

  it('is nobody for an archived person, or a Recruiter with no Team Lead', () => {
    expect(
      recipientOf('RECRUITER', recruiter({ archivedAt: new Date() })),
    ).toBeNull();
    expect(
      recipientOf('TL', {
        ...recruiter(),
        reportsTo: { ...tl, role: 'MANAGER' as never },
      }),
    ).toBeNull();
    expect(recipientOf('TL', { ...recruiter(), reportsTo: null })).toBeNull();
  });
});

describe('creatorCovers', () => {
  const owner = { id: 'boss', role: 'BOSS' as const, archivedAt: null };
  const manager = { id: 'manager', role: 'MANAGER' as const, archivedAt: null };

  it("covers everyone for the Owner's rule", () => {
    const person = recipientOf('RECRUITER', recruiter());
    expect(person && creatorCovers(owner, person)).toBe(true);
  });

  it("covers a Manager's own chain: reports and reports of reports", () => {
    const recruiterPerson = recipientOf('RECRUITER', recruiter());
    const tlPerson = recipientOf('TL', recruiter());
    expect(recruiterPerson && creatorCovers(manager, recruiterPerson)).toBe(
      true,
    );
    expect(tlPerson && creatorCovers(manager, tlPerson)).toBe(true);
  });

  it("does not cover another Manager's people, or anyone for an archived or non-manager creator", () => {
    const person = recipientOf('RECRUITER', recruiter());
    if (!person) throw new Error('expected a recipient');
    expect(creatorCovers({ ...manager, id: 'other' }, person)).toBe(false);
    expect(creatorCovers({ ...manager, archivedAt: new Date() }, person)).toBe(
      false,
    );
    expect(
      creatorCovers({ id: 'x', role: 'TL', archivedAt: null }, person),
    ).toBe(false);
  });
});
