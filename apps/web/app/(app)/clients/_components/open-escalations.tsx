"use client";

import { Siren } from "lucide-react";
import { useState } from "react";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { clientCode } from "@/lib/codes";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { useOpenEscalations } from "./queries";

const PAGE_SIZE = 5;

/**
 * The open escalations of every client the caller may see (the Owner all, a Manager their own),
 * above the clients list; a row opens its client. Renders nothing while there are none (D-115).
 */
export function OpenEscalations({ onOpenClient }: { onOpenClient: (clientId: string) => void }) {
  const [page, setPage] = useState(1);
  const { data, error } = useOpenEscalations(page, PAGE_SIZE);
  useClampPage(data, setPage);

  if (error) return <LoadError error={error} compact />;
  if (!data || data.total === 0) return null;

  return (
    <section aria-labelledby="open-escalations" className="grid gap-2 rounded-xl border border-danger/30 bg-danger-soft/40 p-4">
      <h2 id="open-escalations" className="flex items-center gap-2 text-sm font-medium text-danger">
        <Siren className="size-4" /> {data.total} open {data.total === 1 ? "escalation" : "escalations"}
      </h2>
      <ul className="grid gap-2">
        {data.items.map((escalation) => (
          <li key={escalation.id}>
            <button
              type="button"
              onClick={() => onOpenClient(escalation.client.id)}
              className="grid w-full gap-0.5 rounded-md border bg-card px-3 py-2 text-left text-sm outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="font-medium">
                {escalation.client.name} <span className="font-mono text-xs font-normal text-muted-foreground">{clientCode(escalation.client.code)}</span>
              </span>
              <span className="line-clamp-2 break-words">{escalation.note}</span>
              <span className="text-xs text-muted-foreground">
                Raised by {escalation.raisedBy.name} · {formatDateTimeWithYear(escalation.createdAt)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {data.total > PAGE_SIZE && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </section>
  );
}
