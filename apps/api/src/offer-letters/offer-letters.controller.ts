import { AgencyBrandingService } from '../agency-branding/agency-branding.service.js';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { OFFER_LETTER_ROLES, offerLetterFileName } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import { CreateOfferLetterDto } from './dto/create-offer-letter.dto.js';
import { ListOfferLettersQuery } from './dto/list-offer-letters.query.js';
import {
  OfferLetterPage,
  OfferLetterResponse,
} from './dto/offer-letter.response.js';
import { offerLetterPdf } from './offer-letter-pdf.js';
import { OfferLettersService } from './offer-letters.service.js';

/**
 * Offer letters (T-785, D-120): prepare a version, list a candidate's versions, read one and download
 * it as a PDF. Owner, Manager, TL and Recruiter, each through `offerLetterScope` (out of scope = 404).
 * Mailing a version is `OfferLetterEmailsController` (T-790, D-123).
 */
@Controller('offer-letters')
@Roles(...OFFER_LETTER_ROLES)
export class OfferLettersController {
  constructor(
    private readonly letters: OfferLettersService,
    private readonly branding: AgencyBrandingService,
  ) {}

  @Get()
  @ApiOkResponse({ type: OfferLetterPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListOfferLettersQuery,
  ): Promise<OfferLetterPage> {
    return this.letters.list(user, query);
  }

  @Get(':id')
  @ApiOkResponse({ type: OfferLetterResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<OfferLetterResponse> {
    return this.letters.findOne(user, id);
  }

  @Get(':id/pdf')
  @ApiProduces('application/pdf')
  @ApiOkResponse({
    description: 'The offer letter as a PDF, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  async pdf(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    const letter = await this.letters.forPdf(user, id);
    const bytes = offerLetterPdf(
      letter,
      await this.branding.agencyName(user),
      await this.branding.invoiceBranding(user),
    );
    return new StreamableFile(bytes, {
      type: 'application/pdf',
      length: bytes.length,
      disposition: attachmentDisposition(offerLetterFileName(letter)),
    });
  }

  @Post()
  @ApiCreatedResponse({ type: OfferLetterResponse })
  @ApiBadRequestResponse({
    description:
      'Invalid input, a candidate who is not selected, a past joining date, or nothing changed since the last version.',
  })
  @ApiNotFoundResponse({
    description: 'The candidate is not found or outside your scope.',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateOfferLetterDto,
  ): Promise<OfferLetterResponse> {
    return this.letters.create(user, body);
  }
}
