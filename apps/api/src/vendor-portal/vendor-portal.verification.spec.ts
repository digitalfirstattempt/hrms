import { NotFoundException } from '@nestjs/common';
import { VENDOR_VERIFICATION_STEPS } from '@fa/shared';
import { vi } from 'vitest';
import type { VendorSession } from '../auth/vendor-session.js';
import type { CandidatesService } from '../candidates/candidates.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SubmissionsService } from '../submissions/submissions.service.js';
import type { VendorVisibilityService } from '../vendor-visibility/vendor-visibility.service.js';
import { VendorPortalService } from './vendor-portal.service.js';

vi.mock('../vendor-onboarding/vendor-onboarding.sql.js', () => ({
  vendorOnboardingState: vi.fn(),
}));
import { vendorOnboardingState } from '../vendor-onboarding/vendor-onboarding.sql.js';

const vendor: VendorSession = {
  id: 'vendor-1',
  agencyId: '00000000-0000-4000-8000-000000000001',
  code: 7,
  name: 'Deepa Staffing',
  contactName: 'Deepa',
  email: 'deepa@agency.example',
  ownerId: 'manager-1',
  verificationStatus: 'APPROVED',
  userId: 'login-1',
  isMain: true,
};

function build(row: object) {
  const prisma = { vendor: { findUniqueOrThrow: vi.fn().mockResolvedValue(row) } };
  const svc = new VendorPortalService(
    prisma as unknown as PrismaService,
    {} as CandidatesService,
    {} as SubmissionsService,
    {} as VendorVisibilityService,
  );
  return { svc, prisma };
}

describe('VendorPortalService.verification', () => {
  it("reads only the signed-in vendor's own review and onboarding state", async () => {
    vi.mocked(vendorOnboardingState).mockResolvedValue('IN_VERIFICATION' as never);
    const { svc, prisma } = build({
      vendorType: 'AGENCY',
      verificationStatus: 'IN_VERIFICATION',
      verificationSteps: [{ step: VENDOR_VERIFICATION_STEPS[0], status: 'APPROVED' }],
    });
    const out = await svc.verification(vendor);
    expect(prisma.vendor.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 'vendor-1' },
      select: {
        vendorType: true,
        verificationStatus: true,
        verificationSteps: { select: { step: true, status: true } },
      },
    });
    expect(vendorOnboardingState).toHaveBeenCalledWith(expect.anything(), 'vendor-1');
    expect(out.status).toBe('IN_VERIFICATION');
    expect(out.onboardingState).toBe('IN_VERIFICATION');
  });

  it('lists every step in order, a step staff have not touched as pending, and never a staff field', async () => {
    vi.mocked(vendorOnboardingState).mockResolvedValue('IN_VERIFICATION' as never);
    const { svc } = build({
      vendorType: 'AGENCY',
      verificationStatus: 'IN_VERIFICATION',
      verificationSteps: [{ step: VENDOR_VERIFICATION_STEPS[1], status: 'REJECTED' }],
    });
    const out = await svc.verification(vendor);
    expect(out.steps.map((s) => s.step)).toEqual([...VENDOR_VERIFICATION_STEPS]);
    expect(out.steps[0]?.status).toBe('PENDING');
    expect(out.steps[1]?.status).toBe('REJECTED');
    expect(Object.keys(out.steps[0] ?? {}).sort()).toEqual(['status', 'step']);
  });

  it.each([null, 'DRAFT'])('answers 404 when the vendor has no onboarding state or it is still a draft (%s)', async (state) => {
    vi.mocked(vendorOnboardingState).mockResolvedValue(state as never);
    const { svc } = build({ vendorType: 'AGENCY', verificationStatus: 'PENDING', verificationSteps: [] });
    await expect(svc.verification(vendor)).rejects.toBeInstanceOf(NotFoundException);
  });
});
