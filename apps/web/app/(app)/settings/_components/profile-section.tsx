"use client";

import { ROLE_LABEL, isOwner } from "@fa/shared";
import { LoadError } from "@/components/patterns/load-error";
import { Skeleton } from "@/components/ui/skeleton";
import { shiftLabel } from "@/app/(app)/attendance/_components/format";
import { useCurrentUser } from "@/lib/session";
import { useProfile, type Profile } from "./queries";

/**
 * "Your profile" (T-787): who the signed-in person is in the directory, read-only. The Owner changes a person's
 * role, reporting line and shift on Employees, so none of it is editable here.
 */
export function ProfileSection() {
  const { id, role } = useCurrentUser();
  const { data, error, isPending, refetch } = useProfile(id);
  return (
    <section aria-labelledby="profile-heading" className="grid gap-4">
      <div>
        <h2 id="profile-heading" className="text-xl font-semibold tracking-tight">
          Your profile
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">How you appear in the directory. {isOwner(role) ? "Change your name or shift in Employees." : "Ask the Owner or your manager to change your name, role, reporting line or shift."}</p>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-48 rounded-xl" />
      ) : (
        <ProfileDetails profile={data} />
      )}
    </section>
  );
}

function ProfileDetails({ profile }: { profile: Profile }) {
  const rows: [string, string][] = [
    ["Name", profile.name],
    ["Email", profile.email],
    ["Role", ROLE_LABEL[profile.role]],
    ["Reports to", profile.reportsTo ? `${profile.reportsTo.name} (${ROLE_LABEL[profile.reportsTo.role]})` : "No one"],
    ["Shift", profile.shiftStart && profile.shiftEnd ? `${shiftLabel(profile.shiftStart, profile.shiftEnd)} India time` : "No shift"],
  ];
  return (
    <dl className="grid gap-x-6 gap-y-4 rounded-xl border bg-card p-4 sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="mt-0.5 break-words font-medium">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
