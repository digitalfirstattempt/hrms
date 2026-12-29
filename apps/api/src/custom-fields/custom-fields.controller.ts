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
import { CustomFieldsService } from './custom-fields.service.js';
import { CreateCustomFieldDto } from './dto/create-custom-field.dto.js';
import {
  CustomFieldPage,
  CustomFieldResponse,
} from './dto/custom-field.response.js';
import { ListCustomFieldsQuery } from './dto/list-custom-fields.query.js';
import { ReorderCustomFieldsDto } from './dto/reorder-custom-fields.dto.js';
import { UpdateCustomFieldDto } from './dto/update-custom-field.dto.js';

/**
 * Custom field definitions for candidates, clients, jobs and vendors (T-2419, D-22407). Owner, Manager, Team Lead and
 * Recruiter read them (they fill in the records); Accounts reads those of clients and vendors, the records it can open
 * (T-2425, D-22425; the service refuses the rest). Only the Owner writes. A field hidden from the caller's role is not
 * listed.
 */
@Controller('custom-fields')
@Roles('BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS')
export class CustomFieldsController {
  constructor(private readonly fields: CustomFieldsService) {}

  @Get()
  @ApiOkResponse({ type: CustomFieldPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListCustomFieldsQuery,
  ): Promise<CustomFieldPage> {
    return this.fields.list(user, query.entity, query);
  }

  @Post()
  @Roles(...CUSTOM_FIELD_ROLES)
  @ApiCreatedResponse({ type: CustomFieldResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner adds them.' })
  @ApiConflictResponse({ description: 'The name is already used.' })
  @ApiUnprocessableEntityResponse({ description: 'Too many fields.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateCustomFieldDto,
  ): Promise<CustomFieldResponse> {
    return this.fields.create(user, body);
  }

  @Post('reorder')
  @HttpCode(200)
  @Roles(...CUSTOM_FIELD_ROLES)
  @ApiOkResponse({ type: CustomFieldPage })
  @ApiBadRequestResponse({
    description: 'The list is not every live field of the kind, once each.',
  })
  @ApiForbiddenResponse({ description: 'Only the Owner orders them.' })
  reorder(
    @CurrentUser() user: SessionUser,
    @Body() body: ReorderCustomFieldsDto,
  ): Promise<CustomFieldPage> {
    return this.fields.reorder(user, body.entity, body.ids);
  }

  @Patch(':id')
  @Roles(...CUSTOM_FIELD_ROLES)
  @ApiOkResponse({ type: CustomFieldResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner changes them.' })
  @ApiNotFoundResponse({ description: 'This field was not found.' })
  @ApiConflictResponse({ description: 'The name is already used.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateCustomFieldDto,
  ): Promise<CustomFieldResponse> {
    return this.fields.update(user, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @Roles(...CUSTOM_FIELD_ROLES)
  @ApiOkResponse({ type: CustomFieldResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner archives them.' })
  @ApiNotFoundResponse({ description: 'This field was not found.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CustomFieldResponse> {
    return this.fields.archive(user, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @Roles(...CUSTOM_FIELD_ROLES)
  @ApiOkResponse({ type: CustomFieldResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner restores them.' })
  @ApiNotFoundResponse({ description: 'This archived field was not found.' })
  @ApiConflictResponse({ description: 'The name is already used.' })
  @ApiUnprocessableEntityResponse({ description: 'Too many fields.' })
  restore(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CustomFieldResponse> {
    return this.fields.restore(user, id);
  }
}
