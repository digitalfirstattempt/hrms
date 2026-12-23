import { BadRequestException } from '@nestjs/common';
import {
  CUSTOM_FIELD_TEXT_MAX,
  CUSTOM_FIELD_TEXTAREA_MAX,
  CUSTOM_FIELDS_MAX_PER_ENTITY,
} from '@fa/shared';
import {
  applicationAnswers,
  applicationFields,
  fillEmptyCustomValues,
  shownCustomValues,
} from './application-fields.js';
import { FIELD_GONE } from './custom-fields.js';

const AGENCY = 'a-1';
const FIELDS = [
  {
    id: 'product',
    label: 'Product',
    type: 'SELECT',
    options: ['Home loans', 'Cards'],
  },
  { id: 'about', label: 'About you', type: 'TEXTAREA', options: [] },
  { id: 'city', label: 'City', type: 'TEXT', options: [] },
  { id: 'deals', label: 'Deals', type: 'NUMBER', options: [] },
  { id: 'bike', label: 'Has a bike', type: 'BOOLEAN', options: [] },
];

function fieldsDb(rows: unknown[] = FIELDS) {
  const findMany = vi.fn().mockResolvedValue(rows);
  return { findMany, db: { customField: { findMany } } as never };
}

describe('applicationFields (T-2511)', () => {
  it('reads only the live, switched-on candidate fields of the one agency, and only what an applicant needs', async () => {
    const { db, findMany } = fieldsDb();
    await applicationFields(db, AGENCY);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        agencyId: AGENCY,
        entity: 'CANDIDATE',
        archivedAt: null,
        askOnApplicationForms: true,
      },
      // No hint, hidden roles or required setting: those are staff's.
      select: { id: true, label: true, type: true, options: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: CUSTOM_FIELDS_MAX_PER_ENTITY,
    });
  });
});

describe('applicationAnswers (T-2511)', () => {
  const problems = async (input: Record<string, unknown>) => {
    const error = await applicationAnswers(fieldsDb().db, AGENCY, input).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(BadRequestException);
    return (
      (error as BadRequestException).getResponse() as {
        fields: Record<string, string[]>;
      }
    ).fields;
  };

  it.each([undefined, null, {}])(
    '%j is no answer and reads nothing',
    async (input) => {
      const { db, findMany } = fieldsDb();
      await expect(applicationAnswers(db, AGENCY, input)).resolves.toEqual({});
      expect(findMany).not.toHaveBeenCalled();
    },
  );

  it('returns the stored form, blanks left out, a zero and a "no" kept', async () => {
    await expect(
      applicationAnswers(fieldsDb().db, AGENCY, {
        product: 'Home loans',
        about: '  Sells loans ',
        city: '   ',
        deals: 0,
        bike: false,
      }),
    ).resolves.toEqual({
      product: 'Home loans',
      about: 'Sells loans',
      deals: 0,
      bike: false,
    });
  });

  it('refuses an id that is not asked, an internal field included, like one that does not exist', async () => {
    expect(await problems({ 'internal-rating': 'A', city: 'Pune' })).toEqual({
      'customFields.internal-rating': [FIELD_GONE],
    });
  });

  it('refuses every answer once no field is asked any more', async () => {
    await expect(
      applicationAnswers(fieldsDb([]).db, AGENCY, { product: 'Cards' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('checks options, types and lengths like a staff form', async () => {
    expect(
      await problems({
        product: 'Gold loans',
        deals: 'ten',
        city: 'x'.repeat(CUSTOM_FIELD_TEXT_MAX + 1),
        about: 'x'.repeat(CUSTOM_FIELD_TEXTAREA_MAX + 1),
      }),
    ).toEqual({
      'customFields.product': ['Choose one of the listed options for Product.'],
      'customFields.deals': ['Enter a number for Deals.'],
      'customFields.city': [
        `Keep City to ${CUSTOM_FIELD_TEXT_MAX} characters.`,
      ],
      'customFields.about': [
        `Keep About you to ${CUSTOM_FIELD_TEXTAREA_MAX} characters.`,
      ],
    });
  });
});

describe('fillEmptyCustomValues (T-2511)', () => {
  const ACTOR = { id: 'u-1', agencyId: AGENCY };
  const SCOPE = { ownerId: 'u-1' };

  function setup(stored: unknown, count = 1) {
    const tx = {
      $queryRaw: vi
        .fn()
        .mockResolvedValue(
          stored === undefined ? [] : [{ customFields: stored }],
        ),
      candidate: { updateMany: vi.fn().mockResolvedValue({ count }) },
      candidateCustomValueChange: { create: vi.fn().mockResolvedValue({}) },
    };
    return tx;
  }

  it('fills only the empty fields, inside the scope, and logs the ids filled, never a value', async () => {
    const tx = setup({ product: 'Cards', bike: false });
    await fillEmptyCustomValues(
      tx as never,
      'c-1',
      SCOPE,
      { product: 'Home loans', bike: true, city: 'Pune' },
      ACTOR,
    );
    expect(tx.$queryRaw.mock.calls[0][0].join('?')).toContain('FOR UPDATE');
    expect(tx.candidate.updateMany).toHaveBeenCalledWith({
      where: { AND: [{ id: 'c-1' }, SCOPE, { archivedAt: null }] },
      data: { customFields: { product: 'Cards', bike: false, city: 'Pune' } },
    });
    expect(tx.candidateCustomValueChange.create).toHaveBeenCalledWith({
      data: {
        agencyId: AGENCY,
        candidateId: 'c-1',
        fieldIds: ['city'],
        changedById: 'u-1',
      },
    });
  });

  it.each([null, undefined, {}])(
    '%j answers touch nothing',
    async (answers) => {
      const tx = setup({});
      await fillEmptyCustomValues(
        tx as never,
        'c-1',
        {},
        answers as never,
        ACTOR,
      );
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(tx.candidate.updateMany).not.toHaveBeenCalled();
    },
  );

  it('writes nothing when every field already has a value, or the candidate is archived', async () => {
    for (const stored of [{ product: 'Cards' }, undefined]) {
      const tx = setup(stored);
      await fillEmptyCustomValues(
        tx as never,
        'c-1',
        SCOPE,
        { product: 'Home loans' },
        ACTOR,
      );
      expect(tx.candidate.updateMany).not.toHaveBeenCalled();
      expect(tx.candidateCustomValueChange.create).not.toHaveBeenCalled();
    }
  });

  it('logs nothing when the candidate is outside the scope, or nobody on staff wrote it', async () => {
    const outside = setup({}, 0);
    await fillEmptyCustomValues(
      outside as never,
      'c-1',
      SCOPE,
      { product: 'Cards' },
      ACTOR,
    );
    expect(outside.candidateCustomValueChange.create).not.toHaveBeenCalled();
    const vendor = setup({});
    await fillEmptyCustomValues(
      vendor as never,
      'c-1',
      SCOPE,
      { product: 'Cards' },
      null,
    );
    expect(vendor.candidate.updateMany).toHaveBeenCalledTimes(1);
    expect(vendor.candidateCustomValueChange.create).not.toHaveBeenCalled();
  });
});

describe('shownCustomValues', () => {
  it('leaves out hidden fields, and reads none from null', () => {
    expect(shownCustomValues({ a: 1, b: 'x' }, new Set(['b']))).toEqual({
      a: 1,
    });
    expect(shownCustomValues(null, new Set())).toEqual({});
  });
});
