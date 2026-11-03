import { Injectable } from '@nestjs/common';
import {
  VENDOR_DOCUMENT_KIND_LABEL,
  isManager,
  isOwner,
  vendorDocumentState,
  type Role,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { createNotifications } from '../common/create-notifications.js';
import { vendorScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { documentNoticeKey } from '../vendors/vendor-document-schedule.js';

type Caller = Pick<SessionUser, 'id'> & { role: Role };

/** Most notices one check writes; the longest-overdue come first and the rest follow at the next check. */
const MAX_PER_CHECK = 50;
/** A person's bell is polled often; their documents are looked at most once in this time. */
const CHECK_EVERY_MS = 60 * 1000;
const SCAN_PAGE = 100;
/** Pages of already-told documents skipped over before a check gives up for now. */
const MAX_SCAN_PAGES = 5;

/** The sentence shown: which document of which vendor, and whether it is due or has lapsed. */
export function vendorDocumentMessage(
  label: string,
  vendorName: string,
  code: number,
  state: 'DUE' | 'EXPIRED' | 'CURRENT',
): string {
  const vendor = `${vendorName} (VEN-${String(code).padStart(4, '0')})`;
  return state === 'EXPIRED'
    ? `${label} of ${vendor} has expired.`
    : `${label} of ${vendor} is due for re-verification.`;
}

/**
 * Raises vendor document review notices (T-885, F-152, D-251). Time has no write to hang a notification on and the
 * API has no scheduler, so the recipient's own bell check calls `raiseFor` first (the pattern of the SLA breach and
 * overdue invoice notices). The Owner hears of every vendor's documents and a Manager of the vendors they manage
 * (`vendorScope`); nobody else, and never the vendor. The unique index `(userId, documentKey)` with the key
 * `<document id>:<review day>` makes it once per document and due period: a re-verification moves the review day,
 * so the next period is told again.
 */
@Injectable()
export class VendorDocumentNoticesService {
  constructor(private readonly prisma: PrismaService) {}

  /** When each person was last checked, so a polling bell costs one lookup, not a scan. Lost on restart, which only means one extra scan. */
  private readonly checkedAt = new Map<string, number>();

  async raiseFor(caller: Caller, now: Date = new Date()): Promise<void> {
    if (!isOwner(caller.role) && !isManager(caller.role)) return;
    const last = this.checkedAt.get(caller.id);
    if (last !== undefined && now.getTime() - last < CHECK_EVERY_MS) return;
    this.checkedAt.set(caller.id, now.getTime());
    const today = indiaDay(now);
    const where = {
      dueOn: { lte: toDbDate(today) },
      vendor: { AND: [{ archivedAt: null }, vendorScope(caller)] },
    };
    const fresh = [];
    for (let page = 0; page < MAX_SCAN_PAGES; page += 1) {
      const batch = await this.prisma.vendorDocument.findMany({
        where,
        select: {
          id: true,
          kind: true,
          dueOn: true,
          expiresOn: true,
          vendor: { select: { name: true, code: true } },
        },
        orderBy: [{ dueOn: 'asc' }, { id: 'asc' }],
        skip: page * SCAN_PAGE,
        take: SCAN_PAGE,
      });
      if (batch.length === 0) break;
      const keyOf = (row: (typeof batch)[number]) =>
        documentNoticeKey(row.id, fromDbDate(row.dueOn));
      const told = await this.prisma.notification.findMany({
        where: {
          userId: caller.id,
          documentKey: { in: batch.map(keyOf) },
        },
        select: { documentKey: true },
      });
      const toldKeys = new Set(told.map((n) => n.documentKey));
      for (const row of batch) {
        if (!toldKeys.has(keyOf(row))) fresh.push(row);
      }
      if (fresh.length >= MAX_PER_CHECK || batch.length < SCAN_PAGE) break;
    }
    await createNotifications(
      this.prisma,
      fresh.slice(0, MAX_PER_CHECK).map((row) => ({
        userId: caller.id,
        kind: 'VENDOR_DOCUMENT_DUE' as const,
        documentKey: documentNoticeKey(row.id, fromDbDate(row.dueOn)),
        message: vendorDocumentMessage(
          VENDOR_DOCUMENT_KIND_LABEL[row.kind],
          row.vendor.name,
          row.vendor.code,
          vendorDocumentState(
            fromDbDate(row.dueOn),
            fromDbDate(row.expiresOn),
            today,
          ),
        ),
      })),
      { skipDuplicates: true },
    );
  }
}
