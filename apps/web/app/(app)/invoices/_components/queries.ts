import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { nextPickerPage, PICKER_PAGE_SIZE } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components, operations } from "@/lib/api/schema";
import { invalidateFinance, invalidateStageDependents } from "@/lib/query-keys";
import { saveBlob } from "@/lib/save-blob";

export type InvoiceSummary = components["schemas"]["InvoiceSummary"];
export type Invoice = components["schemas"]["InvoiceResponse"];
export type RaiseInvoiceBody = components["schemas"]["CreateInvoiceDto"];
export type InvoiceEligibility = components["schemas"]["InvoiceEligibilityResponse"];
export type EligibilityBody = components["schemas"]["CheckEligibilityDto"];
export type BillableJoining = components["schemas"]["BillableJoiningResponse"];
export type BillingDue = components["schemas"]["BillingDueResponse"];
export type CompanySettings = components["schemas"]["CompanySettingsResponse"];
export type InvoiceEmail = components["schemas"]["InvoiceEmailResponse"];
export type InvoiceListParams = NonNullable<operations["InvoicesController_list"]["parameters"]["query"]>;
export type BillableParams = NonNullable<operations["InvoicesController_billable"]["parameters"]["query"]>;
export type ReceivablesAgingParams = NonNullable<operations["InvoicesController_receivablesAging"]["parameters"]["query"]>;
export type AccountingExportParams = NonNullable<operations["InvoicesController_accountingExport"]["parameters"]["query"]>;
export type CollectionRow = components["schemas"]["CollectionRow"];
export type Commitment = components["schemas"]["CommitmentResponse"];
export type CollectionEscalation = components["schemas"]["CollectionEscalationResponse"];
export type CollectionsParams = NonNullable<operations["CollectionsController_list"]["parameters"]["query"]>;
export type RecordCommitmentBody = components["schemas"]["RecordCommitmentDto"];
export type CloseCommitmentBody = components["schemas"]["CloseCommitmentDto"];
export type WriteOff = components["schemas"]["WriteOffResponse"];
export type WriteOffsParams = NonNullable<operations["WriteOffsController_list"]["parameters"]["query"]>;
export type RequestWriteOffBody = components["schemas"]["CreateWriteOffDto"];
export type BillingDispute = components["schemas"]["BillingDisputeResponse"];
export type BillingDisputeDetail = components["schemas"]["BillingDisputeDetailResponse"];
export type BillingDisputesParams = NonNullable<operations["BillingDisputesController_list"]["parameters"]["query"]>;
export type RecordBillingDisputeBody = components["schemas"]["CreateBillingDisputeDto"];
export type ProposeBillingDisputeBody = components["schemas"]["ProposeBillingDisputeDto"];
export type StaffingInvoiceBody = components["schemas"]["StaffingInvoiceDto"];
export type StaffingInvoicePreview = components["schemas"]["StaffingInvoicePreview"];
export type InvoiceNote = components["schemas"]["InvoiceNoteResponse"];
export type InvoiceNotesParams = NonNullable<operations["InvoiceNotesController_list"]["parameters"]["query"]>;
export type RaiseInvoiceNoteBody = components["schemas"]["CreateInvoiceNoteDto"];
export type InvoiceDraft = components["schemas"]["InvoiceDraftResponse"];
export type InvoiceDraftsParams = NonNullable<operations["InvoiceDraftsController_list"]["parameters"]["query"]>;
export type CreateInvoiceDraftBody = components["schemas"]["CreateInvoiceDraftDto"];
export type UpdateInvoiceDraftBody = components["schemas"]["UpdateInvoiceDraftDto"];
export type BillingDueParams = NonNullable<operations["InvoicesController_billingDue"]["parameters"]["query"]>;

/** Every key of this module starts with the slug, so one invalidation refreshes the list, the open invoice and the billable list. */
const INVOICES = "invoices";

/** Payments shown in an invoice's sheet; the Payments page lists them all. */
export const PAYMENTS_SHOWN = 20;

/** Commitments and escalations per page in the follow-up sheet. */
const HISTORY_PAGE_SIZE = 5;

/** Mail attempts shown in an invoice's sheet (latest first). */
export const EMAILS_SHOWN = 10;

/** One page of invoices (`GET /invoices`) with the invoiced and outstanding totals of every match. */
export function useInvoices(params: InvoiceListParams) {
  return useQuery({
    queryKey: [INVOICES, "list", params],
    queryFn: () => unwrap(api.GET("/invoices", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Issued invoices split by service type, recruitment and payroll staffing (`GET /invoices/by-service-type`, T-1913). */
export function useInvoicesByServiceType(params: { from?: string; to?: string }) {
  return useQuery({
    queryKey: [INVOICES, "by-service-type", params],
    queryFn: () => unwrap(api.GET("/invoices/by-service-type", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** One invoice with its lines (`GET /invoices/:id`). */
export function useInvoice(id: string) {
  return useQuery({
    queryKey: [INVOICES, "detail", id],
    queryFn: () => unwrap(api.GET("/invoices/{id}", { params: { path: { id } } })),
  });
}

/** What one invoice billed, credited, paid and still owes, with its disputes and notes (`GET /invoices/:id/reconciliation`, T-1171). Dispute and note writes refresh it through the module slug. */
export function useInvoiceReconciliation(invoiceId: string) {
  return useQuery({
    queryKey: [INVOICES, "reconciliation", invoiceId],
    queryFn: () => unwrap(api.GET("/invoices/{id}/reconciliation", { params: { path: { id: invoiceId } } })),
  });
}

/** An invoice's payments, reversed ones included (`GET /payments?invoiceId=&includeReversed=true`), latest first. */
export function useInvoicePayments(invoiceId: string) {
  return useQuery({
    queryKey: [INVOICES, "payments", invoiceId],
    queryFn: () => unwrap(api.GET("/payments", { params: { query: { invoiceId, includeReversed: true, page: 1, pageSize: PAYMENTS_SHOWN } } })),
  });
}

/** The invoice's mail history, latest first (`GET /invoices/:id/emails`; Owner and Accounts only, so pass `enabled`). */
export function useInvoiceEmails(invoiceId: string, enabled: boolean) {
  return useQuery({
    queryKey: [INVOICES, "emails", invoiceId],
    queryFn: () => unwrap(api.GET("/invoices/{id}/emails", { params: { path: { id: invoiceId }, query: { page: 1, pageSize: EMAILS_SHOWN } } })),
    enabled,
  });
}

/** Joined (or, per selection, selected) candidates ready to invoice (`GET /invoices/billable-joinings`). */
export function useBillableJoinings(params: BillableParams, enabled: boolean) {
  return useQuery({
    queryKey: [INVOICES, "billable", params],
    queryFn: () => unwrap(api.GET("/invoices/billable-joinings", { params: { query: params } })),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** What would stop the chosen candidates being billed now (`POST /invoices/eligibility`, T-855); reads only. */
export function useInvoiceEligibility(body: EligibilityBody | null) {
  return useQuery({
    queryKey: [INVOICES, "eligibility", body],
    queryFn: () => unwrap(api.POST("/invoices/eligibility", { body: body as EligibilityBody })),
    enabled: body !== null,
  });
}

/** Placements still to bill and when each matures (`GET /invoices/billing-due`, T-802). */
export function useBillingDue(params: BillingDueParams) {
  return useQuery({
    queryKey: [INVOICES, "billing-due", params],
    queryFn: () => unwrap(api.GET("/invoices/billing-due", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Unpaid invoices by age, per client (`GET /invoices/receivables-aging`, T-860). */
export function useReceivablesAging(params: ReceivablesAgingParams) {
  return useQuery({
    queryKey: [INVOICES, "receivables-aging", params],
    queryFn: () => unwrap(api.GET("/invoices/receivables-aging", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Overdue invoices with their follow-up state (`GET /collections`, T-861). */
export function useCollections(params: CollectionsParams) {
  return useQuery({
    queryKey: [INVOICES, "collections", params],
    queryFn: () => unwrap(api.GET("/collections", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Rows of the follow-up list and the open sheet's histories all start with `[INVOICES, "collections"]`. */
function useRefreshCollections() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: [INVOICES, "collections"] });
}

/** One page of an invoice's payment commitments, newest first (`GET /collections/:invoiceId/commitments`). */
export function useCommitments(invoiceId: string, page: number) {
  return useQuery({
    queryKey: [INVOICES, "collections", "commitments", invoiceId, page],
    queryFn: () => unwrap(api.GET("/collections/{invoiceId}/commitments", { params: { path: { invoiceId }, query: { page, pageSize: HISTORY_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

/** One page of an invoice's escalations, newest first (`GET /collections/:invoiceId/escalations`). */
export function useCollectionEscalations(invoiceId: string, page: number) {
  return useQuery({
    queryKey: [INVOICES, "collections", "escalations", invoiceId, page],
    queryFn: () => unwrap(api.GET("/collections/{invoiceId}/escalations", { params: { path: { invoiceId }, query: { page, pageSize: HISTORY_PAGE_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

/** Records a client's promise to pay (`POST /collections/:invoiceId/commitments`). */
export function useRecordCommitment(invoiceId: string) {
  const refresh = useRefreshCollections();
  return useMutation({
    mutationFn: (body: RecordCommitmentBody) => unwrap(api.POST("/collections/{invoiceId}/commitments", { params: { path: { invoiceId } }, body })),
    onSettled: refresh,
  });
}

/** Closes an open commitment as kept, broken or cancelled (`POST /collections/:invoiceId/commitments/:id/close`). */
export function useCloseCommitment(invoiceId: string) {
  const refresh = useRefreshCollections();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: CloseCommitmentBody }) =>
      unwrap(api.POST("/collections/{invoiceId}/commitments/{id}/close", { params: { path: { invoiceId, id } }, body })),
    onSettled: refresh,
  });
}

/** Raises an escalation on an overdue invoice (`POST /collections/:invoiceId/escalations`). */
export function useRaiseCollectionEscalation(invoiceId: string) {
  const refresh = useRefreshCollections();
  return useMutation({
    mutationFn: (note: string) => unwrap(api.POST("/collections/{invoiceId}/escalations", { params: { path: { invoiceId } }, body: { note } })),
    onSettled: refresh,
  });
}

/** Resolves an open escalation with a note (`POST /collections/:invoiceId/escalations/:id/resolve`). */
export function useResolveCollectionEscalation(invoiceId: string) {
  const refresh = useRefreshCollections();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) =>
      unwrap(api.POST("/collections/{invoiceId}/escalations/{id}/resolve", { params: { path: { invoiceId, id } }, body: { note } })),
    onSettled: refresh,
  });
}

/** Write-off requests with the totals over the search (`GET /write-offs`, T-862). */
export function useWriteOffs(params: WriteOffsParams) {
  return useQuery({
    queryKey: [INVOICES, "write-offs", params],
    queryFn: () => unwrap(api.GET("/write-offs", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** A decision changes what an invoice owes, so the whole module refreshes with the list. */
function useRefreshAfterWriteOff() {
  const queryClient = useQueryClient();
  return () => invalidateFinance(queryClient);
}

/** Asks for a write-off on an invoice (`POST /write-offs`). */
export function useRequestWriteOff() {
  const refresh = useRefreshAfterWriteOff();
  return useMutation({
    mutationFn: (body: RequestWriteOffBody) => unwrap(api.POST("/write-offs", { body })),
    onSettled: refresh,
  });
}

/** Approves a write-off (`POST /write-offs/:id/approve`): the amount is settled on the invoice. */
export function useApproveWriteOff() {
  const refresh = useRefreshAfterWriteOff();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string | null }) => unwrap(api.POST("/write-offs/{id}/approve", { params: { path: { id } }, body: { note } })),
    onSettled: refresh,
  });
}

/** Rejects a write-off with a reason (`POST /write-offs/:id/reject`). */
export function useRejectWriteOff() {
  const refresh = useRefreshAfterWriteOff();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) => unwrap(api.POST("/write-offs/{id}/reject", { params: { path: { id } }, body: { note } })),
    onSettled: refresh,
  });
}

/** Withdraws a write-off that is still waiting (`POST /write-offs/:id/cancel`). */
export function useCancelWriteOff() {
  const refresh = useRefreshAfterWriteOff();
  return useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/write-offs/{id}/cancel", { params: { path: { id } } })),
    onSettled: refresh,
  });
}

/** Credit and debit notes with the totals over the search (`GET /invoice-notes`, T-858). */
export function useInvoiceNotes(params: InvoiceNotesParams) {
  return useQuery({
    queryKey: [INVOICES, "notes", params],
    queryFn: () => unwrap(api.GET("/invoice-notes", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** The candidates of an invoice a replacement credit note could be for (`GET /invoice-notes/replacement-lines`, T-2524). */
export function useReplacementLines(invoiceId: string, enabled: boolean) {
  return useQuery({
    queryKey: [INVOICES, "replacement-lines", invoiceId],
    queryFn: () => unwrap(api.GET("/invoice-notes/replacement-lines", { params: { query: { invoiceId } } })),
    enabled,
  });
}

/** Raises a credit or debit note (`POST /invoice-notes`); a credit note changes what the invoice owes, so the whole module refreshes. */
export function useRaiseInvoiceNote() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RaiseInvoiceNoteBody) => unwrap(api.POST("/invoice-notes", { body })),
    onSettled: () => invalidateFinance(queryClient),
  });
}

/** Marks a debit note paid or unpaid (`POST /invoice-notes/:id/paid|unpaid`, T-1465); the invoice is untouched, but the reconciliation and totals refresh. */
export function useSetDebitNotePaid() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, paid }: { id: string; paid: boolean }) =>
      unwrap(paid ? api.POST("/invoice-notes/{id}/paid", { params: { path: { id } } }) : api.POST("/invoice-notes/{id}/unpaid", { params: { path: { id } } })),
    onSettled: () => invalidateFinance(queryClient),
  });
}

/** The month's sites, how the client is billed and which invoice bills each (`GET /invoices/staffing/sites`, T-910). Waits for a client. */
export function useStaffingSites(clientId: string | null, month: string) {
  return useQuery({
    queryKey: [INVOICES, "staffing-sites", clientId, month],
    queryFn: () => unwrap(api.GET("/invoices/staffing/sites", { params: { query: { clientId: clientId ?? "", month } } })),
    enabled: clientId !== null,
  });
}

/** What a staffing invoice would be, nothing written (`POST /invoices/staffing/preview`, T-901). A read, so a mutation only to send a body. */
export function usePreviewStaffingInvoice() {
  return useMutation({
    mutationFn: (body: StaffingInvoiceBody) => unwrap(api.POST("/invoices/staffing/preview", { body })),
  });
}

/** Raises the staffing invoice (`POST /invoices/staffing`); an invoice and the numbers around it changed, so the module refreshes. */
export function useRaiseStaffingInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: StaffingInvoiceBody) => unwrap(api.POST("/invoices/staffing", { body })),
    onSettled: () => invalidateFinance(queryClient),
  });
}

/** Invoice drafts with how many wait for a decision (`GET /invoice-drafts`, T-856). */
export function useInvoiceDrafts(params: InvoiceDraftsParams) {
  return useQuery({
    queryKey: [INVOICES, "drafts", params],
    queryFn: () => unwrap(api.GET("/invoice-drafts", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** A draft's trail, newest first (`GET /invoice-drafts/:id/changes`). */
export function useInvoiceDraftChanges(id: string | null) {
  return useQuery({
    queryKey: [INVOICES, "drafts", id, "changes"],
    queryFn: () => unwrap(api.GET("/invoice-drafts/{id}/changes", { params: { path: { id: id ?? "" }, query: { page: 1, pageSize: 20 } } })),
    enabled: id !== null,
  });
}

/** Every draft step can change the list, the invoice it makes and the billable list, so the whole module refreshes. */
function useRefreshAfterDraft() {
  const queryClient = useQueryClient();
  return () => invalidateFinance(queryClient);
}

/** Saves the ticked candidates as a draft (`POST /invoice-drafts`). */
export function useCreateInvoiceDraft() {
  const refresh = useRefreshAfterDraft();
  return useMutation({
    mutationFn: (body: CreateInvoiceDraftBody) => unwrap(api.POST("/invoice-drafts", { body })),
    onSettled: refresh,
  });
}

/** Keeps a staffing invoice for approval (`POST /invoice-drafts/staffing`, T-1070). */
export function useCreateStaffingInvoiceDraft() {
  const refresh = useRefreshAfterDraft();
  return useMutation({
    mutationFn: (body: StaffingInvoiceBody) => unwrap(api.POST("/invoice-drafts/staffing", { body })),
    onSettled: refresh,
  });
}

/** Changes a draft's dates and notes (`PATCH /invoice-drafts/:id`). */
export function useUpdateInvoiceDraft() {
  const refresh = useRefreshAfterDraft();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateInvoiceDraftBody }) => unwrap(api.PATCH("/invoice-drafts/{id}", { params: { path: { id } }, body })),
    onSettled: refresh,
  });
}

/** Submits, approves, rejects or cancels a draft (`POST /invoice-drafts/:id/<step>`). */
export function useInvoiceDraftStep() {
  const refresh = useRefreshAfterDraft();
  return useMutation({
    mutationFn: ({ id, step, note }: { id: string; step: "submit" | "approve" | "reject" | "cancel"; note?: string | null }) => {
      const path = { id };
      switch (step) {
        case "submit":
          return unwrap(api.POST("/invoice-drafts/{id}/submit", { params: { path } }));
        case "approve":
          return unwrap(api.POST("/invoice-drafts/{id}/approve", { params: { path }, body: { note: note ?? null } }));
        case "reject":
          return unwrap(api.POST("/invoice-drafts/{id}/reject", { params: { path }, body: { note: note ?? "" } }));
        case "cancel":
          return unwrap(api.POST("/invoice-drafts/{id}/cancel", { params: { path } }));
      }
    },
    onSettled: refresh,
  });
}

/** Raises the invoice of an approved draft (`POST /invoice-drafts/:id/issue`). */
export function useIssueInvoiceDraft() {
  const refresh = useRefreshAfterDraft();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; overrideReason: string | null; confirmReplacementBilling?: boolean }) =>
      unwrap(api.POST("/invoice-drafts/{id}/issue", { params: { path: { id } }, body })),
    onSettled: refresh,
  });
}

/** Fetches the invoice's tax-invoice PDF through the API client and hands it to the browser as a download. */
export function useDownloadInvoice() {
  return useMutation({
    mutationFn: async (invoice: Invoice) => {
      const blob = await unwrap(api.GET("/invoices/{id}/pdf", { params: { path: { id: invoice.id } }, parseAs: "blob" }));
      // The API names the file the same way: a slash can't be in a file name (D-097).
      saveBlob(blob, `invoice-${invoice.number.replaceAll("/", "-")}.pdf`);
    },
  });
}

export function useRaiseInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RaiseInvoiceBody) => unwrap(api.POST("/invoices", { body })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/** Voids an invoice (`POST /invoices/:id/void`): its joinings can be billed again. */
export function useVoidInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      unwrap(api.POST("/invoices/{id}/void", { params: { path: { id } }, body: { reason } })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/** Sets the billing days of one placement (`PATCH /joinings/:id/billing-days`, T-806); the due and billable lists follow it. */
export function useSetBillingDays() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ joiningId, billingDays, note }: { joiningId: string; billingDays: number; note?: string }) =>
      unwrap(api.PATCH("/joinings/{id}/billing-days", { params: { path: { id: joiningId } }, body: { billingDays, note } })),
    onSuccess: () => invalidateStageDependents(queryClient),
  });
}

/** The agency's own GSTIN, state and invoice details (`GET /company-settings`); only the Owner and Accounts may read it. */
export function useCompanySettings(enabled: boolean) {
  return useQuery({
    queryKey: [INVOICES, "company-settings"],
    queryFn: () => unwrap(api.GET("/company-settings")),
    enabled,
  });
}

export type CompanySettingsChange = components["schemas"]["CompanySettingsChangeResponse"];

/** Who changed the company details and when, each field before and after, newest first (`GET /company-settings/changes`, T-2210a); a save invalidates it with the settings. */
export function useCompanySettingsChanges(page: number, pageSize: number) {
  return useQuery({
    queryKey: [INVOICES, "company-settings", "changes", page, pageSize],
    queryFn: () => unwrap(api.GET("/company-settings/changes", { params: { query: { page, pageSize } } })),
    placeholderData: keepPreviousData,
  });
}

/** GSTIN and state, plus the statutory values an invoice prints (T-518, D-098); a value left out stays, one sent empty is cleared. */
export type CompanySettingsInput = components["schemas"]["UpdateCompanySettingsDto"];

export function useSaveCompanySettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CompanySettingsInput) => unwrap(api.PUT("/company-settings", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [INVOICES, "company-settings"] }),
  });
}

/** The books' CSV for a range (`GET /invoices/accounting-export`, T-863): the file as a blob, saved by the caller. */
export function useAccountingExport() {
  return useMutation({
    mutationFn: (params: AccountingExportParams) => unwrap(api.GET("/invoices/accounting-export", { params: { query: params }, parseAs: "blob" })),
  });
}

export type Deposit = components["schemas"]["DepositResponse"];
export type DepositEntry = components["schemas"]["DepositEntryResponse"];
export type DepositsParams = NonNullable<operations["ClientDepositsController_list"]["parameters"]["query"]>;
export type OpenDepositBody = components["schemas"]["CreateDepositDto"];
export type RecordDepositEntryBody = components["schemas"]["RecordDepositEntryDto"];
export type CloseDepositBody = components["schemas"]["CloseDepositDto"];

/** Security deposits and advances with the held total (`GET /client-deposits`, T-907). */
export function useDeposits(params: DepositsParams) {
  return useQuery({
    queryKey: [INVOICES, "deposits", params],
    queryFn: () => unwrap(api.GET("/client-deposits", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** One deposit's ledger, newest first, each row with the balance after it (`GET /client-deposits/:id/entries`). */
export function useDepositEntries(id: string, page: number) {
  return useQuery({
    queryKey: [INVOICES, "deposits", "entries", id, page],
    queryFn: () => unwrap(api.GET("/client-deposits/{id}/entries", { params: { path: { id }, query: { page, pageSize: 10 } } })),
    placeholderData: keepPreviousData,
  });
}

/** Clients of any status for the "Add deposit" and staffing invoice pickers (`GET /clients`, a small page at a time with the next page on scroll, T-2444b). */
export function useInvoiceClientOptions(q: string) {
  return useInfiniteQuery({
    queryKey: [INVOICES, "client-options", q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/clients", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/** The client's agreements for the optional contract (`GET /clients/:clientId/agreements`). */
export function useDepositAgreements(clientId: string | null) {
  return useQuery({
    queryKey: [INVOICES, "deposit-agreements", clientId],
    queryFn: () => unwrap(api.GET("/clients/{clientId}/agreements", { params: { path: { clientId: clientId as string }, query: { page: 1 } } })),
    enabled: clientId !== null,
  });
}

/** An offset changes an invoice's balance, so every write refreshes the whole module. */
function useRefreshAfterDeposit() {
  const queryClient = useQueryClient();
  return () => invalidateFinance(queryClient);
}

export function useOpenDeposit() {
  const refresh = useRefreshAfterDeposit();
  return useMutation({
    mutationFn: (body: OpenDepositBody) => unwrap(api.POST("/client-deposits", { body })),
    onSettled: refresh,
  });
}

export function useRecordDepositEntry() {
  const refresh = useRefreshAfterDeposit();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: RecordDepositEntryBody }) => unwrap(api.POST("/client-deposits/{id}/entries", { params: { path: { id } }, body })),
    onSettled: refresh,
  });
}

export function useReverseDepositEntry() {
  const refresh = useRefreshAfterDeposit();
  return useMutation({
    mutationFn: ({ id, entryId, reason }: { id: string; entryId: string; reason: string }) =>
      unwrap(api.POST("/client-deposits/{id}/entries/{entryId}/reverse", { params: { path: { id, entryId } }, body: { reason } })),
    onSettled: refresh,
  });
}

export function useCloseDeposit() {
  const refresh = useRefreshAfterDeposit();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: CloseDepositBody }) => unwrap(api.POST("/client-deposits/{id}/close", { params: { path: { id } }, body })),
    onSettled: refresh,
  });
}

/** Billing disputes with the reconciliation totals over the search (`GET /billing-disputes`, T-909). */
export function useBillingDisputes(params: BillingDisputesParams) {
  return useQuery({
    queryKey: [INVOICES, "disputes", params],
    queryFn: () => unwrap(api.GET("/billing-disputes", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** One dispute with its approval trail (`GET /billing-disputes/:id`). */
export function useBillingDispute(id: string) {
  return useQuery({
    queryKey: [INVOICES, "dispute", id],
    queryFn: () => unwrap(api.GET("/billing-disputes/{id}", { params: { path: { id } } })),
  });
}

/** A decision can raise a note that settles the invoice, so the whole module refreshes with the list. */
function useRefreshAfterDispute() {
  const queryClient = useQueryClient();
  return () => invalidateFinance(queryClient);
}

/** Records a dispute or deduction on an invoice (`POST /billing-disputes`). */
export function useRecordBillingDispute() {
  const refresh = useRefreshAfterDispute();
  return useMutation({
    mutationFn: (body: RecordBillingDisputeBody) => unwrap(api.POST("/billing-disputes", { body })),
    onSettled: refresh,
  });
}

/** Puts a resolution forward for approval (`POST /billing-disputes/:id/propose`). */
export function useProposeBillingDispute() {
  const refresh = useRefreshAfterDispute();
  return useMutation({
    mutationFn: ({ id, ...body }: ProposeBillingDisputeBody & { id: string }) => unwrap(api.POST("/billing-disputes/{id}/propose", { params: { path: { id } }, body })),
    onSettled: refresh,
  });
}

/** Approves a resolution (`POST /billing-disputes/:id/approve`): a credit or debit note is raised. */
export function useApproveBillingDispute() {
  const refresh = useRefreshAfterDispute();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string | null }) => unwrap(api.POST("/billing-disputes/{id}/approve", { params: { path: { id } }, body: { note } })),
    onSettled: refresh,
  });
}

/** Declines a resolution with a reason (`POST /billing-disputes/:id/decline`): the dispute goes back to open. */
export function useDeclineBillingDispute() {
  const refresh = useRefreshAfterDispute();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) => unwrap(api.POST("/billing-disputes/{id}/decline", { params: { path: { id } }, body: { note } })),
    onSettled: refresh,
  });
}

/** Withdraws a dispute that is not decided, with a reason (`POST /billing-disputes/:id/withdraw`). */
export function useWithdrawBillingDispute() {
  const refresh = useRefreshAfterDispute();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) => unwrap(api.POST("/billing-disputes/{id}/withdraw", { params: { path: { id } }, body: { note } })),
    onSettled: refresh,
  });
}

/** Attaches the client's email or deduction statement to a live dispute (`POST /billing-disputes/:id/attachments`, multipart, T-1172). */
export function useAttachBillingDisputeFile() {
  const refresh = useRefreshAfterDispute();
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) =>
      unwrap(
        api.POST("/billing-disputes/{id}/attachments", {
          params: { path: { id } },
          // The generated type says `string` (binary); the real body is the file, sent as multipart.
          body: { file: "" },
          bodySerializer: () => {
            const form = new FormData();
            form.append("file", file);
            return form;
          },
        }),
      ),
    onSettled: refresh,
  });
}

/** A dispute's file as a blob (`GET /billing-disputes/:id/attachments/:attachmentId`), for a download. */
export function useDownloadBillingDisputeFile() {
  return useMutation({
    mutationFn: ({ id, attachmentId }: { id: string; attachmentId: string }) => unwrap(api.GET("/billing-disputes/{id}/attachments/{attachmentId}", { params: { path: { id, attachmentId } }, parseAs: "blob" as const })),
  });
}

export type StaffingBulkRow = components["schemas"]["StaffingBulkRow"];
export type StaffingBulkRaised = components["schemas"]["StaffingBulkRaised"];
export type StaffingBulkRaiseBody = components["schemas"]["StaffingBulkRaiseDto"];

/** Every payroll staffing client previewed for a month, a page of clients at a time (`GET /invoices/staffing/bulk`, T-1071). */
export function useStaffingBulk(params: { month: string; q?: string; page: number; pageSize: number }) {
  return useQuery({
    queryKey: [INVOICES, "staffing-bulk", params],
    queryFn: () => unwrap(api.GET("/invoices/staffing/bulk", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** Raises the ticked staffing invoices, each on its own number (`POST /invoices/staffing/bulk`, T-1071). */
export function useRaiseStaffingBulk() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: StaffingBulkRaiseBody) => unwrap(api.POST("/invoices/staffing/bulk", { body })),
    onSettled: () => invalidateFinance(queryClient),
  });
}
