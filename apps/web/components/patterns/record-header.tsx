"use client";

import { ChevronDown, type LucideIcon } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type RecordContact = {
  icon: LucideIcon;
  /** What the text is ("Phone", "Recruiter"), read out before it. */
  label: string;
  /** Empty or missing: the item is left out. */
  text?: string | null;
};

export type RecordKpi = {
  label: string;
  value: React.ReactNode;
  /** Tints the tile: the record's current status tile. */
  highlight?: boolean;
};

export type RecordMoreAction = {
  label: string;
  onSelect: () => void;
  destructive?: boolean;
  disabled?: boolean;
};

/** At most this many KPI tiles show; PT-11 asks for 2 to 4. */
export const MAX_RECORD_KPIS = 4;

/** Up to two letters for an avatar without a picture: "Deepa Rao" is "DR", "deepa" is "D", blank is "?". */
export function initials(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
  return letters || "?";
}

type RecordHeaderProps = {
  name: string;
  /** The status pill beside the name (`StatusBadge` or a module badge). */
  status?: React.ReactNode;
  /** Human code, shown in mono ("CAND-0001"). */
  code?: string | null;
  /** The record's kind ("Hiring partner · Agency"). */
  type?: string | null;
  /** Logo or photo; the initials show without it or while it loads. */
  imageUrl?: string | null;
  contacts?: RecordContact[];
  kpis?: RecordKpi[];
  /** The secondary action ("View documents"), an outline `Button`. */
  secondaryAction?: React.ReactNode;
  /** The one primary action ("Edit"). */
  primaryAction?: React.ReactNode;
  /** Rows of the "More actions" menu; no rows, no menu. */
  moreActions?: RecordMoreAction[];
};

/**
 * The header card of a detail page (PT-11, T-2385, D-22385): avatar or initials, name and status, "code · type",
 * a row of contact items with icons, up to four KPI tiles on the right (one may be highlighted) and the actions.
 * It only renders: the page passes values and handlers.
 */
export function RecordHeader({
  name,
  status,
  code,
  type,
  imageUrl,
  contacts = [],
  kpis = [],
  secondaryAction,
  primaryAction,
  moreActions = [],
}: RecordHeaderProps) {
  const subtitle = [code, type].filter((part): part is string => Boolean(part));
  const shownContacts = contacts.filter((contact) => Boolean(contact.text));
  const shownKpis = kpis.slice(0, MAX_RECORD_KPIS);
  const hasActions = Boolean(secondaryAction || primaryAction || moreActions.length > 0);
  return (
    <Card className="gap-0 py-0">
      <CardContent className="flex flex-col gap-4 p-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex min-w-0 gap-4">
          <Avatar className="size-14 rounded-xl after:rounded-xl">
            {imageUrl && <AvatarImage src={imageUrl} alt="" className="rounded-xl" />}
            <AvatarFallback className="rounded-xl bg-primary-soft text-lg font-semibold text-primary">{initials(name)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-xl font-semibold">{name}</h1>
              {status}
            </div>
            {subtitle.length > 0 && (
              <p className="text-sm text-muted-foreground">
                {code && <span className="font-mono">{code}</span>}
                {code && type && " · "}
                {type}
              </p>
            )}
            {shownContacts.length > 0 && (
              <ul aria-label="Contact" className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-sm text-muted-foreground">
                {shownContacts.map(({ icon: Icon, label, text }) => (
                  <li key={label} className="flex min-w-0 items-center gap-1.5">
                    <Icon className="size-4 shrink-0" aria-hidden="true" />
                    <span className="sr-only">{label}: </span>
                    <span className="truncate">{text}</span>
                  </li>
                ))}
              </ul>
            )}
            {hasActions && (
              <div className="flex flex-wrap items-center gap-2 pt-2">
                {secondaryAction}
                {primaryAction}
                {moreActions.length > 0 && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline">
                        More actions
                        <ChevronDown aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {moreActions.map((action) => (
                        <DropdownMenuItem
                          key={action.label}
                          variant={action.destructive ? "destructive" : "default"}
                          disabled={action.disabled}
                          onSelect={action.onSelect}
                        >
                          {action.label}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            )}
          </div>
        </div>
        {shownKpis.length > 0 && (
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:shrink-0">
            {shownKpis.map((kpi) => (
              <div
                key={kpi.label}
                data-highlight={kpi.highlight ? "" : undefined}
                className={cn(
                  "min-w-24 rounded-lg border px-3 py-2",
                  kpi.highlight ? "border-primary/40 bg-primary-soft/60" : "bg-muted/40",
                )}
              >
                <dt className="text-xs text-muted-foreground">{kpi.label}</dt>
                <dd className={cn("tabular text-base font-semibold", kpi.highlight && "text-primary")}>{kpi.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </CardContent>
    </Card>
  );
}
