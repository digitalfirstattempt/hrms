import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { INVOICE_NOTE_READ_ROLES, INVOICE_NOTE_WRITE_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { CreateInvoiceNoteDto } from './dto/create-invoice-note.dto.js';
import {
  InvoiceNotePage,
  InvoiceNoteResponse,
} from './dto/invoice-notes.response.js';
import { ListInvoiceNotesQuery } from './dto/list-invoice-notes.query.js';
import { InvoiceNotesService } from './invoice-notes.service.js';

/**
 * Credit and debit notes (T-858, F-125, D-285 to D-287). Reads: Owner, Manager (own clients), Accounts.
 * Raising one: Owner and Accounts. A note is never edited or deleted. An invoice outside the caller's scope is 404.
 */
@Controller('invoice-notes')
@Roles(...INVOICE_NOTE_READ_ROLES)
export class InvoiceNotesController {
  constructor(private readonly notes: InvoiceNotesService) {}

  @Get()
  @ApiOkResponse({ type: InvoiceNotePage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListInvoiceNotesQuery,
  ): Promise<InvoiceNotePage> {
    return this.notes.list(user, query);
  }

  @Post()
  @Roles(...INVOICE_NOTE_WRITE_ROLES)
  @ApiCreatedResponse({ type: InvoiceNoteResponse })
  @ApiBadRequestResponse({
    description: 'Amount missing, too large, or the reason does not fit.',
  })
  @ApiNotFoundResponse({ description: 'Invoice not found or not yours.' })
  @ApiConflictResponse({
    description: 'The invoice is void, or a cancellation is not possible.',
  })
  raise(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateInvoiceNoteDto,
  ): Promise<InvoiceNoteResponse> {
    return this.notes.raise(user, body);
  }

  @Post(':id/paid')
  @HttpCode(200)
  @Roles(...INVOICE_NOTE_WRITE_ROLES)
  @ApiOkResponse({ type: InvoiceNoteResponse })
  @ApiNotFoundResponse({ description: 'Note not found or not yours.' })
  @ApiBadRequestResponse({ description: 'A credit note is not paid.' })
  @ApiConflictResponse({ description: 'Already marked paid.' })
  markPaid(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<InvoiceNoteResponse> {
    return this.notes.setPaid(user, id, true);
  }

  @Post(':id/unpaid')
  @HttpCode(200)
  @Roles(...INVOICE_NOTE_WRITE_ROLES)
  @ApiOkResponse({ type: InvoiceNoteResponse })
  @ApiNotFoundResponse({ description: 'Note not found or not yours.' })
  @ApiBadRequestResponse({ description: 'A credit note is not paid.' })
  @ApiConflictResponse({ description: 'Not marked paid.' })
  markUnpaid(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<InvoiceNoteResponse> {
    return this.notes.setPaid(user, id, false);
  }
}
