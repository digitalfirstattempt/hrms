import { BadRequestException } from '@nestjs/common';
import { CANDIDATE_IMPORT_FIELD_KEYS, PHONE_MESSAGE } from '@fa/shared';
import { validate } from 'class-validator';
import { indiaDay } from '../common/date-only.js';
import { normalizeCustomChanges } from '../custom-fields/custom-fields.js';
import {
  convertCustomCells,
  convertRow,
  type ImportCells,
} from './candidate-import-row.js';

vi.mock('class-validator', async (importOriginal) => ({
  ...(await importOriginal<typeof import('class-validator')>()),
  validate: vi.fn(),
}));
vi.mock('../common/date-only.js', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../common/date-only.js')>();
  return { ...original, indiaDay: vi.fn(original.indiaDay) };
});
vi.mock('../custom-fields/custom-fields.js', () => ({
  normalizeCustomChanges: vi.fn(),
}));

const validateMock = vi.mocked(validate);
const normalizeMock = vi.mocked(normalizeCustomChanges);
const indiaDayMock = vi.mocked(indiaDay);

function cells(): ImportCells {
  const all = {} as ImportCells;
  for (const key of CANDIDATE_IMPORT_FIELD_KEYS) all[key] = '';
  all.name = 'Deepa';
  all.phone = '9876543210';
  return all;
}

describe('convertRow with a mocked validator', () => {
  afterEach(() => vi.clearAllMocks());

  it('falls back to the generic sentence when the first error has no constraints', async () => {
    validateMock.mockResolvedValueOnce([
      { property: 'name', constraints: undefined },
    ]);
    expect(await convertRow(cells())).toEqual({
      reason: 'This row has a value that is not valid.',
      code: 'INVALID',
    });
  });

  it('marks a phone error with the phone sentence as INVALID_PHONE', async () => {
    validateMock.mockResolvedValueOnce([
      { property: 'phone', constraints: { matches: PHONE_MESSAGE } },
    ]);
    expect(await convertRow(cells())).toEqual({
      reason: PHONE_MESSAGE,
      code: 'INVALID_PHONE',
    });
  });

  it('maps a phone error with a different sentence to INVALID', async () => {
    validateMock.mockResolvedValueOnce([
      { property: 'phone', constraints: { isString: 'Phone must be text.' } },
    ]);
    expect(await convertRow(cells())).toEqual({
      reason: 'Phone must be text.',
      code: 'INVALID',
    });
  });

  it('keeps INVALID for a non-phone error that carries the phone sentence', async () => {
    validateMock.mockResolvedValueOnce([
      { property: 'name', constraints: { matches: PHONE_MESSAGE } },
    ]);
    expect(await convertRow(cells())).toMatchObject({ code: 'INVALID' });
  });
});

describe('convertRow with a converter that fails unexpectedly', () => {
  afterEach(() => vi.clearAllMocks());

  it('rethrows an error that is not a cell error instead of turning it into a reason', async () => {
    const boom = new Error('clock broke');
    indiaDayMock.mockImplementationOnce(() => {
      throw boom;
    });
    const given = cells();
    given.dateOfBirth = '1995-03-10';
    await expect(convertRow(given)).rejects.toBe(boom);
    expect(validateMock).not.toHaveBeenCalled();
  });

  it('uses a single-sentence message whole, not its first letter', () => {
    normalizeMock.mockImplementationOnce(() => {
      throw new BadRequestException('Plain text body.');
    });
    expect(convertCustomCells([], { x: 'y' })).toEqual({
      reason: 'Plain text body.',
    });
  });
});

describe('convertCustomCells with a mocked normaliser', () => {
  afterEach(() => vi.clearAllMocks());

  it('gives the generic sentence when the error body has no message array', () => {
    normalizeMock.mockImplementationOnce(() => {
      throw new BadRequestException({});
    });
    expect(convertCustomCells([], { x: 'y' })).toEqual({
      reason: 'This row has a value that is not valid.',
    });
  });

  it('uses the first message of a validation error body', () => {
    normalizeMock.mockImplementationOnce(() => {
      throw new BadRequestException({ message: ['First.', 'Second.'] });
    });
    expect(convertCustomCells([], { x: 'y' })).toEqual({ reason: 'First.' });
  });

  it('rethrows an error that is not a bad request', () => {
    const boom = new Error('boom');
    normalizeMock.mockImplementationOnce(() => {
      throw boom;
    });
    expect(() => convertCustomCells([], { x: 'y' })).toThrow(boom);
  });

  it('drops null changes from the stored values', () => {
    normalizeMock.mockReturnValueOnce({ a: null, b: 'ok' });
    expect(convertCustomCells([], { a: 'x', b: 'ok' })).toEqual({
      values: { b: 'ok' },
    });
  });
});
