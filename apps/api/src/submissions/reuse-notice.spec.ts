import { describe, expect, it, vi } from 'vitest';
import {
  notifyReuse,
  reuseLogNote,
  type EarlierPipeline,
} from './reuse-notice.js';

const earlier: EarlierPipeline[] = [
  { requirementCode: 1, owner: { id: 'orig', name: 'Deepa' } },
];
const reuse = {
  caller: { id: 'me', name: 'Deepa', reportsToId: 'mgr' },
  agencyId: 'a',
  candidate: { name: 'Deepa', code: 7 },
  requirementCode: 2,
  earlier,
};

function db(liveIds: string[]) {
  const createMany = vi.fn().mockResolvedValue({ count: 2 });
  return {
    createMany,
    db: {
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
      user: {
        findMany: vi.fn((args: { where: { id?: { in: string[] } } }) =>
          Promise.resolve(
            (args.where.id?.in ?? [])
              .filter((id) => liveIds.includes(id))
              .map((id) => ({ id, mutedNotificationKinds: [] })),
          ),
        ),
      },
      notification: { createMany },
    },
  };
}

describe('reuseLogNote', () => {
  it('names the earlier pipelines, and nothing for a first application', () => {
    expect(reuseLogNote([], 2)).toBeNull();
    expect(reuseLogNote(earlier, 2)).toBe(
      'Reused from another job: REQ-0002 is also in the pipeline for REQ-0001 (Deepa).',
    );
  });
});

describe('notifyReuse (T-1912)', () => {
  it('tells the original recruiter and the new person’s manager, with both references', async () => {
    const { db: tx, createMany } = db(['orig', 'mgr']);
    await notifyReuse(tx as never, reuse);
    const rows = (
      createMany.mock.calls[0]?.[0] as {
        data: { userId: string; kind: string; message: string }[];
      }
    ).data;
    expect(rows.map((r) => r.userId).sort()).toEqual(['mgr', 'orig']);
    for (const row of rows) {
      expect(row.kind).toBe('CANDIDATE_REUSED');
      expect(row.message).toContain('REQ-0001');
      expect(row.message).toContain('CAND-0007');
    }
    expect(rows.find((r) => r.userId === 'orig')?.message).toContain(
      'REQ-0002',
    );
  });

  it('leaves out the caller and archived people, and sends nothing for a first application', async () => {
    const { db: tx, createMany } = db(['mgr']);
    await notifyReuse(tx as never, {
      ...reuse,
      earlier: [{ requirementCode: 1, owner: { id: 'me', name: 'Deepa' } }],
    });
    const rows = (
      createMany.mock.calls[0]?.[0] as { data: { userId: string }[] }
    ).data;
    expect(rows.map((r) => r.userId)).toEqual(['mgr']);
    createMany.mockClear();
    await notifyReuse(tx as never, { ...reuse, earlier: [] });
    expect(createMany).not.toHaveBeenCalled();
  });
});
