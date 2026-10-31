import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { TeamPerformersResponse } from './dto/team-performers.response.js';
import { TeamPerformersService } from './team-performers.service.js';

/** The Team Lead dashboard's top and lowest recruiter card (T-781, F-082): Team Leads only. */
@Controller('dashboard/team-performers')
@Roles('TL')
export class TeamPerformersController {
  constructor(private readonly performers: TeamPerformersService) {}

  @Get()
  @ApiOkResponse({ type: TeamPerformersResponse })
  get(@CurrentUser() user: SessionUser): Promise<TeamPerformersResponse> {
    return this.performers.get(user);
  }
}
