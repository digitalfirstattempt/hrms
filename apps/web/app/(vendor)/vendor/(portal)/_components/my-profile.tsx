"use client";

import { VENDOR_SPECIALTY_LABEL } from "@fa/shared";
import { LoadError } from "@/components/patterns/load-error";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrentVendor } from "@/lib/vendor-session";
import { usePortalProfile } from "./queries";

const NOT_STATED = <span className="text-muted-foreground">Not stated</span>;

/** "Your sourcing profile" (T-960, D-408): the vendor's own specialties, preferred cities and sourcing capacity as the agency has them. Read only; to change them the vendor contacts the agency. */
export function MyProfile() {
  const { agencyName } = useCurrentVendor();
  const { data, error, isPending } = usePortalProfile();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Your sourcing profile</CardTitle>
        <CardDescription>What {agencyName} has on record about the hiring you do. To change it, contact {agencyName}.</CardDescription>
      </CardHeader>
      <CardContent>
        {error ? (
          <LoadError error={error} compact />
        ) : isPending ? (
          <Skeleton className="h-20" />
        ) : (
          <dl className="grid gap-4 text-sm sm:grid-cols-3">
            <div className="grid gap-1">
              <dt className="text-muted-foreground">Specialties</dt>
              <dd className="flex flex-wrap gap-1.5">
                {data.specialties.length > 0 ? data.specialties.map((s) => <Badge key={s} variant="secondary">{VENDOR_SPECIALTY_LABEL[s]}</Badge>) : NOT_STATED}
              </dd>
            </div>
            <div className="grid gap-1">
              <dt className="text-muted-foreground">Preferred cities</dt>
              <dd className="flex flex-wrap gap-1.5">
                {data.preferredCities.length > 0 ? data.preferredCities.map((c) => <Badge key={c} variant="outline">{c}</Badge>) : NOT_STATED}
              </dd>
            </div>
            <div className="grid gap-1">
              <dt className="text-muted-foreground">Sourcing capacity</dt>
              <dd>{data.sourcingCapacity === null ? NOT_STATED : `${data.sourcingCapacity} ${data.sourcingCapacity === 1 ? "candidate" : "candidates"} a month`}</dd>
            </div>
          </dl>
        )}
      </CardContent>
    </Card>
  );
}
