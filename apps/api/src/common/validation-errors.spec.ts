import type { ValidationError } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { validationException } from './validation-errors.js';

function error(
  property: string,
  constraints?: Record<string, string>,
  children?: ValidationError[],
): ValidationError {
  return { property, constraints, children };
}

describe('validationException', () => {
  it('keeps message as the flat list and groups the same sentences by field', () => {
    const exception = validationException([
      error('name', { isNotEmpty: 'Enter the name.' }),
      error('email', {
        isEmail: 'Enter a valid email address.',
        maxLength: 'The email is too long.',
      }),
    ]);

    expect(exception.getStatus()).toBe(400);
    expect(exception.getResponse()).toEqual({
      statusCode: 400,
      message: [
        'Enter the name.',
        'Enter a valid email address.',
        'The email is too long.',
      ],
      error: 'Bad Request',
      fields: {
        name: ['Enter the name.'],
        email: ['Enter a valid email address.', 'The email is too long.'],
      },
    });
  });

  it('names a nested property by its path', () => {
    const exception = validationException([
      error('items', undefined, [
        error('0', undefined, [
          error('qty', { min: 'Quantity must be 1 or more.' }),
        ]),
      ]),
    ]);

    expect(exception.getResponse()).toMatchObject({
      message: ['Quantity must be 1 or more.'],
      fields: { 'items.0.qty': ['Quantity must be 1 or more.'] },
    });
  });

  it('drops default class-validator text and repeats when a written sentence exists', () => {
    const exception = validationException([
      error('name', {
        maxLength: 'name must be shorter than or equal to 160 characters',
        isNotEmpty: 'Enter the agency name.',
        isString: 'name must be a string',
        other: 'Enter the agency name.',
      }),
      error('age', { isInt: 'age must be an integer number' }),
    ]);
    expect(exception.getResponse()).toMatchObject({
      fields: {
        name: ['Enter the agency name.'],
        age: ['age must be an integer number'],
      },
    });
  });

  it('skips properties with no constraints', () => {
    const exception = validationException([error('name')]);
    expect(exception.getResponse()).toMatchObject({
      message: ['One or more fields are not valid.'],
      fields: {},
    });
  });

  it('never sends an empty message list', () => {
    const exception = validationException([]);
    expect(exception.getResponse()).toMatchObject({
      message: ['One or more fields are not valid.'],
    });
  });
});
