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
import { DEDUCTION_COMPONENT_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { DeductionComponentsService } from './deduction-components.service.js';
import { CreateDeductionComponentDto } from './dto/create-deduction-component.dto.js';
import { DeductionComponentChangePage } from './dto/deduction-component-change.response.js';
import {
  DeductionComponentPage,
  DeductionComponentResponse,
} from './dto/deduction-component.response.js';
import { UpdateDeductionComponentDto } from './dto/update-deduction-component.dto.js';

/**
 * Payroll deduction components (T-505, D-077). Owner only, read and write: they are the agency's
 * pay rules. One set for the whole agency, so nothing is row-scoped.
 */
@Controller('deduction-components')
@Roles(...DEDUCTION_COMPONENT_ROLES)
export class DeductionComponentsController {
  constructor(private readonly components: DeductionComponentsService) {}

  @Get()
  @ApiOkResponse({ type: DeductionComponentPage })
  @ApiForbiddenResponse({ description: 'Only the Owner reads them.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<DeductionComponentPage> {
    return this.components.list(user, query);
  }

  @Get('changes')
  @ApiOkResponse({ type: DeductionComponentChangePage })
  @ApiForbiddenResponse({ description: 'Only the Owner reads the log.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<DeductionComponentChangePage> {
    return this.components.changes(user, query);
  }

  @Post()
  @ApiCreatedResponse({ type: DeductionComponentResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner adds them.' })
  @ApiConflictResponse({ description: 'The name is already used.' })
  @ApiUnprocessableEntityResponse({ description: 'Too many deductions.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateDeductionComponentDto,
  ): Promise<DeductionComponentResponse> {
    return this.components.create(user, body);
  }

  @Patch(':id')
  @ApiOkResponse({ type: DeductionComponentResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner changes them.' })
  @ApiNotFoundResponse({ description: 'This deduction was not found.' })
  @ApiConflictResponse({ description: 'The name is already used.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateDeductionComponentDto,
  ): Promise<DeductionComponentResponse> {
    return this.components.update(user, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @ApiOkResponse({ type: DeductionComponentResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner archives them.' })
  @ApiNotFoundResponse({ description: 'This deduction was not found.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DeductionComponentResponse> {
    return this.components.archive(user, id);
  }
}
