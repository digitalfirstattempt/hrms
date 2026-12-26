import type { Role } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { slabJoiningIds } from './slab-membership.js';
import { SLAB_COUNTED } from './slab-seat.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const day = (value: string) => new Date(`${value}T00:00:00Z`);
const NOW = new Date('2026-12-16T06:00:00Z');
const as = (role: Role, id: string) => ({ agencyId: AGENCY, id, role });
const RECRUITER = as('RECRUITER', 'rec');
const TL = as('TL', 'tl');
const MANAGER = as('MANAGER', 'mgr');
const OWNER = as('BOSS', 'boss');

const joining = (
  owner: Record<string, unknown> = {},
  joiningDate = '2026-12-05',
) => ({
  id: 'join-1',
  joiningDate: day(joiningDate),
  droppedOn: null,
  replacementCases: [],
  changes: [],
  submission: {
    stage: 'JOINED',
    stageChanges: [],
    requirementId: 'req-1',
    requirement: {
      clientId: 'client-1',
      payoutTerms: [],
      payoutTermChanges: [],
    },
    owner: {
      id: 'rec',
      role: 'RECRUITER',
      archivedAt: null,
      reportsToId: 'tl',
      reportsTo: { id: 'tl', role: 'TL', archivedAt: null, reportsToId: 'mgr' },
      userChanges: [],
      ...owner,
    },
  },
});
const rule = (extra: Record<string, unknown> = {}) => ({
  roleScope: 'RECRUITER',
  clientId: null,
  activeFrom: day('2026-10-01'),
  createdBy: { id: 'boss', role: 'BOSS', archivedAt: null },
  ...extra,
});
const raised = (extra: Record<string, unknown> = {}) => ({
  recipientId: 'rec',
  month: day('2026-12-01'),
  rule: {
    roleScope: 'RECRUITER',
    clientId: null,
    activeFrom: day('2026-10-01'),
  },
  ...extra,
});

describe('slabJoiningIds (T-2505, D-22505)', () => {
  const joinings = vi.fn();
  const rules = vi.fn();
  const incentives = vi.fn();
  const terms = vi.fn();
  const cases = vi.fn();
  const prisma = {
    joining: { findMany: joinings },
    incentiveRule: { findMany: rules },
    incentive: { findMany: incentives },
    requirementPayoutTerm: { findMany: terms },
    replacementCase: { findMany: cases },
  } as unknown as PrismaService;
  const inSlab = async (caller: ReturnType<typeof as>) =>
    (await slabJoiningIds(prisma, caller, ['join-1'], NOW)).has('join-1');

  beforeEach(() => {
    joinings.mockReset().mockResolvedValue([joining()]);
    rules.mockReset().mockResolvedValue([rule()]);
    incentives.mockReset().mockResolvedValue([]);
    terms.mockReset().mockResolvedValue([]);
    cases.mockReset().mockResolvedValue([]);
  });

  it('reads nothing for an empty page', async () => {
    expect((await slabJoiningIds(prisma, RECRUITER, [], NOW)).size).toBe(0);
    expect(joinings).not.toHaveBeenCalled();
    expect(rules).not.toHaveBeenCalled();
  });

  it('reads the page’s Joined joinings, drops outside the period and replaced ones, and the agency’s live slab rules for their clients', async () => {
    expect(await inSlab(RECRUITER)).toBe(true);
    expect(joinings.mock.calls[0][0].where).toEqual({
      AND: [{ id: { in: ['join-1'] } }, SLAB_COUNTED],
    });
    expect(rules.mock.calls[0][0].where).toEqual({
      agencyId: AGENCY,
      kind: 'SLAB',
      archivedAt: null,
      active: true,
      OR: [{ clientId: null }, { clientId: { in: ['client-1'] } }],
    });
    expect(incentives.mock.calls[0][0].where).toEqual({
      kind: 'SLAB',
      joiningId: null,
      status: { in: ['PENDING', 'APPROVED', 'PAID'] },
      recipientId: { in: ['rec'] },
      month: { in: [day('2026-12-01')] },
    });
  });

  it('is false for a joining that is not Joined (none read back), and reads no rule', async () => {
    joinings.mockResolvedValue([]);
    expect(await inSlab(RECRUITER)).toBe(false);
    expect(rules).not.toHaveBeenCalled();
  });

  it.each([
    ['RECRUITER', RECRUITER, true],
    ['TL', TL, true],
    ['MANAGER', MANAGER, true],
    ['BOSS', OWNER, true],
    ['another RECRUITER', as('RECRUITER', 'rec-2'), false],
    ['another TL', as('TL', 'tl-2'), false],
    ['ACCOUNTS', as('ACCOUNTS', 'acc'), false],
  ])('answers %s for a Recruiter’s slab', async (_name, caller, expected) => {
    expect(await inSlab(caller)).toBe(expected);
  });

  describe('a job term that is a closure slab (T-2514)', () => {
    const closure = {
      requirementId: 'req-1',
      userId: 'rec',
      kind: 'CLOSURE_SLAB',
    };
    beforeEach(() => {
      rules.mockResolvedValue([]);
      terms.mockResolvedValue([closure]);
    });

    it('is a monthly slab too, for the person it names', async () => {
      expect(await inSlab(RECRUITER)).toBe(true);
      expect(await inSlab(OWNER)).toBe(true);
      expect(await inSlab(as('RECRUITER', 'rec-2'))).toBe(false);
      terms.mockResolvedValue([{ ...closure, userId: 'tl' }]);
      expect(await inSlab(RECRUITER)).toBe(false);
      expect(await inSlab(TL)).toBe(true);
    });

    it('is not one for a flat term, nor for a joining older than the raise still reads', async () => {
      terms.mockResolvedValue([{ ...closure, kind: 'FLAT_PER_JOINING' }]);
      expect(await inSlab(RECRUITER)).toBe(false);
      terms.mockResolvedValue([closure]);
      joinings.mockResolvedValue([joining({}, '2025-12-01')]);
      expect(await inSlab(RECRUITER)).toBe(true);
      joinings.mockResolvedValue([joining({}, '2025-11-30')]);
      expect(await inSlab(RECRUITER)).toBe(false);
    });

    it('is not one for a replacement whose seat has a standing incentive, however far back in the chain (T-2544)', async () => {
      let side = 'RECRUITER';
      const chain = () =>
        cases
          .mockResolvedValueOnce([
            { originalJoiningId: 'join-c', replacementJoiningId: 'join-1' },
          ])
          .mockResolvedValueOnce([
            { originalJoiningId: 'join-a', replacementJoiningId: 'join-c' },
          ]);
      incentives.mockImplementation(({ where }: { where: { kind?: string } }) =>
        Promise.resolve(
          where.kind
            ? []
            : [
                {
                  joiningId: 'join-a',
                  rule: { roleScope: side },
                  recipient: { role: side },
                },
              ],
        ),
      );
      chain();
      expect(await inSlab(RECRUITER)).toBe(false);
      // The Team Lead's incentive on the original never takes the Recruiter's.
      side = 'TL';
      chain();
      expect(await inSlab(RECRUITER)).toBe(true);
    });

    it('is one for a replacement whose seat has no standing incentive', async () => {
      cases.mockResolvedValueOnce([
        { originalJoiningId: 'join-a', replacementJoiningId: 'join-1' },
      ]);
      expect(await inSlab(RECRUITER)).toBe(true);
    });
  });

  it('never tells a Recruiter of their Team Lead’s slab; the TL and above see it', async () => {
    rules.mockResolvedValue([rule({ roleScope: 'TL' })]);
    expect(await inSlab(RECRUITER)).toBe(false);
    expect(await inSlab(TL)).toBe(true);
    expect(await inSlab(MANAGER)).toBe(true);
  });

  it('has nobody to pay for an owner who is not a Recruiter or is archived', async () => {
    joinings.mockResolvedValue([joining({ role: 'TL', id: 'tl' })]);
    expect(await inSlab(TL)).toBe(false);
    joinings.mockResolvedValue([joining({ archivedAt: new Date() })]);
    rules.mockResolvedValue([rule()]);
    expect(await inSlab(OWNER)).toBe(false);
  });

  it('takes a rule for the same client only', async () => {
    rules.mockResolvedValue([rule({ clientId: 'client-1' })]);
    expect(await inSlab(RECRUITER)).toBe(true);
    // Read for another row of the page.
    rules.mockResolvedValue([rule({ clientId: 'client-2' })]);
    expect(await inSlab(RECRUITER)).toBe(false);
  });

  it('counts from the rule’s first day', async () => {
    rules.mockResolvedValue([rule({ activeFrom: day('2026-12-05') })]);
    expect(await inSlab(RECRUITER)).toBe(true);
    rules.mockResolvedValue([rule({ activeFrom: day('2026-12-06') })]);
    expect(await inSlab(RECRUITER)).toBe(false);
  });

  it('leaves out a month too old for the raise to read (12 months back)', async () => {
    rules.mockResolvedValue([rule({ activeFrom: day('2025-01-01') })]);
    joinings.mockResolvedValue([joining({}, '2025-12-01')]);
    expect(await inSlab(RECRUITER)).toBe(true);
    joinings.mockResolvedValue([joining({}, '2025-11-30')]);
    expect(await inSlab(RECRUITER)).toBe(false);
  });

  it('needs the rule’s creator to cover the person', async () => {
    const by = (id: string, role: string, archivedAt: Date | null = null) => [
      rule({ createdBy: { id, role, archivedAt } }),
    ];
    rules.mockResolvedValue(by('mgr', 'MANAGER'));
    expect(await inSlab(RECRUITER)).toBe(true);
    rules.mockResolvedValue(by('mgr-2', 'MANAGER'));
    expect(await inSlab(RECRUITER)).toBe(false);
    rules.mockResolvedValue(by('boss', 'BOSS', new Date()));
    expect(await inSlab(RECRUITER)).toBe(false);
  });

  it('is false when the job holds a term for the person: the term pays the joining', async () => {
    terms.mockResolvedValue([
      {
        requirementId: 'req-1',
        userId: 'rec',
        kind: 'FLAT_PER_JOINING',
        amountPaise: 100_000,
        basisPoints: null,
        slabs: null,
      },
    ]);
    incentives.mockResolvedValue([raised()]);
    expect(await inSlab(RECRUITER)).toBe(false);
  });

  it('stays true with no live rule once the month’s slab is raised, for that person, month and client only', async () => {
    rules.mockResolvedValue([]);
    expect(await inSlab(RECRUITER)).toBe(false);
    incentives.mockResolvedValue([raised()]);
    expect(await inSlab(RECRUITER)).toBe(true);
    for (const other of [
      { recipientId: 'rec-2' },
      { month: day('2026-11-01') },
      { rule: null },
      { rule: { ...raised().rule, clientId: 'client-2' } },
      { rule: { ...raised().rule, roleScope: 'TL' } },
    ]) {
      incentives.mockResolvedValue([raised(other)]);
      expect(await inSlab(RECRUITER)).toBe(false);
    }
  });
});
