import { squashEach, squashOrNull, trim, trimOrNull } from './text.js';

describe('trim', () => {
  it('trims a string', () => {
    expect(trim({ value: '  Deepa  ' })).toBe('Deepa');
  });

  it('leaves a whitespace-only string as an empty string, never null', () => {
    expect(trim({ value: '   ' })).toBe('');
  });

  it('passes a non-string through for the validators to reject', () => {
    expect(trim({ value: 42 })).toBe(42);
    expect(trim({ value: undefined })).toBeUndefined();
    expect(trim({ value: null })).toBeNull();
  });
});

describe('trimOrNull', () => {
  it('turns an emptied or blank field into null', () => {
    expect(trimOrNull({ value: '' })).toBeNull();
    expect(trimOrNull({ value: '   ' })).toBeNull();
  });

  it('trims a filled value', () => {
    expect(trimOrNull({ value: ' x ' })).toBe('x');
  });

  it('passes null and non-strings through unchanged', () => {
    expect(trimOrNull({ value: null })).toBeNull();
    expect(trimOrNull({ value: 7 })).toBe(7);
    expect(trimOrNull({ value: undefined })).toBeUndefined();
  });
});

describe('squashOrNull', () => {
  it('collapses inner whitespace of every kind to one space', () => {
    expect(squashOrNull({ value: '  North \t  zone ' })).toBe('North zone');
    expect(squashOrNull({ value: 'a\n\nb' })).toBe('a b');
  });

  it('collapses a non-breaking space run and trims it at the ends', () => {
    expect(squashOrNull({ value: '\u00a0\u00a0North\u00a0 zone' })).toBe(
      'North zone',
    );
    expect(squashOrNull({ value: '\u00a0 \u00a0' })).toBeNull();
  });

  it('turns a blank value into null', () => {
    expect(squashOrNull({ value: '   ' })).toBeNull();
    expect(squashOrNull({ value: '' })).toBeNull();
  });

  it('passes non-strings through', () => {
    expect(squashOrNull({ value: undefined })).toBeUndefined();
    expect(squashOrNull({ value: 3 })).toBe(3);
    expect(squashOrNull({ value: null })).toBeNull();
  });
});

describe('squashEach', () => {
  it('collapses each string in a list', () => {
    expect(squashEach({ value: ['  Sales   Ops ', 'HR'] })).toEqual([
      'Sales Ops',
      'HR',
    ]);
  });

  it('passes a value that is not a list through', () => {
    expect(squashEach({ value: 'abc' })).toBe('abc');
    expect(squashEach({ value: undefined })).toBeUndefined();
    expect(squashEach({ value: null })).toBeNull();
  });

  it('keeps an empty list empty and non-string entries as they are', () => {
    expect(squashEach({ value: [] })).toEqual([]);
    expect(squashEach({ value: [5, null] })).toEqual([5, null]);
  });

  it('leaves a blank entry as an empty string for the DTO to refuse (IsNotEmpty per item)', () => {
    expect(squashEach({ value: ['  ', 'HR'] })).toEqual(['', 'HR']);
  });
});
