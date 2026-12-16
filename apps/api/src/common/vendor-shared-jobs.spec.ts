import { describe, expect, it, vi } from 'vitest';
import { vendorSharedJobs } from './vendor-shared-jobs.js';

const pair = (
  vendorId: string | null,
  id: string,
  publishedToVendors: boolean,
) => ({ candidate: { vendorId }, requirement: { id, publishedToVendors } });

function mockDb(
  assigned: { vendorId: string; requirementId: string }[] = [],
  overrides: {
    vendorId: string | null;
    requirementId: string;
    mode: string;
  }[] = [],
) {
  const vr = vi.fn().mockResolvedValue(assigned);
  const vo = vi.fn().mockResolvedValue(overrides);
  return {
    db: {
      vendorRequirement: { findMany: vr },
      vendorVisibilityOverride: { findMany: vo },
    } as never,
    vr,
    vo,
  };
}

describe('vendorSharedJobs', () => {
  it('reads nothing for an empty page or candidates without a vendor', async () => {
    const { db, vr, vo } = mockDb();
    expect((await vendorSharedJobs(db, [])).size).toBe(0);
    expect((await vendorSharedJobs(db, [pair(null, 'r1', true)])).size).toBe(0);
    expect(vr).not.toHaveBeenCalled();
    expect(vo).not.toHaveBeenCalled();
  });

  it('shows an assigned job and skips the override read when nothing is published', async () => {
    const { db, vr, vo } = mockDb([{ vendorId: 'v1', requirementId: 'r1' }]);
    const shown = await vendorSharedJobs(db, [pair('v1', 'r1', false)]);
    expect([...shown]).toEqual(['v1:r1']);
    expect(vr).toHaveBeenCalledWith({
      where: { OR: [{ vendorId: 'v1', requirementId: 'r1' }] },
      select: { vendorId: true, requirementId: true },
      take: 1,
    });
    expect(vo).not.toHaveBeenCalled();
  });

  it('hides an unpublished, unassigned job', async () => {
    const { db } = mockDb();
    expect((await vendorSharedJobs(db, [pair('v1', 'r1', false)])).size).toBe(0);
  });

  it('shows a published job with no override, and bounds the override read', async () => {
    const { db, vo } = mockDb();
    const shown = await vendorSharedJobs(db, [
      pair('v1', 'r1', true),
      pair('v2', 'r1', true),
    ]);
    expect([...shown].sort()).toEqual(['v1:r1', 'v2:r1']);
    expect(vo).toHaveBeenCalledWith({
      where: {
        OR: [
          { vendorId: 'v1', requirementId: 'r1' },
          { vendorId: 'v2', requirementId: 'r1' },
          { vendorId: null, requirementId: { in: ['r1'] } },
        ],
      },
      select: { vendorId: true, requirementId: true, mode: true },
      take: 3,
    });
  });

  it('holds a published job back by a job-wide HOLD', async () => {
    const { db } = mockDb([], [{ vendorId: null, requirementId: 'r1', mode: 'HOLD' }]);
    expect((await vendorSharedJobs(db, [pair('v1', 'r1', true)])).size).toBe(0);
  });

  it('lets the vendor override beat the job-wide one, both ways', async () => {
    const show = mockDb(
      [],
      [
        { vendorId: null, requirementId: 'r1', mode: 'HOLD' },
        { vendorId: 'v1', requirementId: 'r1', mode: 'SHOW' },
      ],
    );
    expect([
      ...(await vendorSharedJobs(show.db, [pair('v1', 'r1', true)])),
    ]).toEqual(['v1:r1']);
    const hold = mockDb(
      [],
      [
        { vendorId: null, requirementId: 'r1', mode: 'SHOW' },
        { vendorId: 'v1', requirementId: 'r1', mode: 'HOLD' },
      ],
    );
    expect(
      (await vendorSharedJobs(hold.db, [pair('v1', 'r1', true)])).size,
    ).toBe(0);
  });

  it('keeps an assigned job visible even when a published override holds it', async () => {
    const { db } = mockDb(
      [{ vendorId: 'v1', requirementId: 'r1' }],
      [{ vendorId: 'v1', requirementId: 'r1', mode: 'HOLD' }],
    );
    expect([...(await vendorSharedJobs(db, [pair('v1', 'r1', true)]))]).toEqual([
      'v1:r1',
    ]);
  });
});
