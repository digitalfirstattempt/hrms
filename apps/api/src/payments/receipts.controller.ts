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
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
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
export class ReceiptsController {
  constructor(private readonly receipts: ReceiptsService) {}

  @Get()
  @RequirePermission('receipts', 'view')
  @ApiOkResponse({ type: ReceiptPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListReceiptsQuery,
  ): Promise<ReceiptPage> {
    return this.receipts.list(user, query);
  }

  @Get(':id')
  @RequirePermission('receipts', 'view')
  @ApiOkResponse({ type: ReceiptResponse })
  @ApiNotFoundResponse({ description: 'This receipt was not found.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ReceiptResponse> {
    return this.receipts.findOne(user, id);
  }

  @Post()
  @RequirePermission('receipts', 'create')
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
  @RequirePermission('receipts', 'edit')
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
  @RequirePermission('receipts', 'delete')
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
