import { ShieldCheck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export type ChecklistStatus = "complete" | "verified" | "pending" | "missing";

export const CHECKLIST_STATUS_LABEL: Record<ChecklistStatus, string> = {
  complete: "Complete",
  verified: "Verified",
  pending: "Pending",
  missing: "Missing",
};

const DOT: Record<ChecklistStatus, string> = {
  complete: "bg-success",
  verified: "bg-success",
  pending: "bg-warning",
  missing: "bg-danger",
};

const TEXT: Record<ChecklistStatus, string> = {
  complete: "text-success",
  verified: "text-success",
  pending: "text-warning",
  missing: "text-danger",
};

export type ChecklistItem = { label: string; status: ChecklistStatus };

/**
 * The "Verification & compliance" card of a detail page's Overview (PT-11, T-2385, D-22385): each item with a status
 * dot and its word (Complete, Verified, Pending, Missing). No items shows a one-line note.
 */
export function ChecklistCard({ items, title = "Verification & compliance" }: { items: ChecklistItem[]; title?: string }) {
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="size-4 text-muted-foreground" aria-hidden="true" />
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing to check yet.</p>
        ) : (
          <ul className="grid gap-3 text-sm">
            {items.map((item) => (
              <li key={item.label} className="flex items-center justify-between gap-3">
                <span className="min-w-0">{item.label}</span>
                <span className={cn("flex shrink-0 items-center gap-1.5 text-xs font-medium", TEXT[item.status])}>
                  <span className={cn("size-2 rounded-full", DOT[item.status])} aria-hidden="true" />
                  {CHECKLIST_STATUS_LABEL[item.status]}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
