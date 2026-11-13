import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseEnumPipe,
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiProduces,
} from '@nestjs/swagger';
import { BUILDER_DATASETS, type BuilderDataset } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import {
  BUILDER_DATASET_PARAM,
  BuilderQuery,
  ExportBuilderQuery,
} from './dto/builder.query.js';
import { BuilderResponse } from './dto/builder.response.js';
import { ReportBuilderService } from './report-builder.service.js';

const datasetPipe = new ParseEnumPipe(BUILDER_DATASETS, {
  exceptionFactory: () => new NotFoundException('There is no such dataset.'),
});

const XLSX_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Custom report builder (T-797, F-073): Owner and Manager. Rows follow the caller's data scope and
 * the columns their role may read, whatever the query asks for.
 */
@Controller('report-builder')
export class ReportBuilderController {
  constructor(private readonly builder: ReportBuilderService) {}

  @Get(':dataset')
  @RequirePermission('report_builder', 'view')
  @ApiParam(BUILDER_DATASET_PARAM)
  @ApiOkResponse({ type: BuilderResponse })
  @ApiBadRequestResponse({
    description: 'A column, date or filter is not valid.',
  })
  @ApiForbiddenResponse({ description: 'Your role cannot use the builder.' })
  @ApiNotFoundResponse({ description: 'There is no such dataset.' })
  preview(
    @CurrentUser() user: SessionUser,
    @Param('dataset', datasetPipe) dataset: BuilderDataset,
    @Query() query: BuilderQuery,
  ): Promise<BuilderResponse> {
    return this.builder.preview(user, dataset, query);
  }

  @Get(':dataset/export')
  @RequirePermission('report_builder', 'export', {
    module: 'report_builder',
    action: 'view',
  })
  @ApiParam(BUILDER_DATASET_PARAM)
  @ApiProduces(XLSX_TYPE, 'application/pdf')
  @ApiOkResponse({
    description:
      'Every matching row as an Excel or PDF attachment; its row count equals the preview total.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiBadRequestResponse({
    description:
      'A column, date or filter is not valid, or the report has too many rows to download.',
  })
  @ApiForbiddenResponse({ description: 'Your role cannot use the builder.' })
  @ApiNotFoundResponse({ description: 'There is no such dataset.' })
  async export(
    @CurrentUser() user: SessionUser,
    @Param('dataset', datasetPipe) dataset: BuilderDataset,
    @Query() query: ExportBuilderQuery,
  ): Promise<StreamableFile> {
    const file = await this.builder.export(user, dataset, query);
    return new StreamableFile(file.bytes, {
      type: query.format === 'XLSX' ? XLSX_TYPE : 'application/pdf',
      length: file.bytes.length,
      disposition: attachmentDisposition(file.fileName),
    });
  }
}
