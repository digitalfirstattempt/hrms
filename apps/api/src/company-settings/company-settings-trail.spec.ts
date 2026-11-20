import {
  companySettingsChanges,
  maskAccountNumber,
  parseCompanySettingsChanges,
} from './company-settings-trail.js';

// T-2210, D-22210: every field in clear but the bank account number, masked to its last four digits.
describe('company settings trail', () => {
  it('masks an account number to its last four digits', () => {
    expect(maskAccountNumber('000123456789')).toBe('****6789');
    expect(maskAccountNumber(null)).toBeNull();
  });

  it('lists every field of a first write as changed from null, in form order', () => {
    expect(
      companySettingsChanges(null, {
        state: 'Maharashtra',
        gstin: '27AAPFU0939F1ZV',
        bankAccountNumber: '000123456789',
        terms: null,
      }),
    ).toEqual([
      { field: 'gstin', from: null, to: '27AAPFU0939F1ZV' },
      { field: 'state', from: null, to: 'Maharashtra' },
      { field: 'bankAccountNumber', from: null, to: '****6789' },
    ]);
  });

  it('skips fields left out or unchanged and keeps a clear as to null', () => {
    expect(
      companySettingsChanges(
        { gstin: '27AAPFU0939F1ZV', address: '12 Test Road', terms: 'Old' },
        { gstin: '27AAPFU0939F1ZV', address: null, terms: undefined },
      ),
    ).toEqual([{ field: 'address', from: '12 Test Road', to: null }]);
  });

  it('counts a new account number with the same last four digits as a change', () => {
    expect(
      companySettingsChanges(
        { bankAccountNumber: '111100006789' },
        { bankAccountNumber: '222200006789' },
      ),
    ).toEqual([
      { field: 'bankAccountNumber', from: '****6789', to: '****6789' },
    ]);
  });

  it('reads back only known field changes', () => {
    expect(
      parseCompanySettingsChanges([
        { field: 'gstin', from: null, to: 'X' },
        { field: 'nope', from: 'a', to: 'b' },
        'junk',
      ]),
    ).toEqual([{ field: 'gstin', from: null, to: 'X' }]);
    expect(parseCompanySettingsChanges(null)).toEqual([]);
  });
});
