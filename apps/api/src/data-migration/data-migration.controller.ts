import {
  CANDIDATE_IMPORT_MAX_MB,
  CANDIDATE_IMPORT_MAX_ROWS,
  DATA_MIGRATION_ROLES,
} from '@fa/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import type { UploadedImport } from '../candidate-import/candidate-import.service.js';
import { DataMigrationInterceptor } from '../candidate-import/import-upload.interceptor.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import { DataMigrationService } from './data-migration.service.js';
import { DataMigrationUndoService } from './data-migration-undo.service.js';
import {
  ListMigrationRunsQuery,
  MigrationImportDto,
  MigrationPreviewDto,
} from './dto/data-migration.dto.js';
import { UndoMigrationRunDto } from './dto/undo-migration-run.dto.js';
import {
  MigrationPreviewResponse,
  MigrationResultResponse,
  MigrationRunPage,
  MigrationRunResponse,
  MigrationSummaryResponse,
} from './dto/data-migration.response.js';

const FILE_NOTE = `A UTF-8 CSV or .xlsx file, at most ${CANDIDATE_IMPORT_MAX_MB} MB and ${CANDIDATE_IMPORT_MAX_ROWS} rows, with a header row. Send a bigger export in several files.`;

/** Agency data migration (T-870, F-137, D-342 to D-344). Owner only, read and write. */
@Controller('data-migration')
@Roles(...DATA_MIGRATION_ROLES)
@ApiForbiddenResponse({ description: 'Only the Owner migrates data.' })
export class DataMigrationController {
  constructor(
    private readonly migration: DataMigrationService,
    private readonly undoService: DataMigrationUndoService,
    private readonly webhooks: WebhookDeliveryService,
  ) {}

  @Post('preview')
  @HttpCode(200)
  @UseInterceptors(DataMigrationInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: `${FILE_NOTE} \`entity\` is CLIENT, REQUIREMENT or CANDIDATE.`,
    schema: {
      type: 'object',
      required: ['file', 'entity'],
      properties: {
        file: { type: 'string', format: 'binary' },
        entity: {
          type: 'string',
          enum: ['CLIENT', 'REQUIREMENT', 'CANDIDATE'],
        },
      },
    },
  })
  @ApiOkResponse({ type: MigrationPreviewResponse })
  @ApiBadRequestResponse({
    description: 'No file, an unreadable file, too large or too many rows.',
  })
  preview(
    @UploadedFile() file: UploadedImport | undefined,
    @Body() body: MigrationPreviewDto,
  ): MigrationPreviewResponse {
    return this.migration.preview(body.entity, file);
  }

  @Post('import')
  @HttpCode(200)
  @UseInterceptors(DataMigrationInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: `${FILE_NOTE} \`mapping\` names the file column for each field and \`customMapping\` the column for each custom field id; \`validateOnly=true\` is the dry run: it checks every row and adds nothing.`,
    schema: {
      type: 'object',
      required: ['file', 'entity', 'mapping'],
      properties: {
        file: { type: 'string', format: 'binary' },
        entity: {
          type: 'string',
          enum: ['CLIENT', 'REQUIREMENT', 'CANDIDATE'],
        },
        mapping: { type: 'string' },
        customMapping: { type: 'string' },
        consentSource: { type: 'string' },
        validateOnly: { type: 'string', enum: ['true', 'false'] },
        updateExisting: { type: 'string', enum: ['true', 'false'] },
      },
    },
  })
  @ApiOkResponse({
    type: MigrationResultResponse,
    description:
      'Every source row with its outcome. An import is saved and can be downloaded as a report; a dry run is not.',
  })
  @ApiBadRequestResponse({
    description:
      'No file, an unreadable file, a bad mapping, or a missing consent source.',
  })
  async run(
    @CurrentUser() user: SessionUser,
    @UploadedFile() file: UploadedImport | undefined,
    @Body() body: MigrationImportDto,
  ): Promise<MigrationResultResponse> {
    const result = await this.migration.run(user, file, body);
    // One summary for the whole run, never one per row (T-1300, D-905). A dry run or a run that created nothing announces nothing.
    if (result.runId && result.created > 0) {
      await this.webhooks.emit(
        'import.completed',
        {
          runId: result.runId,
          source: 'data_migration',
          entity: result.entity,
          created: result.created,
          skipped: result.skipped,
          failed: result.failed,
        },
        user.agencyId,
      );
    }
    return result;
  }

  @Get('summary')
  @ApiOkResponse({ type: MigrationSummaryResponse })
  summary(@CurrentUser() user: SessionUser): Promise<MigrationSummaryResponse> {
    return this.migration.summary(user);
  }

  @Get('runs')
  @ApiOkResponse({ type: MigrationRunPage })
  runs(
    @CurrentUser() user: SessionUser,
    @Query() query: ListMigrationRunsQuery,
  ): Promise<MigrationRunPage> {
    return this.migration.runs(user, query);
  }

  @Post('runs/:id/undo')
  @HttpCode(200)
  @ApiOkResponse({
    type: MigrationRunResponse,
    description:
      'The run, now marked undone. Every record it created is archived (a candidate is erased) and its old ids can be imported again.',
  })
  @ApiNotFoundResponse({ description: 'There is no such import.' })
  @ApiConflictResponse({
    description:
      'Already undone, or a record it created was changed, archived or put to use after the import (the sentence names the first).',
  })
  undo(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UndoMigrationRunDto,
  ): Promise<MigrationRunResponse> {
    return this.undoService.undo(user, id, body);
  }

  @Get('runs/:id/report')
  @ApiProduces('text/csv')
  @ApiOkResponse({
    description: 'The reconciliation report of one import as a CSV attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({ description: 'There is no such import.' })
  async report(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    const file = await this.migration.report(user, id);
    const bytes = Buffer.from(file.csv, 'utf8');
    return new StreamableFile(bytes, {
      type: 'text/csv; charset=utf-8',
      length: bytes.length,
      disposition: attachmentDisposition(file.fileName),
    });
  }
}
