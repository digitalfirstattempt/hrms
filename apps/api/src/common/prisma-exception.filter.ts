import {
  ArgumentsHost,
  Catch,
  ConflictException,
  ExceptionFilter,
  HttpException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { Response } from 'express';
import { Prisma } from '../generated/prisma/client.js';

/**
 * Maps known Prisma errors to HTTP errors in one place (`apps/api/CLAUDE.md` → Errors), so a raw
 * Prisma error never reaches the client. Services check the common cases first and throw a
 * clearer sentence; this catches what slips through, such as a race on a unique column.
 */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  catch(error: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const http = toHttp(error);
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(http.getStatus())
      .json(http.getResponse());
  }
}

function toHttp(error: Prisma.PrismaClientKnownRequestError): HttpException {
  switch (error.code) {
    case 'P2002':
      return new ConflictException(
        'This already exists. Use a different value.',
      );
    case 'P2025':
      return new NotFoundException('This record was not found.');
    default:
      return new InternalServerErrorException();
  }
}
