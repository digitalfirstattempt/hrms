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
  type VendorLiabilityRule,
  type VendorPayoutStatus,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { vendorPayoutScope } from '../common/data-scope.js';
import {
  addDays,
  daysBetween,
  fromDbDate,
  indiaDay,
  sentenceDay,
  toDbDate,
} from '../common/date-only.js';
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
import { LIABILITY_SELECT, liabilityResponse } from './payout-liability.js';
import { notifyLiabilityClawback } from './payout-liability-notices.js';
import { PAYOUT_CHANGED } from './payout-sync.js';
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
        joining: { select: { joiningDate: true } },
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
    if (dto.droppedOn >= endsOn) {
      throw new BadRequestException(
        `They left after the replacement period, which ended on ${sentenceDay(addDays(endsOn, -1))}, so the vendor owes nothing back.`,
      );
    }
    const daysServed = daysBetween(joiningDay, dto.droppedOn);
    const rule: VendorLiabilityRule =
      dto.reason === 'REPLACED' ? 'FULL' : 'PRO_RATA';
    const live = await this.prisma.vendorPayoutLiability.findFirst({
      where: { payoutId, status: { not: 'REJECTED' } },
      select: { id: true },
    });
    if (live) throw new ConflictException(ALREADY_LIVE);
    let id: string;
    try {
      id = await this.prisma.$transaction(async (tx) => {
        const locked = await lockPayout(tx, payoutId);
        if (locked.status === 'CANCELLED') {
          throw new ConflictException(PAYOUT_CHANGED);
        }
        // The amount is worked out on the locked row, never on the earlier read: an adjustment may have landed since.
        const stands = locked.amountPaise + locked.adjustmentPaise;
        const amountPaise = Math.min(
          liabilityAmountPaise(
            rule,
            locked.amountPaise,
            daysServed,
            periodDays,
          ),
          stands,
        );
        if (amountPaise <= 0) {
          throw new BadRequestException(
            'Nothing is left on this payout to hold back or take back.',
          );
        }
        const row = await tx.vendorPayoutLiability.create({
          data: {
            payoutId,
            reason: dto.reason,
            rule,
            droppedOn: toDbDate(dto.droppedOn),
            daysServed,
            periodDays,
            amountPaise,
            note: dto.note ?? null,
            recordedById: caller.id,
          },
          select: { id: true },
        });
        await tx.vendorPayoutEvent.create({
          data: {
            payoutId,
            kind: 'LIABILITY_RECORDED',
            fromStatus: locked.status,
            toStatus: locked.status,
            note: `${formatRupees(amountPaise)}, ${VENDOR_LIABILITY_REASON_LABEL[dto.reason].toLowerCase()} on day ${daysServed} of ${periodDays}`,
            byId: caller.id,
          },
          select: { id: true },
        });
        await notifyLiabilityClawback(
          tx,
          caller,
          row.id,
          'PROPOSED',
          amountPaise,
        );
        return row.id;
      });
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
   * recorded themselves.
   */
  async approve(
    caller: Caller,
    id: string,
    dto: LiabilityNoteDto,
    now: Date = new Date(),
  ): Promise<VendorPayoutLiabilityResponse> {
    const found = await this.find(caller, id);
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockPayout(tx, found.payoutId);
      const liability = await tx.vendorPayoutLiability.findUnique({
        where: { id },
        select: {
          status: true,
          amountPaise: true,
          reason: true,
          recordedById: true,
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
      const unpaid = Math.max(owed - locked.paidPaise, 0);
      const reducedPaise = Math.min(effectivePaise, unpaid);
      const clawbackPaise = effectivePaise - reducedPaise;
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
            const latest = await tx.vendorPayoutPayment.findFirst({
              where: { payoutId: found.payoutId, reversedAt: null },
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              select: {
                paidOn: true,
                method: true,
                reference: true,
                vendorInvoiceNo: true,
                paidById: true,
              },
            });
            const tds = await tx.vendorPayoutPayment.aggregate({
              where: { payoutId: found.payoutId, reversedAt: null },
              _sum: { tdsPaise: true },
            });
            if (!latest) throw new ConflictException(LIABILITY_CHANGED);
            data = {
              ...data,
              status,
              paidOn: latest.paidOn,
              method: latest.method,
              reference: latest.reference,
              vendorInvoiceNo: latest.vendorInvoiceNo,
              paidById: latest.paidById,
              tdsPaise: tds._sum.tdsPaise ?? 0,
            };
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
    });
    return this.read(id);
  }

  /** Rejects a waiting liability; the reason is kept. The payout is not touched. */
  async reject(
    caller: Caller,
    id: string,
    dto: RejectLiabilityDto,
    now: Date = new Date(),
  ): Promise<VendorPayoutLiabilityResponse> {
    const found = await this.find(caller, id);
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockPayout(tx, found.payoutId);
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
