"use client";

import Link from "next/link";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { useApplyLink, useSetApplyLink } from "./queries";

/**
 * The public apply link of a job (T-1645, FLOW-018 to FLOW-020, D-1190): turn it on, copy it, turn it off. Anyone with the
 * link sees the job's title and text and can send a form; what came in is under Candidates > Applications. The API decides
 * who may turn it on and whether the job is open; a job that is closed or not approved shows a 404 page to applicants, so
 * while `live` is false the section says that the link does not work yet (T-2507).
 */
export function RequirementApplyLink({ requirementId, canEdit, live }: { requirementId: string; canEdit: boolean; live: boolean }) {
  const { data, isPending, error } = useApplyLink(requirementId);
  const set = useSetApplyLink(requirementId);

  if (error) {
    return (
      <ErrorNote variant="plain" size="xs">
        {errorMessage(error)}
      </ErrorNote>
    );
  }
  if (isPending) return <Skeleton className="h-16" />;

  const url = data.path ? `${window.location.origin}${data.path}` : null;
  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied. Add ?source=linkedin (or naukri, whatsapp) to see where people came from.");
    } catch {
      toast.error("Could not copy. Select the link and copy it by hand.");
    }
  };

  return (
    <section aria-labelledby="apply-link-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="apply-link-heading" className="text-sm font-semibold">
        Publish on website
      </h3>
      <div role="group" aria-label="Publish on website" className="flex gap-2">
        {[true, false].map((on) => (
          <Button
            key={String(on)}
            type="button"
            size="sm"
            variant={Boolean(url) === on ? "default" : "outline"}
            aria-pressed={Boolean(url) === on}
            disabled={!canEdit || set.isPending}
            onClick={() => Boolean(url) !== on && set.mutate(on)}
          >
            {on ? "Yes" : "No"}
          </Button>
        ))}
      </div>
      {url ? (
        <>
          <p className="rounded-md border bg-muted px-3 py-2 font-mono text-xs break-all" data-testid="apply-link-url">
            {url}
          </p>
          {!live && <p className="rounded-md bg-warning-soft px-3 py-2 text-sm">Applicants see &quot;This job is not open&quot; on this link until the requirement is approved and open.</p>}
          <p className="text-sm text-muted-foreground">
            {data.pageViews} page {data.pageViews === 1 ? "view" : "views"}, {data.applicationCount} {data.applicationCount === 1 ? "application" : "applications"} so far.{" "}
            <Link href="/candidates/applications" className="text-primary underline-offset-4 hover:underline">
              Open Applications
            </Link>
          </p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Not published. Choose Yes to get a link you can post anywhere. It shows the job title and description, never the client. The page closes by itself when the job is no longer open.</p>
      )}
      {set.error && (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(set.error)}
        </ErrorNote>
      )}
      <div className="flex flex-wrap gap-2">
        {url && (
          <Button type="button" variant="outline" size="sm" onClick={copy}>
            Copy link
          </Button>
        )}
      </div>
    </section>
  );
}
