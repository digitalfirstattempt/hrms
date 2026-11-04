"use client";

import { CLIENT_CONTACT_FUNCTIONS, CLIENT_CONTACT_FUNCTION_LABEL } from "@fa/shared";
import { Mail, Phone } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadError } from "@/components/patterns/load-error";
import { StatusBadge } from "@/components/patterns/status-badge";
import { useClientContacts } from "./queries";

/**
 * Who to call at a client, by function (HR, Finance, ...) and escalation level: level 1 first,
 * level 3 last (T-834, F-101, D-230). Hidden while the client has no contacts.
 */
export function EscalationMatrix({ clientId }: { clientId: string }) {
  const { data, isPending, error } = useClientContacts(clientId, 1, "escalation");
  if (error) return <LoadError error={error} compact />;
  if (isPending) return <Skeleton className="h-16" />;
  if (data.items.length === 0) return null;
  return (
    <div aria-label="Escalation matrix" role="group" className="grid gap-3 rounded-xl border bg-card p-3">
      <h4 className="text-sm font-medium">Escalation matrix</h4>
      {CLIENT_CONTACT_FUNCTIONS.map((fn) => {
        const rows = data.items.filter((c) => c.function === fn);
        if (rows.length === 0) return null;
        return (
          <section key={fn} aria-label={CLIENT_CONTACT_FUNCTION_LABEL[fn]} className="grid gap-1.5">
            <p className="text-overline text-muted-foreground uppercase">{CLIENT_CONTACT_FUNCTION_LABEL[fn]}</p>
            <ol className="grid gap-1.5">
              {rows.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <StatusBadge tone={c.escalationLevel === 1 ? "success" : c.escalationLevel === 2 ? "warning" : "danger"}>{`Level ${c.escalationLevel}`}</StatusBadge>
                  <span className="font-medium">{c.name}</span>
                  {c.phone && (
                    <a href={`tel:${c.phone}`} className="inline-flex items-center gap-1 text-xs hover:underline">
                      <Phone className="size-3.5 text-muted-foreground" />
                      {c.phone}
                    </a>
                  )}
                  {c.email && (
                    <a href={`mailto:${c.email}`} className="inline-flex min-w-0 items-center gap-1 break-all text-xs hover:underline">
                      <Mail className="size-3.5 shrink-0 text-muted-foreground" />
                      {c.email}
                    </a>
                  )}
                </li>
              ))}
            </ol>
          </section>
        );
      })}
    </div>
  );
}
