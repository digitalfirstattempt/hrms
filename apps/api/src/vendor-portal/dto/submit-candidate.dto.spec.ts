import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SubmitCandidateDto } from './submit-candidate.dto.js';

const body = {
  name: 'Deepa',
  phone: '9876543210',
  currentLocation: 'Pune',
  experienceMonths: 30,
  currentCtcPaise: 24_000_000,
  noticePeriodDays: 15,
  consent: true,
};

async function problems(extra: object) {
  const errors = await validate(
    plainToInstance(SubmitCandidateDto, { ...body, ...extra }),
  );
  return errors.map((e) => ({
    property: e.property,
    messages: Object.values(e.constraints ?? {}),
  }));
}

describe('SubmitCandidateDto.requirementId', () => {
  const id = '00000000-0000-4000-8000-0000000000b1';

  it.each([
    [{}],
    [{ requirementId: undefined }],
    [{ requirementId: null }],
    [{ requirementId: id }],
  ])('is optional: %j passes', async (extra) => {
    expect(await problems(extra)).toEqual([]);
  });

  it.each([[''], ['abc'], ['00000000-0000-0000-0000-00000000000g'], [42]])(
    'refuses %j with the vendor sentence on the field',
    async (requirementId) => {
      expect(await problems({ requirementId })).toEqual([
        {
          property: 'requirementId',
          messages: ['Choose one of your assigned requirements.'],
        },
      ]);
    },
  );
});
