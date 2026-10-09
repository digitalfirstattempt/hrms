import {
  ArgumentsHost,
  Catch,
  ConflictException,
  ExceptionFilter,
  HttpException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Response } from 'express';
import { Prisma } from '../generated/prisma/client.js';

type PrismaError =
  Prisma.PrismaClientKnownRequestError | Prisma.PrismaClientValidationError;

/**
 * Maps known Prisma errors to HTTP errors in one place (`apps/api/CLAUDE.md` → Errors), so a raw
 * Prisma error never reaches the client. Services check the common cases first and throw a
 * clearer sentence; this catches what slips through, such as a race on a unique column.
 * Every error that becomes a 500 is logged with its code and stack frames. The message is not
 * logged: Prisma puts the query arguments in it, and those can hold request data.
 */
@Catch(Prisma.PrismaClientKnownRequestError, Prisma.PrismaClientValidationError)
export class PrismaExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(PrismaExceptionFilter.name);

  catch(error: PrismaError, host: ArgumentsHost) {
    const http = toHttp(error);
    if (http.getStatus() >= 500) {
      const code =
        error instanceof Prisma.PrismaClientKnownRequestError
          ? error.code
          : 'validation';
      this.logger.error(`Prisma error ${code} (${error.name})`, frames(error));
    }
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(http.getStatus())
      .json(http.getResponse());
  }
}

function toHttp(error: PrismaError): HttpException {
  // A validation error is a query the code built wrong (a server bug), never bad user input.
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return new InternalServerErrorException();
  }
  switch (error.code) {
    case 'P2002':
      return new ConflictException(
        'This already exists. Use a different value.',
      );
    case 'P2003':
      return new ConflictException(
        "This is linked to a record that doesn't exist or is still in use.",
      );
    case 'P2025':
      return new NotFoundException('This record was not found.');
    case 'P2034':
      return new ConflictException(
        'Someone else changed this at the same time. Please try again.',
      );
    default:
      return new InternalServerErrorException();
  }
}

/** The stack without its message line(s), which can hold query arguments. */
function frames(error: Error): string | undefined {
  return error.stack
    ?.split('\n')
    .filter((line) => line.trimStart().startsWith('at '))
    .join('\n');
}
