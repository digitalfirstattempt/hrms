import {
  IMPORT_NO,
  IMPORT_YES,
  type CandidateImportFieldKey,
} from '@fa/shared';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateCandidateDto } from '../candidates/dto/create-candidate.dto.js';
import { PHONE_MESSAGE } from '@fa/shared';
import {
  normalizeCustomChanges,
  type FieldDef,
} from '../candidates/candidate-fields.js';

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
      ownsTwoWheeler: yesNo(
        cells.ownsTwoWheeler,
        'Two-wheeler must be yes or no.',
      ),
      notes: cells.notes,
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
): { values: Record<string, string | number | boolean> } | { reason: string } {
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
    else input[id] = text;
  }
  try {
    const changes = normalizeCustomChanges(defs, input);
    const values: Record<string, string | number | boolean> = {};
    for (const [id, value] of Object.entries(changes)) {
      if (value !== null) values[id] = value;
    }
    return { values };
  } catch (error) {
    if (error instanceof BadRequestException) {
      const body = error.getResponse() as { message?: string[] };
      return {
        reason: body.message?.[0] ?? 'This row has a value that is not valid.',
      };
    }
    throw error;
  }
}
