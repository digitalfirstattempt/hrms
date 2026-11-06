import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ClientBillingMinimumService } from './client-billing-minimum.service.js';
import {
  AddMinimumExceptionDto,
  CancelMinimumExceptionDto,
  SetBillingMinimumDto,
} from './dto/billing-minimum.dto.js';
import {
  BillingMinimumResponse,
  MinimumChangePage,
  MinimumExceptionPage,
  MinimumExceptionResponse,
} from './dto/billing-minimum.response.js';
import { ListMinimumExceptionsQuery } from './dto/minimum-exceptions.query.js';

/**
 * A client's minimum billing (T-896, F-163, D-372 to D-374). Reads are Owner, Manager (own clients) and Accounts, the
 * roles that see the staffing quote; every write is Owner only, because it changes what a client is billed. Out of scope = 404.
 */
@Controller('clients/:clientId/billing-minimum')
export class ClientBillingMinimumController {
  constructor(private readonly minimum: ClientBillingMinimumService) {}

  @Get()
  @Roles('BOSS', 'MANAGER', 'ACCOUNTS')
  @ApiOkResponse({ type: BillingMinimumResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  get(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
  ): Promise<BillingMinimumResponse> {
    return this.minimum.get(user, clientId);
  }

  @Put()
  @Roles('BOSS')
  @ApiOkResponse({ type: BillingMinimumResponse })
  @ApiBadRequestResponse({
    description: 'The figures do not fit the fee model.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  set(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() body: SetBillingMinimumDto,
  ): Promise<BillingMinimumResponse> {
    return this.minimum.set(user, clientId, body);
  }

  @Get('exceptions')
  @Roles('BOSS', 'MANAGER', 'ACCOUNTS')
  @ApiOkResponse({ type: MinimumExceptionPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  exceptions(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: ListMinimumExceptionsQuery,
  ): Promise<MinimumExceptionPage> {
    return this.minimum.exceptions(
      user,
      clientId,
      query,
      query.includeCancelled ?? false,
    );
  }

  @Post('exceptions')
  @Roles('BOSS')
  @ApiOkResponse({ type: MinimumExceptionResponse })
  @ApiBadRequestResponse({ description: 'The exception does not add up.' })
  @ApiConflictResponse({
    description: 'The month has an exception or is already invoiced.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  addException(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() body: AddMinimumExceptionDto,
  ): Promise<MinimumExceptionResponse> {
    return this.minimum.addException(user, clientId, body);
  }

  @Post('exceptions/:id/cancel')
  @Roles('BOSS')
  @ApiOkResponse({ type: MinimumExceptionResponse })
  @ApiNotFoundResponse({
    description: 'Not found, outside your clients or already cancelled.',
  })
  cancelException(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CancelMinimumExceptionDto,
  ): Promise<MinimumExceptionResponse> {
    return this.minimum.cancelException(user, clientId, id, body.reason);
  }

  @Get('changes')
  @Roles('BOSS', 'MANAGER', 'ACCOUNTS')
  @ApiOkResponse({ type: MinimumChangePage })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: PaginationQuery,
  ): Promise<MinimumChangePage> {
    return this.minimum.changes(user, clientId, query);
  }
}
