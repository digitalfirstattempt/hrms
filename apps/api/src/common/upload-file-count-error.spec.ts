import {
  BadRequestException,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { isOneFileError } from './upload-file-count-error.js';

describe('isOneFileError', () => {
  it.each([
    'Unexpected file field',
    'Unexpected file field - other',
    'Too many files',
    'Too many files - file',
  ])('is true for the multer message "%s"', (message) => {
    expect(isOneFileError(new BadRequestException(message))).toBe(true);
  });

  it.each([
    'Too many fields',
    'Too many parts',
    'Field value too long',
    'Multipart: Malformed part header',
    'Multipart: Boundary not found',
  ])('is false for the other 400 "%s"', (message) => {
    expect(isOneFileError(new BadRequestException(message))).toBe(false);
  });

  it('is false for other exception types and non-errors', () => {
    expect(isOneFileError(new PayloadTooLargeException('Too many files'))).toBe(
      false,
    );
    expect(isOneFileError(new NotFoundException('Unexpected file field'))).toBe(
      false,
    );
    expect(isOneFileError(new Error('Too many files'))).toBe(false);
    expect(isOneFileError(undefined)).toBe(false);
  });
});
