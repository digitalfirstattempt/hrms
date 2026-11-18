import { canManage, type Role } from "@fa/shared";

/**
 * Who may add, edit and archive clients and their contacts: the Owner and Managers (D-016). TL and
 * Accounts read only. This only hides buttons; the API enforces it.
 */
export function canWriteClients(role: Role) {
  return canManage(role);
}

/** Who sees and raises client escalations: the Owner and Managers (D-115, F-078). The API enforces it and the client's scope. */
export function canSeeEscalations(role: Role) {
  return canManage(role);
}

/** The cities a client hires in, for the list and the sheet header (T-2051): its locations, or the billing city when it has none. */
export function clientCities(client: { city: string | null; locations: { city: string }[] }): string | null {
  const cities = [...new Set(client.locations.map((l) => l.city))];
  if (cities.length > 0) return cities.join(", ");
  return client.city;
}
