import {
  CANDIDATE_SOURCE_LABEL,
  CANDIDATE_SOURCES,
  IMPORT_NO,
  IMPORT_YES,
  importHeaderKey,
  type CandidateGender,
  type CandidateImportFieldKey,
  type CandidateSource,
  type CustomFieldValue,
} from '@fa/shared';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateCandidateDto } from '../candidates/dto/create-candidate.dto.js';
import { indiaDay } from '../common/date-only.js';
import { PHONE_MESSAGE } from '@fa/shared';
import {
  normalizeCustomChanges,
  type FieldDef,
} from '../custom-fields/custom-fields.js';

export type ImportRejectCode =
  | 'INVALID'
  | 'INVALID_PHONE'
  | 'PHONE_TAKEN'
  | 'EMAIL_TAKEN'
  | 'DUPLICATE_IN_FILE'
  | 'NOT_SUBMITTED'
  | 'FAILED';

/** The trimmed text of each mapped field of one row; a field with no column, or an empty cell, is `''`. */
export type ImportCells = Record<CandidateImportFieldKey, string>;

export type ConvertedRow =
  | { dto: CreateCandidateDto; consent: boolean }
  | { reason: string; code: ImportRejectCode };

/** Raised by a cell converter with the sentence that says what to fix. */
export class CellError extends Error {}

const INTEGER = /^\d+$/;
const RUPEES = /^\d+(\.\d{1,2})?$/;

/** An optional whole number; empty = not given. */
export function wholeNumber(text: string, message: string): number | undefined {
  if (text === '') return undefined;
  if (!INTEGER.test(text) || text.length > 9) throw new CellError(message);
  return Number(text);
}

/** Rupees a year typed as `450000`, `4,50,000` or `450000.50` to integer paise, by string maths (never a float). */
function rupeesToPaise(text: string, message: string): number | undefined {
  if (text === '') return undefined;
  const clean = text.replace(/[,\s₹]/g, '');
  if (!RUPEES.test(clean)) throw new CellError(message);
  const [whole, fraction = ''] = clean.split('.');
  if (whole.length > 9) throw new CellError(message);
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function yesNo(text: string, message: string): boolean | undefined {
  if (text === '') return undefined;
  const word = text.toLowerCase();
  if ((IMPORT_YES as readonly string[]).includes(word)) return true;
  if ((IMPORT_NO as readonly string[]).includes(word)) return false;
  throw new CellError(message);
}

const ISO_DAY = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const INDIAN_DAY = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/;

/** A birth date typed as `1995-03-10` or the Indian `10/03/1995` (also with `-` or `.`) to `YYYY-MM-DD`; the DTO and service check the rest. */
export function importDay(text: string, message: string): string | undefined {
  if (text === '') return undefined;
  const iso = ISO_DAY.exec(text);
  const indian = INDIAN_DAY.exec(text);
  const parts = iso
    ? [iso[1], iso[2], iso[3]]
    : indian
      ? [indian[3], indian[2], indian[1]]
      : null;
  if (!parts) throw new CellError(message);
  const [y, m, d] = parts;
  const day = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  const check = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== day)
    throw new CellError(message);
  if (day > indiaDay(new Date())) {
    throw new CellError('The date of birth cannot be in the future.');
  }
  return day;
}

const GENDER_WORDS: Record<string, CandidateGender> = {
  male: 'MALE',
  m: 'MALE',
  female: 'FEMALE',
  f: 'FEMALE',
  other: 'OTHER',
  o: 'OTHER',
};

/** `Male`, `F`, `other`... to the stored gender. */
export function importGender(
  text: string,
  message: string,
): CandidateGender | undefined {
  if (text === '') return undefined;
  const gender = GENDER_WORDS[importHeaderKey(text)];
  if (!gender) throw new CellError(message);
  return gender;
}

/** A source typed as its label (`Job portal`, `Walk-in`) or its key (`PORTAL`, `WALK_IN`). */
export function importSource(
  text: string,
  message: string,
): CandidateSource | undefined {
  if (text === '') return undefined;
  const key = importHeaderKey(text);
  const source = CANDIDATE_SOURCES.find(
    (s) =>
      importHeaderKey(s) === key ||
      importHeaderKey(CANDIDATE_SOURCE_LABEL[s]) === key,
  );
  if (!source) throw new CellError(message);
  return source;
}

/**
 * One row's cells through the same `CreateCandidateDto` rules as `POST /candidates` (D-025 phone, D-009 email, field
 * lengths and bounds). The first problem becomes the reason. `consent` is true only for a "yes" in the consent
 * column; a "no" or an empty cell records nothing.
 */
export async function convertRow(cells: ImportCells): Promise<ConvertedRow> {
  let data: Record<string, unknown>;
  let consent: boolean | undefined;
  try {
    data = {
      name: cells.name,
      phone: cells.phone,
      email: cells.email,
      currentCompany: cells.currentCompany,
      experienceMonths: wholeNumber(
        cells.experienceMonths,
        'Enter the experience in whole months.',
      ),
      currentCtcPaise: rupeesToPaise(
        cells.currentCtc,
        'Enter the current CTC in rupees a year, for example 450000.',
      ),
      expectedCtcPaise: rupeesToPaise(
        cells.expectedCtc,
        'Enter the expected CTC in rupees a year, for example 450000.',
      ),
      noticePeriodDays: wholeNumber(
        cells.noticePeriodDays,
        'Enter the notice period in whole days.',
      ),
      currentLocation: cells.currentLocation,
      education: cells.education,
      skills: cells.skills,
      ownsTwoWheeler: yesNo(
        cells.ownsTwoWheeler,
        'Two-wheeler must be yes or no.',
      ),
      notes: cells.notes,
      dateOfBirth: importDay(
        cells.dateOfBirth,
        'Enter the date of birth as YYYY-MM-DD or DD/MM/YYYY.',
      ),
      gender: importGender(
        cells.gender,
        'Gender must be male, female or other.',
      ),
      source: importSource(
        cells.source,
        'Source must be job portal, referral, vendor, walk-in, website or other.',
      ),
    };
    consent = yesNo(cells.consent, 'Consent must be yes or no.');
  } catch (error) {
    if (error instanceof CellError)
      return { reason: error.message, code: 'INVALID' };
    throw error;
  }
  for (const key of Object.keys(data)) {
    if (data[key] === undefined) delete data[key];
  }
  const dto = plainToInstance(CreateCandidateDto, data);
  const errors = await validate(dto);
  if (errors.length === 0) return { dto, consent: consent === true };
  const [first] = errors;
  const reason =
    Object.values(first.constraints ?? {})[0] ??
    'This row has a value that is not valid.';
  return {
    reason,
    code:
      first.property === 'phone' && reason === PHONE_MESSAGE
        ? 'INVALID_PHONE'
        : 'INVALID',
  };
}

const NUMERIC = /^-?\d+(\.\d+)?$/;

/**
 * One row's custom-field cells (field id to text; empty = not given) through the same per-type rules as the candidate
 * form (T-987, T-845 `normalizeCustomChanges`). Returns the values in stored form, or the API's sentence for the first
 * value that does not fit.
 */
export function convertCustomCells(
  defs: FieldDef[],
  cells: Record<string, string>,
): { values: Record<string, CustomFieldValue> } | { reason: string } {
  const byId = new Map(defs.map((d) => [d.id, d]));
  const input: Record<string, unknown> = {};
  for (const [id, text] of Object.entries(cells)) {
    if (text === '') continue;
    const type = byId.get(id)?.type;
    const word = text.toLowerCase();
    if (type === 'NUMBER' && NUMERIC.test(text)) input[id] = Number(text);
    else if (
      type === 'BOOLEAN' &&
      (IMPORT_YES as readonly string[]).includes(word)
    )
      input[id] = true;
    else if (
      type === 'BOOLEAN' &&
      (IMPORT_NO as readonly string[]).includes(word)
    )
      input[id] = false;
    else if (type === 'MULTISELECT')
      // One cell holds the chosen options, separated by `;`.
      input[id] = text
        .split(';')
        .map((o) => o.trim())
        .filter((o) => o !== '');
    else input[id] = text;
  }
  try {
    const changes = normalizeCustomChanges(defs, input);
    const values: Record<string, CustomFieldValue> = {};
    for (const [id, value] of Object.entries(changes)) {
      if (value !== null) values[id] = value;
    }
    return { values };
  } catch (error) {
    if (error instanceof BadRequestException) {
      const body = error.getResponse() as { message?: string | string[] };
      const message = Array.isArray(body.message)
        ? body.message[0]
        : body.message;
      return {
        reason: message ?? 'This row has a value that is not valid.',
      };
    }
    throw error;
  }
}
