import type { Prisma } from '../generated/prisma/client.js';
import { trackerCte, vendorOnboardingState } from './vendor-onboarding.sql.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const NOW = new Date('2026-11-13T06:00:00Z');

describe('trackerCte', () => {
  it('shows an Owner every open draft and a Manager only their own, always with the draft expiry bound to now', () => {
    const owner = trackerCte({ id: 'boss', role: 'BOSS', agencyId: AGENCY }, NOW);
    expect(owner.sql).toContain('AND TRUE');
    expect(owner.values).toContain(NOW);
    const mgr = trackerCte({ id: 'mgr', role: 'MANAGER', agencyId: AGENCY }, NOW);
    expect(mgr.sql).toContain('d."ownerId" = ');
    expect(mgr.values).toContain('mgr');
    expect(mgr.values).toContain(NOW);
  });

  it('builds the vendors from the caller scope, so another agency vendor never appears', () => {
    const cte = trackerCte({ id: 'boss', role: 'BOSS', agencyId: AGENCY }, NOW);
    expect(cte.values).toContain(AGENCY);
    expect(cte.sql).toContain('"archivedAt" IS NULL');
  });
});

describe('vendorOnboardingState', () => {
  it('reads one vendor state and answers null when there is no such vendor', async () => {
    const db = { $queryRaw: vi.fn().mockResolvedValueOnce([{ state: 'APPROVED' }]).mockResolvedValueOnce([]) };
    expect(await vendorOnboardingState(db as unknown as Prisma.TransactionClient, 'v1')).toBe('APPROVED');
    expect(((db.$queryRaw.mock.calls[0][0]) as Prisma.Sql).values).toContain('v1');
    expect(await vendorOnboardingState(db as unknown as Prisma.TransactionClient, 'v2')).toBeNull();
  });
});
