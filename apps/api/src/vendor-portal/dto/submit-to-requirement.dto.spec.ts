import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SubmitToRequirementDto } from './submit-to-requirement.dto.js';

const id = '00000000-0000-4000-8000-0000000000b1';

async function problems(body: object) {
  const errors = await validate(plainToInstance(SubmitToRequirementDto, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return errors.map((e) => ({
    property: e.property,
    messages: Object.values(e.constraints ?? {}),
  }));
}

describe('SubmitToRequirementDto', () => {
  it.each([
    [{ requirementId: id }],
    [{ requirementId: id, answers: [] }],
    [{ requirementId: id, answers: [{ questionId: id, answer: 'YES' }] }],
    [{ requirementId: id, customFields: {} }],
    [
      {
        requirementId: id,
        customFields: { [id]: 'B.Com', x: 3, y: false, z: null },
      },
    ],
  ])('accepts %j', async (body) => {
    expect(await problems(body)).toEqual([]);
  });

  it.each([[undefined], [''], ['abc'], [42]])(
    'refuses requirementId %j with the vendor sentence',
    async (requirementId) => {
      expect(await problems({ requirementId })).toEqual([
        {
          property: 'requirementId',
          messages: ['Choose one of your available requirements.'],
        },
      ]);
    },
  );

  it('refuses an answer for a question that is not an id, and a field it does not know', async () => {
    expect(
      (
        await problems({
          requirementId: id,
          answers: [{ questionId: 'x', answer: 'a' }],
        })
      ).length,
    ).toBe(1);
    expect(
      (await problems({ requirementId: id, vendorId: 'v', stage: 'JOINED' }))
        .length,
    ).toBeGreaterThan(0);
  });
});

describe('SubmitToRequirementDto.customFields (T-2406)', () => {
  it.each([[[]], ['B.Com'], [3], [null]])(
    'refuses customFields %j that is not an object',
    async (customFields) => {
      const found = await problems({ requirementId: id, customFields });
      // null is "not sent" for @IsOptional, so it passes; every other non-object is refused.
      if (customFields === null) expect(found).toEqual([]);
      else
        expect(found).toEqual([
          {
            property: 'customFields',
            messages: ['Custom fields must be an object.'],
          },
        ]);
    },
  );
});
