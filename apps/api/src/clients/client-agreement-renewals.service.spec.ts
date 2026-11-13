import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientAgreementRenewalsService } from './client-agreement-renewals.service.js';
import type { ClientAgreementsService } from './client-agreements.service.js';
import type {
  MarkAgreementRenewalDto,
  RenewClientAgreementDto,
} from './dto/agreement-renewal.dto.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BOSS = {
  id: id(1),
  role: 'BOSS' as const,
  reportsToId: null,
  agencyId: id(900),
};
const CLIENT = id(10);
const AGREEMENT = id(40);
const PAGE = { page: 1, pageSize: 10 } as never;
const FILE = {
  originalname: 'renewal.pdf',
  size: 10,
  buffer: Buffer.from('%PDF-1.7'),
};

type Hook = (
  tx: Prisma.TransactionClient,
  added: { version: number; before: Record<string, unknown> },
) => Promise<unknown>;

const before = (over: Record<string, unknown> = {}) => ({
  status: 'ACTIVE',
  effectiveOn: new Date('2026-01-01T00:00:00Z'),
  expiresOn: new Date('2026-12-01T00:00:00Z'),
  renewalStatus: null,
  ...over,
});

describe('ClientAgreementRenewalsService', () => {
  let agr: Record<string, ReturnType<typeof vi.fn>>;
  let changes: Record<string, ReturnType<typeof vi.fn>>;
  let client: Record<string, ReturnType<typeof vi.fn>>;
  let clientChange: { create: ReturnType<typeof vi.fn> };
  let agreements: Record<string, ReturnType<typeof vi.fn>>;
  let service: ClientAgreementRenewalsService;
  let tx: Prisma.TransactionClient;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-13T06:00:00Z'));
    agr = {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn().mockResolvedValue({
        status: 'ACTIVE',
        expiresOn: new Date('2026-11-01T00:00:00Z'),
        renewalStatus: null,
      }),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    changes = {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({}),
    };
    client = {
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        managerId: id(2),
        status: 'ACTIVE',
        contractStartsOn: new Date('2026-01-01T00:00:00Z'),
        contractEndsOn: new Date('2026-12-01T00:00:00Z'),
      }),
      update: vi.fn().mockResolvedValue({}),
    };
    clientChange = { create: vi.fn().mockResolvedValue({}) };
    agreements = {
      toResponse: vi
        .fn()
        .mockImplementation((row: { id: string }) => ({ id: row.id })),
      addVersion: vi.fn().mockResolvedValue({ version: {}, result: undefined }),
      respondTo: vi.fn().mockResolvedValue({ id: AGREEMENT }),
    };
    const txMock = {
      clientAgreement: agr,
      clientAgreementRenewalChange: changes,
      client,
      clientChange,
      $queryRaw: vi.fn().mockResolvedValue([{ id: CLIENT }]),
    };
    tx = txMock as unknown as Prisma.TransactionClient;
    const prisma = {
      ...txMock,
      $transaction: vi.fn((arg: unknown) =>
        typeof arg === 'function'
          ? arg(txMock)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    service = new ClientAgreementRenewalsService(
      prisma as unknown as PrismaService,
      agreements as unknown as ClientAgreementsService,
      { get: vi.fn().mockResolvedValue(30) } as unknown as AppSettingsService,
    );
  });

  afterEach(() => vi.useRealTimers());

  describe('list', () => {
    it('defaults to the open worklist and reports the window', async () => {
      agr.findMany.mockResolvedValue([
        {
          id: AGREEMENT,
          client: { id: CLIENT, code: 1, name: 'Deepa Textiles' },
        },
      ]);
      const page = await service.list(BOSS, PAGE);
      expect(page.withinDays).toBe(30);
      expect(page.items[0]?.client.name).toBe('Deepa Textiles');
      const arg = agr.findMany.mock.calls[0]?.[0] as {
        where: { AND: unknown[] };
      };
      expect(arg.where.AND).toHaveLength(2);
    });

    it('filters a decided view, one client and a search', async () => {
      await service.list(BOSS, {
        page: 1,
        pageSize: 10,
        view: 'LAPSED',
        clientId: CLIENT,
        q: 'master',
      } as never);
      const arg = agr.findMany.mock.calls[0]?.[0] as {
        where: { AND: unknown[] };
      };
      expect(arg.where.AND).toHaveLength(4);
      expect(arg.where.AND[1]).toEqual({
        archivedAt: null,
        renewalStatus: 'LAPSED',
      });
    });
  });

  describe('renew', () => {
    const dto = (
      over: Partial<RenewClientAgreementDto> = {},
    ): RenewClientAgreementDto =>
      ({ expiresOn: '2027-12-01', ...over }) as RenewClientAgreementDto;

    const run = async (d: RenewClientAgreementDto, b = before()) => {
      agreements.addVersion.mockImplementation(
        async (
          _c: unknown,
          _cl: unknown,
          _id: unknown,
          _f: unknown,
          hook: Hook,
        ) => ({
          version: {},
          result: await hook(tx, { version: 3, before: b }),
        }),
      );
      return service.renew(BOSS, CLIENT, AGREEMENT, FILE, d);
    };

    it('refuses to renew a terminated agreement', async () => {
      await expect(
        run(dto(), before({ status: 'TERMINATED' })),
      ).rejects.toThrow(/terminated agreement cannot be renewed/);
    });

    it('needs an expiry after the current one', async () => {
      await expect(run(dto({ expiresOn: '2026-12-01' }))).rejects.toThrow(
        /after the current expiry/,
      );
    });

    it('refuses an expiry before the effective date', async () => {
      await expect(
        run(
          dto({ expiresOn: '2026-12-31', effectiveOn: '2027-01-01' }),
          before({ expiresOn: null }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('moves the dates, marks it renewed and logs the step', async () => {
      const out = await run(dto({ note: 'Two more years' }));
      expect(out).toEqual({ id: AGREEMENT });
      const upd = agr.update.mock.calls[0]?.[0] as {
        data: { renewalStatus: string };
      };
      expect(upd.data.renewalStatus).toBe('RENEWED');
      const log = changes.create.mock.calls[0]?.[0] as {
        data: { versionNumber: number; note: string; fromStatus: null };
      };
      expect(log.data).toMatchObject({
        versionNumber: 3,
        note: 'Two more years',
        fromStatus: null,
      });
      expect(client.update).not.toHaveBeenCalled();
    });

    it('works for an agreement that had no expiry and keeps the given effective date', async () => {
      await run(
        dto({ effectiveOn: '2026-12-15', note: undefined }),
        before({ expiresOn: null }),
      );
      const log = changes.create.mock.calls[0]?.[0] as {
        data: { note: null };
      };
      expect(log.data.note).toBeNull();
    });

    it('also moves the client contract end and logs it', async () => {
      await run(dto({ alsoMoveClientContractEnd: true }));
      expect(client.update).toHaveBeenCalled();
      const log = clientChange.create.mock.calls[0]?.[0] as {
        data: { toContractEndsOn: Date; changedById: string };
      };
      expect(log.data.toContractEndsOn).toEqual(
        new Date('2027-12-01T00:00:00Z'),
      );
    });

    it('writes nothing when the client already ends that day', async () => {
      client.findUniqueOrThrow.mockResolvedValue({
        managerId: id(2),
        status: 'ACTIVE',
        contractStartsOn: new Date('2026-01-01T00:00:00Z'),
        contractEndsOn: new Date('2027-12-01T00:00:00Z'),
      });
      await run(dto({ alsoMoveClientContractEnd: true }));
      expect(client.update).not.toHaveBeenCalled();
    });

    it('refuses an end before the client contract start', async () => {
      client.findUniqueOrThrow.mockResolvedValue({
        managerId: id(2),
        status: 'ACTIVE',
        contractStartsOn: new Date('2028-01-01T00:00:00Z'),
        contractEndsOn: null,
      });
      await expect(
        run(dto({ alsoMoveClientContractEnd: true })),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('mark', () => {
    const mark = (status: MarkAgreementRenewalDto['status'], note = 'n') =>
      service.mark(BOSS, CLIENT, AGREEMENT, {
        status,
        note,
      } as MarkAgreementRenewalDto);

    it('is a 404 outside scope', async () => {
      agr.findFirst.mockResolvedValue(null);
      await expect(mark('NOT_RENEWING')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('refuses a terminated agreement', async () => {
      agr.findFirst.mockResolvedValue({
        status: 'TERMINATED',
        expiresOn: null,
        renewalStatus: null,
      });
      await expect(mark('NOT_RENEWING')).rejects.toThrow(
        /nothing left to renew/,
      );
    });

    it('refuses the status it already has', async () => {
      agr.findFirst.mockResolvedValue({
        status: 'ACTIVE',
        expiresOn: null,
        renewalStatus: 'NOT_RENEWING',
      });
      await expect(mark('NOT_RENEWING')).rejects.toThrow(/already marked/);
    });

    it('marks lapsed only after the expiry day', async () => {
      agr.findFirst.mockResolvedValue({
        status: 'ACTIVE',
        expiresOn: new Date('2026-12-01T00:00:00Z'),
        renewalStatus: null,
      });
      await expect(mark('LAPSED')).rejects.toThrow(/past its expiry/);
    });

    it('is a conflict when someone else changed the renewal', async () => {
      agr.updateMany.mockResolvedValue({ count: 0 });
      await expect(mark('LAPSED')).rejects.toThrow(/changed by someone else/);
    });

    it('records the decision with the expiry it applied to', async () => {
      await mark('LAPSED', 'No reply');
      const log = changes.create.mock.calls[0]?.[0] as {
        data: { toStatus: string; note: string; fromStatus: null };
      };
      expect(log.data).toMatchObject({
        toStatus: 'LAPSED',
        note: 'No reply',
        fromStatus: null,
      });
    });
  });

  describe('changes', () => {
    it('is a 404 outside scope', async () => {
      agr.findFirst.mockResolvedValue(null);
      await expect(
        service.changes(BOSS, CLIENT, AGREEMENT, PAGE),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('formats dates and keeps null days null', async () => {
      agr.findFirst.mockResolvedValue({ id: AGREEMENT });
      changes.findMany.mockResolvedValue([
        {
          id: id(70),
          previousExpiresOn: new Date('2026-12-01T00:00:00Z'),
          newExpiresOn: null,
          previousEffectiveOn: null,
          newEffectiveOn: new Date('2026-01-01T00:00:00Z'),
          createdAt: new Date('2026-11-01T00:00:00Z'),
        },
      ]);
      const page = await service.changes(BOSS, CLIENT, AGREEMENT, PAGE);
      expect(page.items[0]).toMatchObject({
        previousExpiresOn: '2026-12-01',
        newExpiresOn: null,
        previousEffectiveOn: null,
        newEffectiveOn: '2026-01-01',
        createdAt: '2026-11-01T00:00:00.000Z',
      });
    });
  });
});
