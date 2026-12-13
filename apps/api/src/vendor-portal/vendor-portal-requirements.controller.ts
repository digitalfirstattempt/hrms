import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { VendorPortal, VendorSeatAllowed } from '../auth/audience.decorator.js';
import { CurrentVendor } from '../auth/current-vendor.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { RESUME_MIME_TYPES } from '../candidates/resume-file.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import { storedFileDownload } from '../common/stored-file-download.js';
import { RespondToRequirementDto } from './dto/respond-to-requirement.dto.js';
import {
  ListPortalRequirementsQuery,
  PortalJobResponse,
  PortalJobPayoutTermResponse,
  PortalRequirementPage,
  PortalRequirementResponse,
} from './dto/portal-requirement.response.js';
import { VendorPortalRequirementsService } from './vendor-portal-requirements.service.js';

/**
 * The requirements shared with the signed-in vendor (T-705, D-051): a list, one requirement and its
 * JD as a text file. `@VendorPortal()` as for the submissions (a staff session is 401 here, a vendor
 * session 401 on every staff route); no roles. A vendor sees the title, location and job text only,
 * never the client; a requirement not shared with it is 404.
 */
@Controller('vendor-portal/requirements')
@VendorPortal()
export class VendorPortalRequirementsController {
  constructor(private readonly requirements: VendorPortalRequirementsService) {}

  @VendorSeatAllowed()
  @Get()
  @ApiOkResponse({ type: PortalRequirementPage })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  list(
    @CurrentVendor() vendor: VendorSession,
    @Query() query: ListPortalRequirementsQuery,
  ): Promise<PortalRequirementPage> {
    return this.requirements.list(vendor, query);
  }

  /** Every open assigned requirement's JD, one text file each, in one zip. Declared before `:id`. */
  @VendorSeatAllowed()
  @Get('jds.zip')
  @ApiProduces('application/zip')
  @ApiOkResponse({
    description:
      'A zip with one UTF-8 text file per open assigned requirement.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  @ApiNotFoundResponse({ description: 'No requirement is shared with you.' })
  @ApiBadRequestResponse({
    description: 'More requirements than one zip holds.',
  })
  async jdZip(@CurrentVendor() vendor: VendorSession): Promise<StreamableFile> {
    const file = await this.requirements.jdZip(vendor);
    return new StreamableFile(file.content, {
      type: 'application/zip',
      length: file.content.length,
      disposition: attachmentDisposition(file.fileName),
    });
  }

  @VendorSeatAllowed()
  @Get(':id')
  @ApiOkResponse({ type: PortalRequirementResponse })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  @ApiNotFoundResponse({ description: 'Not found or not shared with you.' })
  findOne(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PortalRequirementResponse> {
    return this.requirements.findOne(vendor, id);
  }

  /** What this vendor is paid per joining on this job (T-1791). Main login only: a seat is 403. */
  @Get(':id/payout-term')
  @ApiOkResponse({
    type: PortalJobPayoutTermResponse,
    description: '`term` is null when no term is set for you on this job.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  @ApiNotFoundResponse({
    description: 'Not shared with you.',
  })
  payoutTerm(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PortalJobPayoutTermResponse> {
    return this.requirements.payoutTerm(vendor, id);
  }

  /** Accept, show interest in or decline a job, or change that answer (T-879, D-258). */
  @Put(':id/response')
  @ApiOkResponse({ type: PortalJobResponse })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  @ApiNotFoundResponse({ description: 'Not found or not shared with you.' })
  respond(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RespondToRequirementDto,
  ): Promise<PortalJobResponse> {
    return this.requirements.respond(vendor, id, body);
  }

  /** The JD file staff attached to the job (T-2151b, D-22151b), as an attachment. */
  @VendorSeatAllowed()
  @Get(':id/jd-file')
  @ApiProduces(...RESUME_MIME_TYPES)
  @ApiOkResponse({
    description: 'The JD file, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  @ApiNotFoundResponse({
    description: 'Not found, not shared with you, or no JD file.',
  })
  async jdFile(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    return storedFileDownload(await this.requirements.jdFile(vendor, id));
  }

  /** The job description as a plain-text attachment. */
  @VendorSeatAllowed()
  @Get(':id/jd')
  @ApiProduces('text/plain')
  @ApiOkResponse({
    description: 'The job description, as a UTF-8 text attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  @ApiNotFoundResponse({ description: 'Not found or not shared with you.' })
  async jd(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    const file = await this.requirements.jd(vendor, id);
    return new StreamableFile(file.content, {
      type: 'text/plain; charset=utf-8',
      length: file.content.length,
      disposition: attachmentDisposition(file.fileName),
    });
  }
}
