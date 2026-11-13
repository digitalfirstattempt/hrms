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

{
  describe('Leave policy: change lines', () => {
    it('describes what a log row changed, for every subject and every field', () => {
      expect(actionOf(null, { a: 1 })).toBe('CREATED');
      expect(actionOf(undefined, {})).toBe('CREATED');
      expect(actionOf({}, null)).toBe('DELETED');
      expect(actionOf({}, {})).toBe('UPDATED');

      expect(describeChange('HOLIDAY', null, { date: 'x' })).toEqual([]);
      expect(describeChange('WEEKLY_OFF', null, { names: ['Sunday'] })).toEqual(
        ['Now Sunday'],
      );
      expect(
        describeChange(
          'WEEKLY_OFF',
          { names: ['Sunday'] },
          { names: ['Saturday', 'Sunday'] },
        ),
      ).toEqual(['Now Saturday, Sunday (was Sunday)']);
      expect(
        describeChange('WEEKLY_OFF', { names: [1] }, { names: [1] }),
      ).toEqual([]);
      expect(describeChange('WEEKLY_OFF', 'bad', 'bad')).toEqual([]);
      expect(describeChange('LEAVE_TYPE', { name: 'x' }, null)).toEqual([]);
      expect(describeChange('LEAVE_TYPE', null, 'text')).toEqual([]);
      expect(describeChange('LEAVE_TYPE', null, [1])).toEqual([]);

      // A new type: every setting is a line.
      expect(
        describeChange('LEAVE_TYPE', null, {
          name: 'Casual',
          paid: true,
          yearlyAllowanceDays: 1,
          carryForwardDays: 3,
          prorateFirstYear: true,
          appliesToEmployeeTypes: ['INTERN', 'FULL_TIME', 'NOPE'],
        }),
      ).toEqual([
        'Paid',
        '1 day a year',
        'Carries up to 3 days into the next year',
        'First year is pro-rated',
        expect.stringMatching(/^For .* only$/),
      ]);
      expect(describeChange('LEAVE_TYPE', undefined, { paid: false })).toEqual([
        'Unpaid',
        'No yearly limit',
      ]);

      const from = {
        name: 'Casual',
        paid: true,
        yearlyAllowanceDays: 12,
        carryForwardDays: 0,
        prorateFirstYear: false,
        appliesToEmployeeTypes: [],
        active: true,
      };
      expect(
        describeChange('LEAVE_TYPE', from, {
          name: 'Sick',
          paid: false,
          yearlyAllowanceDays: null,
          carryForwardDays: 2,
          prorateFirstYear: true,
          appliesToEmployeeTypes: ['INTERN'],
          active: false,
        }),
      ).toEqual([
        'Name changed from Casual to Sick',
        'Changed from paid to unpaid',
        'Yearly allowance changed from 12 days to no limit',
        'Carry-forward changed from none to up to 2 days',
        'First year is now pro-rated',
        expect.stringContaining('(was every employee type)'),
        'Retired',
      ]);
      expect(
        describeChange(
          'LEAVE_TYPE',
          {
            ...from,
            paid: false,
            yearlyAllowanceDays: null,
            carryForwardDays: 2,
            prorateFirstYear: true,
            active: false,
          },
          from,
        ),
      ).toEqual([
        'Changed from unpaid to paid',
        'Yearly allowance changed from no limit to 12 days',
        'Carry-forward changed from up to 2 days to none',
        'First year is no longer pro-rated',
        'Back in use',
      ]);
      // Rows older than T-762 lack the last fields: defaults fill in, nothing is reported as moved.
      expect(
        describeChange(
          'LEAVE_TYPE',
          { name: 'Old', paid: true },
          { name: 'Old', paid: true },
        ),
      ).toEqual([]);
      expect(
        describeChange('LEAVE_TYPE', {}, { name: 'Old', paid: true }),
      ).toEqual(['Name changed from  to Old', 'Changed from unpaid to paid']);
    });
  });
}
