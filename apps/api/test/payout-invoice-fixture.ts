import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import type { PrismaService } from './../src/prisma/prisma.service.js';
import { invoiceNumbering } from './invoice-fixture.js';

/**
 * A client invoice with one line on a joining, written straight to the database (T-995), for a spec that needs
 * "the client has paid" (`paid`) or "has not" (an issued invoice with nothing settled) behind a vendor payout.
 * The caller deletes the lines, then the invoices it returns, before its clients.
 */
export async function invoiceJoining(
  prisma: PrismaService,
  args: {
    clientId: string;
    /** The line is on the joining, or (per-selection billing) on the submission when `submissionId` is given. */
    joiningId: string | null;
    submissionId?: string;
    createdById: string;
    paid: boolean;
    /** The client's agency when the spec has its own (`useOwnAgency`); the bootstrap agency otherwise. */
    agencyId?: string;
  },
): Promise<string> {
  const today = indiaDay(new Date());
  const invoice = await prisma.invoice.create({
    data: {
      agencyId: args.agencyId ?? BOOTSTRAP_AGENCY_ID,
      ...invoiceNumbering(today),
      clientId: args.clientId,
      clientName: 'Deepa Textiles',
      clientGstin: '27BBBBB1111B1Z5',
      companyGstin: '27AAPFU0939F1ZV',
      interState: false,
      invoiceDate: toDbDate(today),
      dueDate: toDbDate(addDays(today, 30)),
      subtotalPaise: 1_000_000,
      gstRatePercent: 18,
      cgstPaise: 90_000,
      sgstPaise: 90_000,
      igstPaise: 0,
      totalPaise: 1_180_000,
      settledPaise: args.paid ? 1_180_000 : 0,
      createdById: args.createdById,
      lines: {
        create: {
          ...(args.submissionId
            ? { submissionId: args.submissionId, selectedOn: toDbDate(today) }
            : {
                joiningId: args.joiningId,
                joiningDate: toDbDate(today),
              }),
          candidateName: 'Deepa',
          requirementTitle: 'Telecaller',
          feePaise: 1_000_000,
        },
      },
    },
    select: { id: true },
  });
  return invoice.id;
}

/** Deletes invoices made by `invoiceJoining`, with the notes and write-offs a spec added, lines first. */
export async function deleteInvoices(
  prisma: PrismaService,
  ids: string[],
): Promise<void> {
  await prisma.invoiceNote.deleteMany({ where: { invoiceId: { in: ids } } });
  await prisma.invoiceWriteOff.deleteMany({
    where: { invoiceId: { in: ids } },
  });
  await prisma.invoiceLine.deleteMany({ where: { invoiceId: { in: ids } } });
  await prisma.invoice.deleteMany({ where: { id: { in: ids } } });
}
