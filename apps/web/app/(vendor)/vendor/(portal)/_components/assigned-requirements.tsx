"use client";

import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { Briefcase, Download, MapPin, Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { useClampPage } from "@/lib/pagination";
import { saveBlob } from "@/lib/save-blob";
import { jdFileName } from "./format";
import { useAssignedRequirements, useDownloadJd, type AssignedRequirement } from "./queries";

/**
 * "Assigned requirements" (T-705, D-051): the open jobs First Attempt shared with this vendor, each
 * with its location and job text and a "Download JD" button. By decision a vendor sees no client name:
 * the API sends only the title, location and job text. Search and page live in the URL (`rq`, `rpage`,
 * so they do not clash with "My submissions").
 */
export function AssignedRequirements() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const q = searchParams.get("rq") ?? "";
  const page = Math.max(1, Number(searchParams.get("rpage")) || 1);
  const { data, isPending, error, isFetching } = useAssignedRequirements({ q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });

  /** Updates the URL query; an empty value removes the key. A new search returns to page 1. */
  const setParams = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  useClampPage(data, (p) => setParams({ rpage: p > 1 ? String(p) : null }));

  const onSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setParams({ rq: String(new FormData(event.currentTarget).get("rq") ?? "").trim(), rpage: null });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Assigned requirements</CardTitle>
        <CardDescription>Open jobs First Attempt has shared with you. Download the job description to share it with your candidates.</CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <form role="search" onSubmit={onSearch} className="relative sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input key={q} name="rq" defaultValue={q} placeholder="Search job title or location" aria-label="Search requirements" className="pl-8" />
        </form>
        {error ? (
          <LoadError error={error} compact />
        ) : isPending ? (
          <div className="grid gap-2">
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-20" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState
            compact
            icon={Briefcase}
            title={q ? "No requirements match this search" : "No requirements assigned yet"}
            hint={q ? "Try another job title or location." : "When First Attempt shares a job with you, it shows up here."}
          />
        ) : (
          <div className="grid gap-3" aria-busy={isFetching}>
            <ul className="grid gap-3">
              {data.items.map((requirement) => (
                <li key={requirement.id}>
                  <RequirementCard requirement={requirement} />
                </li>
              ))}
            </ul>
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ rpage: p > 1 ? String(p) : null })} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function RequirementCard({ requirement }: { requirement: AssignedRequirement }) {
  const download = useDownloadJd();
  const onDownload = () => {
    download.mutate(requirement.id, {
      onSuccess: (blob) => saveBlob(blob, jdFileName(requirement.title)),
      onError: (e) => toast.error(errorMessage(e)),
    });
  };
  return (
    <article className="rounded-xl border bg-card p-4" aria-label={requirement.title}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-medium">{requirement.title}</h3>
          {requirement.location && (
            <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
              <MapPin className="size-3.5" aria-hidden /> {requirement.location}
            </p>
          )}
        </div>
        <Button type="button" variant="outline" size="sm" disabled={download.isPending} onClick={onDownload} aria-label={`Download JD for ${requirement.title}`}>
          <Download /> {download.isPending ? "Preparing…" : "Download JD"}
        </Button>
      </div>
      {requirement.description ? (
        <details className="group mt-3 text-sm">
          <summary className="cursor-pointer text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            <span className="group-open:hidden">Show job description</span>
            <span className="hidden group-open:inline">Hide job description</span>
          </summary>
          <p className="mt-2 break-words whitespace-pre-line text-muted-foreground">{requirement.description}</p>
        </details>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">No job description has been shared for this requirement yet.</p>
      )}
    </article>
  );
}
