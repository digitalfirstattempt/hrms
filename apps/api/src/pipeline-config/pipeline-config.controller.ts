import {
  Body,
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  Put,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiParam,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { PIPELINE_CONFIG_ROLES, STAGES, type Stage } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { UpdatePipelineStageDto } from './dto/pipeline-config.dto.js';
import { PipelineConfigResponse } from './dto/pipeline-config.response.js';
import { PipelineConfigService } from './pipeline-config.service.js';

const STAGE_ENUM = Object.fromEntries(STAGES.map((s) => [s, s]));

/**
 * The agency's pipeline rules (T-836, F-103). Every staff role reads them (those who move candidates use the rules,
 * everyone sees the agency's stage names, T-836a); only the Owner writes.
 */
@Controller('pipeline-config')
@Roles('BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS')
export class PipelineConfigController {
  constructor(private readonly config: PipelineConfigService) {}

  @Get()
  @ApiOkResponse({ type: PipelineConfigResponse })
  get(@CurrentUser() user: SessionUser): Promise<PipelineConfigResponse> {
    return this.config.get(user);
  }

  @Put(':stage')
  @Roles(...PIPELINE_CONFIG_ROLES)
  @ApiParam({ name: 'stage', enum: STAGES })
  @ApiOkResponse({ type: PipelineConfigResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner changes the rules.' })
  @ApiConflictResponse({ description: 'Another stage has this name.' })
  @ApiUnprocessableEntityResponse({
    description: 'The rule would strand a stage or switches off a locked one.',
  })
  update(
    @CurrentUser() user: SessionUser,
    @Param('stage', new ParseEnumPipe(STAGE_ENUM)) stage: Stage,
    @Body() body: UpdatePipelineStageDto,
  ): Promise<PipelineConfigResponse> {
    return this.config.update(user, stage, body);
  }
}
