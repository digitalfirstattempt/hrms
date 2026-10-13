import { Lock } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { errorMessage, isForbidden } from "@/lib/api/errors";

/**
 * What a failed read (a query's `error`) shows in place of its data (T-019). A 403 is the "No
 * access" state: the role can't read this, retrying won't help. Anything else is the API's
 * sentence as an alert. `compact` for a card or sheet; the default fits a whole list.
 */
export function LoadError({ error, compact }: { error: unknown; compact?: boolean }) {
  if (isForbidden(error)) {
    return <EmptyState icon={Lock} title="No access" hint="Your role can't see this. Ask your manager if you need it." compact={compact} />;
  }
  return (
    <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
      {errorMessage(error)}
    </p>
  );
}
