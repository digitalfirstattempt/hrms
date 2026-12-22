import { VENDOR_TICKET_STATUS_LABEL, type VendorTicketStatus } from "@fa/shared";
import { formatDateTimeWithYear } from "@/lib/datetime";

type Step = {
  id: string;
  toStatus: VendorTicketStatus;
  note: string | null;
  at: string;
  byVendor: boolean;
  /** Only staff responses carry the person; the vendor's view never does. */
  by?: { name: string } | null;
};

/** A ticket's steps, oldest first, with each note (T-884, D-221). Prints what the API sent; `agencyName` names a staff step that carries no person (the portal, T-2508). */
export function TicketSteps({ steps, agencyName = "Agency" }: { steps: Step[]; agencyName?: string }) {
  return (
    <ol className="grid gap-2" aria-label="Ticket history">
      {steps.map((step) => (
        <li key={step.id} className="rounded-md border px-3 py-2 text-sm">
          <p className="flex flex-wrap items-baseline justify-between gap-x-2">
            <span className="font-medium">{step.toStatus === "OPEN" && step.byVendor ? "Raised" : VENDOR_TICKET_STATUS_LABEL[step.toStatus]}</span>
            <span className="text-xs text-muted-foreground">
              {step.byVendor ? "Vendor" : (step.by?.name ?? agencyName)} · {formatDateTimeWithYear(step.at)}
            </span>
          </p>
          {step.note && <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{step.note}</p>}
        </li>
      ))}
    </ol>
  );
}
