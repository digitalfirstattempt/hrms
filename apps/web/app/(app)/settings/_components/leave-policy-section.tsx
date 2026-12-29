"use client";

import { HolidaysCard } from "./holidays-card";
import { LeavePolicyLogCard } from "./leave-policy-log-card";
import { LeaveTypesCard } from "./leave-types-card";
import { WeeklyOffOverridesCard } from "./weekly-off-overrides-card";
import { WeeklyOffsCard } from "./weekly-offs-card";

/**
 * Owner-only "Leave policy" (T-419, D-078): the leave types, the holidays and the weekly offs the rest of the
 * agency's leave follows. It sits beside Configuration because these are lists, not single values. Every
 * change is logged by the API and shown in the change log card at the end (T-762).
 */
export function LeavePolicySection() {
  return (
    <section aria-labelledby="leave-policy-heading" className="grid gap-4">
      <div>
        <h2 id="leave-policy-heading" className="text-xl font-semibold tracking-tight">
          Leave policy
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Leave days skip weekly offs and holidays. Only the Owner sees and changes these.
        </p>
      </div>
      <WeeklyOffsCard />
      <WeeklyOffOverridesCard />
      <LeaveTypesCard />
      <HolidaysCard />
      <LeavePolicyLogCard />
    </section>
  );
}
