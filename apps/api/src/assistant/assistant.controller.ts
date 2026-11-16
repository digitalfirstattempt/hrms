import { Body, Controller, Get, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  ApiBadGatewayResponse,
  ApiGatewayTimeoutResponse,
  ApiTooManyRequestsResponse,
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';
import { ASSISTANT_ROLES, JOB_DESCRIPTION_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { AssistantService } from './assistant.service.js';
import { JobDescriptionService } from './job-description.service.js';
import { SuggestionsService } from './suggestions.service.js';
import { TeamReportService } from './team-report.service.js';
import { TooManyQuestionsException } from './assistant-throttle.js';
import { AskAssistantDto } from './dto/ask-assistant.dto.js';
import { DraftJobDescriptionDto } from './dto/draft-job-description.dto.js';
import { TeamReportDto } from './dto/team-report.dto.js';
import {
  AssistantReplyResponse,
  AssistantStatusResponse,
  JobDescriptionStatusResponse,
  JobDescriptionDraftResponse,
  SuggestionsResponse,
  TeamReportResponse,
} from './dto/assistant.response.js';

/** The AI assistant (T-603, D-094). Roles are the `ai` NavItem's; what it can read is the caller's data scope. */
@Controller('assistant')
@Roles(...ASSISTANT_ROLES)
export class AssistantController {
  constructor(
    private readonly assistant: AssistantService,
    private readonly jobDescriptions: JobDescriptionService,
    private readonly suggestions: SuggestionsService,
    private readonly teamReports: TeamReportService,
  ) {}

  @Get('status')
  @ApiOkResponse({ type: AssistantStatusResponse })
  status(@CurrentUser() user: SessionUser): Promise<AssistantStatusResponse> {
    return this.assistant.status(user.agencyId);
  }

  @Post('ask')
  @ApiOkResponse({ type: AssistantReplyResponse })
  @ApiBadRequestResponse({ description: 'The conversation is not valid.' })
  @ApiServiceUnavailableResponse({
    description: 'No ANTHROPIC_API_KEY is set on the server.',
  })
  @ApiBadGatewayResponse({ description: 'The AI service did not answer.' })
  @ApiGatewayTimeoutResponse({
    description: 'The question took longer than its deadline.',
  })
  @ApiTooManyRequestsResponse({
    description:
      'Too many questions, or the last one is still running. `Retry-After` gives the wait in seconds.',
  })
  async ask(
    @CurrentUser() user: SessionUser,
    @Body() body: AskAssistantDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AssistantReplyResponse> {
    const gone = goneSignal(res);
    try {
      return await this.assistant.ask(user, body, new Date(), gone);
    } catch (err) {
      setRetryAfter(err, res);
      throw err;
    }
  }

  /** Whether "Write with AI" is available (a key is set). Open to every role that may ask for a draft. */
  @Get('job-description/status')
  @Roles(...JOB_DESCRIPTION_ROLES)
  @ApiOkResponse({ type: JobDescriptionStatusResponse })
  jobDescriptionStatus(
    @CurrentUser() user: SessionUser,
  ): Promise<JobDescriptionStatusResponse> {
    return this.jobDescriptions.status(user);
  }

  /** A draft for the requirement form (T-801). Nothing is saved: the person edits the text and saves the requirement. */
  @Post('job-description')
  @Roles(...JOB_DESCRIPTION_ROLES)
  @ApiOkResponse({ type: JobDescriptionDraftResponse })
  @ApiBadRequestResponse({ description: 'The details are not valid.' })
  @ApiServiceUnavailableResponse({
    description: 'No ANTHROPIC_API_KEY is set on the server.',
  })
  @ApiBadGatewayResponse({ description: 'The AI service did not answer.' })
  @ApiGatewayTimeoutResponse({
    description: 'The draft took longer than its deadline.',
  })
  @ApiTooManyRequestsResponse({
    description:
      'Too many questions and drafts, or the last one is still running. `Retry-After` gives the wait in seconds.',
  })
  async draftJobDescription(
    @CurrentUser() user: SessionUser,
    @Body() body: DraftJobDescriptionDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<JobDescriptionDraftResponse> {
    try {
      return await this.jobDescriptions.draft(user, body, goneSignal(res));
    } catch (err) {
      setRetryAfter(err, res);
      throw err;
    }
  }

  /** Today's "what to focus on" items (T-810). Written once per person per day, then kept: a repeat is free. */
  @Get('suggestions')
  @ApiOkResponse({ type: SuggestionsResponse })
  @ApiServiceUnavailableResponse({
    description: 'No ANTHROPIC_API_KEY is set on the server.',
  })
  @ApiBadGatewayResponse({ description: 'The AI service did not answer.' })
  @ApiGatewayTimeoutResponse({
    description: 'The suggestions took longer than their deadline.',
  })
  @ApiTooManyRequestsResponse({
    description:
      'Too many questions, or the last one is still running. `Retry-After` gives the wait in seconds.',
  })
  async todaysSuggestions(
    @CurrentUser() user: SessionUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SuggestionsResponse> {
    try {
      return await this.suggestions.get(user, new Date(), goneSignal(res));
    } catch (err) {
      setRetryAfter(err, res);
      throw err;
    }
  }

  /** A short summary of the caller's scope for this week or month (T-810). Nothing is saved. */
  @Post('team-report')
  @ApiOkResponse({ type: TeamReportResponse })
  @ApiBadRequestResponse({ description: 'The period is not valid.' })
  @ApiServiceUnavailableResponse({
    description: 'No ANTHROPIC_API_KEY is set on the server.',
  })
  @ApiBadGatewayResponse({ description: 'The AI service did not answer.' })
  @ApiGatewayTimeoutResponse({
    description: 'The report took longer than its deadline.',
  })
  @ApiTooManyRequestsResponse({
    description:
      'Too many questions, or the last one is still running. `Retry-After` gives the wait in seconds.',
  })
  async teamReport(
    @CurrentUser() user: SessionUser,
    @Body() body: TeamReportDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<TeamReportResponse> {
    try {
      return await this.teamReports.write(
        user,
        body,
        new Date(),
        goneSignal(res),
      );
    } catch (err) {
      setRetryAfter(err, res);
      throw err;
    }
  }
}

/** A browser that goes away before the answer was sent stops the request and its spending. */
function goneSignal(res: Response): AbortSignal {
  const gone = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) gone.abort();
  });
  return gone.signal;
}

/** Sets `Retry-After` when the error is a 429 from the throttle. */
function setRetryAfter(err: unknown, res: Response): void {
  if (err instanceof TooManyQuestionsException) {
    res.setHeader('Retry-After', String(err.retryAfterSeconds));
  }
}
