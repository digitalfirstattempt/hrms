/**
 * GSTIN (T-2386c, moved from the API's client DTO so the web checks the same rule): 2-digit state code, PAN (5 letters,
 * 4 digits, 1 letter), entity number, `Z`, check character. Upper case; callers upper-case typed text first.
 */
export const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/**
 * The GST state and union-territory codes: the first two digits of a GSTIN (T-518, D-098). The same
 * digits decide CGST + SGST or IGST (D-038); they also name the place of supply on an invoice.
 * Codes 25 and 28 are retired (Daman and Diu joined 26; the old Andhra Pradesh became 37).
 */
export const GST_STATES = [
  { code: "01", name: "Jammu and Kashmir" },
  { code: "02", name: "Himachal Pradesh" },
  { code: "03", name: "Punjab" },
  { code: "04", name: "Chandigarh" },
  { code: "05", name: "Uttarakhand" },
  { code: "06", name: "Haryana" },
  { code: "07", name: "Delhi" },
  { code: "08", name: "Rajasthan" },
  { code: "09", name: "Uttar Pradesh" },
  { code: "10", name: "Bihar" },
  { code: "11", name: "Sikkim" },
  { code: "12", name: "Arunachal Pradesh" },
  { code: "13", name: "Nagaland" },
  { code: "14", name: "Manipur" },
  { code: "15", name: "Mizoram" },
  { code: "16", name: "Tripura" },
  { code: "17", name: "Meghalaya" },
  { code: "18", name: "Assam" },
  { code: "19", name: "West Bengal" },
  { code: "20", name: "Jharkhand" },
  { code: "21", name: "Odisha" },
  { code: "22", name: "Chhattisgarh" },
  { code: "23", name: "Madhya Pradesh" },
  { code: "24", name: "Gujarat" },
  { code: "26", name: "Dadra and Nagar Haveli and Daman and Diu" },
  { code: "27", name: "Maharashtra" },
  { code: "29", name: "Karnataka" },
  { code: "30", name: "Goa" },
  { code: "31", name: "Lakshadweep" },
  { code: "32", name: "Kerala" },
  { code: "33", name: "Tamil Nadu" },
  { code: "34", name: "Puducherry" },
  { code: "35", name: "Andaman and Nicobar Islands" },
  { code: "36", name: "Telangana" },
  { code: "37", name: "Andhra Pradesh" },
  { code: "38", name: "Ladakh" },
  { code: "97", name: "Other Territory" },
  { code: "99", name: "Centre Jurisdiction" },
] as const;

export type GstStateCode = (typeof GST_STATES)[number]["code"];

/** The state name for a two-digit GST state code, or null when the code is not on the list. */
export function gstStateName(code: string): string | null {
  return GST_STATES.find((state) => state.code === code)?.name ?? null;
}

/**
 * The place of supply of a GSTIN: its state name and code, "Karnataka (29)". A code that is not on the
 * list prints as the code alone ("(55)" never invents a name); a text that does not start with two digits is null.
 */
export function placeOfSupplyOf(gstin: string): string | null {
  const code = gstin.slice(0, 2);
  if (!/^\d{2}$/.test(code)) return null;
  const name = gstStateName(code);
  return name ? `${name} (${code})` : `State code ${code}`;
}

/** The PAN inside a GSTIN: its characters 3 to 12. Null when the GSTIN is not 15 characters. */
export function panOfGstin(gstin: string): string | null {
  return gstin.length === 15 ? gstin.slice(2, 12) : null;
}

const GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * The check character a GSTIN ends with (T-857, D-203): each of the first 14 characters is valued 0 to 35,
 * doubled at every second place, split in base 36 and summed; the check is what brings the sum to a
 * multiple of 36. `null` when `first14` is not 14 digits or capital letters.
 */
export function gstinCheckChar(first14: string): string | null {
  if (!/^[0-9A-Z]{14}$/.test(first14)) return null;
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const value = GSTIN_CHARS.indexOf(first14[i] ?? "") * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(value / 36) + (value % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36] ?? null;
}

/** Whether a 15-character GSTIN's last character is the right check character. */
export function isGstinChecksumValid(gstin: string): boolean {
  return gstin.length === 15 && gstinCheckChar(gstin.slice(0, 14)) === gstin[14];
}
