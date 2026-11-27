const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether `value` is a record id (a UUID). A page that loads a record by an id from the URL checks it first: the API
 * answers anything else with a 400 that reads as a bug, so the page shows its not-found state instead (T-2386c).
 */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}
