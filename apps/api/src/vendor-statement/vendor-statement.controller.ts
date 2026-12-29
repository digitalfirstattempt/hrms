import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import { VendorStatementQuery } from './dto/vendor-statement.query.js';
import { VendorStatementPage } from './dto/vendor-statement.response.js';
import { VendorStatementService } from './vendor-statement.service.js';

/**
 * Vendor statement (T-853, F-120, D-237). Owner, Manager (their own vendors) and Accounts read; a
 * TL and a Recruiter get 403. Read-only. Out of scope = 404.
 */
@Controller('vendors/:id/statement')
export class VendorStatementController {
  constructor(private readonly statements: VendorStatementService) {}

  @Get()
  @RequirePermission('vendor_statement', 'view')
  @ApiOkResponse({ type: VendorStatementPage })
  @ApiBadRequestResponse({
    description: 'A date is not valid, or to is before from.',
  })
  @ApiNotFoundResponse({ description: 'This vendor was not found.' })
  statement(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: VendorStatementQuery,
  ): Promise<VendorStatementPage> {
    return this.statements.statement(user, id, query);
  }

  /** The whole range as a CSV attachment (D-239). Declared after the page route; the path is distinct. */
  @Get('export')
  @RequirePermission('vendor_statement', 'export', {
    module: 'vendor_statement',
    action: 'view',
  })
  @ApiProduces('text/csv')
  @ApiOkResponse({
    description: 'The statement lines of the date range as a CSV attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiBadRequestResponse({
    description:
      'A date is not valid, or the range has too many lines to export.',
  })
  @ApiNotFoundResponse({ description: 'This vendor was not found.' })
  async export(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: VendorStatementQuery,
  ): Promise<StreamableFile> {
    const file = await this.statements.exportCsv(user, id, query);
    const bytes = Buffer.from(file.csv, 'utf8');
    return new StreamableFile(bytes, {
      type: 'text/csv; charset=utf-8',
      length: bytes.length,
      disposition: attachmentDisposition(file.fileName),
    });
  }
}
