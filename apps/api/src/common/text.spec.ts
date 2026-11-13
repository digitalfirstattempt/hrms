import { squashOrNull, trim, trimOrNull } from './text.js';
import {
  lockPayComponents,
  parsePayComponentFields,
  payComponentFieldsError,
} from './pay-component/pay-component.js';

describe('request text helpers', () => {
  it('trim removes the ends of a string and passes other values on for the validators to refuse', () => {
    expect(trim({ value: '  Deepa  ' })).toBe('Deepa');
    expect(trim({ value: 5 })).toBe(5);
    expect(trim({ value: null })).toBeNull();
  });

  it('trimOrNull makes empty text null so an emptied field clears the column', () => {
    expect(trimOrNull({ value: '  a  ' })).toBe('a');
    expect(trimOrNull({ value: '   ' })).toBeNull();
    expect(trimOrNull({ value: undefined })).toBeUndefined();
    expect(trimOrNull({ value: 3 })).toBe(3);
  });

  it('squashOrNull trims, collapses runs of whitespace and makes empty text null (a branch name)', () => {
    expect(squashOrNull({ value: '  New   Delhi \t Branch ' })).toBe('New Delhi Branch');
    expect(squashOrNull({ value: ' \n ' })).toBeNull();
    expect(squashOrNull({ value: false })).toBe(false);
  });
});

describe('pay component rules', () => {
  it('refuses a percentage over 100% and a cap on a flat amount, and accepts the rest', () => {
    expect(payComponentFieldsError({ kind: 'PERCENT_OF_GROSS', value: 10_001, capPaise: null })).toBe('A percentage can be at most 100%.');
    expect(payComponentFieldsError({ kind: 'PERCENT_OF_GROSS', value: 10_000, capPaise: 500 })).toBeNull();
    expect(payComponentFieldsError({ kind: 'FLAT_PAISE', value: 500, capPaise: 10 })).toBe('A cap only applies to a percentage.');
    expect(payComponentFieldsError({ kind: 'FLAT_PAISE', value: 500, capPaise: null })).toBeNull();
  });

  it('reads an audit row back into fields, giving each missing key its default', () => {
    expect(parsePayComponentFields({})).toEqual({ name: '', kind: 'FLAT_PAISE', value: 0, capPaise: null, active: true, sortOrder: 0 });
    expect(parsePayComponentFields({ name: 'PF', kind: 'PERCENT_OF_GROSS', value: 1200, capPaise: 180_000, active: false, sortOrder: 2 })).toEqual({
      name: 'PF', kind: 'PERCENT_OF_GROSS', value: 1200, capPaise: 180_000, active: false, sortOrder: 2,
    });
  });

  it('locks one component table with an advisory lock keyed by the table name', async () => {
    const executed: unknown[][] = [];
    const tx = { $executeRaw: (...args: unknown[]) => { executed.push(args); return Promise.resolve(1); } };
    await lockPayComponents(tx as never, 'deduction_components');
    expect(executed[0][0]).toEqual(['SELECT pg_advisory_xact_lock(hashtext(', '))']);
    expect(executed[0][1]).toBe('deduction_components');
  });
});
