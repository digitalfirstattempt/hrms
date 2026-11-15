/** The invoices page with its Raise invoice sheet open and this placement ticked (T-1736). */
export function createInvoiceHref(row: { joiningId: string; candidate: { name: string } }): string {
  const params = new URLSearchParams({ new: "1", billJoining: row.joiningId, billCandidate: row.candidate.name });
  return `/invoices?${params.toString()}`;
}
