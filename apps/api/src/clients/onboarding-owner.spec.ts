import {
  STAGES,
  STEP_BACK_TO,
  isNotJoinedMove,
  type Role,
  type Stage,
} from '@fa/shared';
import {
  MANAGER_DECIDED_REQUEST,
  NOT_JOINED_REQUEST,
  REJOIN_REQUEST,
  approvalFor,
  confirmsJoined,
  decidesOnboarding,
  decidesStage,
  joiningConfirmerOf,
  mayOwnOnboarding,
  onboardingDecidedClients,
  onboardingDeciderIds,
  onboardingOwnedClients,
  onboardingOwnerOf,
  stageApproverOf,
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
  manager: { id: 'm', name: 'Deepa m', archivedAt: null as Date | null },
  onboardingOwner,
  agency: { onboardingOwner: agencyDefault },
});

const caller = (id: string, role: Role) => ({ id, role });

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

describe('who decides Not joined, one rule in three forms (T-2513, D-22513)', () => {
  const archived = new Date();
  const people = [
    caller('t', 'TL'),
    caller('t3', 'TL'),
    caller('m', 'MANAGER'),
    caller('m2', 'MANAGER'),
    caller('r', 'RECRUITER'),
  ];

  it.each([
    ['a named owner', client(named('t', 'TL', 'm')), ['t', 'm']],
    ['the agency default', client(null, named('t3', 'TL', 'm')), ['t3', 'm']],
    [
      'the default when the named owner is archived',
      client(named('t', 'TL', 'm', archived), named('t3', 'TL', 'm')),
      ['t3', 'm'],
    ],
    ['the Manager alone when nobody is valid', client(null), ['m']],
    ['the Manager once when named', client(named('m', 'MANAGER')), ['m']],
  ])('tells exactly the people who decide: %s', (_, c, ids) => {
    expect(onboardingDeciderIds(c)).toEqual(ids);
    expect(
      people.filter((p) => decidesOnboarding(p, c)).map((p) => p.id),
    ).toEqual(people.map((p) => p.id).filter((id) => ids.includes(id)));
  });

  it('gives a Manager every client they manage, and a TL only those they own onboarding for', () => {
    const agencyId = 'a';
    expect(
      onboardingDecidedClients({ id: 'm', role: 'MANAGER', agencyId }),
    ).toEqual({ agencyId, managerId: 'm' });
    const tl = { id: 't', role: 'TL', agencyId, reportsToId: 'm' };
    expect(onboardingDecidedClients(tl)).toEqual(onboardingOwnedClients(tl));
    for (const role of ['BOSS', 'RECRUITER', 'ACCOUNTS']) {
      expect(
        onboardingDecidedClients({ id: 'x', role, agencyId, reportsToId: 'm' }),
      ).toBeNull();
    }
  });

  it('writes the `where` of the same moves as `isNotJoinedMove`', () => {
    expect(NOT_JOINED_REQUEST.submission).toEqual({
      joining: { isNot: null },
    });
    for (const from of STAGES) {
      for (const to of STAGES) {
        const inWhere =
          to === NOT_JOINED_REQUEST.toStage &&
          !(NOT_JOINED_REQUEST.fromStage.notIn as string[]).includes(from);
        expect(isNotJoinedMove(from, to, true), `${from} to ${to}`).toBe(
          inWhere,
        );
      }
    }
  });
});

describe('who decides Selected and Dropped (T-2516, D-22516)', () => {
  const ofM = client(named('t', 'TL', 'm'));

  it('is the client’s Manager or the Owner, never another Manager, a Team Lead or a Recruiter', () => {
    expect(decidesStage(caller('m', 'MANAGER'), ofM)).toBe(true);
    expect(decidesStage(caller('o', 'BOSS'), ofM)).toBe(true);
    expect(decidesStage(caller('m2', 'MANAGER'), ofM)).toBe(false);
    expect(decidesStage(caller('t', 'TL'), ofM)).toBe(false);
    expect(decidesStage(caller('r', 'RECRUITER'), ofM)).toBe(false);
  });

  it('follows a change of the client’s Manager at once', () => {
    const moved = { ...ofM, managerId: 'm2' };
    expect(decidesStage(caller('m', 'MANAGER'), moved)).toBe(false);
    expect(decidesStage(caller('m2', 'MANAGER'), moved)).toBe(true);
  });

  it('names the Manager, and nobody (the Owner) when the Manager is archived', () => {
    expect(stageApproverOf(ofM)).toEqual({ id: 'm', name: 'Deepa m' });
    expect(
      stageApproverOf({ manager: { ...ofM.manager, archivedAt: new Date() } }),
    ).toBeNull();
  });

  it('sends each person’s move to the right one', () => {
    const plain = {
      from: 'SCREENING',
      to: 'DROPPED',
      hasJoining: false,
      hasJoined: false,
    } as const;
    const notJoined = {
      from: 'SELECTED',
      to: 'DROPPED',
      hasJoining: true,
      hasJoined: false,
    } as const;
    const joined = {
      from: 'SELECTED',
      to: 'JOINED',
      hasJoining: true,
      hasJoined: false,
    } as const;
    expect(approvalFor(caller('m', 'MANAGER'), ofM, plain)).toBeNull();
    expect(approvalFor(caller('m', 'MANAGER'), ofM, notJoined)).toBeNull();
    expect(approvalFor(caller('m', 'MANAGER'), ofM, joined)).toBe(
      'ONBOARDING_OWNER',
    );
    expect(approvalFor(caller('m2', 'MANAGER'), ofM, plain)).toBe(
      'CLIENT_MANAGER',
    );
    expect(approvalFor(caller('t', 'TL'), ofM, plain)).toBe('CLIENT_MANAGER');
    expect(approvalFor(caller('t', 'TL'), ofM, notJoined)).toBeNull();
    expect(approvalFor(caller('t', 'TL'), ofM, joined)).toBeNull();
    expect(approvalFor(caller('r', 'RECRUITER'), ofM, notJoined)).toBe(
      'JOINING_DECIDERS',
    );
  });

  it('gives back to Joined after a drop to the onboarding owner and the Manager too, only once they had joined (T-2541, D-22541)', () => {
    const back = {
      from: 'DROPPED',
      to: 'JOINED',
      hasJoining: true,
      hasJoined: true,
    } as const;
    expect(approvalFor(caller('o', 'BOSS'), ofM, back)).toBeNull();
    expect(approvalFor(caller('m', 'MANAGER'), ofM, back)).toBeNull();
    expect(approvalFor(caller('t', 'TL'), ofM, back)).toBeNull();
    for (const [id, role] of [
      ['t2', 'TL'],
      ['m2', 'MANAGER'],
      ['r', 'RECRUITER'],
    ] as const) {
      expect(approvalFor(caller(id, role), ofM, back)).toBe('JOINING_DECIDERS');
    }
    expect(
      approvalFor(caller('m', 'MANAGER'), ofM, { ...back, hasJoined: false }),
    ).toBe('ONBOARDING_OWNER');
    expect(REJOIN_REQUEST).toEqual({
      fromStage: 'DROPPED',
      toStage: 'JOINED',
      submission: { stageChanges: { some: { toStage: 'JOINED' } } },
    });
  });

  it('writes the `where` of the same requests the predicate sends to the Manager', () => {
    for (const from of STAGES) {
      for (const to of STAGES) {
        if (from === to) continue;
        for (const [hasJoining, hasJoined] of [
          [true, true],
          [true, false],
          [false, true],
          [false, false],
        ] as const) {
          const inWhere =
            MANAGER_DECIDED_REQUEST.OR.some(
              (part: {
                fromStage?: { in: Stage[] };
                toStage: { in: Stage[] };
                submission?: object;
              }) =>
                part.toStage.in.includes(to) &&
                (part.fromStage?.in.includes(from) ?? true) &&
                (!part.submission || hasJoined),
            ) && !isNotJoinedMove(from, to, hasJoining);
          expect(
            approvalFor(caller('r', 'RECRUITER'), ofM, {
              from,
              to,
              hasJoining,
              hasJoined,
            }) === 'CLIENT_MANAGER',
            `${from} to ${to}, joining ${hasJoining}, joined ${hasJoined}`,
          ).toBe(inWhere);
        }
      }
    }
    expect(MANAGER_DECIDED_REQUEST.NOT).toBe(NOT_JOINED_REQUEST);
    // From Dropped only for someone who had joined (T-2547).
    expect(MANAGER_DECIDED_REQUEST.OR[2]).toEqual({
      fromStage: { in: ['DROPPED'] },
      toStage: { in: [...STEP_BACK_TO] },
      submission: { stageChanges: { some: { toStage: 'JOINED' } } },
    });
  });
});
