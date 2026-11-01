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
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { CreateStageRequestDto } from './dto/create-stage-request.dto.js';
import {
  RejectStageRequestDto,
  StageRequestNoteDto,
} from './dto/decide-stage-request.dto.js';
import { ListStageRequestsQuery } from './dto/list-stage-requests.query.js';
import {
  StageRequestPage,
  StageRequestResponse,
} from './dto/stage-request.response.js';
import { StageRequestsService } from './stage-requests.service.js';

/**
 * Stage-change requests (T-800, D-133). Open to the `candidates` roles; rows follow
 * `stageRequestScope`. Only a Recruiter asks and cancels; the Owner, Managers and Team Leads
 * decide, limited by `canDecideStageRequest`. Every status change writes an audit row.
 */
@Controller('stage-change-requests')
@Roles('BOSS', 'MANAGER', 'TL', 'RECRUITER')
export class StageRequestsController {
  constructor(private readonly requests: StageRequestsService) {}

  @Get()
  @ApiOkResponse({ type: StageRequestPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListStageRequestsQuery,
  ): Promise<StageRequestPage> {
    return this.requests.list(user, query);
  }

  @Post()
  @Roles('RECRUITER')
  @ApiCreatedResponse({ type: StageRequestResponse })
  @ApiBadRequestResponse({
    description: 'Not an approval stage, the same stage, or no joining date.',
  })
  @ApiNotFoundResponse({ description: 'Not found or not your candidate.' })
  @ApiConflictResponse({ description: 'A request is already pending.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateStageRequestDto,
  ): Promise<StageRequestResponse> {
    return this.requests.create(user, body);
  }

  @Post(':id/approve')
  @Roles('BOSS', 'MANAGER', 'TL')
  @HttpCode(200)
  @ApiOkResponse({ type: StageRequestResponse })
  @ApiForbiddenResponse({ description: 'You may not decide this request.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({
    description: 'No longer pending, or the candidate moved meanwhile.',
  })
  approve(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: StageRequestNoteDto,
  ): Promise<StageRequestResponse> {
    return this.requests.decide(user, id, 'APPROVED', body.note ?? null);
  }

  @Post(':id/reject')
  @Roles('BOSS', 'MANAGER', 'TL')
  @HttpCode(200)
  @ApiOkResponse({ type: StageRequestResponse })
  @ApiBadRequestResponse({ description: 'The reason is missing.' })
  @ApiForbiddenResponse({ description: 'You may not decide this request.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'No longer pending.' })
  reject(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RejectStageRequestDto,
  ): Promise<StageRequestResponse> {
    return this.requests.decide(user, id, 'REJECTED', body.note);
  }

  @Post(':id/cancel')
  @Roles('RECRUITER')
  @HttpCode(200)
  @ApiOkResponse({ type: StageRequestResponse })
  @ApiForbiddenResponse({ description: 'Not your request.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'No longer pending.' })
  cancel(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: StageRequestNoteDto,
  ): Promise<StageRequestResponse> {
    return this.requests.cancel(user, id, body.note ?? null);
  }
}
