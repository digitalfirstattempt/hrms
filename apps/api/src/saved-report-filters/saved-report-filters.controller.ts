import {
  Body,
  Controller,
  Delete,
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
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import {
  CreateSavedReportFilterDto,
  ListSavedReportFiltersQuery,
  SavedReportFilterPage,
  SavedReportFilterResponse,
} from './dto/saved-report-filter.dto.js';
import { SavedReportFiltersService } from './saved-report-filters.service.js';

/** Saved report filters (T-1909, D-1909): the caller's own, for every role that opens Reports. */
@Controller('report-filters')
@RequirePermission('reports', 'view')
export class SavedReportFiltersController {
  constructor(private readonly filters: SavedReportFiltersService) {}

  @Get()
  @ApiOkResponse({ type: SavedReportFilterPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListSavedReportFiltersQuery,
  ): Promise<SavedReportFilterPage> {
    return this.filters.list(user, query);
  }

  @Post()
  @ApiCreatedResponse({ type: SavedReportFilterResponse })
  @ApiBadRequestResponse({ description: 'The name or filters are not valid.' })
  @ApiForbiddenResponse({ description: 'Your role cannot open this report.' })
  @ApiConflictResponse({
    description: 'The name is taken for this report, or too many are saved.',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Body() dto: CreateSavedReportFilterDto,
  ): Promise<SavedReportFilterResponse> {
    return this.filters.create(user, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'This saved filter was not found.' })
  remove(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.filters.remove(user, id);
  }
}
