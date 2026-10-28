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

  it('has nothing to add to a holiday: its label says it all', () => {
    expect(describeChange('HOLIDAY', null, { date: '2040-01-01' })).toEqual([]);
  });

  it('ignores a value that is not a leave type', () => {
    expect(describeChange('LEAVE_TYPE', null, 'x')).toEqual([]);
    expect(describeChange('LEAVE_TYPE', null, ['x'])).toEqual([]);
  });
});
