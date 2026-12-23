import { CANDIDATE_SECTOR_MAX } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SubmitCandidateDto } from './submit-candidate.dto.js';

const base = {
  name: 'Deepa',
  phone: '9876543210',
  currentLocation: 'Pune',
  experienceMonths: 0,
  currentCtcPaise: 0,
  noticePeriodDays: 0,
  consent: true,
};

async function check(extra: object) {
  const dto = plainToInstance(SubmitCandidateDto, { ...base, ...extra });
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, properties: errors.map((e) => e.property) };
}

describe('SubmitCandidateDto profile fields (T-2502)', () => {
  it('are optional: a body without them passes and carries none', async () => {
    const { dto, properties } = await check({});
    expect(properties).toEqual([]);
    expect(dto.education).toBeUndefined();
    expect(dto.sector).toBeUndefined();
    expect(dto.currentCompany).toBeUndefined();
  });

  it.each([
    ['education', 120],
    ['sector', CANDIDATE_SECTOR_MAX],
    ['currentCompany', 120],
  ] as const)(
    '%s is trimmed, blank is null, and holds at most %i characters',
    async (field, max) => {
      expect((await check({ [field]: '  Retail ' })).dto[field]).toBe('Retail');
      const blank = await check({ [field]: '   ' });
      expect(blank.dto[field]).toBeNull();
      expect(blank.properties).toEqual([]);
      expect((await check({ [field]: 'a'.repeat(max) })).properties).toEqual(
        [],
      );
      expect(
        (await check({ [field]: 'a'.repeat(max + 1) })).properties,
      ).toEqual([field]);
      expect((await check({ [field]: 5 })).properties).toEqual([field]);
    },
  );

  it('still takes no owner, vendor or other candidate field', async () => {
    const { properties } = await check({ ownerId: 'u', skills: 'x' });
    expect(properties.sort()).toEqual(['ownerId', 'skills']);
  });
});

describe('SubmitCandidateDto customFields (T-2511)', () => {
  it('is an optional object of answers', async () => {
    const { dto, properties } = await check({ customFields: { f1: 'Cards' } });
    expect(properties).toEqual([]);
    expect(dto.customFields).toEqual({ f1: 'Cards' });
    expect((await check({ customFields: null })).properties).toEqual([]);
    expect((await check({ customFields: 'x' })).properties).toEqual([
      'customFields',
    ]);
    expect((await check({ customFields: ['x'] })).properties).toEqual([
      'customFields',
    ]);
  });
});
