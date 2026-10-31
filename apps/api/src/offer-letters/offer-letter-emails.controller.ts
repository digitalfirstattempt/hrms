import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { OFFER_LETTER_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { ListOfferLetterEmailsQuery } from './dto/list-offer-letter-emails.query.js';
import {
  OfferLetterEmailPage,
  OfferLetterEmailResponse,
} from './dto/offer-letter-email.response.js';
import { OfferLetterEmailsService } from './offer-letter-emails.service.js';

/**
 * Mailing an offer letter version to its candidate (T-790, D-122) and the history of those mails.
 * Owner, Manager, TL and Recruiter (`OFFER_LETTER_ROLES`), each through `offerLetterScope`; a letter
 * out of scope is a 404 and Accounts is 403.
 */
@Controller('offer-letters/:id')
@Roles(...OFFER_LETTER_ROLES)
export class OfferLetterEmailsController {
  constructor(private readonly emails: OfferLetterEmailsService) {}

  @Get('emails')
  @ApiOkResponse({ type: OfferLetterEmailPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListOfferLetterEmailsQuery,
  ): Promise<OfferLetterEmailPage> {
    return this.emails.list(user, id, query);
  }

  @Post('email')
  @HttpCode(200)
  @ApiOkResponse({
    type: OfferLetterEmailResponse,
    description: 'The mail was accepted by the mail server.',
  })
  @ApiBadRequestResponse({ description: 'The candidate has no email address.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'Email is not set up.' })
  @ApiBadGatewayResponse({
    description: 'The mail server did not accept the mail.',
  })
  send(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<OfferLetterEmailResponse> {
    return this.emails.send(user, id);
  }
}
