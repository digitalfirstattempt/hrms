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
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import {
  INCENTIVE_APPROVE_ROLES,
  INCENTIVE_PAY_ROLES,
  INCENTIVE_READ_ROLES,
  RECRUITING_ROLES,
} from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { EarningsSummaryResponse } from '../common/earnings.response.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ExpectedIncentivePage } from './dto/expected-incentive.response.js';
import { IncentiveReasonDto } from './dto/incentive-reason.dto.js';
import {
  IncentivePage,
  IncentiveRefreshResponse,
  IncentiveResponse,
} from './dto/incentive.response.js';
import { ListIncentivesQuery } from './dto/list-incentives.query.js';
import { PayIncentiveDto } from './dto/pay-incentive.dto.js';
import { IncentivesService } from './incentives.service.js';

/**
 * Incentives (T-783, D-119). Everyone reads their own part (`incentiveScope`): the Owner all, a
 * Manager their chain, a Team Lead their team, a Recruiter themselves, Accounts what is approved or
 * paid. The Owner and Managers approve, reject and cancel; the Owner and Accounts pay by hand and
 * reverse a hand payment. Out of scope = 404.
 */
@Controller('incentives')
@Roles(...INCENTIVE_READ_ROLES)
export class IncentivesController {
  constructor(private readonly incentives: IncentivesService) {}

  @Get()
  @ApiOkResponse({ type: IncentivePage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListIncentivesQuery,
  ): Promise<IncentivePage> {
    return this.incentives.list(user, query);
  }

  /** The caller's own incentives as expected, received, due, overdue and held, tied to the client's receipts (T-2155, FLOW-049). */
  @Get('earnings')
  @ApiOkResponse({ type: EarningsSummaryResponse })
  earnings(@CurrentUser() user: SessionUser): Promise<EarningsSummaryResponse> {
    return this.incentives.earnings(user);
  }

  /** The joined candidates whose incentive is not raised yet, with the amount and due day to expect (T-2514). Accounts reads raised ones only. */
  @Get('expected')
  @Roles(...RECRUITING_ROLES)
  @ApiOkResponse({ type: ExpectedIncentivePage })
  expected(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<ExpectedIncentivePage> {
    return this.incentives.expected(user, query);
  }

  @Post('refresh')
  @Roles(...INCENTIVE_APPROVE_ROLES)
  @HttpCode(200)
  @ApiOkResponse({ type: IncentiveRefreshResponse })
  refresh(@CurrentUser() user: SessionUser): Promise<IncentiveRefreshResponse> {
    return this.incentives.refresh(user);
  }

  @Post(':id/approve')
  @Roles(...INCENTIVE_APPROVE_ROLES)
  @HttpCode(200)
  @ApiOkResponse({ type: IncentiveResponse })
  @ApiForbiddenResponse({ description: 'Your own incentive.' })
  @ApiNotFoundResponse({ description: 'This incentive was not found.' })
  @ApiConflictResponse({
    description: 'Not pending, or its candidate left Joined.',
  })
  approve(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<IncentiveResponse> {
    return this.incentives.approve(user, id);
  }

  @Post(':id/reject')
  @Roles(...INCENTIVE_APPROVE_ROLES)
  @HttpCode(200)
  @ApiOkResponse({ type: IncentiveResponse })
  @ApiBadRequestResponse({ description: 'No reason given.' })
  @ApiForbiddenResponse({ description: 'Your own incentive.' })
  @ApiNotFoundResponse({ description: 'This incentive was not found.' })
  @ApiConflictResponse({ description: 'Not pending.' })
  reject(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: IncentiveReasonDto,
  ): Promise<IncentiveResponse> {
    return this.incentives.reject(user, id, body.reason);
  }

  @Post(':id/cancel')
  @Roles(...INCENTIVE_APPROVE_ROLES)
  @HttpCode(200)
  @ApiOkResponse({ type: IncentiveResponse })
  @ApiBadRequestResponse({ description: 'No reason given.' })
  @ApiForbiddenResponse({ description: 'Your own incentive.' })
  @ApiNotFoundResponse({ description: 'This incentive was not found.' })
  @ApiConflictResponse({ description: 'Not pending or approved.' })
  cancel(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: IncentiveReasonDto,
  ): Promise<IncentiveResponse> {
    return this.incentives.cancel(user, id, body.reason);
  }

  @Post(':id/pay')
  @Roles(...INCENTIVE_PAY_ROLES)
  @HttpCode(200)
  @ApiOkResponse({ type: IncentiveResponse })
  @ApiBadRequestResponse({
    description: 'Invalid input, or a date in the future or before approval.',
  })
  @ApiNotFoundResponse({ description: 'This incentive was not found.' })
  @ApiConflictResponse({
    description: 'Not approved, or its candidate left Joined.',
  })
  pay(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PayIncentiveDto,
  ): Promise<IncentiveResponse> {
    return this.incentives.pay(user, id, body);
  }

  @Post(':id/reverse')
  @Roles(...INCENTIVE_PAY_ROLES)
  @HttpCode(200)
  @ApiOkResponse({ type: IncentiveResponse })
  @ApiBadRequestResponse({ description: 'No reason given.' })
  @ApiNotFoundResponse({ description: 'This incentive was not found.' })
  @ApiConflictResponse({ description: 'Not paid, or paid on a payslip.' })
  reverse(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: IncentiveReasonDto,
  ): Promise<IncentiveResponse> {
    return this.incentives.reverse(user, id, body.reason);
  }
}
