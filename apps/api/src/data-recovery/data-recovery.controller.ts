import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiProduces,
} from '@nestjs/swagger';
import {
  BUILDER_DATASETS,
  DATA_RECOVERY_ROLES,
  type BuilderDataset,
} from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { DataBackupsService } from './data-backups.service.js';
import { DataExportsService } from './data-exports.service.js';
import {
  DataBackupPage,
  DataBackupResponse,
  DataExportPage,
  RestoreTestPage,
  RestoreTestResponse,
} from './dto/data-recovery.response.js';
import { ExportQuery } from './dto/export.query.js';

const datasetPipe = new ParseEnumPipe(BUILDER_DATASETS, {
  exceptionFactory: () => new NotFoundException('There is no such dataset.'),
});

/** Data export and recovery (T-868, F-135, D-264 to D-266). Owner only, read and write, every action audited. */
@Controller('data-recovery')
@Roles(...DATA_RECOVERY_ROLES)
@ApiForbiddenResponse({
  description: 'Only the Owner uses data export and recovery.',
})
export class DataRecoveryController {
  constructor(
    private readonly exports: DataExportsService,
    private readonly backups: DataBackupsService,
  ) {}

  @Get('exports/:dataset')
  @ApiParam({ name: 'dataset', enum: BUILDER_DATASETS })
  @ApiProduces('text/csv')
  @ApiOkResponse({
    description:
      'Every row of the dataset in the window as a CSV attachment. An export is recorded.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiBadRequestResponse({
    description: 'The dates are not valid, or the export has too many rows.',
  })
  @ApiNotFoundResponse({ description: 'There is no such dataset.' })
  async exportCsv(
    @CurrentUser() user: SessionUser,
    @Param('dataset', datasetPipe) dataset: BuilderDataset,
    @Query() query: ExportQuery,
  ): Promise<StreamableFile> {
    const file = await this.exports.export(user, dataset, query);
    const bytes = Buffer.from(file.csv, 'utf8');
    return new StreamableFile(bytes, {
      type: 'text/csv; charset=utf-8',
      length: bytes.length,
      disposition: attachmentDisposition(file.fileName),
    });
  }

  @Get('exports')
  @ApiOkResponse({ type: DataExportPage })
  exportHistory(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<DataExportPage> {
    return this.exports.history(user, query);
  }

  @Get('backups')
  @ApiOkResponse({ type: DataBackupPage })
  backupList(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<DataBackupPage> {
    return this.backups.list(user, query);
  }

  /** Takes a backup now; the answer is the finished (or FAILED) backup. */
  @Post('backups')
  @ApiCreatedResponse({ type: DataBackupResponse })
  @ApiConflictResponse({ description: 'A backup is already running.' })
  runBackup(@CurrentUser() user: SessionUser): Promise<DataBackupResponse> {
    return this.backups.run(user);
  }

  @Get('restore-tests')
  @ApiOkResponse({ type: RestoreTestPage })
  testList(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<RestoreTestPage> {
    return this.backups.tests(user, query);
  }

  /** Restores a backup into scratch tables that are rolled back and compares it with the backup's manifest. */
  @Post('backups/:id/restore-tests')
  @ApiCreatedResponse({ type: RestoreTestResponse })
  @ApiNotFoundResponse({ description: 'There is no such backup.' })
  @ApiConflictResponse({ description: 'The backup is not finished.' })
  runTest(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RestoreTestResponse> {
    return this.backups.test(user, id);
  }

  /** Agency-scoped backups (T-1621, D-821): the Owner's own agency only, never another's rows. */
  @Get('agency-backups')
  @ApiOkResponse({ type: DataBackupPage })
  agencyBackupList(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<DataBackupPage> {
    return this.backups.list(user, query, 'AGENCY');
  }

  @Post('agency-backups')
  @ApiCreatedResponse({ type: DataBackupResponse })
  @ApiConflictResponse({
    description: 'A backup of this agency is already running.',
  })
  runAgencyBackup(
    @CurrentUser() user: SessionUser,
  ): Promise<DataBackupResponse> {
    return this.backups.run(user, 'AGENCY');
  }

  @Get('agency-restore-tests')
  @ApiOkResponse({ type: RestoreTestPage })
  agencyTestList(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<RestoreTestPage> {
    return this.backups.tests(user, query, 'AGENCY');
  }

  @Post('agency-backups/:id/restore-tests')
  @ApiCreatedResponse({ type: RestoreTestResponse })
  @ApiNotFoundResponse({ description: 'There is no such backup.' })
  @ApiConflictResponse({ description: 'The backup is not finished.' })
  runAgencyTest(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RestoreTestResponse> {
    return this.backups.test(user, id, 'AGENCY');
  }
}
