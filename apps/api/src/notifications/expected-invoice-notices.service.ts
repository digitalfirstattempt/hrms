import { Injectable } from '@nestjs/common';
import type { Role } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { createNotifications } from '../common/create-notifications.js';
import { billableJoiningScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import { BILLABLE_JOINING } from '../invoices/billable-page.js';
import {
  creditDaysFor,
  expectedInvoice,
  JOINING_FEE_SELECT,
  joiningFeeInput,
  REQUIREMENT_FEE_SELECT,
} from '../invoices/expected-invoice.js';
import { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import { maturesOn } from '../invoices/maturity.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { formatRupees } from '../payments/rupees.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'> & { role: Role };

/** Who bills or follows receivables: Owner, Manager (own clients, by scope) and Accounts. */
const NOTICE_ROLES: readonly Role[] = ['BOSS', 'MANAGER', 'ACCOUNTS'];
const PAGE = 100;
/** Pages one check reads at most; the rest follows at the next check. */
const MAX_PAGES = 5;

/** The sentence shown for a placement whose expected due day has come with no invoice raised. */
export function expectedInvoiceMessage(
  candidate: string,
  client: string,
  dueOn: string,
  amountPaise: number | null,
): string {
  const amount =
    amountPaise === null ? '' : ` (expected ${formatRupees(amountPaise)})`;
  return `The invoice for ${candidate} at ${client}${amount} was expected to be due on ${dueOn} and is not raised yet.`;
}

/**
 * Follow-up reminder for the expected client invoice (T-1736, FLOW-039, D-1737): once a billable placement's expected due
 * day (maturity plus the client's credit days) is reached and it is still on no invoice, the people who bill it are told
 * once (`documentKey` `expected-invoice:<joining id>`, unique per person). Raised in the person's own bell check, like
 * the overdue-invoice notice. An open replacement period of the joining holds the reminder: it is raised the day after the
 * period ends, if the due day has passed by then (T-2310, D-22310), a Full client's drop included: a replacement linked
 * by then carries the fee instead (`BILLABLE_JOINING`, T-2523). Raising the invoice by hand is never held.
 */
@Injectable()
export class ExpectedInvoiceNoticesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
    private readonly revisions: FeeRevisionsService,
  ) {}

  async raiseFor(caller: Caller, now: Date = new Date()): Promise<number> {
    if (!NOTICE_ROLES.includes(caller.role)) return 0;
    const today = indiaDay(now);
    const defaultDueDays = await this.settings.get(
      'invoices.defaultDueDays',
      caller.agencyId,
    );
    let written = 0;
    let after: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const rows = await this.prisma.joining.findMany({
        where: {
          AND: [
            billableJoiningScope(caller),
            { joiningDate: { lte: toDbDate(today) } },
            BILLABLE_JOINING,
            {
              submission: {
                requirement: { client: { feeModel: 'PER_JOINING' } },
              },
            },
            { invoiceLines: { none: { archivedAt: null } } },
            { submission: { invoiceLines: { none: { archivedAt: null } } } },
          ],
        },
        select: {
          id: true,
          joiningDate: true,
          billingDays: true,
          ...JOINING_FEE_SELECT,
          submission: {
            select: {
              candidate: { select: { name: true } },
              requirement: {
                select: {
                  ...REQUIREMENT_FEE_SELECT,
                  client: {
                    select: {
                      id: true,
                      name: true,
                      feePaise: true,
                      creditDays: true,
                      serviceType: true,
                      sourcingFeePaise: true,
                      sourcingFeeBasisPoints: true,
                      sourcingFeeCtcBasis: true,
                      feeCtcBasis: true,
                    },
                  },
                },
              },
            },
          },
        },
        orderBy: { id: 'asc' },
        take: PAGE,
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      });
      // The fee and terms in force today, as the raise reads them, so the notice names the amount the raise bills (T-1797).
      const terms = await this.revisions.applyInForce(
        rows.map((r) => r.submission.requirement.client),
        today,
      );
      const notices = rows.flatMap((row) => {
        const { candidate, requirement } = row.submission;
        const input = joiningFeeInput(
          row,
          terms.get(requirement.client.id) ?? null,
        );
        const expected = expectedInvoice({
          ...input,
          joiningDate: fromDbDate(row.joiningDate) as string,
          maturesOn: maturesOn(row.joiningDate, row.billingDays),
          creditDays: creditDaysFor(
            input.paymentTermsDays,
            requirement.client.creditDays,
            defaultDueDays,
          ),
          today,
        });
        // An open replacement period holds the reminder until the day after it ends (T-2310, D-22310).
        if (expected.dueOn > today || expected.reminderOn > today) return [];
        return [
          {
            userId: caller.id,
            kind: 'INVOICE_EXPECTED_DUE' as const,
            clientId: requirement.client.id,
            documentKey: `expected-invoice:${row.id}`,
            message: expectedInvoiceMessage(
              candidate.name,
              requirement.client.name,
              expected.dueOn,
              expected.amountPaise,
            ),
          },
        ];
      });
      written += await createNotifications(this.prisma, notices, {
        skipDuplicates: true,
      });
      if (rows.length < PAGE) break;
      after = rows[rows.length - 1]?.id;
    }
    return written;
  }
}
