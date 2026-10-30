const ONES = [
  'Zero',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

/** 1 to 99 as words, "Forty Two". */
function underHundred(n: number): string {
  if (n < 20) return ONES[n];
  const tens = TENS[Math.floor(n / 10)];
  return n % 10 === 0 ? tens : `${tens} ${ONES[n % 10]}`;
}

/** 1 to 999 as words, "Five Hundred Eighty". */
function underThousand(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  const head = hundreds > 0 ? `${ONES[hundreds]} Hundred` : '';
  if (rest === 0) return head;
  return head ? `${head} ${underHundred(rest)}` : underHundred(rest);
}

/**
 * A whole number as words with Indian grouping: thousand, lakh (100,000), crore (10,000,000). A number of
 * crores of 100 or more is spoken the same way, "One Hundred Twenty Crore". 0 is "Zero".
 */
export function numberInWords(n: number): string {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new RangeError('numberInWords takes a whole number from 0');
  }
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  const lakh = Math.floor((n % 10_000_000) / 100_000);
  const thousand = Math.floor((n % 100_000) / 1000);
  const rest = n % 1000;
  if (crore > 0) parts.push(`${numberInWords(crore)} Crore`);
  if (lakh > 0) parts.push(`${underHundred(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${underHundred(thousand)} Thousand`);
  if (rest > 0) parts.push(underThousand(rest));
  return parts.join(' ');
}

/**
 * An amount in integer paise as the words printed under an invoice's total (T-518, D-098):
 * "Rupees Forty Two Thousand Five Hundred Only", with paise "Rupees Forty Two Thousand Five Hundred and
 * Eighty Paise Only". One rupee is "Rupee One", one paisa "One Paisa". Zero is "Rupees Zero Only"; paise alone is "Fifty Paise Only".
 */
export function amountInWords(paise: number): string {
  if (!Number.isSafeInteger(paise) || paise < 0) {
    throw new RangeError('amountInWords takes whole paise from 0');
  }
  const rupees = Math.floor(paise / 100);
  const rest = paise % 100;
  const unit = rupees === 1 ? 'Rupee' : 'Rupees';
  const head = `${unit} ${numberInWords(rupees)}`;
  if (rest === 0) return `${head} Only`;
  const paiseWords = `${numberInWords(rest)} ${rest === 1 ? 'Paisa' : 'Paise'}`;
  return rupees === 0 ? `${paiseWords} Only` : `${head} and ${paiseWords} Only`;
}
