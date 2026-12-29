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
import { ClientSiteBillingService } from './client-site-billing.service.js';
import { SetSiteBillingDto } from './dto/site-billing.dto.js';
import {
  SiteBillingChangePage,
  SiteBillingResponse,
} from './dto/site-billing.response.js';

/**
 * How a client's payroll staffing month is invoiced and what each site's invoice carries (T-910, F-177, D-405). Reads are
 * Owner, Manager (own clients) and Accounts; the write is Owner only because it changes what a client is billed. Out of scope = 404.
 */
@Controller('clients/:clientId/site-billing')
export class ClientSiteBillingController {
  constructor(private readonly siteBilling: ClientSiteBillingService) {}

  @Get()
  @RequirePermission('client_billing_rules', 'view')
  @ApiOkResponse({ type: SiteBillingResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  get(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
  ): Promise<SiteBillingResponse> {
    return this.siteBilling.get(user, clientId);
  }

  @Put()
  @Roles('BOSS')
  @ApiOkResponse({ type: SiteBillingResponse })
  @ApiBadRequestResponse({
    description: 'The mode does not fit the fee model.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  set(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() body: SetSiteBillingDto,
  ): Promise<SiteBillingResponse> {
    return this.siteBilling.set(user, clientId, body);
  }

  @Get('changes')
  @RequirePermission('client_billing_rules', 'view')
  @ApiOkResponse({ type: SiteBillingChangePage })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: PaginationQuery,
  ): Promise<SiteBillingChangePage> {
    return this.siteBilling.changes(user, clientId, query);
  }
}
