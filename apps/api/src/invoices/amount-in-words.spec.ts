import { amountInWords, numberInWords } from './amount-in-words.js';

describe('numberInWords', () => {
  it('spells the small numbers', () => {
    expect(numberInWords(0)).toBe('Zero');
    expect(numberInWords(1)).toBe('One');
    expect(numberInWords(13)).toBe('Thirteen');
    expect(numberInWords(20)).toBe('Twenty');
    expect(numberInWords(42)).toBe('Forty Two');
    expect(numberInWords(99)).toBe('Ninety Nine');
  });

  it('spells hundreds without an "and"', () => {
    expect(numberInWords(100)).toBe('One Hundred');
    expect(numberInWords(101)).toBe('One Hundred One');
    expect(numberInWords(580)).toBe('Five Hundred Eighty');
    expect(numberInWords(999)).toBe('Nine Hundred Ninety Nine');
  });

  it('groups the Indian way: thousand, lakh, crore', () => {
    expect(numberInWords(1000)).toBe('One Thousand');
    expect(numberInWords(42_500)).toBe('Forty Two Thousand Five Hundred');
    expect(numberInWords(99_999)).toBe(
      'Ninety Nine Thousand Nine Hundred Ninety Nine',
    );
    expect(numberInWords(100_000)).toBe('One Lakh');
    expect(numberInWords(1_234_567)).toBe(
      'Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven',
    );
    expect(numberInWords(10_000_000)).toBe('One Crore');
    expect(numberInWords(21_474_836)).toBe(
      'Two Crore Fourteen Lakh Seventy Four Thousand Eight Hundred Thirty Six',
    );
  });

  it('skips an empty group', () => {
    expect(numberInWords(100_001)).toBe('One Lakh One');
    expect(numberInWords(10_000_100)).toBe('One Crore One Hundred');
    expect(numberInWords(10_100_000)).toBe('One Crore One Lakh');
  });

  it('says a hundred crore or more in crores', () => {
    expect(numberInWords(1_000_000_000)).toBe('One Hundred Crore');
    expect(numberInWords(12_345_678_901)).toBe(
      'One Thousand Two Hundred Thirty Four Crore Fifty Six Lakh Seventy Eight Thousand Nine Hundred One',
    );
  });

  it('refuses a negative or fractional number', () => {
    expect(() => numberInWords(-1)).toThrow(RangeError);
    expect(() => numberInWords(1.5)).toThrow(RangeError);
    expect(() => numberInWords(Number.NaN)).toThrow(RangeError);
  });
});

describe('amountInWords', () => {
  it('writes whole rupees with no paise', () => {
    expect(amountInWords(4_250_000)).toBe(
      'Rupees Forty Two Thousand Five Hundred Only',
    );
    expect(amountInWords(4_248_000)).toBe(
      'Rupees Forty Two Thousand Four Hundred Eighty Only',
    );
  });

  it('adds the paise after "and"', () => {
    expect(amountInWords(4_250_080)).toBe(
      'Rupees Forty Two Thousand Five Hundred and Eighty Paise Only',
    );
    expect(amountInWords(4_250_005)).toBe(
      'Rupees Forty Two Thousand Five Hundred and Five Paise Only',
    );
  });

  it('is singular for one rupee and one paisa', () => {
    expect(amountInWords(100)).toBe('Rupee One Only');
    expect(amountInWords(101)).toBe('Rupee One and One Paisa Only');
    expect(amountInWords(200)).toBe('Rupees Two Only');
    expect(amountInWords(102)).toBe('Rupee One and Two Paise Only');
    expect(amountInWords(1_001)).toBe('Rupees Ten and One Paisa Only');
  });

  it('handles zero and paise alone', () => {
    expect(amountInWords(0)).toBe('Rupees Zero Only');
    expect(amountInWords(50)).toBe('Fifty Paise Only');
    expect(amountInWords(1)).toBe('One Paisa Only');
  });

  it('writes lakh and crore totals', () => {
    expect(amountInWords(10_000_000)).toBe('Rupees One Lakh Only');
    expect(amountInWords(1_000_000_000)).toBe('Rupees One Crore Only');
    expect(amountInWords(1_234_567_800)).toBe(
      'Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Only',
    );
  });

  it('writes the largest invoice total, the Int maximum', () => {
    expect(amountInWords(2_147_483_647)).toBe(
      'Rupees Two Crore Fourteen Lakh Seventy Four Thousand Eight Hundred Thirty Six and Forty Seven Paise Only',
    );
  });

  it('refuses negative or fractional paise', () => {
    expect(() => amountInWords(-1)).toThrow(RangeError);
    expect(() => amountInWords(10.5)).toThrow(RangeError);
  });
});
