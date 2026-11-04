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
import { INVOICE_WRITE_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { AllocateReceiptDto } from './dto/allocate-receipt.dto.js';
import { CreateReceiptDto } from './dto/create-receipt.dto.js';
import { ListReceiptsQuery } from './dto/list-receipts.query.js';
import { ReceiptPage, ReceiptResponse } from './dto/receipt.response.js';
import { VoidReceiptDto } from './dto/void-receipt.dto.js';
import { ReceiptsService } from './receipts.service.js';

/**
 * Client receipts and their allocation to invoices (T-859, F-126, D-243). The Owner, Accounts and
 * Managers read (the `payments` NavItem; a Manager only their own clients', `receiptScope`); only
 * the Owner and Accounts record, allocate and void. Out of scope = 404. An allocation is reversed
 * with `POST /payments/:id/reverse`.
 */
@Controller('receipts')
@Roles('BOSS', 'MANAGER', 'ACCOUNTS')
export class ReceiptsController {
  constructor(private readonly receipts: ReceiptsService) {}

  @Get()
  @ApiOkResponse({ type: ReceiptPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListReceiptsQuery,
  ): Promise<ReceiptPage> {
    return this.receipts.list(user, query);
  }

  @Get(':id')
  @ApiOkResponse({ type: ReceiptResponse })
  @ApiNotFoundResponse({ description: 'This receipt was not found.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ReceiptResponse> {
    return this.receipts.findOne(user, id);
  }

  @Post()
  @Roles(...INVOICE_WRITE_ROLES)
  @ApiCreatedResponse({ type: ReceiptResponse })
  @ApiBadRequestResponse({
    description:
      'Invalid input, a date in the future, or an allocation over the receipt or an invoice.',
  })
  @ApiNotFoundResponse({ description: 'This client was not found.' })
  @ApiConflictResponse({ description: 'An invoice is void.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateReceiptDto,
  ): Promise<ReceiptResponse> {
    return this.receipts.create(user, body);
  }

  @Post(':id/allocate')
  @Roles(...INVOICE_WRITE_ROLES)
  @HttpCode(200)
  @ApiOkResponse({ type: ReceiptResponse })
  @ApiBadRequestResponse({
    description:
      'More than the unallocated balance or an invoice still owes, or an invoice of another client.',
  })
  @ApiNotFoundResponse({
    description: 'This receipt or invoice was not found.',
  })
  @ApiConflictResponse({
    description: 'The receipt is voided or an invoice is void.',
  })
  allocate(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AllocateReceiptDto,
  ): Promise<ReceiptResponse> {
    return this.receipts.allocate(user, id, body);
  }

  @Post(':id/void')
  @Roles(...INVOICE_WRITE_ROLES)
  @HttpCode(200)
  @ApiOkResponse({ type: ReceiptResponse })
  @ApiBadRequestResponse({ description: 'No reason given.' })
  @ApiNotFoundResponse({ description: 'This receipt was not found.' })
  @ApiConflictResponse({
    description: 'The receipt is already voided or still allocated.',
  })
  void(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: VoidReceiptDto,
  ): Promise<ReceiptResponse> {
    return this.receipts.void(user, id, body.reason);
  }
}
