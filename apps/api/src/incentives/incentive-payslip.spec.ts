import {
  INCENTIVE_PAYSLIP_SELECT,
  incentivePayslip,
} from './incentive-payslip.js';

const paidOn = new Date('2026-12-01T00:00:00.000Z');
const slip = (over: object = {}) => ({
  id: 'slip',
  code: 4,
  archivedAt: null,
  disbursementState: 'PAID' as const,
  disbursements: [{ paidOn }],
  ...over,
});

describe('incentivePayslip (T-2563)', () => {
  it('gives the bank day once the payslip is paid out in full, and no internal field', () => {
    expect(incentivePayslip(slip())).toEqual({
      id: 'slip',
      code: 4,
      state: 'PAID',
      paidOn: '2026-12-01',
    });
  });

  it.each([
    ['nothing is paid out', { disbursementState: 'PENDING' as const }],
    ['only a part is paid out', { disbursementState: 'PART_PAID' as const }],
    [
      'nothing was left to pay out (net of nothing, no bank payment)',
      { disbursements: [] },
    ],
    ['the payslip is voided', { archivedAt: paidOn }],
  ])('gives no paid day when %s', (_name, over) => {
    const row = slip(over);
    expect(incentivePayslip(row)).toEqual({
      id: 'slip',
      code: 4,
      state: row.disbursementState,
      paidOn: null,
    });
  });

  it('reads only the latest payment that stands, never a failed or reversed one or the time of the run', () => {
    expect(INCENTIVE_PAYSLIP_SELECT.disbursements).toMatchObject({
      where: { status: 'PAID' },
      orderBy: [{ paidOn: 'desc' }, { id: 'asc' }],
      take: 1,
    });
    expect(INCENTIVE_PAYSLIP_SELECT).not.toHaveProperty('createdAt');
  });
});
