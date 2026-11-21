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
import { BuilderResponse } from '../reports/dto/builder.response.js';
import {
  CreateSavedBuilderReportDto,
  ListSavedBuilderReportsQuery,
  RunSavedBuilderReportQuery,
  SavedBuilderReportPage,
  SavedBuilderReportResponse,
} from './dto/saved-builder-report.dto.js';
import { SavedBuilderReportsService } from './saved-builder-reports.service.js';

/**
 * Saved custom report builder definitions (T-2300, D-22300): the caller's own, for the roles that use the builder.
 * Not under `report-builder/` so it never meets that controller's `:dataset` route.
 */
@Controller('saved-builder-reports')
@RequirePermission('report_builder', 'view')
export class SavedBuilderReportsController {
  constructor(private readonly saved: SavedBuilderReportsService) {}

  @Get()
  @ApiOkResponse({ type: SavedBuilderReportPage })
  @ApiForbiddenResponse({ description: 'Your role cannot use the builder.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListSavedBuilderReportsQuery,
  ): Promise<SavedBuilderReportPage> {
    return this.saved.list(user, query);
  }

  @Post()
  @ApiCreatedResponse({ type: SavedBuilderReportResponse })
  @ApiBadRequestResponse({
    description: 'The name, columns or filter are not valid.',
  })
  @ApiForbiddenResponse({ description: 'Your role cannot use the builder.' })
  @ApiConflictResponse({
    description: 'The name is taken, or too many reports are saved.',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Body() dto: CreateSavedBuilderReportDto,
  ): Promise<SavedBuilderReportResponse> {
    return this.saved.create(user, dto);
  }

  @Get(':id/run')
  @ApiOkResponse({ type: BuilderResponse })
  @ApiForbiddenResponse({ description: 'Your role cannot use the builder.' })
  @ApiNotFoundResponse({ description: 'This saved report was not found.' })
  run(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: RunSavedBuilderReportQuery,
  ): Promise<BuilderResponse> {
    return this.saved.run(user, id, query);
  }

  @Get(':id')
  @ApiOkResponse({ type: SavedBuilderReportResponse })
  @ApiForbiddenResponse({ description: 'Your role cannot use the builder.' })
  @ApiNotFoundResponse({ description: 'This saved report was not found.' })
  find(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SavedBuilderReportResponse> {
    return this.saved.find(user, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ description: 'Your role cannot use the builder.' })
  @ApiNotFoundResponse({ description: 'This saved report was not found.' })
  remove(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.saved.remove(user, id);
  }
}
