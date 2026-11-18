import { Injectable } from '@nestjs/common';
import type { Role } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { createNotifications } from '../common/create-notifications.js';
import { billableJoiningScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import {
  clientSourcing,
  expectedInvoice,
} from '../invoices/expected-invoice.js';
import { maturesOn } from '../invoices/maturity.js';
import { termsOf } from '../clients/client-commercial.js';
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
 * Follow-up reminder for the expected client invoice (T-1736, FLOW-039, D-1737): once a Joined placement's expected due
 * day (maturity plus the client's credit days) is reached and it is still on no invoice, the people who bill it are told
 * once (`documentKey` `expected-invoice:<joining id>`, unique per person). Raised in the person's own bell check, like
 * the overdue-invoice notice.
 */
@Injectable()
export class ExpectedInvoiceNoticesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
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
            { submission: LIVE_SUBMISSION },
            { joiningDate: { lte: toDbDate(today) } },
            { submission: { stage: 'JOINED' } },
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
          annualCtcPaise: true,
          monthlyTakeHomePaise: true,
          submission: {
            select: {
              candidate: { select: { name: true } },
              requirement: {
                select: {
                  feePaise: true,
                  feePercentBp: true,
                  replacementDays: true,
                  approvalStatus: true,
                  client: {
                    select: {
                      name: true,
                      feePaise: true,
                      creditDays: true,
                      serviceType: true,
                      sourcingFeePaise: true,
                      sourcingFeeBasisPoints: true,
                      feeCtcBasis: true,
                      commercialModel: true,
                      feeBasisPoints: true,
                      minFeePaise: true,
                      feeBase: true,
                      feeRules: true,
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
      const notices = rows.flatMap((row) => {
        const { candidate, requirement } = row.submission;
        const expected = expectedInvoice({
          jdFeePaise: requirement.feePaise,
          clientFeePaise: requirement.client.feePaise,
          sourcing: clientSourcing(requirement.client),
          // The live terms: the notice only words the amount, the raise prices the joining (T-1797).
          clientTerms: termsOf(requirement.client),
          feeCtcBasis: requirement.client.feeCtcBasis,
          monthlyTakeHomePaise: row.monthlyTakeHomePaise,
          jdApproved: requirement.approvalStatus === 'APPROVED',
          feePercentBp: requirement.feePercentBp,
          annualCtcPaise: row.annualCtcPaise,
          joiningDate: fromDbDate(row.joiningDate) as string,
          maturesOn: maturesOn(row.joiningDate, row.billingDays),
          creditDays: requirement.client.creditDays ?? defaultDueDays,
          replacementDays: requirement.replacementDays,
          today,
        });
        if (expected.dueOn > today) return [];
        return [
          {
            userId: caller.id,
            kind: 'INVOICE_EXPECTED_DUE' as const,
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
