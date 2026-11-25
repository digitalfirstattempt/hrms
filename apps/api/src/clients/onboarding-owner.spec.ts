import type { Role } from '@fa/shared';
import {
  confirmsJoined,
  decidesOnboarding,
  joiningConfirmerOf,
  mayOwnOnboarding,
  onboardingOwnedClients,
  onboardingOwnerOf,
} from './onboarding-owner.js';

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
    expect(mayOwnOnboarding(person('o', 'BOSS', null, new Date()), 'm')).toBe(
      false,
    );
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

const named = (
  id: string,
  role: Role,
  reportsToId: string | null = null,
  archivedAt: Date | null = null,
) => ({ id, role, reportsToId, archivedAt, name: `Deepa ${id}` });

/** A client run by Manager `m`, with an optional named owner and agency default. */
const client = (
  onboardingOwner: ReturnType<typeof named> | null,
  agencyDefault: ReturnType<typeof named> | null = null,
) => ({
  managerId: 'm',
  manager: { id: 'm', name: 'Deepa m' },
  onboardingOwner,
  agency: { onboardingOwner: agencyDefault },
});

const caller = (id: string, role: string) => ({ id, role });

describe('who confirms Joined (T-2363, D-22363)', () => {
  it('is the named owner only, not the client’s Manager, when the named owner is valid', () => {
    const c = client(named('t', 'TL', 'm'), named('o2', 'BOSS'));
    expect(confirmsJoined(caller('t', 'TL'), c)).toBe(true);
    expect(confirmsJoined(caller('m', 'MANAGER'), c)).toBe(false);
    expect(confirmsJoined(caller('o2', 'BOSS'), c)).toBe(true); // every Owner
    expect(confirmsJoined(caller('r', 'RECRUITER'), c)).toBe(false);
    expect(joiningConfirmerOf(c)).toEqual({ id: 't', name: 'Deepa t' });
  });

  it('falls back to the agency default when there is no named owner', () => {
    const c = client(null, named('t', 'TL', 'm'));
    expect(confirmsJoined(caller('t', 'TL'), c)).toBe(true);
    expect(confirmsJoined(caller('m', 'MANAGER'), c)).toBe(false);
    expect(joiningConfirmerOf(c)).toEqual({ id: 't', name: 'Deepa t' });
  });

  it('falls back to the agency default when the named owner is archived', () => {
    const c = client(named('t', 'TL', 'm', new Date()), named('t3', 'TL', 'm'));
    expect(confirmsJoined(caller('t', 'TL'), c)).toBe(false);
    expect(confirmsJoined(caller('t3', 'TL'), c)).toBe(true);
    expect(joiningConfirmerOf(c)).toEqual({ id: 't3', name: 'Deepa t3' });
  });

  it('falls back to the client’s Manager when neither is valid', () => {
    const c = client(named('t2', 'TL', 'm2'), named('m2', 'MANAGER'));
    expect(confirmsJoined(caller('m', 'MANAGER'), c)).toBe(true);
    expect(confirmsJoined(caller('t2', 'TL'), c)).toBe(false);
    expect(confirmsJoined(caller('m2', 'MANAGER'), c)).toBe(false);
    expect(joiningConfirmerOf(c)).toEqual({ id: 'm', name: 'Deepa m' });
    expect(joiningConfirmerOf(client(null))).toEqual({
      id: 'm',
      name: 'Deepa m',
    });
  });

  it('always lets the Owner confirm', () => {
    expect(
      confirmsJoined(caller('o', 'BOSS'), client(named('t', 'TL', 'm'))),
    ).toBe(true);
    expect(confirmsJoined(caller('o', 'BOSS'), client(null))).toBe(true);
  });

  it('keeps Not joined with the client’s Manager too (decidesOnboarding, D-22240)', () => {
    const c = client(named('t', 'TL', 'm'));
    expect(decidesOnboarding(caller('m', 'MANAGER'), c)).toBe(true);
    expect(confirmsJoined(caller('m', 'MANAGER'), c)).toBe(false);
  });
});

describe('onboardingOwnedClients (T-2363)', () => {
  const agencyId = 'a';

  it('is null for the Owner, a Recruiter, Accounts and a TL with no Manager', () => {
    for (const role of ['BOSS', 'RECRUITER', 'ACCOUNTS']) {
      expect(
        onboardingOwnedClients({ id: 'x', role, agencyId, reportsToId: 'm' }),
      ).toBeNull();
    }
    expect(
      onboardingOwnedClients({
        id: 't',
        role: 'TL',
        agencyId,
        reportsToId: null,
      }),
    ).toBeNull();
    expect(
      onboardingOwnedClients({ id: 't', role: 'TL', agencyId }),
    ).toBeNull();
  });

  const validOwner = (managerId: string) => ({
    archivedAt: null,
    OR: [
      { role: 'BOSS' },
      { id: managerId },
      { role: 'TL', reportsToId: managerId },
    ],
  });
  const namedNotValid = (managerId: string) => ({
    OR: [
      { onboardingOwnerId: null },
      { onboardingOwner: { NOT: validOwner(managerId) } },
    ],
  });

  it('gives a TL the clients of their Manager they own by name or by agency default', () => {
    expect(
      onboardingOwnedClients({
        id: 't',
        role: 'TL',
        agencyId,
        reportsToId: 'm',
      }),
    ).toEqual({
      agencyId,
      managerId: 'm',
      OR: [
        { onboardingOwnerId: 't' },
        { AND: [namedNotValid('m'), { agency: { onboardingOwnerId: 't' } }] },
      ],
    });
  });

  it('gives a Manager their own clients they own by name, by agency default or by fallback', () => {
    expect(
      onboardingOwnedClients({
        id: 'm',
        role: 'MANAGER',
        agencyId,
        reportsToId: 'o',
      }),
    ).toEqual({
      agencyId,
      managerId: 'm',
      OR: [
        { onboardingOwnerId: 'm' },
        { AND: [namedNotValid('m'), { agency: { onboardingOwnerId: 'm' } }] },
        {
          AND: [
            namedNotValid('m'),
            {
              agency: {
                OR: [
                  { onboardingOwnerId: null },
                  { onboardingOwner: { NOT: validOwner('m') } },
                ],
              },
            },
          ],
        },
      ],
    });
  });
});
