"use client";

import { clientDisplayName, DEFAULT_PAGE_SIZE } from "@fa/shared";
import { Briefcase, Building2, Download, FileText, IndianRupee, MapPin, UserPlus } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { RequiredFieldsNote } from "@/components/patterns/required-fields-note";
import { SearchBox } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { pageParam, useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { salaryRangeText } from "@/lib/salary";
import { saveBlob } from "@/lib/save-blob";
import { ALL_JDS_FILE_NAME, jdFileName } from "./format";
import { useCurrentVendor } from "@/lib/vendor-session";
import { vendorSubmitHref } from "@/lib/vendor-portal-links";
import { JobPayoutTerm } from "./job-payout-term";
import { JobResponse } from "./job-response";
import { useNoJobsReason } from "./no-jobs-reason";
import { useAssignedRequirements, useDownloadAllJds, useDownloadJd, useDownloadJdFile, useHasAssignedRequirements, type AssignedRequirement } from "./queries";

/**
 * "Assigned requirements" (T-705, D-051): the open jobs the agency shared with this vendor, each
 * with its location and job text, a "Download JD" button and, when staff attached one, the JD file (T-2151b, D-22151b). A vendor sees the client's name only when
 * staff chose to show it on the job (`clientName`, T-2054, D-2151); otherwise the API sends null. Search and page live in the URL (`rq`, `rpage`,
 * so they do not clash with "My submissions").
 */
export function AssignedRequirements() {
  const { agencyName } = useCurrentVendor();
  const noJobs = useNoJobsReason();
  const { searchParams, setParams } = useListParams();
  const q = searchParams.get("rq") ?? "";
  const page = pageParam(searchParams.get("rpage"));
  const { data, isPending, error, isFetching } = useAssignedRequirements({ q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });

  useClampPage(data, (p) => setParams({ rpage: p > 1 ? String(p) : null }));

  const downloadAll = useDownloadAllJds();
  const onDownloadAll = () => {
    downloadAll.mutate(undefined, {
      onSuccess: (blob) => saveBlob(blob, ALL_JDS_FILE_NAME),
      onError: (e) => toast.error(errorMessage(e)),
    });
  };
  // The zip holds every open assigned job, not just the searched page, so it follows "any exist", not the search.
  const hasAny = useHasAssignedRequirements();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Assigned requirements</CardTitle>
        <CardDescription>Open jobs {agencyName} has shared with you. Download the job description to share it with your candidates.</CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SearchBox value={q} onSearch={(value) => setParams({ rq: value, rpage: null })} placeholder="Search job title or location" label="Search requirements" className="max-sm:w-full" />
          {hasAny && (
            <Button type="button" variant="outline" size="sm" disabled={downloadAll.isPending} onClick={onDownloadAll}>
              <Download /> {downloadAll.isPending ? "Preparing…" : "Download all JDs"}
            </Button>
          )}
        </div>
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
            hint={q ? "Try another job title or location." : (noJobs ?? `When ${agencyName} shares a job with you, it shows up here.`)}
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
  const vendor = useCurrentVendor();
  const download = useDownloadJd();
  const downloadFile = useDownloadJdFile();
  const jdFile = requirement.jdFile;
  const onDownloadFile = () => {
    if (!jdFile) return;
    downloadFile.mutate(requirement.id, {
      onSuccess: (blob) => saveBlob(blob, jdFile.fileName),
      onError: (e) => toast.error(errorMessage(e)),
    });
  };
  const onDownload = () => {
    download.mutate(requirement.id, {
      onSuccess: (blob) => saveBlob(blob, jdFileName(requirement.title)),
      onError: (e) => toast.error(errorMessage(e)),
    });
  };
  const salary = salaryRangeText(requirement);
  return (
    <article className="rounded-xl border bg-card p-4" aria-label={requirement.title}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-medium">{requirement.title}</h3>
          <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
            <Building2 className="size-3.5" aria-hidden /> {clientDisplayName(requirement.clientName)}
          </p>
          {requirement.location && (
            <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
              <MapPin className="size-3.5" aria-hidden /> {requirement.location}
            </p>
          )}
          {salary && (
            <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
              <IndianRupee className="size-3.5" aria-hidden /> {salary}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {/* Opens the submit page with this job chosen (T-2372, D-22372). */}
          <Button asChild size="sm">
            <Link href={vendorSubmitHref(requirement.id)} aria-label={`Submit a candidate for ${requirement.title}`}>
              <UserPlus /> Submit candidate
            </Link>
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={download.isPending} onClick={onDownload} aria-label={`Download JD for ${requirement.title}`}>
            <Download /> {download.isPending ? "Preparing…" : "Download JD"}
          </Button>
          {jdFile && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={downloadFile.isPending}
              onClick={onDownloadFile}
              aria-label={`Download JD file ${jdFile.fileName} for ${requirement.title}`}
            >
              <FileText /> {downloadFile.isPending ? "Preparing…" : "JD file"}
            </Button>
          )}
        </div>
      </div>
      {/* The vendor's own payout on this job (T-2412c); main login only, a recruiter seat is 403. */}
      {vendor.isMain && <JobPayoutTerm requirementId={requirement.id} title={requirement.title} />}
      {requirement.requiredSubmissionFields.length > 0 && (
        <div className="mt-3">
          <RequiredFieldsNote fields={requirement.requiredSubmissionFields} lead="Required when submitting" />
        </div>
      )}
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
      {vendor.isMain && <JobResponse key={requirement.myResponse?.respondedAt ?? "none"} requirement={requirement} />}
    </article>
  );
}
