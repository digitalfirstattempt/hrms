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
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ClientBillingMinimumService } from './client-billing-minimum.service.js';
import { ClientMinimumRequestsService } from './client-minimum-requests.service.js';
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
  MinimumRequestPage,
  MinimumRequestResponse,
} from './dto/billing-minimum.response.js';
import {
  ApproveMinimumRequestDto,
  RejectMinimumRequestDto,
  RequestMinimumExceptionDto,
} from './dto/minimum-request.dto.js';
import { ListMinimumRequestsQuery } from './dto/minimum-request.query.js';
import { ListMinimumExceptionsQuery } from './dto/minimum-exceptions.query.js';

/**
 * A client's minimum billing (T-896, F-163, D-372 to D-374). Reads are Owner, Manager (own clients) and Accounts, the
 * roles that see the staffing quote; every write is Owner only, because it changes what a client is billed. Out of scope = 404.
 */
@Controller('clients/:clientId/billing-minimum')
export class ClientBillingMinimumController {
  constructor(
    private readonly minimum: ClientBillingMinimumService,
    private readonly requests: ClientMinimumRequestsService,
  ) {}

  @Get()
  @RequirePermission('client_billing_rules', 'view')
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
  @RequirePermission('client_billing_rules', 'view')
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
  @RequirePermission('client_billing_rules', 'view')
  @ApiOkResponse({ type: MinimumChangePage })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: PaginationQuery,
  ): Promise<MinimumChangePage> {
    return this.minimum.changes(user, clientId, query);
  }

  @Get('requests')
  @RequirePermission('client_billing_rules', 'view')
  @ApiOkResponse({ type: MinimumRequestPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  listRequests(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: ListMinimumRequestsQuery,
  ): Promise<MinimumRequestPage> {
    return this.requests.list(user, clientId, query);
  }

  /** A Manager asks for a month exception (T-1152, D-1126); the Owner adds one directly. */
  @Post('requests')
  @RequirePermission('client_billing_rules', 'create')
  @ApiOkResponse({ type: MinimumRequestResponse })
  @ApiBadRequestResponse({ description: 'The request does not add up.' })
  @ApiConflictResponse({
    description: 'The month has an exception or a request waiting.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  request(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() body: RequestMinimumExceptionDto,
  ): Promise<MinimumRequestResponse> {
    return this.requests.request(user, clientId, body);
  }

  @Post('requests/:id/approve')
  @Roles('BOSS')
  @ApiOkResponse({ type: MinimumRequestResponse })
  @ApiConflictResponse({
    description: 'Decided already, or the month can no longer take it.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  approveRequest(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ApproveMinimumRequestDto,
  ): Promise<MinimumRequestResponse> {
    return this.requests.approve(user, clientId, id, body.note ?? null);
  }

  @Post('requests/:id/reject')
  @Roles('BOSS')
  @ApiOkResponse({ type: MinimumRequestResponse })
  @ApiConflictResponse({ description: 'Decided already.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  rejectRequest(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RejectMinimumRequestDto,
  ): Promise<MinimumRequestResponse> {
    return this.requests.reject(user, clientId, id, body.reason);
  }

  @Post('requests/:id/withdraw')
  @RequirePermission('client_billing_rules', 'create')
  @ApiOkResponse({ type: MinimumRequestResponse })
  @ApiConflictResponse({ description: 'Decided already.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  withdrawRequest(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<MinimumRequestResponse> {
    return this.requests.withdraw(user, clientId, id);
  }
}
