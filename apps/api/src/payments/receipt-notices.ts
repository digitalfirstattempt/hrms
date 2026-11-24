import { seesCopiedNotificationMoney } from '@fa/shared';
import { inAgency, type AgencyCaller } from '../common/agency.js';
import { createNotifications } from '../common/create-notifications.js';
import { audienceIds } from '../common/notification-audience.js';
import type { Prisma } from '../generated/prisma/client.js';
import { receiptCode } from './receipt-allocation.js';
import { formatRupees } from './rupees.js';

type Tx = Prisma.TransactionClient;

/**
 * Tells the right people a client receipt was posted (T-2334, FLOW-050, D-22334, recommended, Owner may revise): the
 * agency's active Owner and Accounts, and the client's managing Manager (data scope: a Manager hears of their own clients
 * only; a TL, a Recruiter and a vendor never). Never the person who posted it. Every row carries `clientId`, so a delivery
 * rule can copy it to the client's Manager too, and a Manager reads the amount only for a client they manage. Written in
 * the caller's transaction, so the notice stands or falls with the receipt; `documentKey` `receipt-posted:<id>` with
 * `skipDuplicates` makes it once per person.
 */
export async function notifyReceiptPosted(
  tx: Tx,
  caller: AgencyCaller & { id: string },
  receiptId: string,
): Promise<void> {
  const receipt = await tx.receipt.findUniqueOrThrow({
    where: { id: receiptId },
    select: {
      code: true,
      amountPaise: true,
      clientId: true,
      client: { select: { name: true, managerId: true, agencyId: true } },
    },
  });
  const { client } = receipt;
  const money = await audienceIds(tx, caller, {
    role: { in: ['BOSS', 'ACCOUNTS'] },
  });
  const manager = client.managerId
    ? await tx.user.findFirst({
        where: {
          ...inAgency(client),
          id: client.managerId,
          archivedAt: null,
        },
        select: { id: true, role: true },
      })
    : null;
  const withAmount = new Set(money);
  const without = new Set<string>();
  if (manager && manager.id !== caller.id && !withAmount.has(manager.id)) {
    // A Manager reads the amount of a client they manage; any other role who manages one is told without it.
    (seesCopiedNotificationMoney(manager.role, true)
      ? withAmount
      : without
    ).add(manager.id);
  }
  if (withAmount.size + without.size === 0) return;
  const code = receiptCode(receipt.code);
  const sentence = (amount: string | null): string =>
    `${code}${amount ? ` for ${amount}` : ''} was posted for ${client.name}.`;
  const rows = (ids: Set<string>, message: string) =>
    [...ids].map((userId) => ({
      userId,
      kind: 'RECEIPT_POSTED' as const,
      clientId: receipt.clientId,
      documentKey: `receipt-posted:${receiptId}`,
      message,
    }));
  await createNotifications(
    tx,
    [
      ...rows(withAmount, sentence(formatRupees(receipt.amountPaise))),
      ...rows(without, sentence(null)),
    ],
    { skipDuplicates: true },
  );
}
