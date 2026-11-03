import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { InvoiceEmailKind } from "@fa/shared";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";

/** First segment of the invoices module's keys: its mail history (`["invoices", "emails", id]`) reloads after a send. */
const INVOICES = "invoices";

/**
 * Mails an invoice to the client's primary contact (T-511, D-099): the invoice itself
 * (`POST /invoices/:id/email`) or a reminder that it is overdue (`POST /invoices/:id/remind`, T-517).
 * Used by the invoice sheet and the Payments page, so it lives here. A refused or failed send can still be
 * a history row, so the history reloads either way.
 */
export function useEmailInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ invoiceId, kind }: { invoiceId: string; kind: InvoiceEmailKind }) => {
      const params = { params: { path: { id: invoiceId } } };
      return unwrap(kind === "REMINDER" ? api.POST("/invoices/{id}/remind", params) : api.POST("/invoices/{id}/email", params));
    },
    onSettled: (_data, _error, { invoiceId }) => {
      queryClient.invalidateQueries({ queryKey: [INVOICES, "emails", invoiceId] });
      // A reminder changes the Collections list's "reminders sent" column (T-861).
      queryClient.invalidateQueries({ queryKey: [INVOICES, "collections"] });
    },
  });
}
