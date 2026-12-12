import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { PIPELINE_CONFIG_ROLES, STAGES, type Stage } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { CustomStagesService } from './custom-stages.service.js';
import {
  CreateCustomStageDto,
  RenameCustomStageDto,
  ReorderCustomStagesDto,
} from './dto/custom-stage.dto.js';
import {
  CustomStageListResponse,
  CustomStageResponse,
} from './dto/custom-stage.response.js';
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
  constructor(
    private readonly config: PipelineConfigService,
    private readonly customStages: CustomStagesService,
  ) {}

  @Get()
  @ApiOkResponse({ type: PipelineConfigResponse })
  get(@CurrentUser() user: SessionUser): Promise<PipelineConfigResponse> {
    return this.config.get(user);
  }

  // Custom stages (T-2456, D-22456): declared before `PUT /:stage` so `custom-stages` is never read as a stage.

  @Get('custom-stages')
  @ApiOkResponse({ type: CustomStageListResponse })
  listCustomStages(
    @CurrentUser() user: SessionUser,
  ): Promise<CustomStageListResponse> {
    return this.customStages.list(user);
  }

  @Post('custom-stages')
  @Roles(...PIPELINE_CONFIG_ROLES)
  @ApiCreatedResponse({ type: CustomStageResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner adds them.' })
  @ApiConflictResponse({ description: 'The stage has one with this name.' })
  @ApiUnprocessableEntityResponse({ description: 'Too many custom stages.' })
  createCustomStage(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateCustomStageDto,
  ): Promise<CustomStageResponse> {
    return this.customStages.create(user, body);
  }

  @Post('custom-stages/reorder')
  @HttpCode(200)
  @Roles(...PIPELINE_CONFIG_ROLES)
  @ApiOkResponse({ type: CustomStageListResponse })
  @ApiBadRequestResponse({
    description: 'The list is not every live custom stage of the stage.',
  })
  @ApiForbiddenResponse({ description: 'Only the Owner orders them.' })
  reorderCustomStages(
    @CurrentUser() user: SessionUser,
    @Body() body: ReorderCustomStagesDto,
  ): Promise<CustomStageListResponse> {
    return this.customStages.reorder(user, body.kind, body.ids);
  }

  @Patch('custom-stages/:id')
  @Roles(...PIPELINE_CONFIG_ROLES)
  @ApiOkResponse({ type: CustomStageResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner renames them.' })
  @ApiNotFoundResponse({ description: 'This custom stage was not found.' })
  @ApiConflictResponse({ description: 'The stage has one with this name.' })
  renameCustomStage(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RenameCustomStageDto,
  ): Promise<CustomStageResponse> {
    return this.customStages.rename(user, id, body);
  }

  @Post('custom-stages/:id/archive')
  @HttpCode(200)
  @Roles(...PIPELINE_CONFIG_ROLES)
  @ApiOkResponse({ type: CustomStageResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner archives them.' })
  @ApiNotFoundResponse({ description: 'This custom stage was not found.' })
  @ApiConflictResponse({
    description: 'Candidates still sit in it (code CUSTOM_STAGE_IN_USE).',
  })
  archiveCustomStage(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CustomStageResponse> {
    return this.customStages.archive(user, id);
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
