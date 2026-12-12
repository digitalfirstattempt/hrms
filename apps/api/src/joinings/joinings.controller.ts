import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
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
import { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import { CreateJoiningDto } from './dto/create-joining.dto.js';
import {
  JoiningBillingDaysResponse,
  JoiningChangePage,
  JoiningPage,
  JoiningResponse,
} from './dto/joining.response.js';
import { JoiningCountsQuery } from './dto/joining-counts.query.js';
import { JoiningCountsResponse } from './dto/joining-counts.response.js';
import { ListJoiningsQuery } from './dto/list-joinings.query.js';
import { JoiningPayoutsResponse } from './dto/joining-payouts.response.js';
import { SetBillingDaysDto } from './dto/set-billing-days.dto.js';
import { UpdateJoiningDto } from './dto/update-joining.dto.js';
import { JoiningsService } from './joinings.service.js';

/**
 * Joining dates (T-305, D-037). Module `joinings` of the permission builder (T-2071, D-2330): view by default
 * the `joinings` `NavItem` roles (Owner, Manager, TL, Accounts); create and edit (schedule, move a date) Owner,
 * Manager and TL; billing days are module `joining_billing` (Owner, Accounts). Rows follow
 * `joiningScope` (out of scope = 404; Accounts has no submissions in scope).
 */
@Controller('joinings')
export class JoiningsController {
  constructor(
    private readonly joinings: JoiningsService,
    private readonly webhooks: WebhookDeliveryService,
  ) {}

  @Get()
  @RequirePermission('joinings', 'view')
  @ApiOkResponse({ type: JoiningPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListJoiningsQuery,
  ): Promise<JoiningPage> {
    return this.joinings.list(user, query);
  }

  /** The Joinings KPI strip (T-2434, T-2463): counts under the list's own filters and scope, for `month`. Before `:id`. */
  @Get('counts')
  @RequirePermission('joinings', 'view')
  @ApiOkResponse({ type: JoiningCountsResponse })
  counts(
    @CurrentUser() user: SessionUser,
    @Query() query: JoiningCountsQuery,
  ): Promise<JoiningCountsResponse> {
    return this.joinings.counts(user, query);
  }

  @Get(':id')
  @RequirePermission('joinings', 'view')
  @ApiOkResponse({ type: JoiningResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<JoiningResponse> {
    return this.joinings.findOne(user, id);
  }

  @Get(':id/changes')
  @RequirePermission('joinings', 'view')
  @ApiOkResponse({ type: JoiningChangePage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<JoiningChangePage> {
    return this.joinings.changes(user, id, query);
  }

  /**
   * The client fee, the incentives and the vendor payout of one joining, shaped per role (T-2366, D-22366): the fee and
   * the vendor payout only for `JOINING_PAYOUT_ALL_ROLES`, the incentives in the caller's incentive scope. Read only.
   */
  @Get(':id/payouts')
  @RequirePermission('joinings', 'view')
  @ApiOkResponse({ type: JoiningPayoutsResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  payouts(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<JoiningPayoutsResponse> {
    return this.joinings.payouts(user, id);
  }

  @Post()
  @RequirePermission('joinings', 'create')
  @ApiCreatedResponse({ type: JoiningResponse })
  @ApiBadRequestResponse({
    description: 'Invalid input, or the candidate is not selected.',
  })
  @ApiNotFoundResponse({
    description: 'The candidate is not found or outside your scope.',
  })
  @ApiConflictResponse({ description: 'The candidate already has a date.' })
  async create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateJoiningDto,
  ): Promise<JoiningResponse> {
    const created = await this.joinings.create(user, body);
    // Only a new date announces itself, after it committed; moving it later (PATCH) is not a new joining (T-989).
    await this.webhooks.emit(
      'joining.scheduled',
      {
        joiningId: created.id,
        submissionId: created.submission.id,
      },
      user.agencyId,
    );
    return created;
  }

  @Patch(':id')
  @RequirePermission('joinings', 'edit')
  @ApiOkResponse({ type: JoiningResponse })
  @ApiBadRequestResponse({ description: 'Invalid input, or the same date.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Someone changed it meanwhile.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateJoiningDto,
  ): Promise<JoiningResponse> {
    return this.joinings.update(user, id, body);
  }

  /** Finance sets the days of one placement (T-806): `joining_billing` edit (Owner, Accounts), through the invoice scope. */
  @Patch(':id/billing-days')
  @RequirePermission('joining_billing', 'edit')
  @ApiOkResponse({ type: JoiningBillingDaysResponse })
  @ApiBadRequestResponse({
    description:
      'Invalid input, the same days, or a client billed per selection.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({
    description: 'Already on an invoice, or someone changed it meanwhile.',
  })
  setBillingDays(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SetBillingDaysDto,
  ): Promise<JoiningBillingDaysResponse> {
    return this.joinings.setBillingDays(user, id, body);
  }
}
