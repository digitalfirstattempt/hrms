import type { Prisma } from '../generated/prisma/client.js';
import type { IncentiveRaiseService } from '../incentives/incentive-raise.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { notifyReceiptPosted } from './receipt-notices.js';
import { ReceiptsService } from './receipts.service.js';

const { write } = vi.hoisted(() => ({ write: vi.fn() }));
vi.mock('../common/create-notifications.js', async (original) => ({
  ...(await original<typeof import('../common/create-notifications.js')>()),
  createNotifications: write,
}));

const caller = { id: 'actor', role: 'ACCOUNTS' as const, agencyId: 'agy' };

type Row = {
  userId: string;
  kind: string;
  clientId: string;
  documentKey: string;
  message: string;
};

function tx(manager: { id: string; role: string } | null, money: string[]) {
  const findMany = vi.fn().mockResolvedValue(money.map((id) => ({ id })));
  return {
    db: {
      receipt: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          code: 12,
          amountPaise: 250_000,
          clientId: 'cli-1',
          client: {
            name: 'Deepa Industries',
            managerId: manager?.id ?? null,
            agencyId: 'agy',
          },
        }),
      },
      user: { findFirst: vi.fn().mockResolvedValue(manager), findMany },
    } as unknown as Prisma.TransactionClient,
    findMany,
  };
}

describe('notifyReceiptPosted (T-2334, FLOW-050)', () => {
  beforeEach(() => write.mockReset());

  it('tells Owner, Accounts and the client Manager with the amount, stamped with the client, once per person', async () => {
    const { db, findMany } = tx({ id: 'mgr', role: 'MANAGER' }, [
      'boss',
      'acct',
    ]);
    await notifyReceiptPosted(db, caller, 'rct-1');
    const rows = write.mock.calls[0][1] as Row[];
    expect(rows.map((r) => r.userId).sort()).toEqual(['acct', 'boss', 'mgr']);
    expect(
      rows.every((r) => r.kind === 'RECEIPT_POSTED' && r.clientId === 'cli-1'),
    ).toBe(true);
    expect(rows[0].documentKey).toBe('receipt-posted:rct-1');
    expect(
      rows.every(
        (r) => /2,500/.test(r.message) && r.message.includes('RCT-0012'),
      ),
    ).toBe(true);
    expect(write.mock.calls[0][2]).toEqual({ skipDuplicates: true });
    expect(findMany.mock.calls[0][0].where.AND[0]).toEqual({
      role: { in: ['BOSS', 'ACCOUNTS'] },
    });
  });

  it('never tells the person who posted it, and hides the amount from a non-money role that manages the client', async () => {
    const { db } = tx({ id: 'actor', role: 'MANAGER' }, ['boss']);
    await notifyReceiptPosted(db, caller, 'rct-2');
    expect((write.mock.calls[0][1] as Row[]).map((r) => r.userId)).toEqual([
      'boss',
    ]);

    write.mockReset();
    const { db: other } = tx({ id: 'tl', role: 'TL' }, []);
    await notifyReceiptPosted(other, caller, 'rct-3');
    const rows = write.mock.calls[0][1] as Row[];
    expect(rows).toHaveLength(1);
    expect(rows[0].message).not.toMatch(/2,500|₹/);
  });

  it('writes nothing when nobody is left to tell', async () => {
    const { db } = tx(null, []);
    await notifyReceiptPosted(db, caller, 'rct-4');
    expect(write).not.toHaveBeenCalled();
  });
});

describe('ReceiptsService.create raises the notice (T-2334)', () => {
  beforeEach(() => write.mockReset());
  const dto = {
    clientId: 'cli-1',
    amountPaise: 100_000,
    receivedOn: '2026-10-01',
    method: 'UPI' as const,
  };
  const now = new Date('2026-10-13T06:00:00Z');

  function service(client: object | null, failOnCreate = false) {
    const txc = {
      receipt: {
        create: failOnCreate
          ? vi.fn().mockRejectedValue(new Error('boom'))
          : vi.fn().mockResolvedValue({ id: 'rct-9' }),
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          code: 9,
          amountPaise: 100_000,
          clientId: 'cli-1',
          client: {
            name: 'Deepa Industries',
            managerId: null,
            agencyId: 'agy',
          },
        }),
      },
      user: {
        findFirst: vi.fn(),
        findMany: vi.fn().mockResolvedValue([{ id: 'boss' }]),
      },
    };
    const prisma = {
      client: { findFirst: vi.fn().mockResolvedValue(client) },
      $transaction: (fn: (t: unknown) => unknown) => fn(txc),
    } as unknown as PrismaService;
    return new ReceiptsService(prisma, {} as unknown as IncentiveRaiseService);
  }

  it('writes one RECEIPT_POSTED notice with the receipt, and none when the receipt fails or the client is out of scope', async () => {
    const svc = service({ id: 'cli-1' });
    vi.spyOn(svc, 'findOne').mockResolvedValue({} as never);
    await svc.create(caller, dto, now);
    expect(write).toHaveBeenCalledTimes(1);
    expect((write.mock.calls[0][1] as Row[])[0].documentKey).toBe(
      'receipt-posted:rct-9',
    );

    write.mockReset();
    await expect(
      service({ id: 'cli-1' }, true).create(caller, dto, now),
    ).rejects.toThrow('boom');
    await expect(service(null).create(caller, dto, now)).rejects.toThrow();
    expect(write).not.toHaveBeenCalled();
  });
});
