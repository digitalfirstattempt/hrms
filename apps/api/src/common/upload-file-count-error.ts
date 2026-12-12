import { BadRequestException } from '@nestjs/common';

/**
 * True when multer refused the upload because it carried a file in the wrong field or more than one file.
 * Nest turns multer's `LIMIT_UNEXPECTED_FILE` ("Unexpected file field") and `LIMIT_FILE_COUNT` ("Too many files")
 * into a `BadRequestException` whose message is multer's (plus ` - <field>`), so the message is the only signal left.
 * Other 400s (too many fields or parts, a malformed body) keep their own message.
 */
export function isOneFileError(error: unknown): error is BadRequestException {
  if (!(error instanceof BadRequestException)) return false;
  const message = error.message;
  return (
    message.startsWith('Unexpected file field') ||
    message.startsWith('Too many files')
  );
}
