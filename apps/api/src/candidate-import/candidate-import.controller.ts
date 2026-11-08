import { CANDIDATE_IMPORT_MAX_MB, CANDIDATE_IMPORT_MAX_ROWS } from '@fa/shared';
import {
  Body,
  Controller,
  HttpCode,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
} from '@nestjs/swagger';
import { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import {
  CandidateImportService,
  type UploadedImport,
} from './candidate-import.service.js';
import {
  CandidateImportPreviewResponse,
  CandidateImportResponse,
} from './dto/candidate-import.response.js';
import { ImportCandidatesDto } from './dto/import-candidates.dto.js';
import { CandidateImportInterceptor } from './import-upload.interceptor.js';

const FILE_NOTE = `A UTF-8 CSV or .xlsx file, at most ${CANDIDATE_IMPORT_MAX_MB} MB and ${CANDIDATE_IMPORT_MAX_ROWS} rows, with a header row.`;

/**
 * Bulk candidate import (T-840, F-107). Open to the `candidates` roles (Owner, Manager, TL, Recruiter): whoever may
 * add one candidate may add many, each owned by the caller. The module is registered before
 * `CandidatesModule`, so `import` is never read as a candidate id.
 */
@Controller('candidates/import')
@Roles('BOSS', 'MANAGER', 'TL', 'RECRUITER')
export class CandidateImportController {
  constructor(
    private readonly imports: CandidateImportService,
    private readonly webhooks: WebhookDeliveryService,
  ) {}

  @Post('preview')
  @HttpCode(200)
  @UseInterceptors(CandidateImportInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: FILE_NOTE,
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOkResponse({ type: CandidateImportPreviewResponse })
  @ApiBadRequestResponse({
    description: 'No file, an unreadable file, too large or too many rows.',
  })
  preview(
    @UploadedFile() file: UploadedImport | undefined,
  ): CandidateImportPreviewResponse {
    return this.imports.preview(file);
  }

  @Post()
  @HttpCode(200)
  @UseInterceptors(CandidateImportInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: `${FILE_NOTE} \`mapping\` names the file column for each candidate field; \`validateOnly=true\` checks the rows without adding any.`,
    schema: {
      type: 'object',
      required: ['file', 'mapping'],
      properties: {
        file: { type: 'string', format: 'binary' },
        mapping: { type: 'string' },
        customMapping: { type: 'string' },
        consentSource: { type: 'string' },
        validateOnly: { type: 'string', enum: ['true', 'false'] },
        vendorId: { type: 'string', format: 'uuid' },
        vendorConsent: { type: 'string', enum: ['true', 'false'] },
        requirementId: { type: 'string', format: 'uuid' },
      },
    },
  })
  @ApiOkResponse({
    type: CandidateImportResponse,
    description:
      'Good rows are added as candidates you own; the rest are listed.',
  })
  @ApiBadRequestResponse({
    description:
      'No file, an unreadable file, a bad mapping, or a missing consent source.',
  })
  async run(
    @CurrentUser() user: SessionUser,
    @UploadedFile() file: UploadedImport | undefined,
    @Body() body: ImportCandidatesDto,
  ): Promise<CandidateImportResponse> {
    const result = await this.imports.run(user, file, body);
    // One summary for the whole run, never one per row (T-1300, D-905). A dry run or a run that added nothing announces nothing.
    if (!result.validateOnly && result.imported > 0) {
      await this.webhooks.emit(
        'import.completed',
        {
          runId: result.runId,
          source: 'candidate_import',
          entity: 'CANDIDATE',
          created: result.imported,
          skipped: 0,
          failed: result.rejected.length,
        },
        user.agencyId,
      );
    }
    return result;
  }
}
