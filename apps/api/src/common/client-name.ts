import { CONFIDENTIAL_CLIENT_LABEL } from '@fa/shared';

/**
 * The client's name as a vendor may see it (T-2054, D-2151): the name only when the requirement shows it, else null,
 * which a vendor reads as "Confidential Client" (`clientDisplayName`). The one rule for the portal, the vendor
 * statement and the confirmation mails a vendor receives.
 */
export function clientNameOf(requirement: {
  showClientName: boolean;
  client: { name: string };
}): string | null {
  return requirement.showClientName ? requirement.client.name : null;
}

/** Legal endings a text usually leaves out: "worked at Deepa Textiles" names "Deepa Textiles Pvt Ltd". */
const LEGAL_ENDINGS = ['pvt', 'private', 'ltd', 'limited', 'llp', 'inc'];

/**
 * Every place a text names this client, as whole words in any case, with any spacing or punctuation between the words
 * and with or without the legal ending. Whole words only, so a client called "Star" does not turn "Start date" into
 * nonsense that gives the name away. Null when the name has no letter or digit.
 */
function clientNamePattern(name: string): RegExp | null {
  const words: string[] = name.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  while (
    words.length > 1 &&
    LEGAL_ENDINGS.includes(words[words.length - 1].toLowerCase())
  ) {
    words.pop();
  }
  if (words.length === 0) return null;
  const gap = '[^\\p{L}\\p{M}\\p{N}]';
  return new RegExp(
    `(?<![\\p{L}\\p{M}\\p{N}])${words.join(`${gap}*`)}(?:${gap}+(?:${LEGAL_ENDINGS.join('|')}))*(?![\\p{L}\\p{M}\\p{N}])`,
    'giu',
  );
}

/** `text` with every mention of the client's name turned into "Confidential Client" (T-2502, D-22502). */
export function maskClientName(text: string, clientName: string): string {
  const pattern = clientNamePattern(clientName);
  return pattern ? text.replace(pattern, CONFIDENTIAL_CLIENT_LABEL) : text;
}
