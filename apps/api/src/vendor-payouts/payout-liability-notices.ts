import {
  VENDOR_LIABILITY_REASON_LABEL,
  seesNotificationMoney,
} from '@fa/shared';
import { inAgency, type AgencyCaller } from '../common/agency.js';
import { createNotifications } from '../common/create-notifications.js';
import { audienceIds } from '../common/notification-audience.js';
import type { Prisma } from '../generated/prisma/client.js';
import { formatRupees } from '../payments/rupees.js';

type Tx = Prisma.TransactionClient;

/** The step of a replacement liability staff are told of. */
export type LiabilityNoticeStep = 'PROPOSED' | 'APPROVED';

const KIND = {
  PROPOSED: 'VENDOR_CLAWBACK_PROPOSED',
  APPROVED: 'VENDOR_CLAWBACK_APPROVED',
} as const;

/**
 * Tells the vendor's staff that a replacement liability was proposed or approved with a claw-back (T-2320, D-22320,
 * recommended, Owner may revise): the vendor's active Manager (`vendors.ownerId`), and the agency's active Owner and
 * Accounts, never the person acting and never a vendor login. The message carries the amount; `createNotifications`
 * hides it from a recipient outside the money roles. Written in the caller's transaction, so the notice stands or falls
 * with the step. `documentKey` `liability-<step>:<id>` with `skipDuplicates` makes it once per person and step.
 * Nothing is deducted by a notice (FLOW-044: no deduction without the Manager's confirmation).
 */
export async function notifyLiabilityClawback(
  tx: Tx,
  caller: AgencyCaller & { id: string },
  liabilityId: string,
  step: LiabilityNoticeStep,
  amountPaise: number,
): Promise<void> {
  const liability = await tx.vendorPayoutLiability.findUniqueOrThrow({
    where: { id: liabilityId },
    select: {
      reason: true,
      payout: {
        select: {
          code: true,
          vendor: { select: { name: true, ownerId: true, agencyId: true } },
        },
      },
    },
  });
  const { vendor } = liability.payout;
  const manager = await tx.user.findFirst({
    where: { ...inAgency(vendor), id: vendor.ownerId, archivedAt: null },
    select: { id: true, role: true },
  });
  const money = await audienceIds(tx, caller, {
    role: { in: ['BOSS', 'ACCOUNTS'] },
  });
  // Amounts only for the money roles (T-2320): a Manager who is not one is told of the step without the rupees.
  const withAmount = new Set(money);
  const without = new Set<string>();
  if (manager && manager.id !== caller.id) {
    (seesNotificationMoney(manager.role) ? withAmount : without).add(
      manager.id,
    );
  }
  if (withAmount.size + without.size === 0) return;
  const reason = VENDOR_LIABILITY_REASON_LABEL[liability.reason].toLowerCase();
  const code = `VPY-${String(liability.payout.code).padStart(4, '0')}`;
  const sentence = (amount: string | null): string => {
    const claw = amount
      ? `A replacement claw-back of ${amount}`
      : 'A replacement claw-back';
    return step === 'PROPOSED'
      ? `${claw} (${reason}) was proposed on ${code} for ${vendor.name}. Nothing is deducted until it is approved.`
      : `${claw} (${reason}) on ${code} for ${vendor.name} was approved and is open to recover. Net it against the vendor's next payout or mark it recovered.`;
  };
  const rows = (ids: Set<string>, message: string) =>
    [...ids].map((userId) => ({
      userId,
      kind: KIND[step],
      documentKey: `liability-${step.toLowerCase()}:${liabilityId}`,
      message,
    }));
  await createNotifications(
    tx,
    [
      ...rows(withAmount, sentence(formatRupees(amountPaise))),
      ...rows(without, sentence(null)),
    ],
    { skipDuplicates: true },
  );
}
