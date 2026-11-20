"use client";

import { DEFAULT_PAGE_SIZE, type SettingDefinition } from "@fa/shared";
import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Pager } from "@/components/patterns/pager";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { displayValue } from "./format";
import { useAppSettingChanges } from "./queries";

/**
 * A setting's "Changes" (T-2212, on T-2154's `app_setting_changes`, D-22154c): each save, who and when, the value
 * before and the value it became. Read only once the Owner opens it. Text settings show both texts whole.
 */
export function SettingChanges({ settingKey, def }: { settingKey: string; def: SettingDefinition }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const { data, error, isPending } = useAppSettingChanges(settingKey, page, DEFAULT_PAGE_SIZE, open);
  const isText = def.type === "text";

  return (
    <details className="mt-1" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer">Changes</summary>
      {!open ? null : error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <p className="mt-1">Loading…</p>
      ) : data.items.length === 0 ? (
        <p className="mt-1">Never changed.</p>
      ) : (
        <div className="mt-2 grid gap-2">
          <ul className="grid gap-2">
            {data.items.map((change) => (
              <li key={change.id} className="grid gap-1 rounded-md border px-3 py-2 text-foreground">
                {isText ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <TextValue heading="Before" text={displayValue(def, change.fromValue)} />
                    <TextValue heading="After" text={displayValue(def, change.toValue)} />
                  </div>
                ) : (
                  <span>
                    <span className="text-muted-foreground">From </span>
                    {displayValue(def, change.fromValue)}
                    <span className="text-muted-foreground"> to </span>
                    {displayValue(def, change.toValue)}
                  </span>
                )}
                <span className="tabular text-muted-foreground">
                  {change.changedBy.name} · {formatDateTimeWithYear(change.createdAt)}
                </span>
              </li>
            ))}
          </ul>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </div>
      )}
    </details>
  );
}

function TextValue({ heading, text }: { heading: string; text: string }) {
  return (
    <div className="min-w-0">
      <span className="text-overline uppercase text-muted-foreground">{heading}</span>
      <p className="whitespace-pre-wrap break-words">{text}</p>
    </div>
  );
}
