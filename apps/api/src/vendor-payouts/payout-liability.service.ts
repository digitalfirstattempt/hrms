import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  MAX_LIABILITY_NOTE,
  VENDOR_LIABILITY_REASON_LABEL,
  isOwner,
  liabilityAmountPaise,
  dropLiabilityRule,
  type ClientDropPayoutRule,
  type VendorLiabilityReason,
  type VendorLiabilityRule,
  type VendorPayoutStatus,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { vendorPayoutScope } from '../common/data-scope.js';
import {
  daysBetween,
  fromDbDate,
  indiaDay,
  sentenceDay,
  toDbDate,
} from '../common/date-only.js';
import {
  isInsideReplacementPeriod,
  lastDayInsideReplacementPeriod,
} from '../common/replacement-period.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { formatRupees } from '../payments/rupees.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  LiabilityNoteDto,
  NetClawbackDto,
  RecordLiabilityDto,
  RejectLiabilityDto,
} from './dto/record-liability.dto.js';
import type { VendorPayoutLiabilityResponse } from './dto/vendor-payout.response.js';
import {
  offsetAmountPaise,
  offsetRoomPaise,
  remainingClawbackPaise,
} from './payout-clawback-offset.js';
import {
  applyRuleAfterRejection,
  settleRestAfterDrop,
} from './payout-drop-rule.js';
import { LIABILITY_SELECT, liabilityResponse } from './payout-liability.js';
import {
  liabilitySplit,
  notifyLiabilityClawback,
} from './payout-liability-notices.js';
import {
  DROP_HOLD_REASON,
  DROP_RULE_NOTES,
  DROP_UNDONE_REASON,
  giveSeatRest,
  lockSeatOf,
  PAYOUT_CHANGED,
} from './payout-sync.js';
import { paidInFullData } from './payout-settled.js';
import { notifyVendorPayoutChange } from './vendor-joined-notices.js';
import { lockPayout } from './vendor-payouts.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NOT_FOUND = 'This vendor payout was not found.';
const LIABILITY_NOT_FOUND = 'This replacement liability was not found.';
const LIABILITY_CHANGED =
  'This liability changed while you were working. Reload and try again.';
const HELD_BACK_REASON = 'Replacement liability';

/**
 * Vendor replacement liability (T-851, F-118, D-351 to D-353). Accounts or the Owner records one against a payout
 * (the API works the amount out, never the client), the Owner or the vendor's Manager approves or rejects it, and an
 * approved one is settled on the existing payout ledger: the part still unpaid is held back by a negative
 * `vendor_payout_adjustments` row (the one adjustment writer's rules: payout row locked, `adjustmentPaise` kept in
 * step), the part already paid is an open claw-back that Accounts marks recovered. Every step is one transaction with
 * its `vendor_payout_events` row.
 */
@Injectable()
export class PayoutLiabilityService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Records a liability. The period is the payout's stored `replacementEndsOn`; the day must fall inside it. A dropout owes the share of the period not served, a replacement the
   * whole payout (D-351), never more than the payout still stands at. One live liability per payout.
   */
  async record(
    caller: Caller,
    payoutId: string,
    dto: RecordLiabilityDto,
    now: Date = new Date(),
  ): Promise<VendorPayoutLiabilityResponse> {
    const payout = await this.prisma.vendorPayout.findFirst({
      where: { AND: [{ id: payoutId }, vendorPayoutScope(caller)] },
      select: {
        status: true,
        amountPaise: true,
        adjustmentPaise: true,
        replacementEndsOn: true,
        joining: {
          select: {
            joiningDate: true,
            submission: {
              select: {
                requirement: {
                  select: { client: { select: { dropPayoutRule: true } } },
                },
              },
            },
          },
        },
      },
    });
    if (!payout) throw new NotFoundException(NOT_FOUND);
    if (payout.status === 'CANCELLED') {
      throw new ConflictException(
        'This payout is cancelled, so it carries no liability.',
      );
    }
    if (!payout.replacementEndsOn) {
      throw new BadRequestException(
        'This payout was raised with no replacement period, so the vendor owes nothing back.',
      );
    }
    const joiningDay = fromDbDate(payout.joining.joiningDate) as string;
    // The payout's own stored window (T-995, D-390), so this check and the eligibility gate cannot differ.
    const endsOn = fromDbDate(payout.replacementEndsOn) as string;
    const periodDays = daysBetween(joiningDay, endsOn);
    if (dto.droppedOn < joiningDay) {
      throw new BadRequestException(
        `The day they left can't be before the joining on ${sentenceDay(joiningDay)}.`,
      );
    }
    if (dto.droppedOn > indiaDay(now)) {
      throw new BadRequestException(
        "The day they left can't be in the future.",
      );
    }
    if (!isInsideReplacementPeriod(dto.droppedOn, joiningDay, endsOn)) {
      throw new BadRequestException(
        `They left after the replacement period, which ended on ${sentenceDay(lastDayInsideReplacementPeriod(endsOn))}, so the vendor owes nothing back.`,
      );
    }
    const daysServed = daysBetween(joiningDay, dto.droppedOn);
    const rule = manualLiabilityRule(
      dto.reason,
      payout.joining.submission.requirement.client.dropPayoutRule,
    );
    if (!rule) throw new BadRequestException(FULL_RULE_OWES_NOTHING);
    const live = await this.prisma.vendorPayoutLiability.findFirst({
      where: { payoutId, status: { not: 'REJECTED' } },
      select: { id: true },
    });
    if (live) throw new ConflictException(ALREADY_LIVE);
    let id: string;
    try {
      id = await this.prisma.$transaction((tx) =>
        recordLiability(tx, {
          payoutId,
          reason: dto.reason,
          rule,
          droppedOn: dto.droppedOn,
          daysServed,
          periodDays,
          note: dto.note ?? null,
          recordedBy: caller,
        }),
      );
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(ALREADY_LIVE);
      throw error;
    }
    return this.read(id);
  }

  /**
   * Approves a liability and applies it: the part of the amount still unpaid on the payout comes off what it owes
   * (a negative adjustment; the payout's approval is taken back as for any adjustment), the rest is the open
   * claw-back. When that leaves nothing owed, a payout with no payment is cancelled and one with payments is paid in
   * full, so the payout invariants (owed above paid while due) always hold. Nobody but the Owner decides what they
   * recorded themselves. When a replacement at Joined has the seat, it gets the rest of the seat's one full amount
   * (`giveSeatRest`, T-2545b, D-22551): its own payout was cancelled when it was linked, because this one stood. When it
   * dropped before the approval the seat pays the same as when it dropped after (`settleRestAfterDrop`); a liability the
   * drop rule proposed settles that drop itself, so it leaves no rest.
   */
  async approve(
    caller: Caller,
    id: string,
    dto: LiabilityNoteDto,
    now: Date = new Date(),
  ): Promise<VendorPayoutLiabilityResponse> {
    const found = await this.find(caller, id);
    await this.prisma.$transaction(async (tx) => {
      const seat = await lockSeatOf(tx, found.payoutId);
      const locked = await lockPayout(tx, found.payoutId);
      const liability = await tx.vendorPayoutLiability.findUnique({
        where: { id },
        select: {
          status: true,
          amountPaise: true,
          reason: true,
          recordedById: true,
          note: true,
        },
      });
      if (liability?.status !== 'PROPOSED') {
        throw new ConflictException(LIABILITY_CHANGED);
      }
      if (liability.recordedById === caller.id && !isOwner(caller.role)) {
        throw new ForbiddenException(
          'Someone else has to decide a liability you recorded.',
        );
      }
      if (locked.status === 'CANCELLED') {
        throw new ConflictException(PAYOUT_CHANGED);
      }
      const owed = locked.amountPaise + locked.adjustmentPaise;
      // What was recorded may be more than the payout stands at now (an adjustment since): settle only what is owed, never
      // a claw-back of money that was not paid (D-352). The row keeps the amount it was settled at.
      const effectivePaise = Math.min(liability.amountPaise, owed);
      if (effectivePaise <= 0) throw new ConflictException(LIABILITY_CHANGED);
      // The unpaid part is held back, only the paid part is a claw-back: the one split, shared with the proposed notice.
      const { reducedPaise, clawbackPaise } = liabilitySplit(
        liability.amountPaise,
        locked,
      );
      let adjustmentId: string | null = null;
      let status: VendorPayoutStatus = locked.status;
      if (reducedPaise > 0) {
        const adjustment = await tx.vendorPayoutAdjustment.create({
          data: {
            payoutId: found.payoutId,
            amountPaise: -reducedPaise,
            reason: `${HELD_BACK_REASON}: ${VENDOR_LIABILITY_REASON_LABEL[liability.reason].toLowerCase()}.`,
            byId: caller.id,
          },
          select: { id: true },
        });
        adjustmentId = adjustment.id;
        const owes = owed - reducedPaise;
        let data: Prisma.VendorPayoutUncheckedUpdateInput = {
          adjustmentPaise: locked.adjustmentPaise - reducedPaise,
          approvedAt: null,
          approvedById: null,
        };
        if (locked.approvedAt) {
          await tx.vendorPayoutEvent.create({
            data: {
              payoutId: found.payoutId,
              kind: 'APPROVAL_REVOKED',
              fromStatus: locked.status,
              toStatus: locked.status,
              note: 'The amount owed changed by a replacement liability.',
              byId: caller.id,
            },
            select: { id: true },
          });
        }
        if (owes === locked.paidPaise && locked.status === 'DUE') {
          if (locked.paidPaise === 0) {
            status = 'CANCELLED';
            data = {
              ...data,
              status,
              cancelledReason: `${HELD_BACK_REASON}: nothing is left to pay.`,
            };
          } else {
            status = 'PAID';
            data = { ...data, ...(await paidInFullData(tx, found.payoutId)) };
          }
        }
        await tx.vendorPayout.update({
          where: { id: found.payoutId },
          data,
          select: { id: true },
        });
        if (status !== locked.status) {
          await tx.vendorPayoutEvent.create({
            data: {
              payoutId: found.payoutId,
              kind: status === 'PAID' ? 'PAID' : 'CANCELLED',
              fromStatus: locked.status,
              toStatus: status,
              note: `${HELD_BACK_REASON} settled what was owed.`,
              byId: caller.id,
            },
            select: { id: true },
          });
        }
      }
      const decided = await tx.vendorPayoutLiability.updateMany({
        where: { id, status: 'PROPOSED' },
        data: {
          status: 'APPROVED',
          decidedById: caller.id,
          decidedAt: now,
          decisionNote: dto.note ?? null,
          amountPaise: effectivePaise,
          adjustmentId,
          reducedPaise,
          clawbackPaise,
        },
      });
      if (decided.count === 0) throw new ConflictException(LIABILITY_CHANGED);
      // The drop payout rule settled the dropped seat (T-2367, D-22367): what is left is paid, so the drop hold goes.
      if (
        DROP_RULE_NOTES.some((note) => note === liability.note) &&
        status === 'DUE' &&
        locked.heldAt
      ) {
        await releaseDropRuleHold(tx, found.payoutId, caller.id);
      }
      if (clawbackPaise > 0) {
        await notifyLiabilityClawback(
          tx,
          caller,
          id,
          'APPROVED',
          clawbackPaise,
        );
      }
      await tx.vendorPayoutEvent.create({
        data: {
          payoutId: found.payoutId,
          kind: 'LIABILITY_APPROVED',
          fromStatus: locked.status,
          toStatus: status,
          note: `${formatRupees(effectivePaise)}${effectivePaise < liability.amountPaise ? ` of ${formatRupees(liability.amountPaise)} recorded` : ''}: ${formatRupees(reducedPaise)} held back, ${formatRupees(clawbackPaise)} to recover${dto.note ? `. ${dto.note}` : ''}`,
          byId: caller.id,
        },
        select: { id: true },
      });
      const byHand = !DROP_RULE_NOTES.some((note) => note === liability.note);
      if (seat.latest?.stage === 'JOINED') {
        await giveSeatRest(tx, seat.latest.joiningId, caller.id);
      } else if (byHand && seat.latest?.stage === 'DROPPED') {
        await settleRestAfterDrop(
          tx,
          {
            payoutId: found.payoutId,
            droppedJoiningId: seat.latest.joiningId,
          },
          { id: caller.id, agencyId: caller.agencyId, now },
        );
      }
    });
    return this.read(id);
  }

  /**
   * Rejects a waiting liability; the reason is kept. The payout is not touched, except when the replacement in the seat
   * dropped while a liability recorded by hand waited here: the client's drop rule stepped aside for it, so it is applied
   * now (`applyRuleAfterRejection`, T-2545b, D-22551).
   */
  async reject(
    caller: Caller,
    id: string,
    dto: RejectLiabilityDto,
    now: Date = new Date(),
  ): Promise<VendorPayoutLiabilityResponse> {
    const found = await this.find(caller, id);
    await this.prisma.$transaction(async (tx) => {
      const seat = await lockSeatOf(tx, found.payoutId);
      const locked = await lockPayout(tx, found.payoutId);
      const rejected = await tx.vendorPayoutLiability.findUnique({
        where: { id },
        select: { note: true },
      });
      const decided = await tx.vendorPayoutLiability.updateMany({
        where: { id, status: 'PROPOSED' },
        data: {
          status: 'REJECTED',
          decidedById: caller.id,
          decidedAt: now,
          decisionNote: dto.note,
        },
      });
      if (decided.count === 0) throw new ConflictException(LIABILITY_CHANGED);
      await tx.vendorPayoutEvent.create({
        data: {
          payoutId: found.payoutId,
          kind: 'LIABILITY_REJECTED',
          fromStatus: locked.status,
          toStatus: locked.status,
          note: dto.note,
          byId: caller.id,
        },
        select: { id: true },
      });
      const byHand = !DROP_RULE_NOTES.some((note) => note === rejected?.note);
      if (byHand && seat.latest?.stage === 'DROPPED') {
        await applyRuleAfterRejection(
          tx,
          {
            joiningId: seat.joiningId,
            droppedJoiningId: seat.latest.joiningId,
          },
          { id: caller.id, agencyId: caller.agencyId, now },
        );
      }
    });
    return this.read(id);
  }

  /**
   * Marks what is still open of the claw-back as received by hand. Parts already netted into later payouts stay as they
   * are (T-2303): the liability row is locked, so this and a net cannot both take the same balance.
   */
  async recover(
    caller: Caller,
    id: string,
    dto: LiabilityNoteDto,
    now: Date = new Date(),
  ): Promise<VendorPayoutLiabilityResponse> {
    const found = await this.find(caller, id);
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockPayout(tx, found.payoutId);
      await lockLiability(tx, id);
      const open = await tx.vendorPayoutLiability.findUnique({
        where: { id },
        select: {
          clawbackPaise: true,
          offsets: { select: { offsetPaise: true } },
        },
      });
      const clearedPaise = open
        ? remainingClawbackPaise(open.clawbackPaise, open.offsets)
        : 0;
      const recovered = await tx.vendorPayoutLiability.updateMany({
        where: {
          id,
          status: 'APPROVED',
          recoveredAt: null,
          clawbackPaise: { gt: 0 },
        },
        data: {
          recoveredAt: now,
          recoveredById: caller.id,
          recoveryNote: dto.note ?? null,
        },
      });
      if (recovered.count === 0) {
        throw new ConflictException(
          'There is no open claw-back on this liability.',
        );
      }
      await tx.vendorPayoutEvent.create({
        data: {
          payoutId: found.payoutId,
          kind: 'CLAWBACK_RECOVERED',
          fromStatus: locked.status,
          toStatus: locked.status,
          note: `Recovered ${formatRupees(clearedPaise)} by hand${dto.note ? `. ${dto.note}` : ''}`,
          byId: caller.id,
        },
        select: { id: true },
      });
    });
    return this.read(id);
  }

  /**
   * Takes what fits of an open claw-back off a due payout of the same vendor and carries the rest forward (T-2303,
   * D-22303, superseding the whole-or-nothing rule of D-932). The part is `min(balance, room)`: the target never owes
   * less than one paisa above what is paid, so it stays due. It comes off as a negative adjustment (the one adjustment
   * mechanism: target row locked, `adjustmentPaise` in step, approval taken back) with an offset row that keeps the
   * balance after it. The liability row is locked after the target, so two nets on different payouts cannot both spend
   * the same balance; the claw-back is marked recovered only when the balance reaches 0.
   */
  async net(
    caller: Caller,
    id: string,
    dto: NetClawbackDto,
    now: Date = new Date(),
  ): Promise<VendorPayoutLiabilityResponse> {
    const found = await this.find(caller, id);
    const source = await this.prisma.vendorPayout.findUniqueOrThrow({
      where: { id: found.payoutId },
      select: { vendorId: true, code: true, status: true },
    });
    const target = await this.prisma.vendorPayout.findFirst({
      where: { AND: [{ id: dto.payoutId }, vendorPayoutScope(caller)] },
      select: { id: true, vendorId: true, code: true },
    });
    if (!target) throw new NotFoundException(NOT_FOUND);
    if (target.vendorId !== source.vendorId || target.id === found.payoutId) {
      throw new BadRequestException(
        'A claw-back is netted against another payout of the same vendor.',
      );
    }
    const sourceCode = vpyCode(source.code);
    const targetCode = vpyCode(target.code);
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockPayout(tx, target.id);
      if (locked.status !== 'DUE') {
        throw new ConflictException(
          'Only a payout that is still due can take the claw-back.',
        );
      }
      await lockLiability(tx, id);
      const liability = await tx.vendorPayoutLiability.findUnique({
        where: { id },
        select: {
          status: true,
          clawbackPaise: true,
          recoveredAt: true,
          offsets: { select: { offsetPaise: true } },
        },
      });
      if (
        liability?.status !== 'APPROVED' ||
        liability.recoveredAt ||
        (liability.clawbackPaise ?? 0) <= 0
      ) {
        throw new ConflictException(
          'There is no open claw-back on this liability.',
        );
      }
      const remaining = remainingClawbackPaise(
        liability.clawbackPaise,
        liability.offsets,
      );
      const room = offsetRoomPaise(locked);
      const offset = offsetAmountPaise(remaining, room);
      if (remaining <= 0) {
        throw new ConflictException(
          'There is no open claw-back on this liability.',
        );
      }
      if (offset <= 0) {
        throw new ConflictException(
          `This payout owes nothing more than it has been paid (${formatRupees(Math.max(locked.amountPaise + locked.adjustmentPaise - locked.paidPaise, 0))} still owed), so it cannot take any of the ${formatRupees(remaining)} claw-back. Pick another payout or mark it recovered by hand.`,
        );
      }
      const balance = remaining - offset;
      const adjustment = await tx.vendorPayoutAdjustment.create({
        data: {
          payoutId: target.id,
          amountPaise: -offset,
          reason: `Claw-back netted from ${sourceCode}.`,
          byId: caller.id,
        },
        select: { id: true },
      });
      await tx.vendorPayoutLiabilityOffset.create({
        data: {
          liabilityId: id,
          payoutId: target.id,
          adjustmentId: adjustment.id,
          offsetPaise: offset,
          balanceAfterPaise: balance,
          byId: caller.id,
        },
        select: { id: true },
      });
      const noteText = `Netted ${formatRupees(offset)} against ${targetCode}${dto.note ? `. ${dto.note}` : ''}`;
      if (balance === 0) {
        const claimed = await tx.vendorPayoutLiability.updateMany({
          where: { id, status: 'APPROVED', recoveredAt: null },
          data: {
            recoveredAt: now,
            recoveredById: caller.id,
            recoveryNote: noteText.slice(0, MAX_LIABILITY_NOTE),
          },
        });
        if (claimed.count === 0) throw new ConflictException(LIABILITY_CHANGED);
      }
      await tx.vendorPayout.update({
        where: { id: target.id },
        data: {
          adjustmentPaise: locked.adjustmentPaise - offset,
          approvedAt: null,
          approvedById: null,
        },
        select: { id: true },
      });
      if (locked.approvedAt) {
        await tx.vendorPayoutEvent.create({
          data: {
            payoutId: target.id,
            kind: 'APPROVAL_REVOKED',
            fromStatus: 'DUE',
            toStatus: 'DUE',
            note: 'The amount owed changed by a netted claw-back.',
            byId: caller.id,
          },
          select: { id: true },
        });
      }
      await tx.vendorPayoutEvent.create({
        data: {
          payoutId: target.id,
          kind: 'ADJUSTED',
          fromStatus: 'DUE',
          toStatus: 'DUE',
          note: `-${formatRupees(offset)}: claw-back netted from ${sourceCode}`,
          byId: caller.id,
        },
        select: { id: true },
      });
      await tx.vendorPayoutEvent.create({
        data: {
          payoutId: found.payoutId,
          kind: 'CLAWBACK_OFFSET',
          fromStatus: source.status,
          toStatus: source.status,
          note: `${formatRupees(offset)} netted against ${targetCode}, ${formatRupees(balance)} still to recover${dto.note ? `. ${dto.note}` : ''}`,
          byId: caller.id,
        },
        select: { id: true },
      });
    });
    return this.read(id);
  }

  /** The liability in the caller's payout scope (404 outside it). */
  private async find(
    caller: Caller,
    id: string,
  ): Promise<{ payoutId: string }> {
    const row = await this.prisma.vendorPayoutLiability.findFirst({
      where: { AND: [{ id }, { payout: vendorPayoutScope(caller) }] },
      select: { payoutId: true },
    });
    if (!row) throw new NotFoundException(LIABILITY_NOT_FOUND);
    return row;
  }

  private async read(id: string): Promise<VendorPayoutLiabilityResponse> {
    const row = await this.prisma.vendorPayoutLiability.findUniqueOrThrow({
      where: { id },
      select: LIABILITY_SELECT,
    });
    return liabilityResponse(row);
  }
}

/** One liability to write: the facts are worked out by the caller (`record`, or the drop rule of T-2367). */
export type LiabilityRecord = {
  payoutId: string;
  reason: VendorLiabilityReason;
  rule: VendorLiabilityRule;
  /** `YYYY-MM-DD`, inside the payout's replacement period. */
  droppedOn: string;
  daysServed: number;
  periodDays: number;
  note: string | null;
  recordedBy: { id: string; agencyId: string };
};

/**
 * Writes a `PROPOSED` liability in the caller's transaction (T-851; shared with the drop payout rule, T-2367, D-22367):
 * locks the payout, works the amount out on the locked row (`liabilityAmountPaise`, never more than the payout stands
 * at), writes the row, its `LIABILITY_RECORDED` event and the claw-back notice. A cancelled payout is a 409, nothing
 * left to take back a 400; a second live liability is the partial unique index's violation, which the caller maps.
 * Returns the new liability's id.
 */
export async function recordLiability(
  tx: Prisma.TransactionClient,
  input: LiabilityRecord,
): Promise<string> {
  const { payoutId, rule, daysServed, periodDays } = input;
  const locked = await lockPayout(tx, payoutId);
  if (locked.status === 'CANCELLED') {
    throw new ConflictException(PAYOUT_CHANGED);
  }
  // The amount is worked out on the locked row, never on an earlier read: an adjustment may have landed since.
  const stands = locked.amountPaise + locked.adjustmentPaise;
  // The base is what the seat is worth: what the payout stands at, slab-tier top-ups and a manager's own adjustments
  // in, but not a liability's own writes on it (a held-back settle, a claw-back of another payout netted here).
  const byLiability = await tx.vendorPayoutAdjustment.aggregate({
    where: {
      payoutId,
      OR: [
        { liability: { isNot: null } },
        { nettedLiability: { isNot: null } },
        { offset: { isNot: null } },
        // What a return to Joined gave back of an earlier liability (T-2545b).
        { reason: DROP_UNDONE_REASON },
      ],
    },
    _sum: { amountPaise: true },
  });
  const worth = stands - (byLiability._sum.amountPaise ?? 0);
  const rulePaise = liabilityAmountPaise(rule, worth, daysServed, periodDays);
  if (stands > 0 && rulePaise <= 0) throw new NothingOwedBack();
  const amountPaise = Math.min(rulePaise, stands);
  if (amountPaise <= 0) {
    throw new BadRequestException(NOTHING_LEFT);
  }
  const row = await tx.vendorPayoutLiability.create({
    data: {
      payoutId,
      reason: input.reason,
      rule,
      droppedOn: toDbDate(input.droppedOn),
      daysServed,
      periodDays,
      amountPaise,
      note: input.note,
      recordedById: input.recordedBy.id,
    },
    select: { id: true },
  });
  await tx.vendorPayoutEvent.create({
    data: {
      payoutId,
      kind: 'LIABILITY_RECORDED',
      fromStatus: locked.status,
      toStatus: locked.status,
      note: `${formatRupees(amountPaise)}, ${VENDOR_LIABILITY_REASON_LABEL[input.reason].toLowerCase()} on day ${daysServed} of ${periodDays}`,
      byId: input.recordedBy.id,
    },
    select: { id: true },
  });
  await notifyLiabilityClawback(
    tx,
    input.recordedBy,
    row.id,
    'PROPOSED',
    amountPaise,
  );
  return row.id;
}

/** The 400 for a dropout on a client whose drop payout rule pays in full (T-2367, D-22367). */
export const FULL_RULE_OWES_NOTHING =
  "This client's drop payout rule is Full, so the vendor owes nothing back for a dropout.";

/**
 * The rule of a liability recorded by hand (T-851; T-2367, D-22367): a replacement is the whole payout (D-351); a dropout
 * follows the client's drop payout rule (`dropLiabilityRule`: Zero the whole payout, Pro rata the days not served, Full
 * none, so null). Every client before T-2367 is Pro rata, the old dropout rule.
 */
export function manualLiabilityRule(
  reason: VendorLiabilityReason,
  clientRule: ClientDropPayoutRule,
): VendorLiabilityRule | null {
  return reason === 'REPLACED' ? 'FULL' : dropLiabilityRule(clientRule);
}

/** The 400 when a liability would take nothing: the payout already stands at 0. */
export const NOTHING_LEFT =
  'Nothing is left on this payout to hold back or take back.';

/**
 * The 400 when the rule itself takes nothing off a payout that still stands (T-2546): they stayed the whole period, day by
 * day. The drop rule reads it as settled in full (`presetDropLiability`), never as a refusal.
 */
export class NothingOwedBack extends BadRequestException {
  constructor() {
    super(
      'They stayed for the whole replacement period, so the vendor owes nothing back.',
    );
  }
}

/** Why the drop hold is lifted when a drop-rule liability is approved (T-2367, D-22367). */
export const DROP_RULE_RELEASE_NOTE =
  "The client's drop payout rule was approved, so the rest of the payout is no longer held for a replacement.";

/** Lifts the drop's hold (T-1720) on a payout, only a hold with the drop's reason; one RELEASED event and the vendor's notice. */
async function releaseDropRuleHold(
  tx: Prisma.TransactionClient,
  payoutId: string,
  byId: string,
): Promise<void> {
  const { count } = await tx.vendorPayout.updateMany({
    where: { id: payoutId, status: 'DUE', holdReason: DROP_HOLD_REASON },
    data: { heldAt: null, heldById: null, holdReason: null },
  });
  if (count === 0) return;
  const event = await tx.vendorPayoutEvent.create({
    data: {
      payoutId,
      kind: 'RELEASED',
      fromStatus: 'DUE',
      toStatus: 'DUE',
      note: DROP_RULE_RELEASE_NOTE,
      byId,
    },
    select: { id: true },
  });
  // The vendor heard of the hold; it hears of the lift in the same transaction (the payout audit).
  await notifyVendorPayoutChange(tx, payoutId, {
    kind: 'RELEASED',
    eventId: event.id,
  });
}

/** Locks the liability row for the rest of the transaction, so a balance is spent by one writer at a time (T-2303). */
async function lockLiability(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "vendor_payout_liabilities" WHERE "id" = ${id} FOR UPDATE`;
}

function vpyCode(code: number): string {
  return `VPY-${String(code).padStart(4, '0')}`;
}

const ALREADY_LIVE =
  'This payout already has a replacement liability waiting or approved.';
