import { ROLES, type Role } from '@fa/shared';
import { vendorSeatOf, vendorSeatSelect } from './vendor-seat.js';

describe('vendorSeatSelect (D-432)', () => {
  it.each(ROLES.map((role) => [role]))(
    'reads the login for the Owner and Managers only (%s)',
    (role: Role) => {
      expect(vendorSeatSelect(role)).toEqual(
        role === 'BOSS' || role === 'MANAGER'
          ? { select: { id: true, name: true, isMain: true } }
          : false,
      );
    },
  );

  it('reads nothing without a role', () => {
    expect(vendorSeatSelect()).toBe(false);
  });
});

describe('vendorSeatOf (D-432)', () => {
  it('names a recruiter seat, without its main-login flag', () => {
    expect(vendorSeatOf({ id: 's1', name: 'Deepa', isMain: false })).toEqual({
      id: 's1',
      name: 'Deepa',
    });
  });

  it.each([
    ['no login', null],
    ['a login that was not selected', undefined],
    ['the main login', { id: 's1', name: 'Deepa', isMain: true }],
    ['a seat with no name', { id: 's1', name: null, isMain: false }],
    ['a seat with an empty name', { id: 's1', name: '', isMain: false }],
  ])('is null for %s', (_label, login) => {
    expect(vendorSeatOf(login)).toBeNull();
  });
});
