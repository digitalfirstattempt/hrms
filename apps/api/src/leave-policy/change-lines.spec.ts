import { actionOf, describeChange } from './change-lines.js';

const type = (over: Record<string, unknown> = {}) => ({
  name: 'Casual leave',
  paid: true,
  yearlyAllowanceDays: 12,
  active: true,
  ...over,
});

describe('actionOf', () => {
  it('reads add, change and remove from the old and new value', () => {
    expect(actionOf(null, {})).toBe('CREATED');
    expect(actionOf(undefined, {})).toBe('CREATED');
    expect(actionOf({}, {})).toBe('UPDATED');
    expect(actionOf({}, null)).toBe('DELETED');
  });
});

describe('describeChange', () => {
  it('lists every setting of a new leave type', () => {
    expect(
      describeChange(
        'LEAVE_TYPE',
        null,
        type({
          carryForwardDays: 5,
          prorateFirstYear: true,
          appliesToEmployeeTypes: ['INTERN'],
        }),
      ),
    ).toEqual([
      'Paid',
      '12 days a year',
      'Carries up to 5 days into the next year',
      'First year is pro-rated',
      'For Intern only',
    ]);
  });

  it('names a comp-off type and the departments of a holiday (T-2190)', () => {
    expect(
      describeChange(
        'LEAVE_TYPE',
        null,
        type({ yearlyAllowanceDays: null, compOff: true }),
      ),
    ).toEqual([
      'Paid',
      'No yearly limit',
      'Comp-off: days come from work on holidays',
    ]);
    expect(
      describeChange('LEAVE_TYPE', type(), type({ compOff: true })),
    ).toEqual(['Now the comp-off type']);
    expect(
      describeChange('HOLIDAY', null, {
        date: '2026-10-05',
        name: 'Offsite',
        departments: ['Sales', 'Field Ops'],
      }),
    ).toEqual(['For Sales, Field Ops only']);
    expect(
      describeChange('HOLIDAY', { date: '2026-10-05', name: 'Diwali' }, null),
    ).toEqual([]);
  });

  it('keeps a plain new type short', () => {
    expect(
      describeChange(
        'LEAVE_TYPE',
        null,
        type({ paid: false, yearlyAllowanceDays: null }),
      ),
    ).toEqual(['Unpaid', 'No yearly limit']);
  });

  it('says what moved on an edit, and nothing about what stayed', () => {
    expect(
      describeChange(
        'LEAVE_TYPE',
        type(),
        type({
          name: 'Casual',
          yearlyAllowanceDays: 1,
          carryForwardDays: 3,
          prorateFirstYear: true,
          appliesToEmployeeTypes: ['FULL_TIME', 'INTERN'],
          active: false,
        }),
      ),
    ).toEqual([
      'Name changed from Casual leave to Casual',
      'Yearly allowance changed from 12 days to 1 day',
      'Carry-forward changed from none to up to 3 days',
      'First year is now pro-rated',
      'Available to Full time, Intern (was every employee type)',
      'Retired',
    ]);
    expect(
      describeChange('LEAVE_TYPE', type({ active: false }), type()),
    ).toEqual(['Back in use']);
    expect(describeChange('LEAVE_TYPE', type(), type({ paid: false }))).toEqual(
      ['Changed from paid to unpaid'],
    );
  });

  it('treats a row written before the extras as having their defaults', () => {
    expect(
      describeChange('LEAVE_TYPE', type(), type({ carryForwardDays: 0 })),
    ).toEqual([]);
  });

  it('shows the weekly offs now and before', () => {
    expect(
      describeChange(
        'WEEKLY_OFF',
        { days: [0], names: ['Sunday'] },
        { days: [0, 6], names: ['Sunday', 'Saturday'] },
      ),
    ).toEqual(['Now Sunday, Saturday (was Sunday)']);
    expect(
      describeChange('WEEKLY_OFF', null, { days: [0], names: ['Sunday'] }),
    ).toEqual(['Now Sunday']);
    expect(describeChange('WEEKLY_OFF', null, { days: [0] })).toEqual([]);
  });

  it("says what a scope's removed weekly offs were, and names an empty set (T-2331a)", () => {
    const friday = { days: [5], names: ['Friday'] };
    const none = { days: [], names: [] };
    expect(describeChange('WEEKLY_OFF', friday, null)).toEqual(['Was Friday']);
    expect(describeChange('WEEKLY_OFF', friday, none)).toEqual([
      'Now no weekly off (was Friday)',
    ]);
  });

  it('has nothing to add to a holiday: its label says it all', () => {
    expect(describeChange('HOLIDAY', null, { date: '2040-01-01' })).toEqual([]);
  });

  it('ignores a value that is not a leave type', () => {
    expect(describeChange('LEAVE_TYPE', null, 'x')).toEqual([]);
    expect(describeChange('LEAVE_TYPE', null, ['x'])).toEqual([]);
  });

  it('says what changed the other way round: unpaid to paid, a limit set, carry dropped, pro-rating ended', () => {
    expect(
      describeChange(
        'LEAVE_TYPE',
        type({ paid: false, yearlyAllowanceDays: null }),
        type({ paid: true, yearlyAllowanceDays: 1 }),
      ),
    ).toEqual([
      'Changed from unpaid to paid',
      'Yearly allowance changed from no limit to 1 day',
    ]);
    expect(
      describeChange(
        'LEAVE_TYPE',
        type({ carryForwardDays: 4, prorateFirstYear: true }),
        type({ carryForwardDays: 0, prorateFirstYear: false }),
      ),
    ).toEqual([
      'Carry-forward changed from up to 4 days to none',
      'First year is no longer pro-rated',
    ]);
  });

  it('shows the employee types in a fixed order and drops values it does not know', () => {
    expect(
      describeChange(
        'LEAVE_TYPE',
        null,
        type({ appliesToEmployeeTypes: ['INTERN', 'FULL_TIME', 'ALIEN'] }),
      ),
    ).toContain('For Full time, Intern only');
    expect(
      describeChange(
        'LEAVE_TYPE',
        type({ appliesToEmployeeTypes: ['INTERN'] }),
        type({ appliesToEmployeeTypes: [] }),
      ),
    ).toEqual(['Available to every employee type (was Intern)']);
  });

  it('reads a damaged row as the defaults instead of failing', () => {
    expect(
      describeChange('LEAVE_TYPE', null, {
        name: 42,
        paid: 'yes',
        yearlyAllowanceDays: '12',
        carryForwardDays: '5',
        prorateFirstYear: 'true',
        appliesToEmployeeTypes: 'INTERN',
      }),
    ).toEqual(['Unpaid', 'No yearly limit']);
  });

  it('reads a retired type as retired and a row with no active flag as in use', () => {
    expect(
      describeChange('LEAVE_TYPE', type(), type({ active: undefined })),
    ).toEqual([]);
    expect(
      describeChange('LEAVE_TYPE', type(), type({ active: false })),
    ).toEqual(['Retired']);
  });

  it('has nothing to say about a weekly-off row with no new value or odd names', () => {
    expect(describeChange('WEEKLY_OFF', { days: [0] }, null)).toEqual([]);
    expect(
      describeChange('WEEKLY_OFF', { names: [1] }, { names: ['Sunday'] }),
    ).toEqual(['Now Sunday']);
    expect(describeChange('WEEKLY_OFF', null, { names: 'Sunday' })).toEqual([]);
  });

  it('describes a removed leave type as nothing: types are retired, never deleted', () => {
    expect(describeChange('LEAVE_TYPE', type(), null)).toEqual([]);
  });
});
