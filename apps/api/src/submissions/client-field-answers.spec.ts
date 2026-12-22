import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  clientFieldAnswerSnapshots,
  clientFieldAnswersOf,
  clientFormChangeNote,
  maskedClientFields,
  mergedClientFieldAnswers,
} from './client-field-answers.js';
import {
  CreateSubmissionDto,
  isClientFieldAnswerMap,
} from './dto/create-submission.dto.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

const fields = [
  {
    id: A,
    label: 'Shift',
    type: 'CHOICE' as const,
    options: ['Day'],
    required: true,
  },
  {
    id: B,
    label: 'Years',
    type: 'NUMBER' as const,
    options: [],
    required: false,
  },
];

describe('clientFieldAnswerSnapshots (T-2457)', () => {
  it('returns snapshots in field order, trimmed', () => {
    expect(
      clientFieldAnswerSnapshots(fields, { [B]: ' 3 ', [A]: 'Day' }),
    ).toEqual([
      { fieldId: A, label: 'Shift', type: 'CHOICE', value: 'Day' },
      { fieldId: B, label: 'Years', type: 'NUMBER', value: '3' },
    ]);
  });

  it('returns null when there are no fields or nothing optional was answered', () => {
    expect(clientFieldAnswerSnapshots([], { [A]: 'x' })).toBeNull();
    expect(clientFieldAnswerSnapshots([fields[1]], {})).toBeNull();
  });

  it('throws 400 with code and ids for a missing required answer before an invalid one', () => {
    try {
      clientFieldAnswerSnapshots(fields, { [B]: 'x' });
      throw new Error('no throw');
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      expect((e as BadRequestException).getResponse()).toMatchObject({
        statusCode: 400,
        code: 'CLIENT_FIELDS_MISSING',
        fieldIds: [A],
      });
    }
  });

  it('throws 400 CLIENT_FIELDS_INVALID for an answer that does not fit', () => {
    expect(() => clientFieldAnswerSnapshots(fields, { [A]: 'Night' })).toThrow(
      BadRequestException,
    );
  });
});

describe('maskedClientFields (T-2502, D-22502)', () => {
  const label = (text: string, client: string) =>
    maskedClientFields([{ label: text, options: [] }], client)[0].label;

  it.each([
    ['Ever at Deepa Textiles?', 'Ever at Confidential Client?'],
    [
      'DEEPA  TEXTILES or deepa-textiles',
      `Confidential Client or Confidential Client`,
    ],
    ['Deepa Textiles Pvt. Ltd. staff?', 'Confidential Client. staff?'],
    ['Deepa Textiles’s site', 'Confidential Client’s site'],
    ['DeepaTextiles badge', 'Confidential Client badge'],
    ['Own bike?', 'Own bike?'],
    ['', ''],
  ])('%j reads %j', (text, masked) => {
    expect(label(text, 'Deepa Textiles Pvt Ltd')).toBe(masked);
  });

  it('masks whole words only', () => {
    expect(label('Start date at Star', 'Star')).toBe(
      'Start date at Confidential Client',
    );
  });

  it('treats the name as text, not a pattern, in any script', () => {
    expect(label('At C++ (India)? Or CC?', 'C++ (India)')).toBe(
      'At Confidential Client)? Or CC?',
    );
    expect(label('दीपा में काम?', 'दीपा')).toBe('Confidential Client में काम?');
  });

  it('keeps a name that is only a legal ending, and ignores one with no letters', () => {
    expect(label('At Limited?', 'Limited')).toBe('At Confidential Client?');
    expect(label('At - ?', '-')).toBe('At - ?');
    expect(label('At - ?', '')).toBe('At - ?');
  });

  it('keeps options in order and distinct', () => {
    expect(
      maskedClientFields(
        [
          {
            label: 'Where?',
            options: ['Deepa Textiles', 'Other', 'Deepa Textiles Ltd'],
          },
        ],
        'Deepa Textiles',
      )[0].options,
    ).toEqual(['Confidential Client', 'Other', 'Confidential Client (2)']);
  });
});

describe('clientFieldAnswerSnapshots for a reader who may not know the client (T-2502)', () => {
  const CLIENT = 'Deepa Textiles';
  const naming = [
    {
      id: A,
      label: 'Last site of Deepa Textiles',
      type: 'CHOICE' as const,
      options: ['Deepa Textiles', 'Other', 'Deepa Textiles Ltd'],
      required: true,
    },
    {
      id: B,
      label: 'Years at Deepa Textiles',
      type: 'NUMBER' as const,
      options: [],
      required: false,
    },
  ];
  const refusalOf = (answers: Record<string, string>) => {
    try {
      clientFieldAnswerSnapshots(naming, answers, CLIENT);
    } catch (e) {
      return (e as BadRequestException).getResponse();
    }
    throw new Error('no throw');
  };

  it.each([
    ['Confidential Client', 'Deepa Textiles'],
    ['Other', 'Other'],
    ['Confidential Client (2)', 'Deepa Textiles Ltd'],
  ])(
    'stores the option shown as %j as %j, with the real label',
    (sent, real) => {
      expect(
        clientFieldAnswerSnapshots(naming, { [A]: sent, [B]: '2' }, CLIENT),
      ).toEqual([
        { fieldId: A, label: naming[0].label, type: 'CHOICE', value: real },
        { fieldId: B, label: naming[1].label, type: 'NUMBER', value: '2' },
      ]);
    },
  );

  it.each([
    ['CLIENT_FIELDS_MISSING', {}, A],
    ['CLIENT_FIELDS_INVALID', { [A]: 'Other', [B]: 'x' }, B],
    // The real option is refused, so a guess never confirms who the client is.
    ['CLIENT_FIELDS_INVALID', { [A]: 'Deepa Textiles' }, A],
  ])('%s never quotes the name', (code, answers, fieldId) => {
    const response = refusalOf(answers);
    expect(response).toMatchObject({ code, fieldIds: [fieldId] });
    expect(JSON.stringify(response)).toContain('Confidential Client');
    expect(JSON.stringify(response)).not.toContain(CLIENT);
  });
});

describe('clientFieldAnswersOf', () => {
  it('reads a stored list and drops malformed items', () => {
    expect(
      clientFieldAnswersOf([
        { fieldId: A, label: 'Shift', type: 'CHOICE', value: 'Day', extra: 1 },
        { fieldId: B, label: 'Years', type: 'BOOLEAN', value: 'x' },
        { fieldId: B, label: 'Years', value: '3' },
        null,
        'x',
      ]),
    ).toEqual([{ fieldId: A, label: 'Shift', type: 'CHOICE', value: 'Day' }]);
  });

  it('reads null, an object or any non-list as none', () => {
    expect(clientFieldAnswersOf(null)).toEqual([]);
    expect(clientFieldAnswersOf({ [A]: 'x' })).toEqual([]);
    expect(clientFieldAnswersOf('x')).toEqual([]);
  });
});

describe('CreateSubmissionDto.clientFieldAnswers', () => {
  const base = {
    candidateId: '33333333-3333-4333-8333-333333333333',
    requirementId: '44444444-4444-4444-8444-444444444444',
  };
  const errorsOf = (body: object) =>
    validateSync(plainToInstance(CreateSubmissionDto, { ...base, ...body }));

  it('is optional', () => {
    expect(errorsOf({})).toEqual([]);
  });

  it('takes field ids to text, blank text included', () => {
    expect(errorsOf({ clientFieldAnswers: { [A]: 'Day', [B]: '' } })).toEqual(
      [],
    );
    expect(errorsOf({ clientFieldAnswers: {} })).toEqual([]);
  });

  it.each([
    ['a list', ['Day']],
    ['a string', 'Day'],
    ['a key that is not an id', { shift: 'Day' }],
    ['a value that is not text', { [A]: 3 }],
    ['a null value', { [A]: null }],
    ['an over-long answer', { [A]: 'x'.repeat(501) }],
    [
      'more answers than a client can have fields',
      Object.fromEntries(
        Array.from({ length: 21 }, (_, i) => [
          `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
          'x',
        ]),
      ),
    ],
  ])('refuses %s', (_, value) => {
    const errors = errorsOf({ clientFieldAnswers: value });
    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('clientFieldAnswers');
  });

  it('accepts exactly the max number of answers', () => {
    const answers = Object.fromEntries(
      Array.from({ length: 20 }, (_, i) => [
        `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        'x',
      ]),
    );
    expect(isClientFieldAnswerMap(answers)).toBe(true);
  });
});

describe('mergedClientFieldAnswers (T-2465)', () => {
  const shift = {
    fieldId: A,
    label: 'Shift',
    type: 'CHOICE' as const,
    value: 'Day',
  };
  const years = {
    fieldId: B,
    label: 'Years',
    type: 'NUMBER' as const,
    value: '3',
  };
  const gone = {
    fieldId: 'old',
    label: 'Old',
    type: 'TEXT' as const,
    value: 'x',
  };

  it('replaces the answers of live fields and keeps those of archived ones', () => {
    expect(mergedClientFieldAnswers(fields, [shift], [years, gone])).toEqual([
      shift,
      gone,
    ]);
  });

  it('is empty when nothing is answered and nothing was kept', () => {
    expect(mergedClientFieldAnswers(fields, [], [years])).toEqual([]);
    expect(mergedClientFieldAnswers([], [], [])).toEqual([]);
  });
});

describe('clientFormChangeNote (T-2465)', () => {
  const shift = (value: string) => ({
    fieldId: A,
    label: 'Shift',
    type: 'CHOICE' as const,
    value,
  });
  const years = {
    fieldId: B,
    label: 'Years',
    type: 'NUMBER' as const,
    value: '3',
  };

  it('is null when nothing changed', () => {
    expect(clientFormChangeNote('REQ-0001 Sales', [], [])).toBeNull();
    expect(
      clientFormChangeNote('REQ-0001 Sales', [shift('Day')], [shift('Day')]),
    ).toBeNull();
  });

  it('lists each added, changed and removed answer, removed last', () => {
    expect(
      clientFormChangeNote(
        'REQ-0001 Sales',
        [years, shift('Day')],
        [shift('Night')],
      ),
    ).toBe(
      'Client form updated for REQ-0001 Sales. Shift: "Day" → "Night"; Years: "3" → blank.',
    );
    expect(clientFormChangeNote('REQ-0001 Sales', [], [years])).toBe(
      'Client form updated for REQ-0001 Sales. Years: blank → "3".',
    );
  });
});
