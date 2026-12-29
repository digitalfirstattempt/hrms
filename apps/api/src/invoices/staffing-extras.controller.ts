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
import {
  ApproveStaffingExtraDto,
  CancelStaffingExtraDto,
  ListStaffingExtrasQuery,
  RecordStaffingExtraDto,
} from './dto/staffing-extra.dto.js';
import {
  StaffingExtraChangePage,
  StaffingExtraPage,
  StaffingExtraResponse,
} from './dto/staffing-extra.response.js';
import { StaffingExtrasService } from './staffing-extras.service.js';

/**
 * Overtime, incentives and reimbursements for a staffing client (T-906, F-173, D-387 to D-389). Reads: Owner, the
 * client's Manager and Accounts; writes: Owner and Accounts. A client outside the caller's scope is 404.
 */
@Controller('clients/:clientId/staffing-extras')
export class StaffingExtrasController {
  constructor(private readonly extras: StaffingExtrasService) {}

  @Get()
  @RequirePermission('staffing_extras', 'view')
  @ApiOkResponse({ type: StaffingExtraPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: ListStaffingExtrasQuery,
  ): Promise<StaffingExtraPage> {
    return this.extras.list(user, clientId, query);
  }

  @Get('changes')
  @RequirePermission('staffing_extras', 'view')
  @ApiOkResponse({ type: StaffingExtraChangePage })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: PaginationQuery,
  ): Promise<StaffingExtraChangePage> {
    return this.extras.changes(user, clientId, query);
  }

  @Post()
  @RequirePermission('staffing_extras', 'create')
  @ApiCreatedResponse({ type: StaffingExtraResponse })
  @ApiBadRequestResponse({
    description: 'The treatment, month or person does not fit.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  record(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() body: RecordStaffingExtraDto,
  ): Promise<StaffingExtraResponse> {
    return this.extras.record(user, clientId, body);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermission('staffing_extras', 'approve')
  @ApiOkResponse({ type: StaffingExtraResponse })
  @ApiConflictResponse({
    description: 'Already approved, cancelled or billed.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  approve(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ApproveStaffingExtraDto,
  ): Promise<StaffingExtraResponse> {
    return this.extras.approve(user, clientId, id, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermission('staffing_extras', 'delete')
  @ApiOkResponse({ type: StaffingExtraResponse })
  @ApiConflictResponse({ description: 'Already cancelled or billed.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  cancel(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CancelStaffingExtraDto,
  ): Promise<StaffingExtraResponse> {
    return this.extras.cancel(user, clientId, id, body.reason);
  }
}
