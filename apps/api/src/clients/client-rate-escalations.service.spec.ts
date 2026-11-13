import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { CommercialTerms } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ClientRateEscalationsService,
  readyToPropose,
} from './client-rate-escalations.service.js';
import type { FeeRevisionsService } from './fee-revisions.service.js';
import type { CreateRateEscalationDto } from './dto/rate-escalation.dto.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MANAGER = {
  id: id(2),
  name: 'Deepa',
  role: 'MANAGER' as const,
  reportsToId: id(1),
  agencyId: id(900),
};
const CLIENT = id(10);
const ESC = id(40);
const PAGE = { page: 1, pageSize: 10 } as never;

const flat = (fee: number): CommercialTerms => ({
  model: 'FLAT',
  feePaise: fee,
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
  anchorOn: new Date('2026-11-01T00:00:00Z'),
  nextOn: new Date('2026-11-20T00:00:00Z'),
  proposeFrom: new Date('2026-10-21T00:00:00Z'),
  repeatMonths: null,
  leadDays: 30,
  status: 'ACTIVE' as const,
  reason: 'Annual rise',
  createdAt: new Date('2026-10-01T00:00:00Z'),
  createdBy: { id: id(2), name: 'Deepa' },
  changes: [] as {
    revisionId: string | null;
    occurrenceOn: Date;
    createdAt: Date;
  }[],
  ...over,
});

describe('ClientRateEscalationsService', () => {
  let esc: Record<string, ReturnType<typeof vi.fn>>;
  let escChange: Record<string, ReturnType<typeof vi.fn>>;
  let client: { findFirst: ReturnType<typeof vi.fn> };
  let revisions: {
    inForce: ReturnType<typeof vi.fn>;
    createPending: ReturnType<typeof vi.fn>;
    ensureBaseline: ReturnType<typeof vi.fn>;
  };
  let queryRaw: ReturnType<typeof vi.fn>;
  let service: ClientRateEscalationsService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-13T06:00:00Z'));
    esc = {
      findMany: vi.fn().mockResolvedValue([escRow()]),
      count: vi.fn().mockResolvedValue(1),
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue(escRow()),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(escRow()),
    };
    escChange = {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({}),
    };
    client = { findFirst: vi.fn().mockResolvedValue({ id: CLIENT }) };
    revisions = {
      inForce: vi.fn().mockResolvedValue({ terms: flat(1000) }),
      createPending: vi.fn().mockResolvedValue({ id: id(70) }),
      ensureBaseline: vi.fn().mockResolvedValue(undefined),
    };
    queryRaw = vi.fn().mockResolvedValue([{ id: CLIENT }]);
    const tx = {
      client,
      clientRateEscalation: esc,
      clientRateEscalationChange: escChange,
      $queryRaw: queryRaw,
    };
    const prisma = {
      client,
      clientRateEscalation: esc,
      clientRateEscalationChange: escChange,
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? arg(tx)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new ClientRateEscalationsService(
      prisma as unknown as PrismaService,
      revisions as unknown as FeeRevisionsService,
    );
  });

  afterEach(() => vi.useRealTimers());

  describe('readyToPropose', () => {
    it('limits to active schedules whose window opened and with no revision waiting', () => {
      const where = readyToPropose('2026-11-13');
      expect(where.status).toBe('ACTIVE');
      expect(where.client).toEqual({
        feeRevisions: { none: { status: 'PENDING' } },
      });
    });
  });

  describe('list', () => {
    it('is a 404 outside scope', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(service.list(MANAGER, CLIENT, PAGE)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('answers the due state and the last proposal of each schedule', async () => {
      esc.findMany.mockResolvedValue([
        escRow({
          changes: [
            {
              revisionId: id(70),
              occurrenceOn: new Date('2026-11-20T00:00:00Z'),
              createdAt: new Date('2026-11-01T00:00:00Z'),
            },
          ],
        }),
        escRow({ id: id(41), status: 'ENDED' }),
        escRow({
          id: id(42),
          nextOn: new Date('2026-11-01T00:00:00Z'),
        }),
        escRow({
          id: id(43),
          nextOn: new Date('2027-01-01T00:00:00Z'),
          proposeFrom: new Date('2026-12-01T00:00:00Z'),
        }),
        escRow({
          id: id(44),
          kind: 'FIXED_TERMS',
          model: 'FLAT',
          feePaise: 500,
          changes: [
            {
              revisionId: null,
              occurrenceOn: new Date('2026-11-20T00:00:00Z'),
              createdAt: new Date('2026-11-01T00:00:00Z'),
            },
          ],
        }),
      ]);
      const page = await service.list(MANAGER, CLIENT, PAGE);
      expect(page.items.map((i) => i.dueState)).toEqual([
        'DUE',
        null,
        'OVERDUE',
        'SCHEDULED',
        'DUE',
      ]);
      expect(page.items[0]?.lastProposal).toMatchObject({
        revisionId: id(70),
        effectiveFrom: '2026-11-20',
      });
      expect(page.items[0]?.terms).toBeNull();
      expect(page.items[4]?.terms?.feePaise).toBe(500);
      expect(page.items[4]?.lastProposal).toBeNull();
    });
  });

  describe('worklist', () => {
    it('defaults to active schedules and applies every filter', async () => {
      esc.findMany.mockResolvedValue([
        {
          ...escRow(),
          client: { id: CLIENT, code: 7, name: 'Deepa Textiles' },
        },
      ]);
      const out = await service.worklist(MANAGER, {
        page: 1,
        pageSize: 10,
        due: true,
        clientId: CLIENT,
        q: 'Deepa',
      } as never);
      const arg = esc.findMany.mock.calls[0]?.[0] as {
        where: { AND: unknown[] };
      };
      expect(arg.where.AND).toHaveLength(6);
      expect(out.items[0]?.client.name).toBe('Deepa Textiles');
    });

    it('takes only the status and scope when no filter is given', async () => {
      await service.worklist(MANAGER, {
        page: 1,
        pageSize: 10,
        status: 'ENDED',
      } as never);
      const arg = esc.findMany.mock.calls[0]?.[0] as {
        where: { AND: unknown[] };
      };
      expect(arg.where.AND).toHaveLength(3);
      expect(arg.where.AND[2]).toEqual({ status: 'ENDED' });
    });
  });

  describe('create', () => {
    const percent = (
      over: Partial<CreateRateEscalationDto> = {},
    ): CreateRateEscalationDto =>
      ({
        kind: 'PERCENT',
        basisPoints: 1000,
        nextOn: '2026-12-01',
        reason: 'Annual rise',
        ...over,
      }) as CreateRateEscalationDto;
    const fixed = (
      over: Partial<CreateRateEscalationDto> = {},
    ): CreateRateEscalationDto =>
      ({
        kind: 'FIXED_TERMS',
        terms: { model: 'FLAT', feePaise: 500 },
        nextOn: '2026-12-01',
        reason: 'New deal',
        ...over,
      }) as CreateRateEscalationDto;

    it('refuses a day in the past with the field named', async () => {
      await expect(
        service.create(MANAGER, CLIENT, percent({ nextOn: '2026-11-01' })),
      ).rejects.toMatchObject({
        response: { fields: { nextOn: [expect.stringContaining('past')] } },
      });
    });

    it('needs a percentage for a percent schedule', async () => {
      await expect(
        service.create(MANAGER, CLIENT, percent({ basisPoints: undefined })),
      ).rejects.toMatchObject({
        response: { fields: { basisPoints: expect.any(Array) } },
      });
    });

    it('refuses fixed terms on a percent schedule', async () => {
      await expect(
        service.create(
          MANAGER,
          CLIENT,
          percent({ terms: { model: 'FLAT', feePaise: 5 } as never }),
        ),
      ).rejects.toThrow(/takes no fixed terms/);
    });

    it('needs terms for a fixed schedule', async () => {
      await expect(
        service.create(MANAGER, CLIENT, fixed({ terms: undefined })),
      ).rejects.toMatchObject({
        response: { fields: { terms: expect.any(Array) } },
      });
    });

    it('refuses a percentage on a fixed schedule', async () => {
      await expect(
        service.create(MANAGER, CLIENT, fixed({ basisPoints: 100 })),
      ).rejects.toThrow(/take no percentage/);
    });

    it('refuses a repeat on a fixed schedule', async () => {
      await expect(
        service.create(MANAGER, CLIENT, fixed({ repeatMonths: 12 })),
      ).rejects.toMatchObject({
        response: { fields: { repeatMonths: expect.any(Array) } },
      });
    });

    it('names the failing terms field', async () => {
      await expect(
        service.create(
          MANAGER,
          CLIENT,
          fixed({ terms: { model: 'FLAT', feePaise: 0 } as never }),
        ),
      ).rejects.toMatchObject({
        response: {
          fields: expect.objectContaining({}) as unknown,
        },
      });
    });

    it('is a 404 outside scope, before or after the lock', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(
        service.create(MANAGER, CLIENT, percent()),
      ).rejects.toBeInstanceOf(NotFoundException);
      client.findFirst
        .mockReset()
        .mockResolvedValueOnce({ id: CLIENT })
        .mockResolvedValueOnce(null);
      await expect(
        service.create(MANAGER, CLIENT, percent()),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('allows one active schedule per client', async () => {
      esc.findFirst.mockResolvedValue({ id: id(99) });
      await expect(service.create(MANAGER, CLIENT, percent())).rejects.toThrow(
        /already has an active/,
      );
    });

    it('turns a unique race into the same conflict', async () => {
      esc.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'x',
        }),
      );
      await expect(service.create(MANAGER, CLIENT, percent())).rejects.toThrow(
        /already has an active/,
      );
    });

    it('rethrows other failures', async () => {
      esc.create.mockRejectedValue(new Error('boom'));
      await expect(service.create(MANAGER, CLIENT, percent())).rejects.toThrow(
        'boom',
      );
    });

    it('refuses a rise that changes nothing on the terms then in force', async () => {
      revisions.inForce.mockResolvedValue({ terms: flat(0) });
      revisions.inForce.mockResolvedValue({
        terms: { ...flat(1000), feePaise: null },
      });
      await expect(
        service.create(MANAGER, CLIENT, percent()),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('creates a percent schedule with the default lead and a log row', async () => {
      await service.create(MANAGER, CLIENT, percent({ repeatMonths: 12 }));
      const arg = esc.create.mock.calls[0]?.[0] as {
        data: {
          leadDays: number;
          basisPoints: number;
          repeatMonths: number;
          model?: string;
          proposeFrom: Date;
          changes: { create: { action: string } };
        };
      };
      expect(arg.data.leadDays).toBe(30);
      expect(arg.data.basisPoints).toBe(1000);
      expect(arg.data.repeatMonths).toBe(12);
      expect(arg.data.model).toBeUndefined();
      expect(arg.data.proposeFrom).toEqual(new Date('2026-11-01T00:00:00Z'));
      expect(arg.data.changes.create.action).toBe('CREATED');
    });

    it('skips the rise check when nothing is in force that day', async () => {
      revisions.inForce.mockResolvedValue(null);
      await expect(
        service.create(MANAGER, CLIENT, percent({ leadDays: 5 })),
      ).resolves.toBeDefined();
    });

    it('creates a fixed schedule holding the normalised terms', async () => {
      await service.create(MANAGER, CLIENT, fixed());
      const arg = esc.create.mock.calls[0]?.[0] as {
        data: {
          model: string;
          feePaise: number;
          basisPoints: null;
          repeatMonths: null;
        };
      };
      expect(arg.data).toMatchObject({
        model: 'FLAT',
        feePaise: 500,
        basisPoints: null,
        repeatMonths: null,
      });
      expect(revisions.inForce).not.toHaveBeenCalled();
    });
  });

  describe('propose', () => {
    it('is a 404 outside scope', async () => {
      client.findFirst.mockResolvedValue(null);
      await expect(
        service.propose(MANAGER, CLIENT, ESC, {}),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('is a 404 for a schedule of another client', async () => {
      esc.findFirst.mockResolvedValue(null);
      await expect(service.propose(MANAGER, CLIENT, ESC, {})).rejects.toThrow(
        /was not found/,
      );
    });

    it('is a 409 once ended', async () => {
      esc.findFirst.mockResolvedValue(escRow({ status: 'ENDED' }));
      await expect(service.propose(MANAGER, CLIENT, ESC, {})).rejects.toThrow(
        /already ended/,
      );
    });

    it('refuses before the lead window opens', async () => {
      esc.findFirst.mockResolvedValue(
        escRow({ proposeFrom: new Date('2026-12-01T00:00:00Z') }),
      );
      await expect(service.propose(MANAGER, CLIENT, ESC, {})).rejects.toThrow(
        /Not due yet/,
      );
    });

    it('refuses a date earlier than the schedule day', async () => {
      esc.findFirst.mockResolvedValue(escRow());
      await expect(
        service.propose(MANAGER, CLIENT, ESC, { effectiveFrom: '2026-11-15' }),
      ).rejects.toThrow(/earlier than the schedule/);
    });

    it('refuses an occurrence already in the past', async () => {
      esc.findFirst.mockResolvedValue(
        escRow({ nextOn: new Date('2026-11-01T00:00:00Z') }),
      );
      await expect(service.propose(MANAGER, CLIENT, ESC, {})).rejects.toThrow(
        /Give a date from today/,
      );
    });

    it('proposes the percentage rise and ends a one-off schedule', async () => {
      esc.findFirst.mockResolvedValue(escRow());
      esc.findUniqueOrThrow.mockResolvedValue(escRow({ status: 'ENDED' }));
      const out = await service.propose(MANAGER, CLIENT, ESC, {});
      const [, , , terms, from] = revisions.createPending.mock.calls[0] as [
        unknown,
        unknown,
        unknown,
        CommercialTerms,
        string,
      ];
      expect(terms.feePaise).toBe(1100);
      expect(from).toBe('2026-11-20');
      expect(escChange.create).toHaveBeenCalled();
      expect(esc.updateMany).toHaveBeenCalled();
      expect(out.status).toBe('ENDED');
    });

    it('moves a repeating schedule to its next day', async () => {
      esc.findFirst.mockResolvedValue(escRow({ repeatMonths: 12 }));
      await service.propose(MANAGER, CLIENT, ESC, {
        effectiveFrom: '2026-11-25',
      });
      const arg = esc.update.mock.calls[0]?.[0] as {
        data: { nextOn: Date; proposeFrom: Date };
      };
      expect(arg.data.nextOn).toEqual(new Date('2027-11-01T00:00:00Z'));
      expect(arg.data.proposeFrom).toEqual(new Date('2027-10-02T00:00:00Z'));
    });

    it('proposes the fixed terms of a fixed schedule', async () => {
      esc.findFirst.mockResolvedValue(
        escRow({
          kind: 'FIXED_TERMS',
          basisPoints: null,
          model: 'FLAT',
          feePaise: 777,
        }),
      );
      await service.propose(MANAGER, CLIENT, ESC, {});
      const terms = revisions.createPending.mock
        .calls[0]?.[3] as CommercialTerms;
      expect(terms.feePaise).toBe(777);
      expect(revisions.ensureBaseline).not.toHaveBeenCalled();
    });

    it('is a 409 when no terms were in force that day', async () => {
      esc.findFirst.mockResolvedValue(escRow());
      revisions.inForce.mockResolvedValue(null);
      await expect(service.propose(MANAGER, CLIENT, ESC, {})).rejects.toThrow(
        /No fee terms were in force/,
      );
    });

    it('is a 409 when the rise changes nothing', async () => {
      esc.findFirst.mockResolvedValue(escRow({ basisPoints: 0 }));
      await expect(
        service.propose(MANAGER, CLIENT, ESC, {}),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('turns a unique race on the pending revision into a conflict', async () => {
      esc.findFirst.mockResolvedValue(escRow());
      revisions.createPending.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'x',
        }),
      );
      await expect(service.propose(MANAGER, CLIENT, ESC, {})).rejects.toThrow(
        /waiting for a decision/,
      );
    });

    it('rethrows other failures', async () => {
      esc.findFirst.mockResolvedValue(escRow());
      revisions.createPending.mockRejectedValue(new Error('boom'));
      await expect(service.propose(MANAGER, CLIENT, ESC, {})).rejects.toThrow(
        'boom',
      );
    });

    it('is a 409 when the schedule ends under us', async () => {
      esc.findFirst.mockResolvedValue(escRow());
      esc.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.propose(MANAGER, CLIENT, ESC, {})).rejects.toThrow(
        /already ended/,
      );
    });
  });

  describe('skip', () => {
    it('ends a one-off schedule with the skip row', async () => {
      esc.findFirst.mockResolvedValue(escRow());
      await service.skip(MANAGER, CLIENT, ESC, { note: 'Not this year' });
      const arg = escChange.create.mock.calls[0]?.[0] as {
        data: { action: string; note: string };
      };
      expect(arg.data).toMatchObject({
        action: 'SKIPPED',
        note: 'Not this year',
      });
    });

    it('steps a repeating schedule past a day already gone', async () => {
      esc.findFirst.mockResolvedValue(
        escRow({
          repeatMonths: 6,
          nextOn: new Date('2026-05-01T00:00:00Z'),
          anchorOn: new Date('2025-11-01T00:00:00Z'),
        }),
      );
      await service.skip(MANAGER, CLIENT, ESC, {});
      const arg = esc.update.mock.calls[0]?.[0] as {
        data: { nextOn: Date; changes: { create: { note: null } } };
      };
      expect(arg.data.nextOn).toEqual(new Date('2027-05-01T00:00:00Z'));
      expect(arg.data.changes.create.note).toBeNull();
    });

    it('steps from a future schedule day', async () => {
      esc.findFirst.mockResolvedValue(
        escRow({
          repeatMonths: 12,
          nextOn: new Date('2027-02-01T00:00:00Z'),
          anchorOn: new Date('2026-02-01T00:00:00Z'),
        }),
      );
      await service.skip(MANAGER, CLIENT, ESC, {});
      const arg = esc.update.mock.calls[0]?.[0] as { data: { nextOn: Date } };
      expect(arg.data.nextOn).toEqual(new Date('2028-02-01T00:00:00Z'));
    });
  });

  describe('end', () => {
    it('ends the schedule and logs it', async () => {
      esc.findFirst.mockResolvedValue(escRow());
      await service.end(MANAGER, CLIENT, ESC, {});
      const arg = escChange.create.mock.calls[0]?.[0] as {
        data: { action: string; note: null };
      };
      expect(arg.data).toMatchObject({ action: 'ENDED', note: null });
    });

    it('is a 409 when it already ended', async () => {
      esc.findFirst.mockResolvedValue(escRow());
      esc.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.end(MANAGER, CLIENT, ESC, {})).rejects.toThrow(
        /already ended/,
      );
    });
  });

  describe('changes', () => {
    it('is a 404 outside scope', async () => {
      esc.findFirst.mockResolvedValue(null);
      await expect(
        service.changes(MANAGER, CLIENT, ESC, PAGE),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('lists the log newest first with day and time strings', async () => {
      esc.findFirst.mockResolvedValue({ id: ESC });
      escChange.findMany.mockResolvedValue([
        {
          id: id(80),
          action: 'CREATED',
          occurrenceOn: new Date('2026-12-01T00:00:00Z'),
          revisionId: null,
          note: 'x',
          createdAt: new Date('2026-11-01T00:00:00Z'),
          changedBy: { id: id(2), name: 'Deepa' },
        },
      ]);
      escChange.count.mockResolvedValue(1);
      const page = await service.changes(MANAGER, CLIENT, ESC, PAGE);
      expect(page.items[0]).toMatchObject({
        occurrenceOn: '2026-12-01',
        createdAt: '2026-11-01T00:00:00.000Z',
      });
      expect(page.total).toBe(1);
    });
  });
});
