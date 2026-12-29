import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { RECRUITING_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { CreatePrescreenQuestionDto } from './dto/create-prescreen-question.dto.js';
import {
  PrescreenQuestionPage,
  PrescreenQuestionResponse,
} from './dto/prescreen.response.js';
import { UpdatePrescreenQuestionDto } from './dto/update-prescreen-question.dto.js';
import { PrescreeningService } from './prescreening.service.js';

/**
 * A requirement's pre-screening questions (T-888, D-161). Everyone who reads the requirement
 * reads the questions (a Recruiter without the answer key), because putting a candidate forward answers
 * them: that read is not under the permission builder (D-22135). The Owner and Managers add, edit and archive. Rows follow `requirementScope` (out of scope = 404).
 */
@Controller('requirements/:requirementId/prescreen-questions')
export class PrescreeningController {
  constructor(private readonly prescreening: PrescreeningService) {}

  @Get()
  @Roles(...RECRUITING_ROLES)
  @ApiOkResponse({ type: PrescreenQuestionPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('requirementId', ParseUUIDPipe) requirementId: string,
    @Query() query: PaginationQuery,
  ): Promise<PrescreenQuestionPage> {
    return this.prescreening.list(user, requirementId, query);
  }

  @Post()
  @RequirePermission('prescreening', 'create')
  @ApiCreatedResponse({ type: PrescreenQuestionResponse })
  @ApiBadRequestResponse({
    description: 'Invalid input or too many questions.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  create(
    @CurrentUser() user: SessionUser,
    @Param('requirementId', ParseUUIDPipe) requirementId: string,
    @Body() body: CreatePrescreenQuestionDto,
  ): Promise<PrescreenQuestionResponse> {
    return this.prescreening.create(user, requirementId, body);
  }

  @Patch(':id')
  @RequirePermission('prescreening', 'edit')
  @ApiOkResponse({ type: PrescreenQuestionResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('requirementId', ParseUUIDPipe) requirementId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdatePrescreenQuestionDto,
  ): Promise<PrescreenQuestionResponse> {
    return this.prescreening.update(user, requirementId, id, body);
  }

  @Post(':id/archive')
  @RequirePermission('prescreening', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: PrescreenQuestionResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('requirementId', ParseUUIDPipe) requirementId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PrescreenQuestionResponse> {
    return this.prescreening.archive(user, requirementId, id);
  }
}
