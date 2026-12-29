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
import { PaginationQuery } from '../common/pagination.query.js';
import { ClientDepositsService } from './client-deposits.service.js';
import { CloseDepositDto } from './dto/close-deposit.dto.js';
import { CreateDepositDto } from './dto/create-deposit.dto.js';
import {
  DepositEntryPage,
  DepositPage,
  DepositResponse,
} from './dto/deposit.response.js';
import { ListDepositsQuery } from './dto/list-deposits.query.js';
import { RecordDepositEntryDto } from './dto/record-deposit-entry.dto.js';
import { ReverseDepositEntryDto } from './dto/reverse-deposit-entry.dto.js';

/**
 * Security deposits and advances (T-907, F-174, D-312 to D-314). Reads: Owner, the client's Manager and
 * Accounts. Writes: Owner and Accounts. A deposit outside the caller's scope is 404.
 */
@Controller('client-deposits')
export class ClientDepositsController {
  constructor(private readonly deposits: ClientDepositsService) {}

  @Get()
  @RequirePermission('client_deposits', 'view')
  @ApiOkResponse({ type: DepositPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListDepositsQuery,
  ): Promise<DepositPage> {
    return this.deposits.list(user, query);
  }

  @Get(':id')
  @RequirePermission('client_deposits', 'view')
  @ApiOkResponse({ type: DepositResponse })
  @ApiNotFoundResponse({ description: 'Deposit not found or not yours.' })
  get(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DepositResponse> {
    return this.deposits.get(user, id);
  }

  @Get(':id/entries')
  @RequirePermission('client_deposits', 'view')
  @ApiOkResponse({ type: DepositEntryPage })
  @ApiNotFoundResponse({ description: 'Deposit not found or not yours.' })
  entries(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<DepositEntryPage> {
    return this.deposits.entries(user, id, query);
  }

  @Post()
  @RequirePermission('client_deposits', 'create')
  @ApiCreatedResponse({ type: DepositResponse })
  @ApiNotFoundResponse({ description: 'Client not found or not yours.' })
  @ApiBadRequestResponse({
    description: 'Agreement is not the client’s, or the date is in the future.',
  })
  open(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateDepositDto,
  ): Promise<DepositResponse> {
    return this.deposits.open(user, body);
  }

  @Post(':id/entries')
  @RequirePermission('client_deposits', 'edit')
  @ApiCreatedResponse({ type: DepositResponse })
  @ApiNotFoundResponse({
    description: 'Deposit or invoice not found or not yours.',
  })
  @ApiBadRequestResponse({
    description: 'More than the balance or the invoice owes.',
  })
  @ApiConflictResponse({
    description: 'Closed, or the invoice is void or paid.',
  })
  record(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RecordDepositEntryDto,
  ): Promise<DepositResponse> {
    return this.deposits.record(user, id, body);
  }

  @Post(':id/entries/:entryId/reverse')
  @HttpCode(200)
  @RequirePermission('client_deposits', 'delete')
  @ApiOkResponse({ type: DepositResponse })
  @ApiNotFoundResponse({
    description: 'Deposit or row not found or not yours.',
  })
  @ApiConflictResponse({
    description:
      'Closed, already reversed, or the balance would go below zero.',
  })
  reverse(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Body() body: ReverseDepositEntryDto,
  ): Promise<DepositResponse> {
    return this.deposits.reverse(user, id, entryId, body);
  }

  @Post(':id/close')
  @HttpCode(200)
  @RequirePermission('client_deposits', 'edit')
  @ApiOkResponse({ type: DepositResponse })
  @ApiNotFoundResponse({ description: 'Deposit not found or not yours.' })
  @ApiConflictResponse({
    description:
      'Already closed, or a balance is left and no refund or forfeit was chosen.',
  })
  close(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CloseDepositDto,
  ): Promise<DepositResponse> {
    return this.deposits.close(user, id, body);
  }
}
