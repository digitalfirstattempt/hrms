import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { MY_PERFORMANCE_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { CreateRewardDto } from './dto/create-reward.dto.js';
import {
  LeaderboardQuery,
  ListRewardsQuery,
  MyPerformanceQuery,
  TeamsQuery,
} from './dto/performance.query.js';
import {
  LeaderboardPage,
  MyPerformanceResponse,
  RecipientPage,
  RewardPage,
  RewardResponse,
  TargetResponse,
  TeamPage,
  TeamTargetResponse,
} from './dto/performance.response.js';
import { MyOverviewResponse } from './dto/my-overview.response.js';
import { SetTargetDto, SetTeamTargetDto } from './dto/set-target.dto.js';
import { MyOverviewService } from './my-overview.service.js';
import { PerformanceService } from './performance.service.js';
import { RewardsService } from './rewards.service.js';
import { TeamTargetsService } from './team-targets.service.js';

/**
 * Performance (T-405, D-055). Roles follow the Performance `NavItem` (Owner, Manager, TL,
 * Recruiter; Accounts has none). With the `performance.teamLeadTargets` setting on (T-431, D-074) a TL also
 * reads `me`. The leaderboard and targets are for the people who run a team
 * (`TARGET_WRITE_ROLES`), a recruiter reads only their own month, and rewards are given by the
 * Owner and Managers (`REWARD_WRITE_ROLES`). Rows follow `peopleScope` and `rewardScope`.
 */
@Controller('performance')
export class PerformanceController {
  constructor(
    private readonly performance: PerformanceService,
    private readonly rewards: RewardsService,
    private readonly overview: MyOverviewService,
    private readonly teams: TeamTargetsService,
  ) {}

  @Get('leaderboard')
  @RequirePermission('performance', 'view')
  @ApiOkResponse({ type: LeaderboardPage })
  @ApiBadRequestResponse({ description: 'The month is not valid.' })
  @ApiForbiddenResponse({
    description: 'Team leads asked for, but they are not ranked.',
  })
  leaderboard(
    @CurrentUser() user: SessionUser,
    @Query() query: LeaderboardQuery,
  ): Promise<LeaderboardPage> {
    return this.performance.leaderboard(user, query);
  }

  @Get('me')
  @Roles('RECRUITER', 'TL')
  @ApiOkResponse({ type: MyPerformanceResponse })
  @ApiForbiddenResponse({
    description: 'A team lead, while team leads have no targets or rank.',
  })
  @ApiBadRequestResponse({ description: 'The month is not valid.' })
  mine(
    @CurrentUser() user: SessionUser,
    @Query() query: MyPerformanceQuery,
  ): Promise<MyPerformanceResponse> {
    return this.performance.mine(user, query);
  }

  /**
   * The caller's own month (T-782, F-068, D-118): funnel, heatmap and strengths. The person is the
   * session user, never a parameter; a Manager and a TL read their own numbers here, not their team's.
   */
  @Get('me/overview')
  @Roles(...MY_PERFORMANCE_ROLES)
  @ApiOkResponse({ type: MyOverviewResponse })
  @ApiBadRequestResponse({ description: 'The month is not valid.' })
  mineOverview(
    @CurrentUser() user: SessionUser,
    @Query() query: MyPerformanceQuery,
  ): Promise<MyOverviewResponse> {
    return this.overview.overview(user, query);
  }

  @Put('targets')
  @RequirePermission('performance', 'edit')
  @ApiOkResponse({ type: TargetResponse })
  @ApiBadRequestResponse({ description: 'A number or the month is not valid.' })
  @ApiNotFoundResponse({ description: 'Not a recruiter in your scope.' })
  setTarget(
    @CurrentUser() user: SessionUser,
    @Body() body: SetTargetDto,
  ): Promise<TargetResponse> {
    return this.performance.setTarget(user, body);
  }

  /** Team targets (T-817, D-155): Team Lead teams with counted progress; a TL sees only their own. */
  @Get('teams')
  @RequirePermission('performance', 'view')
  @ApiOkResponse({ type: TeamPage })
  @ApiBadRequestResponse({ description: 'The month is not valid.' })
  listTeams(
    @CurrentUser() user: SessionUser,
    @Query() query: TeamsQuery,
  ): Promise<TeamPage> {
    return this.teams.list(user, query);
  }

  @Put('teams/targets')
  @RequirePermission('team_targets', 'edit')
  @ApiOkResponse({ type: TeamTargetResponse })
  @ApiBadRequestResponse({ description: 'A number or the month is not valid.' })
  @ApiNotFoundResponse({ description: 'Not a team lead in your scope.' })
  setTeamTarget(
    @CurrentUser() user: SessionUser,
    @Body() body: SetTeamTargetDto,
  ): Promise<TeamTargetResponse> {
    return this.teams.set(user, body);
  }

  @Get('rewards')
  @RequirePermission('rewards', 'view')
  @ApiOkResponse({ type: RewardPage })
  listRewards(
    @CurrentUser() user: SessionUser,
    @Query() query: ListRewardsQuery,
  ): Promise<RewardPage> {
    return this.rewards.list(user, query);
  }

  @Get('rewards/recipients')
  @RequirePermission('rewards', 'create')
  @ApiOkResponse({ type: RecipientPage })
  recipients(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<RecipientPage> {
    return this.rewards.recipients(user, query);
  }

  @Post('rewards')
  @RequirePermission('rewards', 'create')
  @ApiCreatedResponse({ type: RewardResponse })
  @ApiBadRequestResponse({ description: 'A field or the month is not valid.' })
  @ApiNotFoundResponse({
    description: 'Not a team lead or recruiter in your scope.',
  })
  grant(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateRewardDto,
  ): Promise<RewardResponse> {
    return this.rewards.grant(user, body);
  }

  @Post('rewards/:id/withdraw')
  @RequirePermission('rewards', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: RewardResponse })
  @ApiNotFoundResponse({
    description: 'Not found, not yours to withdraw, or outside your scope.',
  })
  @ApiConflictResponse({ description: 'Already withdrawn.' })
  withdraw(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RewardResponse> {
    return this.rewards.withdraw(user, id);
  }

  @Post('rewards/:id/claim')
  @Roles('BOSS', 'MANAGER', 'TL', 'RECRUITER')
  @HttpCode(200)
  @ApiOkResponse({ type: RewardResponse })
  @ApiNotFoundResponse({ description: 'Not found or withdrawn.' })
  @ApiForbiddenResponse({ description: 'Not the person it was given to.' })
  @ApiConflictResponse({
    description: 'No gift, or it was already claimed.',
  })
  claim(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RewardResponse> {
    return this.rewards.claim(user, id);
  }

  @Post('rewards/:id/hand-over')
  @RequirePermission('rewards', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: RewardResponse })
  @ApiNotFoundResponse({ description: 'Not found or withdrawn.' })
  @ApiForbiddenResponse({ description: 'Not the person who gave it.' })
  @ApiConflictResponse({
    description: 'Not claimed yet, or already handed over.',
  })
  handOver(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RewardResponse> {
    return this.rewards.handOver(user, id);
  }
}
