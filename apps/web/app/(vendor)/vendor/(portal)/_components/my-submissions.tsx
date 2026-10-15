"use client";

import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { FileUp, Inbox, Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useRef } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { Pager } from "@/components/patterns/pager";
import { StageBadge, StatusBadge } from "@/components/patterns/status-badge";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, kolkataDay } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { RESUME_ACCEPT, resumeProblem } from "@/lib/resume-file";
import { formatExperienceMonths, noticeLabel } from "./format";
import { useSubmissions, useUploadResume, type VendorSubmission } from "./queries";

const NONE = <span className="text-muted-foreground">—</span>;

/**
 * "My submissions" (T-701, D-041): only the candidates this vendor submitted, with where they are
 * in the pipeline and the remark staff left for the vendor. No job, client or staff name is ever
 * in the response. Search and page live in the URL.
 */
export function MySubmissions() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const q = searchParams.get("q") ?? "";
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const { data, isPending, error, isFetching } = useSubmissions({ q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });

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

  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const onSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setParams({ q: String(new FormData(event.currentTarget).get("q") ?? "").trim(), page: null });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">My submissions</CardTitle>
        <CardDescription>Candidates you submitted and where they are now.</CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <form role="search" onSubmit={onSearch} className="relative sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input key={q} name="q" defaultValue={q} placeholder="Search name, phone or email" aria-label="Search submissions" className="pl-8" />
        </form>
        {error ? (
          <LoadError error={error} compact />
        ) : isPending ? (
          <div className="grid gap-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState
            icon={Inbox}
            title={q ? "No submissions match this search" : "No submissions yet"}
            hint={q ? "Try another name, phone or email." : "Candidates you submit show up here with their progress."}
          />
        ) : (
          <div className="rounded-xl border">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Candidate</TableHead>
                  <TableHead className="text-overline uppercase">Profile</TableHead>
                  <TableHead className="text-overline uppercase">Submitted</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                  <TableHead className="text-overline uppercase">Remarks</TableHead>
                  <TableHead className="text-overline uppercase">Resume</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((submission) => (
                  <SubmissionRow key={submission.id} submission={submission} />
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function SubmissionRow({ submission }: { submission: VendorSubmission }) {
  const experience = formatExperienceMonths(submission.experienceMonths);
  return (
    <TableRow>
      <TableCell>
        <span className="block font-medium">{submission.name}</span>
        <span className="tabular block text-xs text-muted-foreground">{submission.phone}</span>
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <span className="block">{[submission.currentLocation, experience].filter(Boolean).join(" · ") || NONE}</span>
        <span className="tabular block text-xs text-muted-foreground">
          {submission.currentCtcPaise === null ? "" : formatPaise(submission.currentCtcPaise)}
          {submission.noticePeriodDays !== null && ` · ${noticeLabel(submission.noticePeriodDays)}`}
        </span>
      </TableCell>
      <TableCell className="whitespace-nowrap">{formatBusinessDate(kolkataDay(submission.submittedAt))}</TableCell>
      <TableCell>{submission.stage ? <StageBadge stage={submission.stage} /> : <StatusBadge tone="info">Submitted</StatusBadge>}</TableCell>
      <TableCell className="max-w-56 whitespace-normal">{submission.remark ?? NONE}</TableCell>
      <TableCell>
        <ResumeCell submission={submission} />
      </TableCell>
    </TableRow>
  );
}

/** The resume's file name, or a button to add one when the first upload did not go through. */
function ResumeCell({ submission }: { submission: VendorSubmission }) {
  const upload = useUploadResume();
  const input = useRef<HTMLInputElement>(null);
  if (submission.resume) return <span className="block max-w-40 truncate text-sm">{submission.resume.fileName}</span>;

  const onPick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const problem = resumeProblem(file);
    if (problem) {
      toast.error(problem);
      return;
    }
    upload.mutate(
      { id: submission.id, file },
      { onSuccess: () => toast.success(`Resume added for ${submission.name}.`), onError: (e) => toast.error(errorMessage(e)) },
    );
  };

  return (
    <>
      <input ref={input} type="file" accept={RESUME_ACCEPT} className="sr-only" tabIndex={-1} aria-label={`Resume for ${submission.name}`} onChange={onPick} />
      <Button type="button" variant="outline" size="sm" disabled={upload.isPending} onClick={() => input.current?.click()}>
        <FileUp /> {upload.isPending ? "Uploading…" : "Add resume"}
      </Button>
    </>
  );
}
