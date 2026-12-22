/**
 * The invoices page with its Raise invoice sheet open and this placement ticked (T-1736). Named by its submission, which a
 * placement billed per selection has too (its billable row carries no joining, T-2508).
 */
export function createInvoiceHref(row: { submissionId: string; candidate: { name: string } }): string {
  const params = new URLSearchParams({ new: "1", billSubmission: row.submissionId, billCandidate: row.candidate.name });
  return `/invoices?${params.toString()}`;
}

/** The invoices page with one invoice's detail sheet open (T-2464): `?open=<id>`. */
export function invoiceHref(invoiceId: string): string {
  return `/invoices?${new URLSearchParams({ open: invoiceId }).toString()}`;
}
