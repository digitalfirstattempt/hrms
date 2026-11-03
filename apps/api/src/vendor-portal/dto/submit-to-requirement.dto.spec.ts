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
