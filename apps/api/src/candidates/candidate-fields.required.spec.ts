import { BadRequestException } from '@nestjs/common';
import { missingRequiredSentence } from '../custom-fields/custom-fields.js';
import { CustomFieldsService } from '../custom-fields/custom-fields.service.js';

const required = [
  { id: 'a', label: 'Notice reason' },
  { id: 'b', label: 'Shift' },
  { id: 'c', label: 'Visa' },
];

describe('missingRequiredSentence (T-990)', () => {
  it('is null when every required field has a value, a "no" included', () => {
    expect(
      missingRequiredSentence(required, { a: 'x', b: false, c: 0 }),
    ).toBeNull();
    expect(missingRequiredSentence([], {})).toBeNull();
  });

  it('names one or several missing fields in one sentence', () => {
    expect(missingRequiredSentence(required, { a: 'x', b: 'y' })).toBe(
      'Fill in Visa on the candidate before submitting.',
    );
    expect(missingRequiredSentence(required, null)).toBe(
      'Fill in Notice reason, Shift and Visa on the candidate before submitting.',
    );
  });
});

describe('CustomFieldsService required and hidden (T-990)', () => {
  it('refuses a field that is both required and hidden', async () => {
    const service = new CustomFieldsService({} as never);
    await expect(
      service.create(
        { id: 'o', agencyId: 'x', role: 'BOSS' },
        {
          entity: 'CANDIDATE',
          label: 'A',
          type: 'TEXT',
          hiddenFromRoles: ['RECRUITER'],
          requiredAtSubmission: true,
        },
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
