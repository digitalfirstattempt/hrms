/** WhatsApp click-to-chat (T-793, F-030): a `wa.me` link only, no API. */

/** Candidate phones are Indian mobiles stored as 10 digits (D-025), so the country code is fixed. */
const COUNTRY_CODE = "91";

/** Longest starting message the quick action takes. */
export const WHATSAPP_MESSAGE_MAX = 500;

/**
 * The link that opens a WhatsApp chat with `phone`, with `message` typed in when it is not empty.
 * The number is put in India format (`91` + 10 digits, no `+`, spaces or dashes); a number that is
 * not a 10-digit mobile after removing a `+91`, `91` or `0` prefix gives `null`, so no link is shown.
 */
export function whatsappLink(phone: string, message?: string): string | null {
  let digits = phone.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith(COUNTRY_CODE)) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (!/^[6-9]\d{9}$/.test(digits)) return null;
  const text = message?.trim();
  return `https://wa.me/${COUNTRY_CODE}${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}
