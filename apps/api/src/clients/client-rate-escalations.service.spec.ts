import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { escalateTerms, type CommercialTerms } from '@fa/shared';
import { BOOTSTRAP_AGENCY_ID } from '../common/agency.js';
import { clientScope } from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ClientRateEscalationsService,
  readyToPropose,
} from './client-rate-escalations.service.js';
import type { CreateRateEscalationDto } from './dto/rate-escalation.dto.js';
import type { FeeRevisionsService } from './fee-revisions.service.js';

vi.mock('./lock-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lock-client.js')>()),
  lockClient: vi.fn(),
}));

const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const ESC = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const caller = (role: 'BOSS' | 'MANAGER' | 'TL' | 'ACCOUNTS') => ({
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  role,
  reportsToId: null,
  agencyId: BOOTSTRAP_AGENCY_ID,
});
const MANAGER = caller('MANAGER');
const OWNER = caller('BOSS');
const TL = caller('TL');

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const flat = (feePaise: number): CommercialTerms => ({
  model: 'FLAT',
  feePaise,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  slabs: [],
  milestones: [],
});

const escRow = (over: Record<string, unknown> = {}) => ({
  id: ESC,
  clientId: CLIENT,
  kind: 'PERCENT' as const,
  basisPoints: 1000,
  model: null,
  feePaise: null,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  feeRules: null,
  anchorOn: day('2026-12-10'),
  nextOn: day('2026-12-10'),
  proposeFrom: day('2026-11-10'),
  repeatMonths: 12 as number | null,
  leadDays: 30,
  status: 'ACTIVE' as const,
  reason: 'Yearly rise',
  createdAt: new Date('2026-10-01T05:00:00Z'),
  createdBy: { id: MANAGER.id, name: 'Deepa' },
  changes: [] as {
    revisionId: string | null;
    occurrenceOn: Date | null;
    createdAt: Date;
  }[],
  ...over,
});

function setup() {
  const db = {
    client: { findFirst: vi.fn().mockResolvedValue({ id: CLIENT }) },
    clientRateEscalation: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn().mockResolvedValue(null),
      findUniqueOrThrow: vi.fn().mockResolvedValue(escRow()),
      create: vi.fn().mockResolvedValue(escRow()),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    clientRateEscalationChange: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
    },
    $transaction: vi.fn((fn: unknown) =>
      typeof fn === 'function'
        ? (fn as (tx: unknown) => unknown)(db)
        : Promise.all(fn as unknown[]),
    ),
  };
  const revisions = {
    inForce: vi.fn().mockResolvedValue(null),
    ensureBaseline: vi.fn().mockResolvedValue(undefined),
    createPending: vi.fn().mockResolvedValue({ id: 'rev1' }),
  };
  const service = new ClientRateEscalationsService(
    db as unknown as PrismaService,
    revisions as unknown as FeeRevisionsService,
  );
  return { db, revisions, service };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-06T10:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

const q = (over: Record<string, unknown> = {}) =>
  ({ page: 1, pageSize: 20, ...over }) as never;

describe('readyToPropose', () => {
  it('is an active schedule whose lead window opened on a client with no revision waiting', () => {
    expect(readyToPropose('2026-12-06')).toEqual({
      status: 'ACTIVE',
      proposeFrom: { lte: day('2026-12-06') },
      client: { feeRevisions: { none: { status: 'PENDING' } } },
    });
  });
});

describe('ClientRateEscalationsService.list', () => {
  it('is a 404 out of scope', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(service.list(MANAGER, CLIENT, q())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: CLIENT }, clientScope(MANAGER)] },
      select: { id: true },
    });
    expect(db.clientRateEscalation.findMany).not.toHaveBeenCalled();
  });

  it('pages with one where and hides the rise and terms from a TL', async () => {
    const { db, service } = setup();
    db.clientRateEscalation.findMany.mockResolvedValue([
      escRow(),
      escRow({
        id: 'x',
        kind: 'FIXED_TERMS',
        basisPoints: null,
        model: 'FLAT',
        feePaise: 700000,
      }),
    ]);
    const out = await service.list(TL, CLIENT, q({ page: 2 }));
    expect(db.clientRateEscalation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId: CLIENT },
        skip: 20,
        take: 20,
      }),
    );
    expect(db.clientRateEscalation.count).toHaveBeenCalledWith({
      where: { clientId: CLIENT },
    });
    for (const item of out.items) {
      expect(item).toMatchObject({
        basisPoints: null,
        terms: null,
        nextOn: '2026-12-10',
        proposeFrom: '2026-11-10',
        status: 'ACTIVE',
      });
    }
    expect(out.items[0].dueState).toBe('DUE');
  });

  it('shows the rise to a fee role and the terms only for FIXED_TERMS', async () => {
    const { db, service } = setup();
    db.clientRateEscalation.findMany.mockResolvedValue([
      escRow(),
      escRow({
        id: 'f',
        kind: 'FIXED_TERMS',
        basisPoints: null,
        model: 'FLAT',
        feePaise: 700000,
      }),
      escRow({ id: 'nomodel', kind: 'FIXED_TERMS', model: null }),
    ]);
    const { items } = await service.list(OWNER, CLIENT, q());
    expect(items[0]).toMatchObject({ basisPoints: 1000, terms: null });
    expect(items[1].terms).toEqual(flat(700000));
    expect(items[2].terms).toBeNull();
  });

  it('gives a dueState only for ACTIVE schedules', async () => {
    const { db, service } = setup();
    db.clientRateEscalation.findMany.mockResolvedValue([
      escRow({ status: 'ENDED' }),
      escRow({ id: 'a', nextOn: day('2026-12-01') }),
      escRow({
        id: 'b',
        proposeFrom: day('2026-12-07'),
        nextOn: day('2027-01-06'),
      }),
    ]);
    const { items } = await service.list(OWNER, CLIENT, q());
    expect(items.map((i) => i.dueState)).toEqual([
      null,
      'OVERDUE',
      'SCHEDULED',
    ]);
  });

  it('sets lastProposal only from a PROPOSED change that has a revision', async () => {
    const { db, service } = setup();
    const at = new Date('2026-11-12T04:00:00Z');
    db.clientRateEscalation.findMany.mockResolvedValue([
      escRow(),
      escRow({
        id: 'n',
        changes: [
          { revisionId: null, occurrenceOn: day('2026-11-20'), createdAt: at },
        ],
      }),
      escRow({
        id: 'p',
        changes: [
          {
            revisionId: 'rev9',
            occurrenceOn: day('2026-11-20'),
            createdAt: at,
          },
        ],
      }),
    ]);
    const { items } = await service.list(OWNER, CLIENT, q());
    expect(items[0].lastProposal).toBeNull();
    expect(items[1].lastProposal).toBeNull();
    expect(items[2].lastProposal).toEqual({
      revisionId: 'rev9',
      effectiveFrom: '2026-11-20',
      proposedAt: '2026-11-12T04:00:00.000Z',
    });
  });
});

describe('ClientRateEscalationsService.worklist', () => {
  it('defaults to ACTIVE with scope and the archive filter, and no due clause', async () => {
    const { db, service } = setup();
    await service.worklist(MANAGER, q());
    expect(db.clientRateEscalation.findMany.mock.calls[0][0].where).toEqual({
      AND: [
        { client: clientScope(MANAGER) },
        { client: { archivedAt: null } },
        { status: 'ACTIVE' },
      ],
    });
    expect(db.clientRateEscalation.count).toHaveBeenCalledWith({
      where: db.clientRateEscalation.findMany.mock.calls[0][0].where,
    });
  });

  it('adds due, client and a case-insensitive name filter only when given', async () => {
    const { db, service } = setup();
    await service.worklist(
      OWNER,
      q({ status: 'ENDED', due: true, clientId: 'c9', q: 'deep' }),
    );
    expect(db.clientRateEscalation.findMany.mock.calls[0][0].where).toEqual({
      AND: [
        { client: clientScope(OWNER) },
        { client: { archivedAt: null } },
        { status: 'ENDED' },
        readyToPropose('2026-12-06'),
        { clientId: 'c9' },
        { client: { name: { contains: 'deep', mode: 'insensitive' } } },
      ],
    });
  });

  it('adds the client to each item and hides rates from a TL', async () => {
    const { db, service } = setup();
    db.clientRateEscalation.findMany.mockResolvedValue([
      { ...escRow(), client: { id: CLIENT, code: 'CLI-1', name: 'Acme' } },
    ]);
    db.clientRateEscalation.count.mockResolvedValue(41);
    const out = await service.worklist(TL, q({ page: 3, pageSize: 10 }));
    expect(out).toMatchObject({ total: 41, page: 3, pageSize: 10 });
    expect(out.items[0]).toMatchObject({
      basisPoints: null,
      client: { id: CLIENT, code: 'CLI-1', name: 'Acme' },
    });
    expect(db.clientRateEscalation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ nextOn: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        skip: 20,
        take: 10,
      }),
    );
  });
});

describe('ClientRateEscalationsService.create', () => {
  const percent = (over: Partial<CreateRateEscalationDto> = {}) =>
    ({
      kind: 'PERCENT',
      basisPoints: 1000,
      nextOn: '2027-01-10',
      reason: 'Yearly rise',
      ...over,
    }) as CreateRateEscalationDto;
  const fixed = (over: Partial<CreateRateEscalationDto> = {}) =>
    ({
      kind: 'FIXED_TERMS',
      terms: { model: 'FLAT', feePaise: 600000 },
      nextOn: '2027-01-10',
      reason: 'New rate',
      ...over,
    }) as CreateRateEscalationDto;

  const fieldsOf = async (p: Promise<unknown>) => {
    const error = await p.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).getResponse() as {
      message: string[] | string;
      fields?: Record<string, string[]>;
    };
  };

  it('rejects a day in the past with a field-keyed 400 and writes nothing', async () => {
    const { db, service } = setup();
    const body = await fieldsOf(
      service.create(MANAGER, CLIENT, percent({ nextOn: '2026-12-01' })),
    );
    const sentence =
      'The effective date cannot be in the past. Past months keep the rate they were priced at.';
    expect(body.message).toEqual([sentence]);
    expect(body.fields).toEqual({ nextOn: [sentence] });
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.client.findFirst).not.toHaveBeenCalled();
  });

  it.each([0, undefined])('PERCENT needs a rise (%s)', async (basisPoints) => {
    const { service } = setup();
    const body = await fieldsOf(
      service.create(MANAGER, CLIENT, percent({ basisPoints })),
    );
    expect(body.fields).toEqual({
      basisPoints: ['Enter the rise as a percentage.'],
    });
  });

  it('PERCENT takes no fixed terms (plain 400)', async () => {
    const { service } = setup();
    const body = await fieldsOf(
      service.create(
        MANAGER,
        CLIENT,
        percent({ terms: { model: 'FLAT', feePaise: 1 } as never }),
      ),
    );
    expect(body.message).toBe('A percentage rise takes no fixed terms.');
    expect(body.fields).toBeUndefined();
  });

  it('FIXED needs terms', async () => {
    const { service } = setup();
    const body = await fieldsOf(
      service.create(MANAGER, CLIENT, fixed({ terms: undefined })),
    );
    expect(body.fields).toEqual({ terms: ['Enter the new terms.'] });
  });

  it('FIXED takes no percentage rise', async () => {
    const { service } = setup();
    const body = await fieldsOf(
      service.create(MANAGER, CLIENT, fixed({ basisPoints: 500 })),
    );
    expect(body.message).toBe('Fixed terms take no percentage rise.');
    expect(body.fields).toBeUndefined();
  });

  it('FIXED happens once', async () => {
    const { service } = setup();
    const body = await fieldsOf(
      service.create(MANAGER, CLIENT, fixed({ repeatMonths: 12 })),
    );
    expect(body.fields).toEqual({
      repeatMonths: ['Fixed new terms happen once.'],
    });
  });

  it('FIXED reports invalid terms under terms.<field>', async () => {
    const { service } = setup();
    const body = await fieldsOf(
      service.create(
        MANAGER,
        CLIENT,
        fixed({ terms: { model: 'PER_HEAD', feePaise: 0 } as never }),
      ),
    );
    expect(Object.keys(body.fields ?? {})).toEqual(['terms.feePaise']);
  });

  it('is a 404 for an archived or out-of-scope client before the transaction', async () => {
    const { db, service } = setup();
    db.client.findFirst.mockResolvedValue(null);
    await expect(
      service.create(MANAGER, CLIENT, percent()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.client.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: CLIENT }, { archivedAt: null }, clientScope(MANAGER)],
      },
      select: { id: true },
    });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('is a 404 and writes nothing when the client moved before the lock', async () => {
    const { db, service } = setup();
    db.client.findFirst
      .mockResolvedValueOnce({ id: CLIENT })
      .mockResolvedValueOnce(null);
    await expect(
      service.create(MANAGER, CLIENT, percent()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.clientRateEscalation.create).not.toHaveBeenCalled();
  });

  it('refuses a second ACTIVE schedule with 409', async () => {
    const { db, service } = setup();
    db.clientRateEscalation.findFirst.mockResolvedValue({ id: 'other' });
    await expect(service.create(MANAGER, CLIENT, percent())).rejects.toThrow(
      new ConflictException(
        'This client already has an active rate escalation. End it before scheduling another.',
      ),
    );
    expect(db.clientRateEscalation.findFirst).toHaveBeenCalledWith({
      where: { clientId: CLIENT, status: 'ACTIVE' },
      select: { id: true },
    });
    expect(db.clientRateEscalation.create).not.toHaveBeenCalled();
  });

  it('maps a unique violation to the same 409 and rethrows other errors', async () => {
    const { db, service } = setup();
    db.clientRateEscalation.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('x', {
        code: 'P2002',
        clientVersion: 'x',
      }),
    );
    await expect(service.create(MANAGER, CLIENT, percent())).rejects.toThrow(
      'This client already has an active rate escalation.',
    );
    const boom = new Error('boom');
    db.clientRateEscalation.create.mockRejectedValueOnce(boom);
    await expect(service.create(MANAGER, CLIENT, percent())).rejects.toBe(boom);
  });

  it('checks a PERCENT rise against the terms in force on the day, when there are any', async () => {
    const { db, revisions, service } = setup();
    revisions.inForce.mockResolvedValue({ terms: flat(1) });
    await expect(
      service.create(MANAGER, CLIENT, percent({ basisPoints: 1 })),
    ).rejects.toThrow('A rise of this size does not change the current terms.');
    expect(revisions.inForce).toHaveBeenCalledWith(CLIENT, '2027-01-10', db);
    expect(db.clientRateEscalation.create).not.toHaveBeenCalled();
  });

  it('skips that check when no terms are in force', async () => {
    const { db, service } = setup();
    await service.create(MANAGER, CLIENT, percent({ basisPoints: 1 }));
    expect(db.clientRateEscalation.create).toHaveBeenCalledTimes(1);
  });

  it('writes a PERCENT schedule with the default lead days and its log row', async () => {
    const { db, service } = setup();
    await service.create(
      MANAGER,
      CLIENT,
      percent({ repeatMonths: 12, reason: 'Yearly rise' }),
    );
    expect(db.clientRateEscalation.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        kind: 'PERCENT',
        basisPoints: 1000,
        anchorOn: day('2027-01-10'),
        nextOn: day('2027-01-10'),
        proposeFrom: day('2026-12-11'),
        repeatMonths: 12,
        leadDays: 30,
        reason: 'Yearly rise',
        createdById: MANAGER.id,
        changes: {
          create: {
            action: 'CREATED',
            occurrenceOn: day('2027-01-10'),
            note: 'Yearly rise',
            changedById: MANAGER.id,
          },
        },
      },
      select: expect.any(Object),
    });
  });

  it('honours a given lead time', async () => {
    const { db, service } = setup();
    await service.create(MANAGER, CLIENT, percent({ leadDays: 7 }));
    const data = db.clientRateEscalation.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      leadDays: 7,
      proposeFrom: day('2027-01-03'),
      repeatMonths: null,
    });
  });

  it('writes FIXED terms as columns, no rise and no repeat', async () => {
    const { db, service } = setup();
    await service.create(OWNER, CLIENT, fixed());
    const data = db.clientRateEscalation.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      kind: 'FIXED_TERMS',
      basisPoints: null,
      model: 'FLAT',
      feePaise: 600000,
      feeBasisPoints: null,
      minFeePaise: null,
      feeBase: null,
      feeRules: Prisma.DbNull,
      repeatMonths: null,
    });
  });
});

describe('ClientRateEscalationsService.propose', () => {
  const current = (over: Record<string, unknown> = {}) =>
    escRow({ repeatMonths: 12, ...over });

  function ready(over: Record<string, unknown> = {}) {
    const ctx = setup();
    ctx.db.clientRateEscalation.findFirst.mockResolvedValue(current(over));
    ctx.revisions.inForce.mockResolvedValue({ terms: flat(1000000) });
    return ctx;
  }

  it('is a 404 for an archived client and a 404 for another client’s schedule', async () => {
    const { db, service } = ready();
    db.client.findFirst.mockResolvedValue(null);
    await expect(
      service.propose(MANAGER, CLIENT, ESC, {}),
    ).rejects.toBeInstanceOf(NotFoundException);
    db.client.findFirst.mockResolvedValue({ id: CLIENT });
    db.clientRateEscalation.findFirst.mockResolvedValue(null);
    await expect(service.propose(MANAGER, CLIENT, ESC, {})).rejects.toThrow(
      'This rate escalation was not found.',
    );
    expect(db.clientRateEscalation.findFirst).toHaveBeenCalledWith({
      where: { id: ESC, clientId: CLIENT },
      select: expect.any(Object),
    });
  });

  it('is a 409 for an ended schedule', async () => {
    const { service } = ready({ status: 'ENDED' });
    await expect(service.propose(MANAGER, CLIENT, ESC, {})).rejects.toThrow(
      'This rate escalation has already ended.',
    );
  });

  it('is a 409 Not due yet with the earliest day, and passes on the day itself', async () => {
    const { service } = ready({ proposeFrom: day('2026-12-20') });
    await expect(service.propose(MANAGER, CLIENT, ESC, {})).rejects.toThrow(
      'Not due yet. A revision can be proposed from 2026-12-20.',
    );
    const again = ready({ proposeFrom: day('2026-12-06') });
    await expect(
      again.service.propose(MANAGER, CLIENT, ESC, {}),
    ).resolves.toBeDefined();
  });

  it('refuses an effective date before the schedule day', async () => {
    const { service } = ready();
    await expect(
      service.propose(MANAGER, CLIENT, ESC, { effectiveFrom: '2026-12-09' }),
    ).rejects.toThrow(
      "The effective date cannot be earlier than the schedule's day, 2026-12-10.",
    );
  });

  it('refuses a date in the past and tells the user what to do', async () => {
    const { service } = ready({
      nextOn: day('2026-12-01'),
      proposeFrom: day('2026-11-01'),
    });
    await expect(
      service.propose(MANAGER, CLIENT, ESC, { effectiveFrom: '2026-12-05' }),
    ).rejects.toThrow(
      /cannot be in the past\. Past months keep the rate they were priced at\. Give a date from today, or skip this occurrence\.$/,
    );
  });

  it('defaults the effective date to the schedule day and proposes the raised terms', async () => {
    const { db, revisions, service } = ready();
    await service.propose(MANAGER, CLIENT, ESC, {});
    expect(revisions.ensureBaseline).toHaveBeenCalledWith(db, CLIENT);
    expect(revisions.inForce).toHaveBeenCalledWith(CLIENT, '2026-12-10', db);
    expect(revisions.createPending).toHaveBeenCalledWith(
      db,
      MANAGER,
      CLIENT,
      escalateTerms(flat(1000000), 1000),
      '2026-12-10',
      'Scheduled rate escalation: Yearly rise',
    );
    expect(escalateTerms(flat(1000000), 1000).feePaise).toBe(1100000);
  });

  it('moves a repeating schedule to its next day and logs the step', async () => {
    const { db, service } = ready();
    await service.propose(MANAGER, CLIENT, ESC, {});
    expect(db.clientRateEscalation.update).toHaveBeenCalledWith({
      where: { id: ESC },
      data: {
        nextOn: day('2027-12-10'),
        proposeFrom: day('2027-11-10'),
        changes: {
          create: {
            action: 'PROPOSED',
            occurrenceOn: day('2026-12-10'),
            revisionId: 'rev1',
            note: null,
            changedById: MANAGER.id,
          },
        },
      },
    });
    expect(db.clientRateEscalation.updateMany).not.toHaveBeenCalled();
  });

  it('ends a one-off schedule with the proposal as its own step', async () => {
    const { db, service } = ready({ repeatMonths: null });
    await service.propose(MANAGER, CLIENT, ESC, {
      effectiveFrom: '2026-12-12',
    });
    expect(db.clientRateEscalation.updateMany).toHaveBeenCalledWith({
      where: { id: ESC, status: 'ACTIVE' },
      data: { status: 'ENDED' },
    });
    expect(db.clientRateEscalationChange.create).toHaveBeenCalledWith({
      data: {
        escalationId: ESC,
        action: 'PROPOSED',
        occurrenceOn: day('2026-12-12'),
        revisionId: 'rev1',
        note: null,
        changedById: MANAGER.id,
      },
    });
    expect(db.clientRateEscalation.update).not.toHaveBeenCalled();
  });

  it('proposes a FIXED schedule’s own terms without reading the terms in force', async () => {
    const { revisions, service } = ready({
      kind: 'FIXED_TERMS',
      basisPoints: null,
      model: 'FLAT',
      feePaise: 650000,
      repeatMonths: null,
    });
    await service.propose(MANAGER, CLIENT, ESC, {});
    expect(revisions.ensureBaseline).not.toHaveBeenCalled();
    expect(revisions.inForce).not.toHaveBeenCalled();
    expect(revisions.createPending.mock.calls[0][3]).toEqual(flat(650000));
  });

  it('is a 409 when no terms were in force that day', async () => {
    const { revisions, service } = ready();
    revisions.inForce.mockResolvedValue(null);
    await expect(service.propose(MANAGER, CLIENT, ESC, {})).rejects.toThrow(
      new ConflictException('No fee terms were in force on that day.'),
    );
    expect(revisions.createPending).not.toHaveBeenCalled();
  });

  it('is a 409 (not 400) when the rise no longer fits the terms in force', async () => {
    const { revisions, service } = ready({ basisPoints: 1 });
    revisions.inForce.mockResolvedValue({ terms: flat(1) });
    await expect(
      service.propose(MANAGER, CLIENT, ESC, {}),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('maps a unique violation to the waiting-for-decision 409 and rethrows others', async () => {
    const { revisions, service } = ready();
    revisions.createPending.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('x', {
        code: 'P2002',
        clientVersion: 'x',
      }),
    );
    await expect(service.propose(MANAGER, CLIENT, ESC, {})).rejects.toThrow(
      'This client already has a fee revision waiting for a decision.',
    );
    const boom = new Error('boom');
    revisions.createPending.mockRejectedValueOnce(boom);
    await expect(service.propose(MANAGER, CLIENT, ESC, {})).rejects.toBe(boom);
  });
});

describe('ClientRateEscalationsService.skip and end', () => {
  it('skip uses the later of the schedule day and today as handled-through (overdue)', async () => {
    const { db, service } = setup();
    db.clientRateEscalation.findFirst.mockResolvedValue(
      escRow({
        anchorOn: day('2026-09-10'),
        nextOn: day('2026-11-10'),
        repeatMonths: 1,
      }),
    );
    await service.skip(MANAGER, CLIENT, ESC, { note: 'Not this time' });
    expect(db.clientRateEscalation.update.mock.calls[0][0].data).toMatchObject({
      nextOn: day('2026-12-10'),
      changes: {
        create: {
          action: 'SKIPPED',
          occurrenceOn: day('2026-11-10'),
          revisionId: null,
          note: 'Not this time',
          changedById: MANAGER.id,
        },
      },
    });
  });

  it('skip of a future day steps past that day, with a null note when none given', async () => {
    const { db, service } = setup();
    db.clientRateEscalation.findFirst.mockResolvedValue(
      escRow({
        anchorOn: day('2026-06-20'),
        nextOn: day('2026-12-20'),
        repeatMonths: 1,
      }),
    );
    await service.skip(MANAGER, CLIENT, ESC, {});
    const data = db.clientRateEscalation.update.mock.calls[0][0].data;
    expect(data.nextOn).toEqual(day('2027-01-20'));
    expect(data.changes.create.note).toBeNull();
  });

  it('skip of a one-off ends it', async () => {
    const { db, service } = setup();
    db.clientRateEscalation.findFirst.mockResolvedValue(
      escRow({ repeatMonths: null }),
    );
    await service.skip(MANAGER, CLIENT, ESC, {});
    expect(db.clientRateEscalation.updateMany).toHaveBeenCalledWith({
      where: { id: ESC, status: 'ACTIVE' },
      data: { status: 'ENDED' },
    });
    expect(
      db.clientRateEscalationChange.create.mock.calls[0][0].data,
    ).toMatchObject({ action: 'SKIPPED', escalationId: ESC });
  });

  it('end writes an ENDED step with the note, or null', async () => {
    const { db, service } = setup();
    db.clientRateEscalation.findFirst.mockResolvedValue(escRow());
    await service.end(MANAGER, CLIENT, ESC, { note: 'Client asked to stop' });
    expect(db.clientRateEscalationChange.create).toHaveBeenLastCalledWith({
      data: {
        escalationId: ESC,
        action: 'ENDED',
        revisionId: null,
        note: 'Client asked to stop',
        changedById: MANAGER.id,
      },
    });
    await service.end(MANAGER, CLIENT, ESC, {});
    expect(
      db.clientRateEscalationChange.create.mock.calls[1][0].data.note,
    ).toBeNull();
  });

  it('end is a 409 and writes no log row when it lost a race', async () => {
    const { db, service } = setup();
    db.clientRateEscalation.findFirst.mockResolvedValue(escRow());
    db.clientRateEscalation.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.end(MANAGER, CLIENT, ESC, {})).rejects.toThrow(
      'This rate escalation has already ended.',
    );
    expect(db.clientRateEscalationChange.create).not.toHaveBeenCalled();
  });

  it.each(['skip', 'end'] as const)(
    '%s is a 404 for an archived client and 409 for an ended schedule',
    async (method) => {
      const { db, service } = setup();
      db.client.findFirst.mockResolvedValue(null);
      await expect(service[method](MANAGER, CLIENT, ESC, {})).rejects.toThrow(
        'This client was not found.',
      );
      db.client.findFirst.mockResolvedValue({ id: CLIENT });
      db.clientRateEscalation.findFirst.mockResolvedValue(
        escRow({ status: 'ENDED' }),
      );
      await expect(
        service[method](MANAGER, CLIENT, ESC, {}),
      ).rejects.toBeInstanceOf(ConflictException);
    },
  );
});

describe('ClientRateEscalationsService.changes', () => {
  it('is a 404 for a schedule out of scope', async () => {
    const { db, service } = setup();
    await expect(service.changes(MANAGER, CLIENT, ESC, q())).rejects.toThrow(
      'This rate escalation was not found.',
    );
    expect(db.clientRateEscalation.findFirst).toHaveBeenCalledWith({
      where: { id: ESC, clientId: CLIENT, client: clientScope(MANAGER) },
      select: { id: true },
    });
    expect(db.clientRateEscalationChange.findMany).not.toHaveBeenCalled();
  });

  it('pages newest first and converts dates', async () => {
    const { db, service } = setup();
    db.clientRateEscalation.findFirst.mockResolvedValue({ id: ESC });
    db.clientRateEscalationChange.findMany.mockResolvedValue([
      {
        id: 'c1',
        action: 'PROPOSED',
        occurrenceOn: day('2026-12-10'),
        revisionId: 'rev1',
        note: null,
        createdAt: new Date('2026-12-06T04:00:00Z'),
        changedBy: { id: MANAGER.id, name: 'Deepa' },
      },
    ]);
    db.clientRateEscalationChange.count.mockResolvedValue(1);
    const out = await service.changes(MANAGER, CLIENT, ESC, q({ page: 2 }));
    expect(db.clientRateEscalationChange.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { escalationId: ESC },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 20,
        take: 20,
      }),
    );
    expect(out.items[0]).toMatchObject({
      occurrenceOn: '2026-12-10',
      createdAt: '2026-12-06T04:00:00.000Z',
    });
    expect(out.total).toBe(1);
  });
});
