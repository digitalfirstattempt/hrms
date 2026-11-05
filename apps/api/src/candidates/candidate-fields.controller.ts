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
import { CANDIDATE_FIELD_ROLES } from '@fa/shared';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { CandidateFieldsService } from './candidate-fields.service.js';
import {
  CandidateFieldPage,
  CandidateFieldResponse,
} from './dto/candidate-field.response.js';
import { CreateCandidateFieldDto } from './dto/create-candidate-field.dto.js';
import { UpdateCandidateFieldDto } from './dto/update-candidate-field.dto.js';

/**
 * Custom candidate field definitions (T-845, F-112). Owner, Manager, Team Lead and Recruiter read them (they fill in
 * candidates, like the `candidates` roles); only the Owner writes. Accounts has no use for them.
 */
@Controller('candidate-fields')
@Roles('BOSS', 'MANAGER', 'TL', 'RECRUITER')
export class CandidateFieldsController {
  constructor(private readonly fields: CandidateFieldsService) {}

  @Get()
  @ApiOkResponse({ type: CandidateFieldPage })
  list(@Query() query: PaginationQuery): Promise<CandidateFieldPage> {
    return this.fields.list(query);
  }

  @Post()
  @Roles(...CANDIDATE_FIELD_ROLES)
  @ApiCreatedResponse({ type: CandidateFieldResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner adds them.' })
  @ApiConflictResponse({ description: 'The name is already used.' })
  @ApiUnprocessableEntityResponse({ description: 'Too many fields.' })
  create(
    @Body() body: CreateCandidateFieldDto,
  ): Promise<CandidateFieldResponse> {
    return this.fields.create(body);
  }

  @Patch(':id')
  @Roles(...CANDIDATE_FIELD_ROLES)
  @ApiOkResponse({ type: CandidateFieldResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner changes them.' })
  @ApiNotFoundResponse({ description: 'This field was not found.' })
  @ApiConflictResponse({ description: 'The name is already used.' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateCandidateFieldDto,
  ): Promise<CandidateFieldResponse> {
    return this.fields.update(id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @Roles(...CANDIDATE_FIELD_ROLES)
  @ApiOkResponse({ type: CandidateFieldResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner archives them.' })
  @ApiNotFoundResponse({ description: 'This field was not found.' })
  archive(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CandidateFieldResponse> {
    return this.fields.archive(id);
  }
}
