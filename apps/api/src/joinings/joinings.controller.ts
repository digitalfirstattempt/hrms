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
import {
  INVOICE_WRITE_ROLES,
  JOINING_READ_ROLES,
  JOINING_WRITE_ROLES,
} from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import { CreateJoiningDto } from './dto/create-joining.dto.js';
import {
  JoiningBillingDaysResponse,
  JoiningChangePage,
  JoiningPage,
  JoiningResponse,
} from './dto/joining.response.js';
import { ListJoiningsQuery } from './dto/list-joinings.query.js';
import { SetBillingDaysDto } from './dto/set-billing-days.dto.js';
import { UpdateJoiningDto } from './dto/update-joining.dto.js';
import { JoiningsService } from './joinings.service.js';

/**
 * Joining dates (T-305, D-037). Reads follow the `joinings` `NavItem` roles (Owner, Manager,
 * TL, Accounts); scheduling and moving a date is Owner, Manager and TL. Rows follow
 * `joiningScope` (out of scope = 404; Accounts has no submissions in scope).
 */
@Controller('joinings')
export class JoiningsController {
  constructor(
    private readonly joinings: JoiningsService,
    private readonly webhooks: WebhookDeliveryService,
  ) {}

  @Get()
  @Roles(...JOINING_READ_ROLES)
  @ApiOkResponse({ type: JoiningPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListJoiningsQuery,
  ): Promise<JoiningPage> {
    return this.joinings.list(user, query);
  }

  @Get(':id')
  @Roles(...JOINING_READ_ROLES)
  @ApiOkResponse({ type: JoiningResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<JoiningResponse> {
    return this.joinings.findOne(user, id);
  }

  @Get(':id/changes')
  @Roles(...JOINING_READ_ROLES)
  @ApiOkResponse({ type: JoiningChangePage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<JoiningChangePage> {
    return this.joinings.changes(user, id, query);
  }

  @Post()
  @Roles(...JOINING_WRITE_ROLES)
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
  @Roles(...JOINING_WRITE_ROLES)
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

  /** Finance sets the days of one placement (T-806): the Owner and Accounts, through the invoice scope. */
  @Patch(':id/billing-days')
  @Roles(...INVOICE_WRITE_ROLES)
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
