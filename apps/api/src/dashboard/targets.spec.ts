import { vi } from 'vitest';
import { peopleScope } from '../common/data-scope.js';
import { dashboardTargets } from './targets.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const user = (role: 'BOSS' | 'MANAGER' | 'TL' | 'RECRUITER' | 'ACCOUNTS') => ({ agencyId: AGENCY, id: 'u1', role, reportsToId: 'p1' });

function db(sum: { submissionsTarget: number | null; joiningsTarget: number | null } = { submissionsTarget: 40, joiningsTarget: 6 }) {
  return {
    submission: { count: vi.fn().mockResolvedValueOnce(12).mockResolvedValueOnce(3) },
    performanceTarget: { aggregate: vi.fn().mockResolvedValue({ _sum: sum }) },
  };
}

describe('dashboardTargets', () => {
  it('gives Accounts no targets and reads nothing', async () => {
    const d = db();
    await expect(dashboardTargets(d as never, user('ACCOUNTS'), '2026-11-01', true)).resolves.toBeUndefined();
    expect(d.submission.count).not.toHaveBeenCalled();
  });

  it('gives a Team Lead none while the Owner has not turned team lead targets on', async () => {
    await expect(dashboardTargets(db() as never, user('TL'), '2026-11-01', false)).resolves.toBeUndefined();
  });

  it('shows a Recruiter their own month and target only', async () => {
    const d = db();
    const out = await dashboardTargets(d as never, user('RECRUITER'), '2026-11-01', false);
    expect(out).toEqual({ month: '2026-11', scope: 'OWN', submissions: 12, submissionsTarget: 40, joinings: 3, joiningsTarget: 6 });
    expect(d.performanceTarget.aggregate).toHaveBeenCalledWith({
      where: { AND: [{ month: new Date('2026-11-01T00:00:00Z') }, { user: { id: 'u1' } }] },
      _sum: { submissionsTarget: true, joiningsTarget: true },
    });
  });

  it('shows a Team Lead their own once targets are on', async () => {
    const out = await dashboardTargets(db() as never, user('TL'), '2026-11-01', true);
    expect(out?.scope).toBe('OWN');
  });

  it('sums an Owner or Manager over the recruiters in their people scope, team leads too when targets are on', async () => {
    const off = db();
    await dashboardTargets(off as never, user('MANAGER'), '2026-11-01', false);
    expect((off.performanceTarget.aggregate.mock.calls[0]![0] as { where: { AND: unknown[] } }).where.AND[1]).toEqual({
      user: { AND: [peopleScope(user('MANAGER')), { role: { in: ['RECRUITER'] } }, { archivedAt: null }] },
    });
    const on = db();
    const out = await dashboardTargets(on as never, user('BOSS'), '2026-11-01', true);
    expect(out?.scope).toBe('CHAIN');
    expect((on.performanceTarget.aggregate.mock.calls[0]![0] as { where: { AND: unknown[] } }).where.AND[1]).toEqual({
      user: { AND: [peopleScope(user('BOSS')), { role: { in: ['RECRUITER', 'TL'] } }, { archivedAt: null }] },
    });
  });

  it('shows a zero target where none is set', async () => {
    const out = await dashboardTargets(db({ submissionsTarget: null, joiningsTarget: null }) as never, user('RECRUITER'), '2026-11-01', false);
    expect(out).toMatchObject({ submissionsTarget: 0, joiningsTarget: 0 });
  });
});
