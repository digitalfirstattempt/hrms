/**
 * The kinds of hiring a vendor (partner agency) is strong in (T-876, F-143, D-213). The API's Prisma enum
 * `VendorSpecialty` uses this list. A vendor holds any number of them.
 */
export const VENDOR_SPECIALTIES = ["BFSI", "BPO", "IT", "SALES"] as const;
export type VendorSpecialty = (typeof VENDOR_SPECIALTIES)[number];

export const VENDOR_SPECIALTY_LABEL: Record<VendorSpecialty, string> = {
  BFSI: "BFSI",
  BPO: "BPO",
  IT: "IT",
  SALES: "Sales",
};

/** Most cities a vendor can list as preferred hiring cities, and the longest one (the same bound as `vendors.city`). */
export const MAX_VENDOR_PREFERRED_CITIES = 10;
export const MAX_VENDOR_CITY_LENGTH = 80;

/** Candidates a month a vendor can source: whole number, 1 to this. `null` on the vendor = not stated. */
export const MAX_VENDOR_SOURCING_CAPACITY = 10_000;

/**
 * Cleans a typed list of cities: trims, drops empty entries and repeats (compared without case, the
 * first spelling stays). Used by the form and the API, so both agree on what is stored.
 */
export function cleanCityList(cities: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of cities) {
    const city = raw.trim().replace(/\s+/g, " ");
    const key = city.toLowerCase();
    if (city === "" || seen.has(key)) continue;
    seen.add(key);
    out.push(city);
  }
  return out;
}
