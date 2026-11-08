import type { Prisma } from '../generated/prisma/client.js';
import { formatRupees } from '../payments/rupees.js';

/** One advance that may be offset: its balance now and the day it was received (the opening RECEIVED entry's `occurredOn`; the oldest is used first). */
export type OffsetAdvance = { id: string; balancePaise: number };

/**
 * How much of what an invoice owes each advance covers (T-1154, D-1142): oldest first, never more than the advance
 * holds, never more than is still owed. Pure, so the rule is unit-tested without a database.
 */
export function planAdvanceOffset(
  owedPaise: number,
  advances: readonly OffsetAdvance[],
): { depositId: string; amountPaise: number }[] {
  const plan: { depositId: string; amountPaise: number }[] = [];
  let left = owedPaise;
  for (const advance of advances) {
    if (left <= 0) break;
    const take = Math.min(left, advance.balancePaise);
    if (take <= 0) continue;
    plan.push({ depositId: advance.id, amountPaise: take });
    left -= take;
  }
  return plan;
}

/**
 * Inside the raise transaction of a staffing invoice: offsets the client's open ADVANCE deposits that have
 * `autoOffset` on and have not expired on the invoice date against what the invoice owes, writing an OFFSET ledger row
 * per advance and adding the total to `invoices.settledPaise` (the one writer of a deposit offset, D-313, shared by
 * the manual `record`). Returns the amount offset. Locks the deposits in received-date order (then creation, then id), then reads the invoice this
 * transaction just wrote.
 */
export async function offsetAdvancesAgainstInvoice(
  tx: Prisma.TransactionClient,
  args: {
    clientId: string;
    invoiceId: string;
    invoiceDay: string;
    userId: string;
  },
): Promise<number> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "client_deposits"
    WHERE "clientId" = ${args.clientId} AND "kind" = 'ADVANCE' AND "status" = 'OPEN' AND "autoOffset" = true
      AND ("expiresOn" IS NULL OR "expiresOn" >= ${args.invoiceDay}::date)
    ORDER BY (
      SELECT MIN(e."occurredOn") FROM "client_deposit_entries" e
      WHERE e."depositId" = "client_deposits"."id" AND e."kind" = 'RECEIVED'
    ), "createdAt", "id" FOR UPDATE`;
  if (locked.length === 0) return 0;
  const invoice = await tx.invoice.findUniqueOrThrow({
    where: { id: args.invoiceId },
    select: { number: true, totalPaise: true, settledPaise: true },
  });
  const owed = invoice.totalPaise - invoice.settledPaise;
  if (owed <= 0) return 0;
  const sums = await tx.clientDepositEntry.groupBy({
    by: ['depositId'],
    where: { depositId: { in: locked.map((l) => l.id) } },
    _sum: { deltaPaise: true },
  });
  const held = new Map(sums.map((s) => [s.depositId, s._sum.deltaPaise ?? 0]));
  const plan = planAdvanceOffset(
    owed,
    locked.map((l) => ({ id: l.id, balancePaise: held.get(l.id) ?? 0 })),
  );
  const total = plan.reduce((sum, p) => sum + p.amountPaise, 0);
  if (total === 0) return 0;
  const day = new Date(`${args.invoiceDay}T00:00:00.000Z`);
  await tx.clientDepositEntry.createMany({
    data: plan.map((p) => ({
      depositId: p.depositId,
      kind: 'OFFSET' as const,
      deltaPaise: -p.amountPaise,
      occurredOn: day,
      invoiceId: args.invoiceId,
      note: `Offset automatically against ${invoice.number} (${formatRupees(p.amountPaise)})`,
      createdById: args.userId,
    })),
  });
  await tx.invoice.update({
    where: { id: args.invoiceId },
    data: { settledPaise: { increment: total } },
  });
  return total;
}
