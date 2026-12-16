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

/** What a payout stands at and has been paid, for `liabilitySplit`. */
export type LiabilitySplitPayout = {
  amountPaise: number;
  adjustmentPaise: number;
  paidPaise: number;
};

/**
 * How a liability of `amountPaise` settles on its payout (D-352): only what the payout is owed counts, the unpaid part is
 * held back (`reducedPaise`, a negative adjustment) and only the rest is a claw-back of money already paid
 * (`clawbackPaise`). The split `PayoutLiabilityService.approve` writes; the proposed notice words itself by it.
 */
export function liabilitySplit(
  amountPaise: number,
  payout: LiabilitySplitPayout,
): { reducedPaise: number; clawbackPaise: number } {
  const owed = payout.amountPaise + payout.adjustmentPaise;
  const effective = Math.max(Math.min(amountPaise, owed), 0);
  const unpaid = Math.max(owed - payout.paidPaise, 0);
  const reducedPaise = Math.min(effective, unpaid);
  return { reducedPaise, clawbackPaise: effective - reducedPaise };
}

/**
 * Tells the vendor's staff that a replacement liability was proposed, or approved with a claw-back (T-2320, D-22320,
 * recommended, Owner may revise). A proposed one says whether approving it would hold the amount back from the unpaid
 * payout, claw back paid money, or both (`liabilitySplit`). Told: the vendor's active Manager (`vendors.ownerId`), and the agency's active Owner and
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
          amountPaise: true,
          adjustmentPaise: true,
          paidPaise: true,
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
  // A proposed liability is worded by how approving it would settle (T-2320): held back from what is unpaid, a claw-back
  // of what was paid, or both. An approved one is told only for its claw-back (the caller passes `clawbackPaise`).
  const split =
    step === 'PROPOSED'
      ? liabilitySplit(amountPaise, liability.payout)
      : { reducedPaise: 0, clawbackPaise: amountPaise };
  const on = `(${reason}) on ${code} for ${vendor.name}`;
  const sentence = (money: boolean): string => {
    const rupees = (paise: number) =>
      money ? ` of ${formatRupees(paise)}` : '';
    if (step === 'APPROVED') {
      return `A replacement claw-back${rupees(amountPaise)} ${on} was approved and is open to recover. Net it against the vendor's next payout or mark it recovered.`;
    }
    const wait = 'Nothing is deducted until it is approved.';
    if (split.clawbackPaise === 0) {
      return `A replacement liability${rupees(amountPaise)} ${on} was proposed. It would be held back from the unpaid payout, with no claw-back. ${wait}`;
    }
    if (split.reducedPaise === 0) {
      return `A replacement claw-back${rupees(amountPaise)} ${on} was proposed: the payout is already paid. ${wait}`;
    }
    const parts = money
      ? `${formatRupees(split.reducedPaise)} would be held back from what is unpaid and ${formatRupees(split.clawbackPaise)} clawed back from what was paid`
      : 'part would be held back from what is unpaid and the rest clawed back from what was paid';
    return `A replacement liability${rupees(amountPaise)} ${on} was proposed: ${parts}. ${wait}`;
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
    [...rows(withAmount, sentence(true)), ...rows(without, sentence(false))],
    { skipDuplicates: true },
  );
}
