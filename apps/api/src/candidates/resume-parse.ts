import { normalizePhone, type CandidateGender } from '@fa/shared';
import { normalizeEmail } from '../auth/email.js';
import { fromDbDate, toDbDate } from '../common/date-only.js';

/**
 * What a resume's text gave (T-1647, FLOW-026). Every field is a guess for the recruiter to check, so a field we are
 * not sure of is null. Nothing here is stored.
 */
export type ParsedResume = {
  name: string | null;
  phone: string | null;
  email: string | null;
  dateOfBirth: string | null;
  gender: CandidateGender | null;
};

const MONTHS = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE = /(?:\+?91[\s-]*|0)?[6-9](?:[\s-]?\d){9}/g;
const NOT_A_NAME =
  /resume|curriculum|vitae|\bcv\b|profile|email|e-mail|phone|mobile|contact|address|objective|summary|career/i;

/** A real day `YYYY-MM-DD`, or null; the year must make the person 14 to 90 on `today` (`YYYY-MM-DD`). */
function realBirthDay(
  year: number,
  month: number,
  day: number,
  today: string,
): string | null {
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const date = toDbDate(iso);
  if (Number.isNaN(date.getTime()) || fromDbDate(date) !== iso) return null;
  const nowYear = Number(today.slice(0, 4));
  if (year > nowYear - 14 || year < nowYear - 90) return null;
  return iso;
}

function dateOfBirthOf(text: string, today: string): string | null {
  const label =
    /(?:date\s*of\s*birth|d\.?\s?o\.?\s?b\.?|born(?:\s+on)?)\s*[:\-–]?\s*([^\n]{0,40})/i.exec(
      text,
    );
  if (!label) return null;
  const tail = label[1];
  const numeric = /(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})/.exec(tail);
  if (numeric) {
    return realBirthDay(
      Number(numeric[3]),
      Number(numeric[2]),
      Number(numeric[1]),
      today,
    );
  }
  const words =
    /(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]{3,9})[\s,.-]+(\d{4})/.exec(tail);
  if (words) {
    const month = MONTHS.indexOf(words[2].slice(0, 3).toLowerCase()) + 1;
    if (month > 0) {
      return realBirthDay(Number(words[3]), month, Number(words[1]), today);
    }
  }
  return null;
}

function genderOf(text: string): CandidateGender | null {
  const found = /(?:gender|sex)\s*[:\-–]?\s*(male|female|other)\b/i.exec(text);
  if (!found) return null;
  return found[1].toUpperCase() as CandidateGender;
}

function nameOf(text: string): string | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .slice(0, 8);
  for (const line of lines) {
    const label = /^name\s*[:\-–]\s*(.+)$/i.exec(line);
    const candidate = label ? label[1].trim() : line;
    if (NOT_A_NAME.test(candidate) && !label) continue;
    const words = candidate.split(/\s+/);
    if (
      words.length >= 1 &&
      words.length <= 4 &&
      candidate.length <= 60 &&
      /^[\p{L}][\p{L}.' -]*$/u.test(candidate)
    ) {
      return candidate;
    }
  }
  return null;
}

function phoneOf(text: string): string | null {
  for (const match of text.matchAll(PHONE)) {
    const phone = normalizePhone(match[0]);
    if (phone) return phone;
  }
  return null;
}

/** Picks the contact and profile fields out of a resume's plain text. `today` is `YYYY-MM-DD`. */
export function parseResumeText(text: string, today: string): ParsedResume {
  const email = EMAIL.exec(text);
  return {
    name: nameOf(text),
    phone: phoneOf(text),
    email: email ? normalizeEmail(email[0]) : null,
    dateOfBirth: dateOfBirthOf(text, today),
    gender: genderOf(text),
  };
}
