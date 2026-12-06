import { BadRequestException } from '@nestjs/common';
import {
  IMPORT_BAD_MAPPING,
  cellsOf,
  padded,
  parseImportMapping,
} from './import-mapping.js';

const FIELDS = [
  { key: 'name', required: true },
  { key: 'phone', required: false },
  { key: 'email', required: false },
] as const;
const NEEDS = 'Choose a column for the name.';
const HEADERS = ['Full Name', 'Mobile', 'Mail'];

function refusal(text: string, headers = HEADERS, fields = FIELDS) {
  try {
    parseImportMapping(text, headers, fields, NEEDS);
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).message;
  }
  throw new Error('expected a refusal');
}

describe('parseImportMapping', () => {
  it('returns the header per field and drops blanks and non-text values', () => {
    expect(
      parseImportMapping(
        JSON.stringify({ name: 'Full Name', phone: '', email: 5 }),
        HEADERS,
        FIELDS,
        NEEDS,
      ),
    ).toEqual({ name: 'Full Name' });
  });

  it.each(['[]', '"x"', 'null', '7', '{bad'])(
    'refuses mapping text %s that is not an object',
    (text) => {
      expect(refusal(text)).toBe(IMPORT_BAD_MAPPING);
    },
  );

  it('refuses a key that is not a field', () => {
    expect(refusal('{"hacker":"Full Name","name":"Full Name"}')).toBe(
      IMPORT_BAD_MAPPING,
    );
  });

  it('refuses a header that is not a column in the file', () => {
    expect(refusal('{"name":"Full Nme"}')).toBe(
      'The file has no column named "Full Nme". Choose the columns again.',
    );
  });

  it('refuses one column chosen for two fields', () => {
    expect(refusal('{"name":"Mobile","phone":"Mobile"}')).toBe(
      'The column "Mobile" is chosen for more than one field.',
    );
  });

  it('requires every required field to be mapped', () => {
    expect(refusal('{}')).toBe(NEEDS);
    expect(refusal('{"name":""}')).toBe(NEEDS);
    expect(refusal('{"name":null,"phone":"Mobile"}')).toBe(NEEDS);
  });

  it('accepts an empty mapping when no field is required', () => {
    expect(
      parseImportMapping(
        '{"name":null,"phone":5,"email":""}',
        HEADERS,
        [
          { key: 'name', required: false },
          { key: 'phone', required: false },
          { key: 'email', required: false },
        ],
        NEEDS,
      ),
    ).toEqual({});
  });
});

describe('padded', () => {
  it('pads a short row and cuts a long row to the header length', () => {
    expect(padded(['a'], 3)).toEqual(['a', '', '']);
    expect(padded(['a', 'b', 'c', 'd'], 2)).toEqual(['a', 'b']);
    expect(padded([], 0)).toEqual([]);
  });
});

describe('cellsOf', () => {
  const keys = ['name', 'phone'] as const;

  it('reads a mapped cell trimmed and an unmapped field as empty text', () => {
    expect(
      cellsOf(
        [' Ravi ', '99'],
        { name: 'Full Name' },
        ['Full Name', 'M'],
        keys,
      ),
    ).toEqual({ name: 'Ravi', phone: '' });
  });

  it('reads a mapping to a header that is not in the file as empty text', () => {
    expect(cellsOf(['x'], { name: 'Missing' }, ['Full Name'], keys)).toEqual({
      name: '',
      phone: '',
    });
  });

  it('reads a short row as empty text', () => {
    expect(
      cellsOf(
        ['x'],
        { name: 'Full Name', phone: 'Mobile' },
        ['Full Name', 'Mobile'],
        keys,
      ),
    ).toEqual({ name: 'x', phone: '' });
  });

  it('reads only the first of two columns with the same header (pinned)', () => {
    expect(cellsOf(['a', 'b'], { name: 'Dup' }, ['Dup', 'Dup'], keys)).toEqual({
      name: 'a',
      phone: '',
    });
  });
});

describe('parseImportMapping, order of checks', () => {
  it('answers 400 with the bad-mapping sentence for text that is not JSON', () => {
    try {
      parseImportMapping('{bad', HEADERS, FIELDS, NEEDS);
      throw new Error('expected a refusal');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getStatus()).toBe(400);
      expect((error as BadRequestException).message).toBe(IMPORT_BAD_MAPPING);
    }
  });

  it('checks the key before the header, so a bad key wins over a missing column', () => {
    expect(refusal('{"hacker":"No such column"}')).toBe(IMPORT_BAD_MAPPING);
  });

  it('refuses an unknown key even when its value is blank', () => {
    expect(refusal('{"hacker":"","name":"Full Name"}')).toBe(
      IMPORT_BAD_MAPPING,
    );
  });

  it('checks the missing column before the required field', () => {
    expect(refusal('{"phone":"Nope"}')).toBe(
      'The file has no column named "Nope". Choose the columns again.',
    );
  });

  it('ignores a file column that no field uses, even a repeated one', () => {
    expect(
      parseImportMapping(
        '{"name":"Full Name"}',
        ['Full Name', 'Extra', 'Extra'],
        FIELDS,
        NEEDS,
      ),
    ).toEqual({ name: 'Full Name' });
  });

  it('matches a header exactly, so different case is a missing column', () => {
    expect(refusal('{"name":"full name"}')).toBe(
      'The file has no column named "full name". Choose the columns again.',
    );
  });

  it('uses the caller sentence for a missing required field', () => {
    expect(
      (() => {
        try {
          parseImportMapping('{}', HEADERS, FIELDS, 'Pick the name column.');
        } catch (error) {
          return (error as BadRequestException).message;
        }
        return null;
      })(),
    ).toBe('Pick the name column.');
  });
});

describe('padded and cellsOf, boundaries', () => {
  it('pads to zero length as an empty row', () => {
    expect(padded(['a', 'b'], 0)).toEqual([]);
    expect(padded(['a', 'b', 'c'], 2)).toEqual(['a', 'b']);
  });

  it('reads a blank-only cell as empty text', () => {
    expect(cellsOf(['  '], { name: 'N' }, ['N'], ['name'] as const)).toEqual({
      name: '',
    });
  });
});
