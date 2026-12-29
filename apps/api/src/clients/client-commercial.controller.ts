import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ClientCommercialService } from './client-commercial.service.js';
import { ClientFeeQuoteQuery } from './dto/client-fee-quote.query.js';
import { ClientStaffingQuoteQuery } from './dto/client-staffing-quote.query.js';
import {
  ClientCommercialResponse,
  ClientCommercialSnapshotPage,
  ClientFeeQuoteResponse,
  ClientStaffingQuoteResponse,
} from './dto/client-commercial.response.js';
import { SetClientCommercialDto } from './dto/set-client-commercial.dto.js';

/**
 * One client's commercial terms (T-893, F-160, D-267). Reads are Owner, Manager and Accounts under
 * `clientScope`, never a TL (T-1805, D-2170, Excel FLOW-016); the write is Owner only (D-336); the Manager asks through `fee-revisions`. Out of scope = 404.
 */
@Controller('clients/:clientId/commercial-terms')
export class ClientCommercialController {
  constructor(private readonly commercial: ClientCommercialService) {}

  @Get()
  @RequirePermission('client_commercial', 'view')
  @ApiOkResponse({ type: ClientCommercialResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  get(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
  ): Promise<ClientCommercialResponse> {
    return this.commercial.get(user, clientId);
  }

  @Put()
  @Roles('BOSS')
  @ApiOkResponse({ type: ClientCommercialResponse })
  @ApiBadRequestResponse({ description: 'The terms do not add up.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  set(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() body: SetClientCommercialDto,
  ): Promise<ClientCommercialResponse> {
    return this.commercial.set(user, clientId, body);
  }

  /** Every saved version of the terms, newest first. */
  @Get('history')
  @RequirePermission('client_commercial', 'view')
  @ApiOkResponse({ type: ClientCommercialSnapshotPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  history(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: PaginationQuery,
  ): Promise<ClientCommercialSnapshotPage> {
    return this.commercial.history(user, clientId, query);
  }

  /** The fee the saved terms charge for one placement at `ctcPaise`. */
  @Get('quote')
  @RequirePermission('client_commercial', 'view')
  @ApiOkResponse({ type: ClientFeeQuoteResponse })
  @ApiBadRequestResponse({ description: 'The terms cannot price this CTC.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  quote(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: ClientFeeQuoteQuery,
  ): Promise<ClientFeeQuoteResponse> {
    return this.commercial.quote(user, clientId, query.ctcPaise);
  }

  /**
   * The monthly fee the saved payroll staffing terms charge for the client's deployed people
   * (T-894, D-306). Payroll costs are sensitive, so TL gets 403 like the deployments list.
   */
  @Get('staffing-quote')
  @RequirePermission('client_commercial', 'view')
  @ApiOkResponse({ type: ClientStaffingQuoteResponse })
  @ApiBadRequestResponse({ description: 'The terms are not a staffing model.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  staffingQuote(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: ClientStaffingQuoteQuery,
  ): Promise<ClientStaffingQuoteResponse> {
    return this.commercial.staffingQuote(user, clientId, query.month);
  }
}
