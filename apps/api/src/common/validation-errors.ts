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
    if (error.constraints) {
      fields[path] = [
        ...(fields[path] ?? []),
        ...sentences(error.property, Object.values(error.constraints)),
      ];
    }
    if (error.children?.length) collect(error.children, path, fields);
  }
}

/**
 * One clear sentence per failed rule. A rule with no custom message gets class-validator's default, which always starts
 * with the property name (`name must be a string`); when the field also carries a written sentence the defaults are
 * noise, so they are dropped. Repeats are dropped too.
 */
function sentences(property: string, messages: string[]): string[] {
  const written = messages.filter((m) => !m.startsWith(`${property} `));
  return [...new Set(written.length > 0 ? written : messages)];
}
