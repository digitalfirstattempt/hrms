import { isOwner, type VendorOnboardingState } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { vendorScopeSql } from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

/**
 * The onboarding state of a vendor row aliased `v` (T-878, D-402). The one place the rule is written: the tracker list,
 * its counts and the vendor's own page all read this expression, so they cannot disagree.
 *
 * Not submitted is a self-registered vendor that has not pressed Submit for approval (T-2067, D-2290). Approved and
 * Rejected are the review's own status. While the review is open, a document request waiting for a corrected
 * file makes it Correction asked; otherwise it is In verification once the review has started, else Submitted. A review
 * has started when its status says so, or when it was reopened: `PENDING_REVIEW` with a logged start, step decision or
 * rejection, or with a step that is not Not checked (reopen keeps the step results), is still In verification, not
 * Submitted. A request that is merely Requested or Submitted does not change the state (the tracker counts the ones
 * waiting on the vendor beside it, `WAITING_ON_VENDOR_SQL`).
 */
export const VENDOR_ONBOARDING_STATE_SQL = Prisma.sql`CASE
  WHEN v."verificationStatus" = 'NOT_SUBMITTED' THEN 'NOT_SUBMITTED'
  WHEN v."verificationStatus" = 'APPROVED' THEN 'APPROVED'
  WHEN v."verificationStatus" = 'REJECTED' THEN 'REJECTED'
  WHEN EXISTS (
    SELECT 1 FROM "vendor_document_requests" r
    WHERE r."vendorId" = v."id" AND r."status" = 'CORRECTION_NEEDED'
  ) THEN 'CORRECTION'
  WHEN v."verificationStatus" = 'IN_VERIFICATION' THEN 'IN_VERIFICATION'
  WHEN EXISTS (
    SELECT 1 FROM "vendor_verification_events" e
    WHERE e."vendorId" = v."id" AND e."kind" IN ('STARTED', 'STEP_VERIFIED', 'STEP_FAILED', 'REJECTED')
  ) OR EXISTS (
    SELECT 1 FROM "vendor_verification_steps" st
    WHERE st."vendorId" = v."id" AND st."status" <> 'PENDING'
  ) THEN 'IN_VERIFICATION'
  ELSE 'SUBMITTED'
END`;

/**
 * One vendor's onboarding state, read with `VENDOR_ONBOARDING_STATE_SQL` (D-402): the tracker's page for a vendor and the
 * vendor's own portal read it here (T-1260, D-652). It checks no scope: the caller names a vendor it has already
 * authorised (`vendorScope` for staff, the session's own id for the portal). `null` when no such vendor row exists.
 */
export async function vendorOnboardingState(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  vendorId: string,
): Promise<VendorOnboardingState | null> {
  const rows = await db.$queryRaw<{ state: VendorOnboardingState }[]>(
    Prisma.sql`SELECT ${VENDOR_ONBOARDING_STATE_SQL} AS "state" FROM "vendors" v WHERE v."id" = ${vendorId}`,
  );
  return rows[0]?.state ?? null;
}

/** Document requests of vendor `v` that wait on the vendor: asked for and not sent, or sent back for correction. */
export const WAITING_ON_VENDOR_SQL = Prisma.sql`(
  SELECT COUNT(*)::int FROM "vendor_document_requests" w
  WHERE w."vendorId" = v."id" AND w."status" IN ('REQUESTED', 'CORRECTION_NEEDED')
)`;

/**
 * Drafts the caller may see, as a condition on `d` and its owner `u`: the Owner every draft of the agency, a Manager
 * their own. Same cases as `draftScope` in `vendors/vendor-drafts.service.ts`; change both together. A draft a vendor
 * saved on the agency's public page (T-2150a, D-22150a) is owned by the agency's Owner, so only an Owner sees it.
 */
function draftScopeSql(caller: Caller): Prisma.Sql {
  return isOwner(caller.role)
    ? Prisma.sql`u."agencyId" = ${caller.agencyId}`
    : Prisma.sql`d."ownerId" = ${caller.id}`;
}

/**
 * The tracker's rows as a `WITH tracker AS (...)` prefix: every live vendor in the caller's `vendorScope` and every open
 * draft they may see (not submitted, not discarded, not idle past its expiry), one shape. Prisma cannot page two tables
 * together, hence the SQL union (the billable list does the same). A draft's name, city and type are what was typed.
 */
export function trackerCte(caller: Caller, now: Date): Prisma.Sql {
  return Prisma.sql`WITH tracker AS (
    SELECT 'VENDOR'::text AS "kind", v."id", v."code", v."name", v."city",
      v."vendorType"::text AS "vendorType",
      ${VENDOR_ONBOARDING_STATE_SQL} AS "state",
      u."name" AS "ownerName", COALESCE(dr."createdAt", v."createdAt") AS "startedAt",
      v."status"::text AS "vendorStatus", ${WAITING_ON_VENDOR_SQL} AS "waitingOnVendor",
      FALSE AS "savedByVendor"
    FROM (
      SELECT * FROM "vendors" WHERE "archivedAt" IS NULL AND ${vendorScopeSql(caller)}
    ) v
    JOIN "users" u ON u."id" = v."ownerId"
    LEFT JOIN "vendor_onboarding_drafts" dr ON dr."vendorId" = v."id"
    UNION ALL
    SELECT 'DRAFT'::text, d."id", NULL::int,
      COALESCE(NULLIF(BTRIM(d."data"->>'name'), ''), 'Untitled draft'),
      NULLIF(BTRIM(d."data"->>'city'), ''),
      CASE WHEN d."data"->>'vendorType' IN ('FREELANCER', 'AGENCY') THEN d."data"->>'vendorType' END,
      'DRAFT'::text, u."name", d."createdAt", NULL::text, 0::int,
      d."publicPageAgencyId" IS NOT NULL
    FROM "vendor_onboarding_drafts" d
    JOIN "users" u ON u."id" = d."ownerId"
    WHERE d."submittedAt" IS NULL AND d."discardedAt" IS NULL AND d."expiresAt" > ${now}
      -- A vendor's own saved registration on a shared link (T-2150, D-2430) stays off the tracker. One saved on the
      -- agency's public page belongs to the agency and shows to its Owner, marked as the vendor's (T-2150a, D-22150a).
      AND d."registrationLinkId" IS NULL
      AND ${draftScopeSql(caller)}
  )`;
}
