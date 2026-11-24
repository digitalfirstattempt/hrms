import { describe, expect, it, vi } from 'vitest';
import { assertMayUse, type LoginGateDb } from './login-gate.js';
import { OnLeaveException, OutsideShiftException } from './shift.js';

// 2026-10-10 18:00 India time; the India day is 2026-10-10.
const NOW = new Date('2026-10-10T12:30:00.000Z');
const DAY = new Date('2026-10-10T00:00:00.000Z');
const NEXT = new Date('2026-10-11T00:00:00.000Z');
const PREV = new Date('2026-10-09T00:00:00.000Z');

const full = { startDate: DAY, endDate: DAY, startHalf: false, endHalf: false };
const noShift = { shiftStartMinute: null, shiftEndMinute: null };
const person = { id: 'u1', role: 'RECRUITER' as const, ...noShift };

function fakeDb(leave: unknown, window: { id: string } | null = null) {
  const leaveFind = vi.fn().mockResolvedValue(leave);
  const windowFind = vi.fn().mockResolvedValue(window);
  const db = {
    leaveRequest: { findFirst: leaveFind },
    loginWindow: { findFirst: windowFind },
  } as unknown as LoginGateDb;
  return { db, leaveFind, windowFind };
}

describe('assertMayUse and approved leave (T-2330, D-22330)', () => {
  it('lets a person with no leave through and reads no window', async () => {
    const { db, windowFind } = fakeDb(null);
    await expect(assertMayUse(db, person, NOW)).resolves.toBeNull();
    expect(windowFind).not.toHaveBeenCalled();
  });

  it('refuses a full day of approved leave, even for a person with no shift', async () => {
    const { db } = fakeDb(full);
    await expect(assertMayUse(db, person, NOW)).rejects.toThrow(
      OnLeaveException,
    );
  });

  it('refuses the middle of a multi-day leave', async () => {
    const { db } = fakeDb({ ...full, startDate: PREV, endDate: NEXT });
    await expect(assertMayUse(db, person, NOW)).rejects.toThrow(
      OnLeaveException,
    );
  });

  it('lets a person in on a half day of leave', async () => {
    const { db } = fakeDb({ ...full, startHalf: true });
    await expect(assertMayUse(db, person, NOW)).resolves.toBeNull();
  });

  it('asks only for approved leave on the person and day', async () => {
    const { db, leaveFind } = fakeDb(null);
    await assertMayUse(db, person, NOW);
    expect(leaveFind).toHaveBeenCalledWith({
      where: {
        AND: [
          { userId: 'u1' },
          {
            status: 'APPROVED',
            startDate: { lte: DAY },
            endDate: { gte: DAY },
          },
        ],
      },
      select: expect.any(Object),
    });
  });

  it('lets a live login window override the leave and returns its id', async () => {
    const { db } = fakeDb(full, { id: 'w1' });
    await expect(assertMayUse(db, person, NOW)).resolves.toBe('w1');
  });

  it('exempts the Owner without reading anything', async () => {
    const { db, leaveFind } = fakeDb(full);
    await expect(
      assertMayUse(db, { ...person, role: 'BOSS' }, NOW),
    ).resolves.toBeNull();
    expect(leaveFind).not.toHaveBeenCalled();
  });

  it('still refuses off-shift with the shift error when there is no leave', async () => {
    const { db } = fakeDb(null);
    await expect(
      assertMayUse(
        db,
        { ...person, shiftStartMinute: 0, shiftEndMinute: 1 },
        NOW,
      ),
    ).rejects.toThrow(OutsideShiftException);
  });

  it('reports leave when the person is both off shift and on leave', async () => {
    const { db } = fakeDb(full);
    await expect(
      assertMayUse(
        db,
        { ...person, shiftStartMinute: 0, shiftEndMinute: 1 },
        NOW,
      ),
    ).rejects.toThrow(OnLeaveException);
  });
});
