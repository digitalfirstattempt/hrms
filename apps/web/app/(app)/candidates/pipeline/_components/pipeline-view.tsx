"use client";

import { ROLE_LABEL, STAGES, canAccess, findNavItem, type Stage } from "@fa/shared";
import { Lock, Plus, Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCurrentUser } from "@/lib/session";
import { AddSubmissionSheet } from "./add-submission-sheet";
import { MoveDialog, type MoveRequest } from "./move-dialog";
import type { Submission } from "./queries";
import { StageColumn } from "./stage-column";
import { SubmissionSheet } from "./submission-sheet";

/**
 * The pipeline board inside Candidates (T-304): one column per stage in `STAGES` order, each a
 * server-paginated list. Move a candidate from a card's menu or by dragging it to another column;
 * the API logs every move. The search lives in the URL. Rows follow the caller's scope (API).
 */
export function PipelineView() {
  const me = useCurrentUser();
  const item = findNavItem("candidates", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <PipelineBoard />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function PipelineBoard() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const q = searchParams.get("q") ?? "";

  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [moving, setMoving] = useState<MoveRequest | null>(null);
  const dragged = useRef<Submission | null>(null);

  const onSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = new URLSearchParams(searchParams);
    const value = String(new FormData(event.currentTarget).get("q") ?? "").trim();
    if (value) next.set("q", value);
    else next.delete("q");
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  const dropOn = (to: Stage) => {
    const submission = dragged.current;
    dragged.current = null;
    if (submission && submission.stage !== to) setMoving({ submission, to });
  };

  return (
    <>
      <PageHeader
        title="Pipeline"
        description="Every candidate put forward for a requirement, by stage from interested to joined or dropped."
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus /> Add to pipeline
          </Button>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <form role="search" onSubmit={onSearch} className="relative sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input key={q} name="q" defaultValue={q} placeholder="Search candidate, requirement or client" aria-label="Search the pipeline" className="pl-8" />
        </form>
        <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 md:-mx-6 md:px-6" aria-label="Pipeline board">
          {STAGES.map((stage) => (
            <StageColumn
              key={stage}
              stage={stage}
              q={q || undefined}
              onOpen={(s) => setOpenId(s.id)}
              onMove={(submission, to) => setMoving({ submission, to })}
              onDragStart={(s) => {
                dragged.current = s;
              }}
              onDropHere={() => dropOn(stage)}
            />
          ))}
        </div>
      </div>
      <AddSubmissionSheet
        open={adding}
        onOpenChange={setAdding}
        onSaved={(saved) => {
          setAdding(false);
          setOpenId(saved.id);
        }}
      />
      <SubmissionSheet
        submissionId={openId}
        onOpenChange={(isOpen) => !isOpen && setOpenId(null)}
        onMove={(submission) => {
          const to = STAGES.find((s) => s !== submission.stage);
          if (to) setMoving({ submission, to });
        }}
      />
      <MoveDialog request={moving} onOpenChange={(isOpen) => !isOpen && setMoving(null)} />
    </>
  );
}
