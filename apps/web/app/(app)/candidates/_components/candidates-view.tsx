"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, findNavItem, isRecruiter } from "@fa/shared";
import { Lock, Plus, Search, Users } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { candidateCode } from "@/lib/codes";
import { formatDateTime } from "@/lib/datetime";
import { formatExperience } from "@/lib/experience";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { CandidateDetailSheet } from "./candidate-detail-sheet";
import { CandidateFormSheet } from "./candidate-form-sheet";
import { useCandidates, useOwnerOptions, type Candidate } from "./queries";
import { ViewSwitch } from "./view-switch";

const ALL = "all";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Notice periods the filter offers, in days; 0 means "can join at once". */
const NOTICE_CHOICES = [0, 15, 30, 60, 90] as const;

const NONE = <span className="text-muted-foreground">—</span>;

/**
 * Candidates: list, add, edit, archive and resume. Search, location, notice, owner (not Recruiters)
 * and page live in the URL. The API limits rows by role and scope (D-025); this only hides things.
 */
export function CandidatesView() {
  const me = useCurrentUser();
  const item = findNavItem("candidates", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <CandidateList title={item.title} purpose={item.purpose} />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function CandidateList({ title, purpose }: { title: string; purpose: string }) {
  const me = useCurrentUser();
  // A Recruiter only ever sees their own candidates, so there is nobody to filter by.
  const canFilterOwner = !isRecruiter(me.role);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const q = searchParams.get("q") ?? "";
  const location = searchParams.get("location") ?? "";
  const noticeParam = searchParams.get("notice");
  const notice = NOTICE_CHOICES.find((n) => String(n) === noticeParam);
  const ownerId = canFilterOwner ? (searchParams.get("owner") ?? undefined) : undefined;
  const page = Math.max(1, Number(searchParams.get("page")) || 1);

  // `"new"` = the add form; a candidate = its edit form.
  const [editing, setEditing] = useState<Candidate | "new" | null>(null);
  // `?candidate=<id>` (linked from a follow-up, T-410) opens that candidate's detail.
  const candidateParam = searchParams.get("candidate");
  const [openId, setOpenId] = useState<string | null>(candidateParam && UUID.test(candidateParam) ? candidateParam : null);

  const owners = useOwnerOptions(canFilterOwner);
  const { data, isPending, error, isFetching } = useCandidates({
    q: q || undefined,
    location: location || undefined,
    maxNoticePeriodDays: notice,
    ownerId,
    page,
    pageSize: DEFAULT_PAGE_SIZE,
  });

  /** Updates the URL query; an empty value removes the key. Any filter change returns to page 1. */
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
    const form = new FormData(event.currentTarget);
    setParams({ q: String(form.get("q") ?? "").trim(), location: String(form.get("location") ?? "").trim(), page: null });
  };

  const filtered = Boolean(q || location || notice !== undefined || ownerId);
  const addButton = (
    <Button onClick={() => setEditing("new")}>
      <Plus /> Add candidate
    </Button>
  );
  const actions = (
    <>
      <ViewSwitch current="list" />
      {addButton}
    </>
  );

  return (
    <>
      <PageHeader title={title} description={purpose} actions={actions} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <form role="search" onSubmit={onSearch} className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative sm:max-w-xs sm:flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input key={q} name="q" defaultValue={q} placeholder="Search name, phone, email, company or code" aria-label="Search candidates" className="pl-8" />
          </div>
          <Input
            key={location}
            name="location"
            defaultValue={location}
            placeholder="Location"
            aria-label="Filter by location"
            className="sm:w-40"
            maxLength={80}
          />
          <Select value={notice === undefined ? ALL : String(notice)} onValueChange={(v) => setParams({ notice: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-44" aria-label="Filter by notice period">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any notice period</SelectItem>
              {NOTICE_CHOICES.map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {n === 0 ? "Can join at once" : `Within ${n} days`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {canFilterOwner && (
            <Select value={ownerId ?? ALL} onValueChange={(v) => setParams({ owner: v === ALL ? null : v, page: null })}>
              <SelectTrigger className="w-full sm:w-48" aria-label="Filter by owner">
                <SelectValue placeholder="All owners" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All owners</SelectItem>
                <SelectItem value={me.id}>Me ({ROLE_LABEL[me.role]})</SelectItem>
                {owners.data?.items
                  .filter((o) => o.id !== me.id)
                  .map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      {o.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          )}
          <button type="submit" className="sr-only">
            Search
          </button>
        </form>

        {error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState
            icon={Users}
            title={filtered ? "No candidates match these filters" : "No candidates yet"}
            hint={filtered ? "Try another search, location or notice period." : "Add your first interested candidate to start building your database."}
            action={filtered ? undefined : addButton}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Candidate</TableHead>
                  <TableHead className="text-overline uppercase">Phone</TableHead>
                  <TableHead className="text-overline uppercase">Company</TableHead>
                  <TableHead className="text-overline uppercase">Experience</TableHead>
                  <TableHead className="text-overline text-right uppercase">CTC</TableHead>
                  <TableHead className="text-overline uppercase">Notice</TableHead>
                  <TableHead className="text-overline uppercase">Location</TableHead>
                  <TableHead className="text-overline uppercase">Owner</TableHead>
                  <TableHead className="text-overline uppercase">Added</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((candidate) => (
                  <TableRow key={candidate.id}>
                    <TableCell>
                      <button
                        type="button"
                        onClick={() => setOpenId(candidate.id)}
                        className="rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <span className="block font-medium hover:underline">{candidate.name}</span>
                        <span className="block text-xs text-muted-foreground">
                          <span className="font-mono">{candidateCode(candidate.code)}</span>
                          {candidate.vendor && ` · via ${candidate.vendor.name}`}
                        </span>
                      </button>
                    </TableCell>
                    <TableCell className="tabular whitespace-nowrap">{candidate.phone}</TableCell>
                    <TableCell>{candidate.currentCompany ?? NONE}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatExperience(candidate.experienceMonths) ?? NONE}</TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      {candidate.currentCtcPaise === null ? NONE : <span className="tabular">{formatPaise(candidate.currentCtcPaise)}</span>}
                      {candidate.expectedCtcPaise !== null && (
                        <span className="tabular block text-xs text-muted-foreground">Expects {formatPaise(candidate.expectedCtcPaise)}</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {candidate.noticePeriodDays === null ? NONE : candidate.noticePeriodDays === 0 ? "Immediate" : `${candidate.noticePeriodDays} days`}
                    </TableCell>
                    <TableCell>{candidate.currentLocation ?? NONE}</TableCell>
                    <TableCell>{candidate.owner.id === me.id ? `${candidate.owner.name} (you)` : candidate.owner.name}</TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{formatDateTime(candidate.createdAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
          </div>
        )}
      </div>
      <CandidateFormSheet
        candidate={editing === "new" ? null : editing}
        open={editing !== null}
        onOpenChange={(isOpen) => !isOpen && setEditing(null)}
        onSaved={(saved) => {
          // After an edit, go back to the candidate it came from.
          if (editing !== "new") setOpenId(saved.id);
          setEditing(null);
        }}
      />
      <CandidateDetailSheet
        candidateId={openId}
        onOpenChange={(isOpen) => {
          if (isOpen) return;
          setOpenId(null);
          if (candidateParam) setParams({ candidate: null });
        }}
        onEdit={(candidate) => {
          setOpenId(null);
          setEditing(candidate);
        }}
      />
    </>
  );
}
