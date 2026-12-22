"use client";

import { VENDOR_TYPE_LABEL } from "@fa/shared";
import Link from "next/link";
import { LoadError } from "@/components/patterns/load-error";
import { VendorOnboardingBadge } from "@/components/patterns/vendor-onboarding-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrentVendor } from "@/lib/vendor-session";
import { stateText } from "./my-verification";
import { usePortalVerification } from "./queries";

/**
 * The dashboard's verification status (T-2372, D-22372): the onboarding badge and what it means, with a link to the full
 * "Your verification" card on Profile. Read only, the same query as `MyVerification`. Main login only (a seat gets 403).
 */
export function VerificationSummary() {
  const { agencyName } = useCurrentVendor();
  const { data, error, isPending } = usePortalVerification();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Your verification</CardTitle>
        <CardDescription>Where {agencyName} is with checking your details.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {error ? (
          <LoadError error={error} compact />
        ) : isPending ? (
          <Skeleton className="h-12" />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <VendorOnboardingBadge state={data.onboardingState} />
              <span className="text-muted-foreground">{VENDOR_TYPE_LABEL[data.vendorType]}</span>
            </div>
            <p className="text-sm">{stateText(data.onboardingState, agencyName)}</p>
            <div>
              <Button asChild variant="outline" size="sm">
                <Link href="/vendor/profile">See details</Link>
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
