import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { billableJoiningScope } from '../common/data-scope.js';
import {
  BILLED_JOINING,
  IN_FORCE_INVOICE_LINE,
} from '../common/in-force-invoice-line.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import type { SetBillingDaysDto } from './dto/set-billing-days.dto.js';
import {
  ALREADY_BILLED,
  BILLING_DAYS_ON_CLIENT,
  CHANGED_MEANWHILE_BILLING,
  JoiningsService,
  SAME_BILLING_DAYS,
} from './joinings.service.js';

// T-806 (D-140): the per-placement billing days override.
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const JOINING = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const caller = (role: Role = 'ACCOUNTS') => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role,
  reportsToId: null,
});
const dto = (over: Partial<SetBillingDaysDto> = {}) =>
  ({ billingDays: 45, ...over }) as SetBillingDaysDto;

function mock(
  over: {
    current?: object | null;
    feeModel?: 'PER_JOINING' | 'PER_SELECTION';
    billed?: number;
    updated?: number;
  } = {},
) {
  const order: string[] = [];
  const tx = {
    joining: {
      updateMany: vi.fn().mockImplementation(async () => {
        order.push('update joining');
        return { count: over.updated ?? 1 };
      }),
    },
    joiningBillingChange: {
      create: vi.fn().mockImplementation(async () => {
        order.push('log');
        return {};
      }),
    },
  };
  const row = {
    joiningDate: new Date('2026-11-02T00:00:00.000Z'),
    billingDays: 30,
    submission: {
      requirement: { client: { feeModel: over.feeModel ?? 'PER_JOINING' } },
    },
  };
  const prisma = {
    joining: {
      findFirst: vi
        .fn()
        .mockResolvedValue(over.current === undefined ? row : over.current),
      count: vi.fn().mockResolvedValue(over.billed ?? 0),
    },
    $transaction: vi
      .fn()
      .mockImplementation(async (fn: (t: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
  };
  return { prisma, tx, order };
}

const service = (prisma: object) =>
  new JoiningsService(
    prisma as unknown as PrismaService,
    {} as FeeRevisionsService,
    { get: vi.fn().mockResolvedValue(30) } as never,
  );

describe('JoiningsService.setBillingDays', () => {
  it('is 404 outside the finance view, looked up under billableJoiningScope and the live rule', async () => {
    const { prisma, tx } = mock({ current: null });
    await expect(
      service(prisma).setBillingDays(caller(), JOINING, dto()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.joining.findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [
        { id: JOINING },
        billableJoiningScope(caller()),
        { submission: LIVE_SUBMISSION },
      ],
    });
    expect(tx.joining.updateMany).not.toHaveBeenCalled();
  });

  it('refuses the days it already has, and writes nothing', async () => {
    const { prisma } = mock();
    await expect(
      service(prisma).setBillingDays(
        caller(),
        JOINING,
        dto({ billingDays: 30 }),
      ),
    ).rejects.toThrow(new BadRequestException(SAME_BILLING_DAYS));
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("refuses a client billed per selection: its days are the client's", async () => {
    const { prisma } = mock({ feeModel: 'PER_SELECTION' });
    await expect(
      service(prisma).setBillingDays(caller(), JOINING, dto()),
    ).rejects.toThrow(new BadRequestException(BILLING_DAYS_ON_CLIENT));
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('is 409 once the placement is on a live invoice', async () => {
    const { prisma } = mock({ billed: 1 });
    await expect(
      service(prisma).setBillingDays(caller(), JOINING, dto()),
    ).rejects.toThrow(new ConflictException(ALREADY_BILLED));
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('counts only in-force lines: not archived, on an invoice that is not void (T-2464)', async () => {
    expect(IN_FORCE_INVOICE_LINE).toEqual({
      archivedAt: null,
      invoice: { status: { not: 'VOID' } },
    });
    const { prisma } = mock();
    await service(prisma).setBillingDays(caller(), JOINING, dto());
    expect(prisma.joining.count).toHaveBeenCalledWith({
      where: { AND: [{ id: JOINING }, BILLED_JOINING] },
    });
  });

  it('writes the days guarded by the days read and the live-invoice rule, then the log row in the same transaction', async () => {
    const { prisma, tx, order } = mock();
    const res = await service(prisma).setBillingDays(
      caller('BOSS'),
      JOINING,
      dto({ note: 'Agreed with the client' }),
    );
    expect(tx.joining.updateMany).toHaveBeenCalledWith({
      where: {
        id: JOINING,
        billingDays: 30,
        NOT: BILLED_JOINING,
      },
      data: { billingDays: 45 },
    });
    expect(tx.joiningBillingChange.create).toHaveBeenCalledWith({
      data: {
        joiningId: JOINING,
        fromDays: 30,
        toDays: 45,
        changedById: ME,
        note: 'Agreed with the client',
      },
    });
    expect(order).toEqual(['update joining', 'log']);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(res).toEqual({
      id: JOINING,
      billingDays: 45,
      maturesOn: '2026-12-17',
    });
  });

  it('logs a null note when none is given and can set 0', async () => {
    const { prisma, tx } = mock();
    const res = await service(prisma).setBillingDays(
      caller(),
      JOINING,
      dto({ billingDays: 0 }),
    );
    expect(
      tx.joiningBillingChange.create.mock.calls[0]?.[0].data,
    ).toMatchObject({ toDays: 0, note: null });
    expect(res.maturesOn).toBe('2026-11-02');
  });

  it('is 409 when the days changed or the placement was invoiced between the read and the write, and logs nothing', async () => {
    const { prisma, tx } = mock({ updated: 0 });
    await expect(
      service(prisma).setBillingDays(caller(), JOINING, dto()),
    ).rejects.toThrow(new ConflictException(CHANGED_MEANWHILE_BILLING));
    expect(tx.joiningBillingChange.create).not.toHaveBeenCalled();
  });
});
