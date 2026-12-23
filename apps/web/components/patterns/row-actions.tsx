"use client";

import Link from "next/link";
import { Archive, ClipboardList, Eye, Pencil, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** One row action: a link (`href`) or a handler (`onClick`). */
export type RowAction = { href: string; onClick?: never } | { onClick: () => void; href?: never };

type Kind = "view" | "form" | "edit" | "archive";

const ACTIONS: { kind: Kind; verb: string; icon: LucideIcon }[] = [
  { kind: "view", verb: "View", icon: Eye },
  { kind: "form", verb: "Client form", icon: ClipboardList },
  { kind: "edit", verb: "Edit", icon: Pencil },
  { kind: "archive", verb: "Archive", icon: Archive },
];

/**
 * The last cell of a table row (PT-6, T-2384): icon buttons for view, client form (T-2509), edit and archive in that order, each with a
 * tooltip and an aria-label that names the row ("View Deepa"). Pass any subset; none renders nothing. Archive opens the
 * page's own confirm dialog (`ArchiveDialog`) through `onClick`; the role check stays in the page and the API.
 */
export function RowActions({ name, view, form, edit, archive }: { name: string; view?: RowAction; form?: RowAction; edit?: RowAction; archive?: RowAction }) {
  const given = { view, form, edit, archive };
  const shown = ACTIONS.filter((a) => given[a.kind]);
  if (shown.length === 0) return null;
  return (
    <div className="flex items-center justify-end gap-0.5">
      {shown.map(({ kind, verb, icon: Icon }) => {
        const action = given[kind]!;
        const aria = `${verb} ${name}`;
        const className = cn("size-8 text-muted-foreground hover:text-foreground", kind === "archive" && "hover:text-danger");
        return (
          <Tooltip key={kind}>
            <TooltipTrigger asChild>
              {action.href !== undefined ? (
                <Button variant="ghost" size="icon" className={className} asChild>
                  <Link href={action.href} aria-label={aria}>
                    <Icon aria-hidden="true" />
                  </Link>
                </Button>
              ) : (
                <Button variant="ghost" size="icon" className={className} aria-label={aria} onClick={action.onClick}>
                  <Icon aria-hidden="true" />
                </Button>
              )}
            </TooltipTrigger>
            <TooltipContent>{verb}</TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
