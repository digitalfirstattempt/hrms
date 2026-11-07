import { isVendorApproved } from '@fa/shared';
import type { VendorSession } from '../auth/vendor-session.js';
import { vendorRequirementScope } from '../common/data-scope.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * What the visibility rule decides for one vendor at one moment (T-883, D-360): `cutoff` is the
 * latest publication time a published job may have and still be shown (`null` = no window for this
 * vendor: rule off, or a priority vendor).
 */
export type VendorAccess = { cutoff: Date | null };

/**
 * A requirement the vendor may see: shared with it, open, approved (D-234), not archived, client not archived (D-051,
 * D-016). A vendor whose own review is not approved sees none (T-846, D-295), published jobs included.
 *
 * A job assigned to the vendor by name is always shown. A job that is only published is shown by
 * the first of: this vendor's own override (show now / hold), the job-wide override, the head-start
 * window (`access.cutoff`, D-360, D-361). Never call it without the vendor's `VendorAccess`
 * (`VendorVisibilityService.visibleWhere` builds both).
 */
/**
 * The jobs shared with the vendor (assigned or published), open, approved, not archived, client not archived, before the
 * visibility rule: what `visibleTo` shows when no window or override applies. A job in this set but not in `visibleTo`
 * is held back (D-360, D-361).
 */
export function sharedAndOpen(
  vendor: Pick<VendorSession, 'id' | 'agencyId' | 'verificationStatus'>,
): Prisma.RequirementWhereInput {
  if (!isVendorApproved(vendor.verificationStatus)) return { id: { in: [] } };
  return {
    AND: [
      vendorRequirementScope(vendor),
      { archivedAt: null },
      { status: 'OPEN' },
      { approvalStatus: 'APPROVED' },
      { client: { archivedAt: null } },
    ],
  };
}

export function visibleTo(
  vendor: Pick<VendorSession, 'id' | 'agencyId' | 'verificationStatus'>,
  access: VendorAccess,
): Prisma.RequirementWhereInput {
  if (!isVendorApproved(vendor.verificationStatus)) return { id: { in: [] } };
  const windowOpen: Prisma.RequirementWhereInput = access.cutoff
    ? { OR: [{ publishedAt: null }, { publishedAt: { lte: access.cutoff } }] }
    : {};
  const publishedShown: Prisma.RequirementWhereInput = {
    publishedToVendors: true,
    OR: [
      {
        visibilityOverrides: {
          some: { vendorId: vendor.id, mode: 'FORCE_VISIBLE' },
        },
      },
      {
        AND: [
          { visibilityOverrides: { none: { vendorId: vendor.id } } },
          {
            OR: [
              {
                visibilityOverrides: {
                  some: { vendorId: null, mode: 'FORCE_VISIBLE' },
                },
              },
              {
                AND: [
                  {
                    visibilityOverrides: {
                      none: { vendorId: null, mode: 'HOLD' },
                    },
                  },
                  windowOpen,
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  return {
    AND: [
      vendorRequirementScope(vendor),
      {
        OR: [
          { vendorAssignments: { some: { vendorId: vendor.id } } },
          publishedShown,
        ],
      },
      { archivedAt: null },
      { status: 'OPEN' },
      { approvalStatus: 'APPROVED' },
      { client: { archivedAt: null } },
    ],
  };
}
