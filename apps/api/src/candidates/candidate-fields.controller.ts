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
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { CUSTOM_FIELD_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { CustomFieldsService } from '../custom-fields/custom-fields.service.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import {
  CandidateFieldPage,
  CandidateFieldResponse,
} from './dto/candidate-field.response.js';
import { CreateCandidateFieldDto } from './dto/create-candidate-field.dto.js';
import { UpdateCandidateFieldDto } from './dto/update-candidate-field.dto.js';

/**
 * Custom candidate field definitions (T-845, F-112), now an alias of `/custom-fields` with `entity=CANDIDATE` (T-2419,
 * D-22407): every call delegates to `CustomFieldsService`. Owner, Manager, Team Lead and Recruiter read them; only the
 * Owner writes. Accounts has no use for them.
 */
@Controller('candidate-fields')
@Roles('BOSS', 'MANAGER', 'TL', 'RECRUITER')
export class CandidateFieldsController {
  constructor(private readonly fields: CustomFieldsService) {}

  @Get()
  @RequirePermission('candidates', 'view')
  @ApiOkResponse({ type: CandidateFieldPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<CandidateFieldPage> {
    return this.fields.list(user, 'CANDIDATE', query);
  }

  @Post()
  @Roles(...CUSTOM_FIELD_ROLES)
  @ApiCreatedResponse({ type: CandidateFieldResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner adds them.' })
  @ApiConflictResponse({ description: 'The name is already used.' })
  @ApiUnprocessableEntityResponse({ description: 'Too many fields.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateCandidateFieldDto,
  ): Promise<CandidateFieldResponse> {
    return this.fields.create(user, { ...body, entity: 'CANDIDATE' });
  }

  @Patch(':id')
  @Roles(...CUSTOM_FIELD_ROLES)
  @ApiOkResponse({ type: CandidateFieldResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner changes them.' })
  @ApiNotFoundResponse({ description: 'This field was not found.' })
  @ApiConflictResponse({ description: 'The name is already used.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateCandidateFieldDto,
  ): Promise<CandidateFieldResponse> {
    return this.fields.update(user, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @Roles(...CUSTOM_FIELD_ROLES)
  @ApiOkResponse({ type: CandidateFieldResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner archives them.' })
  @ApiNotFoundResponse({ description: 'This field was not found.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CandidateFieldResponse> {
    return this.fields.archive(user, id);
  }
}
