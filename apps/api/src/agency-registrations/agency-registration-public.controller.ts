import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Public } from '../auth/public.decorator.js';
import { IntakeThrottleGuard } from '../client-onboarding/intake-throttle.guard.js';
import { AgencyRegistrationPublicService } from './agency-registration-public.service.js';
import {
  RegisterAgencyDto,
  ResendVerificationDto,
  VerifyAgencyEmailDto,
} from './dto/agency-registration.dto.js';
import {
  PublicRegistrationReceiptResponse,
  PublicVerifiedResponse,
} from './dto/agency-registration.response.js';

const TOO_MANY =
  'Too many requests from this address. `Retry-After` gives the wait in seconds.';

/**
 * The public signup of an agency (T-821, F-088, D-670): no session. `IntakeThrottleGuard` counts
 * every request per IP first (429 with `Retry-After`; every POST counts as a submission, 5 an
 * hour). Register and resend answer the same receipt for any address. Declared before the staff
 * controller so `public` is never read as an id.
 */
@Public()
@UseGuards(IntakeThrottleGuard)
@Controller('agency-registrations/public')
export class AgencyRegistrationPublicController {
  constructor(private readonly registration: AgencyRegistrationPublicService) {}

  @Post()
  @HttpCode(202)
  @ApiAcceptedResponse({ type: PublicRegistrationReceiptResponse })
  @ApiBadRequestResponse({ description: 'Invalid details.' })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  register(
    @Body() body: RegisterAgencyDto,
  ): Promise<PublicRegistrationReceiptResponse> {
    return this.registration.register(body);
  }

  @Post('resend')
  @HttpCode(202)
  @ApiAcceptedResponse({ type: PublicRegistrationReceiptResponse })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  resend(
    @Body() body: ResendVerificationDto,
  ): Promise<PublicRegistrationReceiptResponse> {
    return this.registration.resend(body);
  }

  @Post('verify')
  @HttpCode(200)
  @ApiOkResponse({ type: PublicVerifiedResponse })
  @ApiNotFoundResponse({ description: 'The link is not valid or has expired.' })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  verify(@Body() body: VerifyAgencyEmailDto): Promise<PublicVerifiedResponse> {
    return this.registration.verify(body);
  }
}
