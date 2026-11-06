import { importHeaderKey, MAX_DISBURSEMENT_REFERENCE } from '@fa/shared';
import { ImportFileError } from '../candidate-import/import-file-error.js';
import type { ImportFile } from '../candidate-import/import-file.js';
import { csvField, rupeesText } from '../reports/report-csv.js';

/** Lets Excel read UTF-8 names correctly. */
const BOM = '﻿';

/** `PAY-0001`: the payslip code as the bank file's narration carries it and the statement returns it. */
export function payslipCodeText(code: number): string {
  return `PAY-${String(code).padStart(4, '0')}`;
}

/** One payment of the bank file (T-1023, D-393). The account number is plain text here and nowhere else. */
export interface BankFileRow {
  code: number;
  month: string;
  beneficiary: string;
  bankName: string | null;
  ifsc: string;
  accountNumber: string;
  amountPaise: number;
}

/**
 * The bank bulk-transfer file (T-1023, D-393): a generic CSV, one row per unpaid approved payslip with the
 * balance still owed, then a totals row. The narration carries the payslip code, so the bank's statement
 * brings it back and `parseStatement` can match the line. Rupees by integer maths, CRLF, UTF-8 with a
 * byte-order mark and formula-safe text cells, like the report exports.
 */
export function bankFileCsv(rows: readonly BankFileRow[]): string {
  const line = (cells: (string | number | null)[]) =>
    cells.map((cell) => csvField(cell)).join(',');
  const total = rows.reduce((sum, r) => sum + r.amountPaise, 0);
  const out = [
    line([
      'Payslip',
      'Beneficiary name',
      'Bank',
      'IFSC',
      'Account number',
      'Amount (INR)',
      'Narration',
    ]),
    ...rows.map((r) =>
      line([
        payslipCodeText(r.code),
        r.beneficiary,
        r.bankName,
        r.ifsc,
        r.accountNumber,
        rupeesText(r.amountPaise),
        `Salary ${r.month} ${payslipCodeText(r.code)}`,
      ]),
    ),
    line(['Total', null, null, null, null, rupeesText(total), null]),
  ];
  return BOM + out.join('\r\n') + '\r\n';
}

/** One statement line, read. `problem` is set when the line cannot be used; the other fields are what could be read. */
export interface StatementLine {
  line: number;
  reference: string;
  paidOn: string | null;
  amountPaise: number | null;
  /** The payslip number found in the narration, or null. */
  code: number | null;
  problem: string | null;
}

/** The statement's columns, by the spellings banks use (compared by `importHeaderKey`). */
const COLUMNS = {
  reference: [
    'reference',
    'referenceno',
    'referencenumber',
    'utr',
    'utrno',
    'utrnumber',
    'transactionreference',
    'txnreference',
    'chqrefno',
  ],
  date: ['date', 'valuedate', 'transactiondate', 'txndate', 'paidon'],
  amount: [
    'amount',
    'amountinr',
    'debit',
    'debitamount',
    'withdrawal',
    'withdrawals',
  ],
  narration: [
    'narration',
    'description',
    'remarks',
    'particulars',
    'transactiondescription',
  ],
} as const;

/** Optional columns that say which way the money went. */
const DIRECTION = {
  type: ['type', 'drcr', 'crdr', 'transactiontype', 'txntype', 'cr/dr'],
  credit: ['credit', 'creditamount', 'deposit', 'deposits'],
  debit: ['debit', 'debitamount', 'withdrawal', 'withdrawals'],
} as const;

/** A narration that reads like money coming back; only used when the statement has no direction column. */
const RETURN_WORDS = /\b(RTN|RETURN|RETURNED|REV|REVERSAL|REFUND)\b/i;

type ColumnKey = keyof typeof COLUMNS;
const LABEL: Record<ColumnKey, string> = {
  reference: 'Reference',
  date: 'Date',
  amount: 'Amount',
  narration: 'Narration',
};

/** The payslip code in a narration: `PAY-0007`, any case, any run of leading zeros. */
const CODE = /(?<![A-Za-z0-9])PAY-0*(\d{1,9})(?!\d)/gi;

/** Rupees text (`35,000.50`, `35000`) as integer paise, with no float. Null when it is not an amount of 1 paise or more. */
export function parseRupees(text: string): number | null {
  const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(
    text.replaceAll(',', '').trim(),
  );
  if (!match) return null;
  const paise =
    Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return paise > 0 && Number.isSafeInteger(paise) ? paise : null;
}

/** `YYYY-MM-DD`, `DD/MM/YYYY` or `DD-MM-YYYY` as `YYYY-MM-DD`; null when it is not a real day. */
export function parseStatementDate(text: string): string | null {
  const t = text.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  const dmy = /^(\d{2})[/-](\d{2})[/-](\d{4})$/.exec(t);
  const parts = iso
    ? [iso[1], iso[2], iso[3]]
    : dmy
      ? [dmy[3], dmy[2], dmy[1]]
      : null;
  if (!parts) return null;
  const [y, m, d] = parts;
  const day = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return day.getUTCFullYear() === Number(y) &&
    day.getUTCMonth() === Number(m) - 1 &&
    day.getUTCDate() === Number(d)
    ? `${y}-${m}-${d}`
    : null;
}

/**
 * Reads a bank statement (T-1023, D-394): needs a Reference, Date, Amount and Narration column (the usual bank
 * spellings are understood). Each line becomes a `StatementLine`; a line that cannot be read keeps its sentence in
 * `problem`. Throws `ImportFileError` when a column is missing.
 */
export function parseStatement(file: ImportFile): StatementLine[] {
  const keys = file.headers.map(importHeaderKey);
  const at = {} as Record<ColumnKey, number>;
  const missing: string[] = [];
  for (const key of Object.keys(COLUMNS) as ColumnKey[]) {
    const index = keys.findIndex((k) =>
      (COLUMNS[key] as readonly string[]).includes(k),
    );
    if (index < 0) missing.push(LABEL[key]);
    else at[key] = index;
  }
  const find = (names: readonly string[]) =>
    keys.findIndex((k) => (names as readonly string[]).includes(k));
  const typeAt = find(DIRECTION.type);
  const creditAt = find(DIRECTION.credit);
  const debitAt = find(DIRECTION.debit);
  // Separate Credit and Debit columns: the debit one is the payment, the other is money in.
  const split = creditAt >= 0 && debitAt >= 0;
  if (split) at.amount = debitAt;
  if (missing.length > 0) {
    throw new ImportFileError(
      `The statement needs these columns: ${missing.join(', ')}.`,
    );
  }
  return file.rows.map(({ line, fields }) => {
    const cell = (key: ColumnKey) => (fields[at[key]] ?? '').trim();
    const reference = cell('reference').toUpperCase();
    const paidOn = parseStatementDate(cell('date'));
    const amountPaise = parseRupees(cell('amount'));
    const credit =
      split && cell('amount') === '' && (fields[creditAt] ?? '').trim() !== '';
    const narration = cell('narration');
    const moneyIn =
      credit ||
      (typeAt >= 0 && /^(cr|credit)/i.test((fields[typeAt] ?? '').trim()));
    const looksReturned = typeAt < 0 && !split && RETURN_WORDS.test(narration);
    const codes = [
      ...new Set([...narration.matchAll(CODE)].map((m) => Number(m[1]))),
    ];
    const problem =
      reference === ''
        ? 'The reference is empty.'
        : reference.length > MAX_DISBURSEMENT_REFERENCE
          ? `The reference is longer than ${MAX_DISBURSEMENT_REFERENCE} characters.`
          : paidOn === null
            ? 'The date is not YYYY-MM-DD or DD/MM/YYYY.'
            : moneyIn
              ? 'This is money in (a credit), not a payment.'
              : amountPaise === null
                ? 'The amount is not a number above zero.'
                : looksReturned
                  ? 'The narration looks like a return or refund, not a payment.'
                  : codes.length === 0
                    ? 'No payslip code (PAY-0001) in the narration.'
                    : codes.length > 1
                      ? 'The narration names more than one payslip.'
                      : null;
    return {
      line,
      reference,
      paidOn,
      amountPaise,
      code: codes.length === 1 ? codes[0] : null,
      problem,
    };
  });
}
