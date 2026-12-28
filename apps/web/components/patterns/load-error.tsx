import { Lock } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { errorMessage, isForbidden } from "@/lib/api/errors";

/**
 * What a failed read (a query's `error`) shows in place of its data (T-019). A 403 is the "No
 * access" state: the role can't read this, retrying won't help. Anything else is the API's
 * sentence as an alert. `compact` for a card or sheet; the default fits a whole list. Pass
 * `onRetry` (the query's `refetch`) to add a "Try again" button beside the sentence.
 */
export function LoadError({ error, compact, onRetry }: { error: unknown; compact?: boolean; onRetry?: () => void }) {
  if (isForbidden(error)) {
    return <EmptyState icon={Lock} title="No access" hint="Your role can't see this. Ask your manager if you need it." compact={compact} />;
  }
  if (!onRetry) return <ErrorNote>{errorMessage(error)}</ErrorNote>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ErrorNote className="flex-1">{errorMessage(error)}</ErrorNote>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
