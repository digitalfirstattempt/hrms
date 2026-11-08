import { describe, expect, it } from 'vitest';
import {
  personShares,
  workingDays,
  type DeploymentDaysInput,
} from './staffing-days.js';

const dep = (o: Partial<DeploymentDaysInput>): DeploymentDaysInput => ({
  userId: 'u1',
  clientId: 'A',
  startsOn: '2026-01-01',
  endsOn: null,
  status: 'ACTIVE',
  updatedOn: '2026-01-01',
  changes: [],
  ...o,
});

describe('staffing days (T-997)', () => {
  it('counts a whole month', () => {
    expect(workingDays(dep({}), '2026-10-01', '2026-10-31')).toBe(31);
  });

  it('ignores the current status for a past month', () => {
    const d = dep({
      status: 'ON_HOLD',
      changes: [
        { on: '2026-01-01', toStatus: 'ACTIVE' },
        { on: '2026-11-05', toStatus: 'ON_HOLD' },
      ],
    });
    expect(workingDays(d, '2026-10-01', '2026-10-31')).toBe(31);
    expect(workingDays(d, '2026-11-01', '2026-11-30')).toBe(4);
  });

  it('splits a person moved between clients by days', () => {
    const ds = [
      dep({ clientId: 'A', endsOn: '2026-10-10', status: 'ENDED' }),
      dep({ clientId: 'B', startsOn: '2026-10-11' }),
    ];
    const a = personShares(ds, 'A', '2026-10-01', '2026-10-31');
    const b = personShares(ds, 'B', '2026-10-01', '2026-10-31');
    expect(a[0]?.days).toBe(10);
    expect(b[0]?.days).toBe(21);
    expect(a[0]?.totalDays).toBe(31);
    expect(b[0]?.totalDays).toBe(31);
  });

  it('leaves out a person on hold all month', () => {
    const d = dep({
      status: 'ON_HOLD',
      changes: [{ on: '2026-01-01', toStatus: 'ON_HOLD' }],
    });
    expect(personShares([d], 'A', '2026-10-01', '2026-10-31')).toEqual([]);
  });

  it('never reads a past month from today\'s hold when there is no log', () => {
    const d = dep({ status: 'ON_HOLD', updatedOn: '2026-11-05', changes: [] });
    expect(workingDays(d, '2026-10-01', '2026-10-31')).toBe(31);
    expect(workingDays(d, '2026-11-01', '2026-11-30')).toBe(4);
  });
});
