import {
  Validate,
  type ValidationArguments,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { isRealDay } from './date-only.js';

@ValidatorConstraint({ name: 'notAfter' })
class NotAfterConstraint implements ValidatorConstraintInterface {
  validate(from: unknown, args: ValidationArguments) {
    const [other] = args.constraints as [string];
    const to: unknown = Reflect.get(args.object, other);
    if (typeof from !== 'string' || typeof to !== 'string') return true;
    if (!isRealDay(from) || !isRealDay(to)) return true;
    return from <= to;
  }
}

/** The first day of a range is on or before its last (`to`) when both are valid days (each is checked on its own first). */
export function NotAfter(to: string, message: string): PropertyDecorator {
  return Validate(NotAfterConstraint, [to], { message });
}
