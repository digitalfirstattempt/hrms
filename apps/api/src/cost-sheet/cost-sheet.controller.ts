import { Controller, Get, Query, StreamableFile } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import { CostSheetService } from './cost-sheet.service.js';
import { CostSheetPage } from './dto/cost-sheet.response.js';
import { ExportCostSheetQuery } from './dto/export-cost-sheet.query.js';
import { ListCostSheetQuery } from './dto/list-cost-sheet.query.js';

/**
 * Monthly payroll cost sheet (T-899, F-166, D-315 to D-317). Owner, Manager (the clients they run) and
 * Accounts read; TL and Recruiter get 403. Totals per client and site, never one person's pay. `export` downloads the same sheet (T-983).
 */
@Controller('payroll-cost-sheet')
@Roles('BOSS', 'MANAGER', 'ACCOUNTS')
export class CostSheetController {
  constructor(private readonly sheet: CostSheetService) {}

  @Get()
  @ApiOkResponse({ type: CostSheetPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListCostSheetQuery,
  ): Promise<CostSheetPage> {
    return this.sheet.list(user, query);
  }

  /** Next to the screen's read and built from it: the same rows and totals, as CSV or Excel (T-983, D-450). */
  @Get('export')
  @ApiProduces(
    'text/csv',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  )
  @ApiOkResponse({
    description:
      "The month's cost sheet (a row per client and site, then the totals) as a CSV or Excel attachment, the same rows and totals as the screen.",
    schema: { type: 'string', format: 'binary' },
  })
  @ApiBadRequestResponse({
    description: 'A bad month, client or format, or too many client sites.',
  })
  async export(
    @CurrentUser() user: SessionUser,
    @Query() query: ExportCostSheetQuery,
  ): Promise<StreamableFile> {
    const file = await this.sheet.export(user, query);
    return new StreamableFile(file.bytes, {
      type: file.type,
      length: file.bytes.length,
      disposition: attachmentDisposition(file.fileName),
    });
  }
}
