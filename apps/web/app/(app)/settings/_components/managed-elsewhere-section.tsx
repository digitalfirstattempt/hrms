"use client";

import { findNavItem } from "@fa/shared";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";

/** Settings that belong to a record, so they live on that record's page: the slug and what the Owner finds there. */
const ELSEWHERE = [
  { slug: "employees", what: "Roles, reporting lines, each person's shift and login window, company assets." },
  { slug: "performance", what: "Monthly targets for each recruiter, and rewards." },
  { slug: "vendors", what: "Each vendor's payout terms and the day a payout falls due." },
  { slug: "clients", what: "Each client's billing terms and contract dates." },
  { slug: "policies", what: "The company policies people confirm they have read." },
] as const;

/**
 * "Managed elsewhere" (T-786): a setting that is per person, client or vendor is edited on that record, not
 * here. This list is the way to it from Settings, so the Owner has one place to start.
 */
export function ManagedElsewhereSection() {
  return (
    <section aria-labelledby="managed-elsewhere-heading" className="grid gap-4">
      <div>
        <h2 id="managed-elsewhere-heading" className="text-xl font-semibold tracking-tight">
          Managed elsewhere
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">These are set on the person, client or vendor they belong to.</p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {ELSEWHERE.map(({ slug, what }) => (
          <li key={slug}>
            <Link href={`/${slug}`} className="flex h-full items-start justify-between gap-3 rounded-xl border bg-card p-4 transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              <span className="min-w-0">
                <span className="block font-medium">{findNavItem(slug)?.title ?? slug}</span>
                <span className="mt-1 block text-sm text-muted-foreground">{what}</span>
              </span>
              <ArrowUpRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
