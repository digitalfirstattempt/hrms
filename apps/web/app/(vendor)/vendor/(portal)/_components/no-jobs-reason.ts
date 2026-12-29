"use client";

import { useCurrentVendor } from "@/lib/vendor-session";
import { usePortalVerification } from "./queries";

/**
 * Why a vendor sees no jobs, when the reason is its own approval (T-2567): the portal lists none until the agency approves
 * the vendor. Undefined once approved and while it loads, so the screen keeps its usual hint. A recruiter seat may not read
 * the verification (403), so it is told the general rule.
 */
export function useNoJobsReason(): string | undefined {
  const { agencyName, isMain } = useCurrentVendor();
  const state = usePortalVerification(isMain).data?.onboardingState;
  if (!isMain) return `Jobs ${agencyName} shares with your agency show up here, once ${agencyName} has approved your agency.`;
  if (!state || state === "APPROVED") return undefined;
  if (state === "REJECTED") return `Your registration was not approved, so no jobs are shown. Contact ${agencyName} to find out more.`;
  if (state === "NOT_SUBMITTED") return "Jobs show up here once you are approved. Submit your registration for approval on your Profile page.";
  return `Jobs show up here once ${agencyName} approves you. Your registration is still being reviewed.`;
}
