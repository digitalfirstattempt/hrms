import { BadRequestException } from '@nestjs/common';
import type { ValidationError } from '@nestjs/common';

/** Sent when validation failed without a sentence to show, so `message` is never an empty list. */
const FALLBACK_MESSAGE = 'One or more fields are not valid.';

/**
 * Builds the 400 for a failed DTO validation. `message` is the same flat list of sentences Nest
 * sends by default; `fields` adds the same sentences grouped by the property that failed, so a
 * form can show each next to its input. A nested property is named by its path (`items.0.name`).
 */
export function validationException(
  errors: ValidationError[],
): BadRequestException {
  const fields: Record<string, string[]> = {};
  collect(errors, '', fields);
  const messages = Object.values(fields).flat();
  return new BadRequestException({
    statusCode: 400,
    message: messages.length > 0 ? messages : [FALLBACK_MESSAGE],
    error: 'Bad Request',
    fields,
  });
}

function collect(
  errors: ValidationError[],
  prefix: string,
  fields: Record<string, string[]>,
) {
  for (const error of errors) {
    const path = prefix === '' ? error.property : `${prefix}.${error.property}`;
    const message = error.constraints
      ? firstSentence(error.property, error.constraints)
      : undefined;
    if (message !== undefined && !(fields[path] ?? []).includes(message)) {
      fields[path] = [...(fields[path] ?? []), message];
    }
    if (error.children?.length) collect(error.children, path, fields);
  }
}

/** Rules that say the value is missing: when one fails, it is the only thing worth saying. */
const PRESENCE_RULES = new Set([
  'isDefined',
  'isNotEmpty',
  'arrayNotEmpty',
  'isNotEmptyObject',
]);

/** Rules that say the value is the wrong kind: a length or range rule on a wrong-kind value is noise. */
const TYPE_RULES = new Set([
  'isString',
  'isInt',
  'isNumber',
  'isNumberString',
  'isBoolean',
  'isBooleanString',
  'isEnum',
  'isIn',
  'isUUID',
  'isDate',
  'isDateString',
  'isISO8601',
  'isArray',
  'isObject',
  'isEmail',
  'isEmailAddress',
  'isInstance',
  'nestedValidation',
]);

function tier(rule: string): number {
  if (PRESENCE_RULES.has(rule)) return 0;
  if (TYPE_RULES.has(rule)) return 1;
  return 2;
}

/**
 * One sentence per field (T-2400, D-22400). A missing value fails its "required", type and length
 * rules at once, and showing all of them ("Give a reason." plus "The reason can be at most 500
 * characters.") misleads. The sentence of the most basic failed rule wins: missing, then wrong
 * kind, then the rest in declaration order. A rule with no custom message gets class-validator's
 * default, which starts with the property name (`name must be a string`); within a tier a written
 * sentence beats a default.
 */
function firstSentence(
  property: string,
  constraints: Record<string, string>,
): string | undefined {
  const ranked = Object.entries(constraints)
    .map(([rule, message], order) => ({
      message,
      order,
      tier: tier(rule),
      fallback: message.startsWith(`${property} `) ? 1 : 0,
    }))
    .sort(
      (a, b) => a.tier - b.tier || a.fallback - b.fallback || a.order - b.order,
    );
  return ranked[0]?.message;
}
