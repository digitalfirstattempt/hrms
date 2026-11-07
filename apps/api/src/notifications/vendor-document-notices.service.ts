import { Injectable } from '@nestjs/common';
import {
  VENDOR_DOCUMENT_KIND_LABEL,
  isManager,
  isOwner,
  vendorDocumentState,
  type Role,
  type VendorDocumentKind,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { createNotifications } from '../common/create-notifications.js';
import { vendorScopeSql } from '../common/data-scope.js';
import { fromDbDate, indiaDay } from '../common/date-only.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { documentNoticeKey } from '../vendors/vendor-document-schedule.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'> & { role: Role };

/** Most notices one check writes; the longest-overdue come first and the rest follow at the next check. */
const MAX_PER_CHECK = 50;
/** A person's bell is polled often; their documents are looked at most once in this time. */
const CHECK_EVERY_MS = 60 * 1000;

type DueDocument = {
  id: string;
  kind: VendorDocumentKind;
  dueOn: Date;
  expiresOn: Date | null;
  name: string;
  code: number;
};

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
    // The told ones are left out in the query itself (NOT EXISTS on the key), so a person with any number of told
    // documents still reaches the newest untold one. `vendorScopeSql` is the SQL twin of `vendorScope`.
    const fresh = await this.prisma.$queryRaw<DueDocument[]>`
      SELECT d."id", d."kind", d."dueOn", d."expiresOn", v."name", v."code"
      FROM "vendor_documents" d
      JOIN "vendors" v ON v."id" = d."vendorId"
      WHERE d."dueOn" <= ${today}::date
        AND v."archivedAt" IS NULL
        AND (${vendorScopeSql(caller)})
        AND NOT EXISTS (
          SELECT 1 FROM "notifications" n
          WHERE n."userId" = ${caller.id}
            AND n."documentKey" = d."id" || ':' || to_char(d."dueOn", 'YYYY-MM-DD'))
      ORDER BY d."dueOn" ASC, d."id" ASC
      LIMIT ${MAX_PER_CHECK}`;
    await createNotifications(
      this.prisma,
      fresh.map((row) => ({
        userId: caller.id,
        kind: 'VENDOR_DOCUMENT_DUE' as const,
        documentKey: documentNoticeKey(row.id, fromDbDate(row.dueOn)),
        message: vendorDocumentMessage(
          VENDOR_DOCUMENT_KIND_LABEL[row.kind],
          row.name,
          row.code,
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
