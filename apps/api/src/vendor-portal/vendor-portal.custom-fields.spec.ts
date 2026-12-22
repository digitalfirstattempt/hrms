import type { VendorSession } from '../auth/vendor-session.js';
import type { CandidatesService } from '../candidates/candidates.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SubmissionsService } from '../submissions/submissions.service.js';
import type { VendorVisibilityService } from '../vendor-visibility/vendor-visibility.service.js';
import { VendorPortalService } from './vendor-portal.service.js';

const vendor: VendorSession = {
  id: 'vendor-1',
  agencyId: '00000000-0000-4000-8000-000000000001',
  agencyName: 'Kumar Staffing',
  code: 7,
  name: 'Deepa Staffing',
  contactName: 'Deepa',
  email: 'deepa@agency.example',
  userId: 'vu-1',
  isMain: true,
  ownerId: 'mgr-1',
  verificationStatus: 'APPROVED',
};

/** The vendor row as stored: the staff-side custom values sit next to the three profile columns. */
const stored: Record<string, unknown> = {
  specialties: ['IT'],
  preferredCities: ['Pune'],
  sourcingCapacity: 40,
  customFields: { 'f-secret': 'staff only' },
};

// T-2423 (D-22407): the vendor portal never carries the vendor's custom values.
describe('vendor portal and vendor custom fields', () => {
  // Answers like Prisma: only the columns the `select` names.
  const findUniqueOrThrow = vi.fn((args: { select: Record<string, unknown> }) =>
    Promise.resolve(
      Object.fromEntries(
        Object.keys(args.select).map((key) => [key, stored[key]]),
      ),
    ),
  );
  const prisma = { vendor: { findUniqueOrThrow } };
  const service = new VendorPortalService(
    prisma as unknown as PrismaService,
    {} as CandidatesService,
    {} as SubmissionsService,
    {} as VendorVisibilityService,
  );

  it('the profile response has no customFields key even when the row holds values', async () => {
    const profile = await service.profile(vendor);
    expect(profile).toEqual({
      specialties: ['IT'],
      preferredCities: ['Pune'],
      sourcingCapacity: 40,
    });
    expect(profile).not.toHaveProperty('customFields');
  });

  it('selects only this vendor’s three profile columns, never customFields', async () => {
    await service.profile(vendor);
    expect(findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: vendor.id },
      select: {
        specialties: true,
        preferredCities: true,
        sourcingCapacity: true,
      },
    });
  });
});
