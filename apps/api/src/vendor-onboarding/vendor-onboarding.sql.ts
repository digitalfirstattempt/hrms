import { isOwner } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { vendorScopeSql } from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;

/**
 * The onboarding state of a vendor row aliased `v` (T-878, D-402). The one place the rule is written: the tracker list,
 * its counts and the vendor's own page all read this expression, so they cannot disagree.
 *
 * Approved and Rejected are the review's own status. While the review is open, a document request waiting for a corrected
 * file makes it Correction asked; otherwise it is In verification once started, else Submitted. A request that is merely
 * Requested or Submitted does not change the state: the vendor is not being asked to redo anything.
 */
export const VENDOR_ONBOARDING_STATE_SQL = Prisma.sql`CASE
  WHEN v."verificationStatus" = 'APPROVED' THEN 'APPROVED'
  WHEN v."verificationStatus" = 'REJECTED' THEN 'REJECTED'
  WHEN EXISTS (
    SELECT 1 FROM "vendor_document_requests" r
    WHERE r."vendorId" = v."id" AND r."status" = 'CORRECTION_NEEDED'
  ) THEN 'CORRECTION'
  WHEN v."verificationStatus" = 'IN_VERIFICATION' THEN 'IN_VERIFICATION'
  ELSE 'SUBMITTED'
END`;

/**
 * Drafts the caller may see, as a condition on `d`: the Owner every draft, a Manager their own. Same cases as
 * `draftScope` in `vendors/vendor-drafts.service.ts`; change both together.
 */
function draftScopeSql(caller: Caller): Prisma.Sql {
  return isOwner(caller.role)
    ? Prisma.sql`TRUE`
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
      u."name" AS "ownerName", v."createdAt" AS "startedAt"
    FROM (
      SELECT * FROM "vendors" WHERE "archivedAt" IS NULL AND ${vendorScopeSql(caller)}
    ) v
    JOIN "users" u ON u."id" = v."ownerId"
    UNION ALL
    SELECT 'DRAFT'::text, d."id", NULL::int,
      COALESCE(NULLIF(BTRIM(d."data"->>'name'), ''), 'Untitled draft'),
      NULLIF(BTRIM(d."data"->>'city'), ''),
      CASE WHEN d."data"->>'vendorType' IN ('FREELANCER', 'AGENCY') THEN d."data"->>'vendorType' END,
      'DRAFT'::text, u."name", d."createdAt"
    FROM "vendor_onboarding_drafts" d
    JOIN "users" u ON u."id" = d."ownerId"
    WHERE d."submittedAt" IS NULL AND d."discardedAt" IS NULL AND d."expiresAt" > ${now}
      AND ${draftScopeSql(caller)}
  )`;
}
