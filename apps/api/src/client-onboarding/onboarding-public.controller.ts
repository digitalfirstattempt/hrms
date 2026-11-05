import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Public } from '../auth/public.decorator.js';
import type { UploadedDocument } from '../employees/document-file.js';
import { DocumentUploadInterceptor } from '../employees/document-upload.interceptor.js';
import {
  PublicOnboardingDocumentResponse,
  PublicOnboardingLinkResponse,
  PublicOnboardingReceiptResponse,
} from './dto/onboarding.response.js';
import { OnboardingDocumentQuery } from './dto/staff.dto.js';
import { SubmitOnboardingDto } from './dto/submit-onboarding.dto.js';
import { IntakeThrottleGuard } from './intake-throttle.guard.js';
import { OnboardingPublicService } from './onboarding-public.service.js';
import { ParseOnboardingTokenPipe } from './onboarding-token.js';

const TOO_MANY =
  'Too many requests from this address. `Retry-After` gives the wait in seconds.';

/**
 * The public side of client self-onboarding (T-830, F-097, D-324): no session, the secret token in
 * the path is the credential. `IntakeThrottleGuard` counts every request per IP first (429 with
 * `Retry-After`), then the service opens the link. Writes need `X-Requested-With` like every other
 * write. Nothing here returns a client, candidate or staff record.
 */
@Public()
@UseGuards(IntakeThrottleGuard)
@Controller('client-onboarding/public/:token')
export class OnboardingPublicController {
  constructor(private readonly intake: OnboardingPublicService) {}

  @Get()
  @ApiOkResponse({ type: PublicOnboardingLinkResponse })
  @ApiNotFoundResponse({ description: 'The link is not valid.' })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  link(
    @Param('token', ParseOnboardingTokenPipe) token: string,
  ): Promise<PublicOnboardingLinkResponse> {
    return this.intake.link(token);
  }

  @Post()
  @ApiCreatedResponse({ type: PublicOnboardingReceiptResponse })
  @ApiBadRequestResponse({
    description: 'Invalid company details or contacts.',
  })
  @ApiConflictResponse({ description: 'The details were already sent.' })
  @ApiNotFoundResponse({ description: 'The link is not valid.' })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  submit(
    @Param('token', ParseOnboardingTokenPipe) token: string,
    @Body() body: SubmitOnboardingDto,
  ): Promise<PublicOnboardingReceiptResponse> {
    return this.intake.submit(token, body);
  }

  @Post('documents')
  @HttpCode(201)
  @UseInterceptors(DocumentUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'PDF, JPG or PNG, at most 2 MB. The kind goes in the query.',
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiCreatedResponse({ type: PublicOnboardingDocumentResponse })
  @ApiBadRequestResponse({
    description:
      'No file, not a PDF/JPG/PNG, larger than 2 MB, or too many documents.',
  })
  @ApiConflictResponse({
    description: 'The company details were not sent yet.',
  })
  @ApiNotFoundResponse({ description: 'The link is not valid.' })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  upload(
    @Param('token', ParseOnboardingTokenPipe) token: string,
    @Query() query: OnboardingDocumentQuery,
    @UploadedFile() file: UploadedDocument | undefined,
  ): Promise<PublicOnboardingDocumentResponse> {
    return this.intake.upload(token, query.kind, file);
  }
}
