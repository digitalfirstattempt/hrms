import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { agreementTerms } from './client-agreements.service.js';

const none = {
  serviceType: null,
  commercialModel: null,
  feePaise: null,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
} as const;

describe('agreementTerms (T-1913)', () => {
  it('accepts no terms, and a recruitment or staffing model under its service type', () => {
    expect(agreementTerms({ ...none })).toEqual(none);
    expect(() =>
      agreementTerms({
        ...none,
        serviceType: 'RECRUITMENT',
        commercialModel: 'FLAT',
        feePaise: 100,
      }),
    ).not.toThrow();
    expect(() =>
      agreementTerms({
        ...none,
        serviceType: 'PAYROLL_STAFFING',
        commercialModel: 'PER_HEAD',
        feePaise: 100,
      }),
    ).not.toThrow();
  });

  it.each([
    ['BOTH', { serviceType: 'BOTH' as const }],
    [
      'a staffing model under recruitment',
      {
        serviceType: 'RECRUITMENT' as const,
        commercialModel: 'PER_HEAD' as const,
        feePaise: 100,
      },
    ],
    [
      'a model with no service type',
      { commercialModel: 'FLAT' as const, feePaise: 100 },
    ],
    [
      'a slab model',
      {
        serviceType: 'RECRUITMENT' as const,
        commercialModel: 'SLAB' as const,
      },
    ],
    ['a fee with no model', { feePaise: 100 }],
    [
      'a percentage model with no percentage',
      {
        serviceType: 'RECRUITMENT' as const,
        commercialModel: 'PERCENT_OF_CTC' as const,
      },
    ],
  ])('refuses %s', (_name, over) => {
    expect(() => agreementTerms({ ...none, ...over })).toThrow(
      BadRequestException,
    );
  });
});
