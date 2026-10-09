import type { Role } from '@fa/shared';
import { canDecideExpense } from './expenses.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const as = (role: Role) => ({ id: ME, role });

describe('canDecideExpense', () => {
  it('lets the Owner decide any expense, their own included', () => {
    expect(canDecideExpense(as('BOSS'), { id: OTHER, reportsToId: null })).toBe(
      true,
    );
    expect(canDecideExpense(as('BOSS'), { id: ME, reportsToId: null })).toBe(
      true,
    );
  });

  it("lets a Manager decide a direct report's expense", () => {
    expect(
      canDecideExpense(as('MANAGER'), { id: OTHER, reportsToId: ME }),
    ).toBe(true);
  });

  it('never lets a Manager decide their own expense', () => {
    expect(
      canDecideExpense(as('MANAGER'), { id: ME, reportsToId: OTHER }),
    ).toBe(false);
  });

  it('does not let a Manager decide for someone outside their reports', () => {
    expect(
      canDecideExpense(as('MANAGER'), { id: OTHER, reportsToId: OTHER }),
    ).toBe(false);
  });

  it.each<Role>(['ACCOUNTS', 'TL', 'RECRUITER'])(
    'never lets a %s decide',
    (role) => {
      expect(canDecideExpense(as(role), { id: OTHER, reportsToId: ME })).toBe(
        false,
      );
    },
  );
});
