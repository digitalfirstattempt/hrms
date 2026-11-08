import { Injectable } from '@nestjs/common';
import { isAccounts, isManager, type Role } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { createNotifications } from '../common/create-notifications.js';
import { invoiceScope } from '../common/data-scope.js';
import {
  daysBetween,
  fromDbDate,
  indiaDay,
  toDbDate,
} from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import { LIVE_DISPUTE_WHERE } from '../billing-disputes/dispute-totals.js';
import { PrismaService } from '../prisma/prisma.service.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'> & { role: Role };

/** Most notices one check writes; the oldest overdue come first and the rest follow at the next check. */
const MAX_PER_CHECK = 50;

/** The sentence shown, with the days since the due date. */
export function overdueMessage(
  number: string,
  clientName: string,
  dueDate: string,
  today: string,
): string {
  const days = daysBetween(dueDate, today);
  return `Invoice ${number} of ${clientName} is ${days} ${days === 1 ? 'day' : 'days'} overdue.`;
}

/**
 * The invoices `caller` has not yet been told are overdue (T-833, D-193): issued, not settled in full,
 * due before `today`, in the caller's invoice scope. Only Accounts and a Manager are told; the Owner
 * reads the Collections page. Same rule as `standingWhere('OVERDUE')`.
 */
export function unnoticedOverdue(
  caller: Caller,
  today: string,
  fields: Prisma.InvoiceFieldRefs,
): Prisma.InvoiceWhereInput | null {
  if (!isAccounts(caller.role) && !isManager(caller.role)) return null;
  return {
    AND: [
      invoiceScope(caller),
      {
        status: 'ISSUED',
        settledPaise: { lt: fields.totalPaise },
        dueDate: { lt: toDbDate(today) },
        // A live dispute pauses the notice; it comes at the next check after the dispute ends (T-1174, D-935).
        NOT: LIVE_DISPUTE_WHERE,
        notifications: {
          none: { userId: caller.id, kind: 'INVOICE_OVERDUE' },
        },
      },
    ],
  };
}

/**
 * Raises overdue-invoice notices (T-833, D-193). Time has no write to hang a notification on and the API has
 * no scheduler, so the recipient's own bell check calls `raiseFor` first (the pattern of interview reminders,
 * D-104). The unique index `(userId, invoiceId, kind)` makes it once per invoice and person.
 */
@Injectable()
export class OverdueInvoiceNoticesService {
  constructor(private readonly prisma: PrismaService) {}

  async raiseFor(caller: Caller): Promise<void> {
    const today = indiaDay(new Date());
    const where = unnoticedOverdue(caller, today, this.prisma.invoice.fields);
    if (!where) return;
    // A muted kind writes no row, so the same invoices would come back on every check: stop here.
    const person = await this.prisma.user.findUnique({
      where: { id: caller.id },
      select: { mutedNotificationKinds: true },
    });
    if (person?.mutedNotificationKinds.includes('INVOICE_OVERDUE')) return;
    const invoices = await this.prisma.invoice.findMany({
      where,
      select: { id: true, number: true, clientName: true, dueDate: true },
      orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
      take: MAX_PER_CHECK,
    });
    await createNotifications(
      this.prisma,
      invoices.map((invoice) => ({
        userId: caller.id,
        kind: 'INVOICE_OVERDUE' as const,
        invoiceId: invoice.id,
        message: overdueMessage(
          invoice.number,
          invoice.clientName,
          fromDbDate(invoice.dueDate),
          today,
        ),
      })),
      { skipDuplicates: true },
    );
  }
}
