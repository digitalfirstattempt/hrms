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
import { EARNING_COMPONENT_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { EarningComponentsService } from './earning-components.service.js';
import { CreateEarningComponentDto } from './dto/create-earning-component.dto.js';
import { EarningComponentChangePage } from './dto/earning-component-change.response.js';
import {
  EarningComponentPage,
  EarningComponentResponse,
} from './dto/earning-component.response.js';
import { UpdateEarningComponentDto } from './dto/update-earning-component.dto.js';

/**
 * Payroll earning components (T-750, D-083). Owner only, read and write: they are the agency's
 * pay rules. One set for the whole agency, so nothing is row-scoped.
 */
@Controller('earning-components')
@Roles(...EARNING_COMPONENT_ROLES)
export class EarningComponentsController {
  constructor(private readonly components: EarningComponentsService) {}

  @Get()
  @ApiOkResponse({ type: EarningComponentPage })
  @ApiForbiddenResponse({ description: 'Only the Owner reads them.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<EarningComponentPage> {
    return this.components.list(user, query);
  }

  @Get('changes')
  @ApiOkResponse({ type: EarningComponentChangePage })
  @ApiForbiddenResponse({ description: 'Only the Owner reads the log.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<EarningComponentChangePage> {
    return this.components.changes(user, query);
  }

  @Post()
  @ApiCreatedResponse({ type: EarningComponentResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner adds them.' })
  @ApiConflictResponse({ description: 'The name is already used.' })
  @ApiUnprocessableEntityResponse({ description: 'Too many earnings.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateEarningComponentDto,
  ): Promise<EarningComponentResponse> {
    return this.components.create(user, body);
  }

  @Patch(':id')
  @ApiOkResponse({ type: EarningComponentResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiForbiddenResponse({ description: 'Only the Owner changes them.' })
  @ApiNotFoundResponse({ description: 'This earning was not found.' })
  @ApiConflictResponse({ description: 'The name is already used.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateEarningComponentDto,
  ): Promise<EarningComponentResponse> {
    return this.components.update(user, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @ApiOkResponse({ type: EarningComponentResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner archives them.' })
  @ApiNotFoundResponse({ description: 'This earning was not found.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<EarningComponentResponse> {
    return this.components.archive(user, id);
  }
}
