import {
  EMAIL_MESSAGE,
  GSTIN_MESSAGE,
  GSTIN_PATTERN,
  gstinProblem,
  isEmail as isSharedEmail,
  PAN_MESSAGE,
  PAN_PATTERN,
  PHONE_MESSAGE,
  PHONE_PATTERN,
  PIN_MESSAGE,
  PIN_PATTERN,
} from '@fa/shared';
import {
  registerDecorator,
  type ValidationArguments,
  type ValidationOptions,
} from 'class-validator';

/**
 * The contact and tax field rules as class-validator decorators (T-2441, D-22441). Each one checks the value as it
 * will be stored, so the field keeps its `@Transform` (trim, upper-case, `toPhone`) in front: a decorator never
 * accepts text the column should not hold. They read `@fa/shared`, the rule the web forms check too. Pair them with
 * `@IsOptional()` on optional fields: an update then checks a field only when it is sent, so stored rows are never
 * re-checked. A message passed in `options` replaces the default sentence.
 */
function stringRule(
  name: string,
  test: (value: string) => boolean,
  message: string | ((args: ValidationArguments) => string),
  options?: ValidationOptions,
): PropertyDecorator {
  return (target: object, propertyName: string | symbol) => {
    registerDecorator({
      name,
      target: target.constructor,
      propertyName: String(propertyName),
      options: { message, ...options },
      validator: {
        validate: (value: unknown) => typeof value === 'string' && test(value),
      },
    });
  };
}

/** An Indian mobile number in its stored form: 10 digits starting 6 to 9 (put `@Transform(toPhone)` in front). */
export function IsIndianPhone(options?: ValidationOptions): PropertyDecorator {
  return stringRule(
    'isIndianPhone',
    (value) => PHONE_PATTERN.test(value),
    PHONE_MESSAGE,
    options,
  );
}

/** An email address under the shared rule the web forms check (no spaces around it: put `@Transform(trim)` in front). */
export function IsEmailAddress(options?: ValidationOptions): PropertyDecorator {
  return stringRule(
    'isEmailAddress',
    (value) => value === value.trim() && isSharedEmail(value),
    EMAIL_MESSAGE,
    options,
  );
}

/** What is wrong with a stored-form (trimmed, upper-case) GSTIN, or null. */
function storedGstinProblem(value: unknown): string | null {
  if (typeof value !== 'string' || !GSTIN_PATTERN.test(value))
    return GSTIN_MESSAGE;
  return gstinProblem(value);
}

/**
 * A GSTIN: 15 upper-case characters, a listed GST state code and the right check character (D-203). One sentence
 * names the first thing wrong. Put the trim + upper-case `@Transform` in front.
 */
export function IsGstin(options?: ValidationOptions): PropertyDecorator {
  return stringRule(
    'isGstin',
    (value) => storedGstinProblem(value) === null,
    (args) => storedGstinProblem(args.value) ?? GSTIN_MESSAGE,
    options,
  );
}

/** A PAN: 5 letters, 4 digits, 1 letter, upper case (put an upper-casing `@Transform` in front). */
export function IsPan(options?: ValidationOptions): PropertyDecorator {
  return stringRule(
    'isPan',
    (value) => PAN_PATTERN.test(value),
    PAN_MESSAGE,
    options,
  );
}

/** An Indian PIN code: 6 digits, not starting with 0. */
export function IsPin(options?: ValidationOptions): PropertyDecorator {
  return stringRule(
    'isPin',
    (value) => PIN_PATTERN.test(value),
    PIN_MESSAGE,
    options,
  );
}
