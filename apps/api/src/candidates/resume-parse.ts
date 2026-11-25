import {
  CANDIDATE_SKILLS_MAX,
  normalizePhone,
  type CandidateGender,
} from '@fa/shared';
import { normalizeEmail } from '../auth/email.js';
import { fromDbDate, toDbDate } from '../common/date-only.js';
import { MAX_EXPERIENCE_MONTHS } from './dto/create-candidate.dto.js';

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
  /** Comma-separated items from the resume's skills section (T-1713). */
  skills: string | null;
  /** The highest qualification named, as a short label such as `B.Com` or `MBA` (T-1713). */
  education: string | null;
  /** Total work experience in whole months, read from a line that names experience (T-2354). */
  experienceMonths: number | null;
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

/** Section headings that end a skills section. */
const HEADING =
  /^(?:academic|achievements?|activities|awards?|career|certifications?|courses?|declaration|education|educational|employment|experience|hobbies|interests|internships?|languages?\s+known|objective|personal|professional\s+experience|profile|projects?|qualifications?|references?|strengths|summary|training|work)\b/i;
/** A skills heading, optionally followed on the same line by the list (`Key skills: Tally, GST`). */
const SKILLS_HEADING =
  /^(?:key|technical|core|it|computer|professional|soft|functional)?\s*skills?(?:\s*set)?(?:\s*(?:&|and)\s*[a-z]+)?\s*[:\-–]?\s*(.*)$/i;
const SKILL_ITEMS_MAX = 30;
const SKILL_LENGTH_MAX = 40;

/** Lines after a skills heading up to the next heading, split into short items; null when there is no skills section. */
function skillsOf(text: string): string | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const start = lines.findIndex((l) => SKILLS_HEADING.test(l));
  if (start < 0) return null;
  const body = [SKILLS_HEADING.exec(lines[start])?.[1] ?? ''];
  for (const line of lines.slice(start + 1, start + 13)) {
    if (HEADING.test(line) && line.length <= 40) break;
    body.push(line);
  }
  const seen = new Set<string>();
  const items: string[] = [];
  for (const line of body) {
    // "Software: Tally, Excel" keeps only the list after a short label.
    const list = line.replace(/^[^:]{1,30}:\s*/, '');
    for (const raw of list.split(/[,;|•·●▪■◦\t]|\s{2,}|\s[-–]\s/)) {
      const item = raw.replace(/^[\s*>\-–]+/, '').replace(/[.\s]+$/, '');
      const key = item.toLowerCase();
      if (
        item === '' ||
        item.length > SKILL_LENGTH_MAX ||
        item.split(/\s+/).length > 4 ||
        seen.has(key)
      ) {
        continue;
      }
      seen.add(key);
      items.push(item);
    }
  }
  let joined = '';
  for (const item of items.slice(0, SKILL_ITEMS_MAX)) {
    const next = joined === '' ? item : `${joined}, ${item}`;
    if (next.length > CANDIDATE_SKILLS_MAX) break;
    joined = next;
  }
  return joined === '' ? null : joined;
}

/**
 * Qualifications from highest to lowest; the first level found wins and inside a level the first one in the text.
 * Short forms that are also words (BE, MA, BA) count only written with dots in capitals (`B.E.`, `M.A.`).
 */
const QUALIFICATIONS: readonly (readonly { label: string; re: RegExp }[])[] = [
  [{ label: 'Ph.D', re: /\bph\.?\s?d\b/i }],
  [
    { label: 'MBA', re: /\bm\.?\s?b\.?\s?a\b/i },
    { label: 'PGDM', re: /\bpgdm\b/i },
    { label: 'M.Com', re: /\bm\.?\s?com\b/i },
    { label: 'M.Sc', re: /\bm\.?\s?sc\b/i },
    { label: 'MCA', re: /\bmca\b/i },
    { label: 'M.Tech', re: /\bm\.?\s?tech\b/i },
    { label: 'M.E.', re: /\bM\.E\.?(?![A-Za-z])/ },
    { label: 'M.A.', re: /\bM\.A\.?(?![A-Za-z])/ },
  ],
  [
    { label: 'B.Tech', re: /\bb\.?\s?tech\b/i },
    { label: 'B.E.', re: /\bB\.E\.?(?![A-Za-z])/ },
    { label: 'B.Com', re: /\bb\.?\s?com\b/i },
    { label: 'B.Sc', re: /\bb\.?\s?sc\b/i },
    { label: 'BCA', re: /\bbca\b/i },
    { label: 'BBA', re: /\bb\.?\s?b\.?\s?a\b/i },
    { label: 'B.Pharm', re: /\bb\.?\s?pharm\b/i },
    { label: 'LLB', re: /\bll\.?\s?b\b/i },
    { label: 'MBBS', re: /\bmbbs\b/i },
    { label: 'B.A.', re: /\bB\.A\.?(?![A-Za-z])/ },
  ],
  [
    { label: 'Diploma', re: /\bdiploma\b/i },
    { label: 'ITI', re: /\biti\b/i },
  ],
  [{ label: '12th', re: /\b(?:12th|xii|hsc|higher\s+secondary)\b/i }],
  [{ label: '10th', re: /\b(?:10th|ssc|matriculation|secondary\s+school)\b/i }],
];

/** The highest qualification the text names, or null. Emails and web links are dropped first (`x@m.com`). */
function educationOf(text: string): string | null {
  const plain = text
    .replace(new RegExp(EMAIL.source, 'g'), ' ')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, ' ');
  for (const level of QUALIFICATIONS) {
    let best: { label: string; at: number } | null = null;
    for (const { label, re } of level) {
      const at = plain.search(re);
      if (at >= 0 && (!best || at < best.at)) best = { label, at };
    }
    if (best) return best.label;
  }
  return null;
}

/** A line that talks about experience (`Total experience`, `Exp.`, `Work ex`, `Experienced`), not `expected`. */
const EXPERIENCE_LABEL = /\bexp(?:erience[ds]?)?\b|\bwork\s*ex\b/i;
/** `5 years`, `5.5 yrs`, `7+ years`, `3 years 4 months`, `3 yrs and 4 mos`. */
const YEARS =
  /(?<![\d.])(\d+(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)\b\.?(?:\s*(?:and|,|&)?\s*(\d+)\s*(?:months?|mons?|mths?|mos?)\b)?/i;
/** `8 months` on its own. */
const MONTHS_ONLY = /(?<![\d.])(\d+)\s*\+?\s*(?:months?|mons?|mths?|mos?)\b/i;

/** The duration a line names, in whole months, or null; a decimal year is rounded to the month. */
function durationOf(line: string): number | null {
  const years = YEARS.exec(line);
  if (years) {
    const extra = years[2] === undefined ? 0 : Number(years[2]);
    if (extra > 11) return null;
    return Math.round(Number(years[1]) * 12) + extra;
  }
  const months = MONTHS_ONLY.exec(line);
  return months ? Number(months[1]) : null;
}

/**
 * Total experience in months from the first line that names experience and a duration. A `Total experience` label
 * with the figure on the next line is read too. Over 50 years is a misread and gives null.
 */
function experienceOf(text: string): number | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '');
  for (const [i, line] of lines.entries()) {
    if (!EXPERIENCE_LABEL.test(line)) continue;
    let months = durationOf(line);
    if (months === null && /\btotal\b/i.test(line) && i + 1 < lines.length) {
      months = durationOf(lines[i + 1]);
    }
    if (months !== null) {
      return months <= MAX_EXPERIENCE_MONTHS ? months : null;
    }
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
    skills: skillsOf(text),
    education: educationOf(text),
    experienceMonths: experienceOf(text),
  };
}
