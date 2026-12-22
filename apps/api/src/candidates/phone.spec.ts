import { phoneSearchDigits, toPhone, toPhoneOrNull } from './phone.js';

describe('toPhone', () => {
  it('stores a valid mobile as its 10 digits and keeps anything else trimmed for the validator', () => {
    expect(toPhone({ value: '+91 98765 43210' })).toBe('9876543210');
    expect(toPhone({ value: ' 022 2345 6789 ' })).toBe('022 2345 6789');
    expect(toPhone({ value: 42 })).toBe(42);
  });
});

describe('toPhoneOrNull (T-2441)', () => {
  it('maps null, empty and blank text to null', () => {
    for (const value of [null, '', '   ']) {
      expect(toPhoneOrNull({ value })).toBeNull();
    }
  });

  it('keeps undefined (field left out) and normalises the rest like toPhone', () => {
    expect(toPhoneOrNull({ value: undefined })).toBeUndefined();
    expect(toPhoneOrNull({ value: '098765-43210' })).toBe('9876543210');
    expect(toPhoneOrNull({ value: '12345' })).toBe('12345');
  });
});

describe('phoneSearchDigits (T-2503)', () => {
  it.each([
    ['+91 98765-43210', '9876543210'],
    ['98765', '98765'],
    ['987', '987'],
    ['98', null],
    ['', null],
    ['deepa 98765', null],
    ['deepa1234@example.com', null],
  ])('reads %j as %j', (q, digits) => {
    expect(phoneSearchDigits(q)).toBe(digits);
  });
});
