/** Limits of the candidate import (T-840, F-107, D-288): the API enforces them and the import sheet states them. */
export const CANDIDATE_IMPORT_MAX_BYTES = 2 * 1024 * 1024;
/** `CANDIDATE_IMPORT_MAX_BYTES` in whole megabytes, for sentences such as "must be 2 MB or smaller". */
export const CANDIDATE_IMPORT_MAX_MB = CANDIDATE_IMPORT_MAX_BYTES / (1024 * 1024);
export const CANDIDATE_IMPORT_MAX_ROWS = 500;
/** A bank statement is read line by line and each line is its own transaction, so it may be longer than a candidate file (T-1222, D-894). */
export const STATEMENT_IMPORT_MAX_ROWS = 5000;
/** Rows the mapping step shows so the person can check what each column holds. */
export const CANDIDATE_IMPORT_SAMPLE_ROWS = 3;

/**
 * The candidate fields a file column can fill, in the order the mapping step lists them. `aliases` are header
 * spellings the API matches (lower case, spaces and punctuation dropped) when it suggests a mapping. Money columns
 * are typed in rupees a year; the API turns them into paise.
 */
export const CANDIDATE_IMPORT_FIELDS = [
  { key: "name", label: "Full name", required: true, aliases: ["name", "fullname", "candidatename", "candidate"] },
  { key: "phone", label: "Phone", required: true, aliases: ["phone", "mobile", "mobilenumber", "mobileno", "phonenumber", "phoneno", "contactno", "contact", "contactnumber", "whatsapp"] },
  { key: "email", label: "Email", required: false, aliases: ["email", "emailid", "emailaddress", "mail"] },
  { key: "currentCompany", label: "Current company", required: false, aliases: ["currentcompany", "company", "employer", "currentemployer"] },
  { key: "experienceMonths", label: "Experience (months)", required: false, aliases: ["experiencemonths", "experience", "totalexperience", "exp"] },
  { key: "currentCtc", label: "Current CTC (₹ a year)", required: false, aliases: ["currentctc", "ctc", "currentsalary"] },
  { key: "expectedCtc", label: "Expected CTC (₹ a year)", required: false, aliases: ["expectedctc", "ectc", "expectedsalary"] },
  { key: "noticePeriodDays", label: "Notice period (days)", required: false, aliases: ["noticeperioddays", "noticeperiod", "notice", "np"] },
  { key: "currentLocation", label: "Current location", required: false, aliases: ["currentlocation", "location", "city"] },
  { key: "education", label: "Education", required: false, aliases: ["education", "qualification", "degree"] },
  { key: "skills", label: "Skills", required: false, aliases: ["skills", "keyskills", "skillset", "skill"] },
  { key: "ownsTwoWheeler", label: "Owns a two-wheeler", required: false, aliases: ["ownstwowheeler", "ownsatwowheeler", "twowheeler", "bike", "ownsbike"] },
  { key: "dateOfBirth", label: "Date of birth", required: false, aliases: ["dateofbirth", "dob", "birthdate", "birthday"] },
  { key: "gender", label: "Gender", required: false, aliases: ["gender", "sex"] },
  { key: "source", label: "Source", required: false, aliases: ["source", "candidatesource", "leadsource", "sourcedfrom", "channel"] },
  { key: "notes", label: "Notes", required: false, aliases: ["notes", "note", "remarks", "remark", "comments"] },
  { key: "consent", label: "Consent to store their data", required: false, aliases: ["consent", "consenttostoretheirdata", "consentgiven", "dataconsent"] },
] as const;

export type CandidateImportFieldKey = (typeof CANDIDATE_IMPORT_FIELDS)[number]["key"];
export const CANDIDATE_IMPORT_FIELD_KEYS = CANDIDATE_IMPORT_FIELDS.map((field) => field.key);

/** What the file said about each field: the file's own header text for the column that fills it. */
export type CandidateImportMapping = Partial<Record<CandidateImportFieldKey, string>>;

/** Lower case, letters and digits only, so "Mobile No." and "mobile_no" compare equal. */
export function importHeaderKey(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** The mapping for any list of import fields: each takes the first header whose spelling is one of its aliases. A header fills one field. */
export function suggestMapping<K extends string>(
  fields: readonly { readonly key: K; readonly aliases: readonly string[] }[],
  headers: readonly string[],
): Partial<Record<K, string>> {
  const mapping: Partial<Record<K, string>> = {};
  const used = new Set<number>();
  for (const field of fields) {
    const position = headers.findIndex((header, index) => !used.has(index) && field.aliases.includes(importHeaderKey(header)));
    if (position >= 0) {
      mapping[field.key] = headers[position];
      used.add(position);
    }
  }
  return mapping;
}

/** The mapping the API suggests for a candidate file. */
export function suggestImportMapping(headers: readonly string[]): CandidateImportMapping {
  return suggestMapping(CANDIDATE_IMPORT_FIELDS, headers);
}

/** Cell text read as yes and as no (lower case) in the consent and two-wheeler columns. */
export const IMPORT_YES = ["yes", "y", "true", "1"] as const;
export const IMPORT_NO = ["no", "n", "false", "0"] as const;
