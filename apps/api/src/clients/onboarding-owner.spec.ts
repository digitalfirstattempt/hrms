import { mayOwnOnboarding, onboardingOwnerOf } from './onboarding-owner.js';

const person = (
  id: string,
  role: string,
  reportsToId: string | null = null,
  archivedAt: Date | null = null,
) => ({ id, role, reportsToId, archivedAt });

describe('onboarding owner (T-1715)', () => {
  it('lets the Owner, the client’s Manager and a Team Lead under that Manager own it', () => {
    expect(mayOwnOnboarding(person('o', 'BOSS'), 'm')).toBe(true);
    expect(mayOwnOnboarding(person('m', 'MANAGER'), 'm')).toBe(true);
    expect(mayOwnOnboarding(person('t', 'TL', 'm'), 'm')).toBe(true);
  });

  it('refuses another Manager, another Manager’s Team Lead, a Recruiter and anyone archived', () => {
    expect(mayOwnOnboarding(person('m2', 'MANAGER'), 'm')).toBe(false);
    expect(mayOwnOnboarding(person('t2', 'TL', 'm2'), 'm')).toBe(false);
    expect(mayOwnOnboarding(person('r', 'RECRUITER', 'm'), 'm')).toBe(false);
    expect(mayOwnOnboarding(person('o', 'BOSS', null, new Date()), 'm')).toBe(false);
  });

  it('picks the named owner, else the agency default, else the client’s Manager', () => {
    const tl = person('t', 'TL', 'm');
    const owner = person('o', 'BOSS');
    expect(onboardingOwnerOf('m', tl, owner)).toBe('t');
    expect(onboardingOwnerOf('m', null, owner)).toBe('o');
    expect(onboardingOwnerOf('m', null, person('t2', 'TL', 'm2'))).toBe('m');
    expect(onboardingOwnerOf('m', person('x', 'MANAGER'), null)).toBe('m');
  });
});
