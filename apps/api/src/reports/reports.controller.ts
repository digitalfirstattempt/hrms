import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Put,
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiProduces,
} from '@nestjs/swagger';
import { REPORT_KINDS, type ReportKind } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { CompareRecruitersQuery } from './dto/compare.query.js';
import {
  CompareRecruiterPage,
  RecruiterComparisonResponse,
} from './dto/compare.response.js';
import { DropoutsQuery } from './dto/dropouts.query.js';
import { DropoutsResponse } from './dto/dropouts.response.js';
import { WorkloadQuery } from './dto/workload.query.js';
import { RecruiterWorkloadResponse } from './dto/workload.response.js';
import { ExportReportQuery, ReportQuery } from './dto/report.query.js';
import { ReportResponse } from './dto/report.response.js';
import {
  AssignablePeopleQuery,
  AssignablePeoplePage,
  AssigneeLoadQuery,
  AssigneeLoadResponse,
  JobCapacityResponse,
  SetJobCapacityDto,
} from './dto/job-capacity.dto.js';
import { JobCapacityService } from './job-capacity.service.js';
import { ReportsService } from './reports.service.js';

const kindPipe = new ParseEnumPipe(REPORT_KINDS, {
  exceptionFactory: () => new NotFoundException('There is no such report.'),
});
const KIND = {
  name: 'kind',
  enum: REPORT_KINDS,
  description: 'Which report.',
} as const;

/**
 * Standard reports (T-602, T-604, D-046, D-063). Roles are the Reports `NavItem`: Owner, Manager,
 * TL and Accounts; which of them opens which report is `REPORT_ROLES` in `@fa/shared`, checked in
 * the service. Rows and counts follow the caller's data scope.
 */
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly capacity: JobCapacityService,
  ) {}

  // `compare`, `workload` and `dropouts` routes come before `:kind`, which would otherwise answer 404 "no such report".
  @Get('compare/people')
  @RequirePermission('reports', 'view')
  @ApiOkResponse({ type: CompareRecruiterPage })
  @ApiForbiddenResponse({ description: 'Your role cannot open this report.' })
  comparable(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<CompareRecruiterPage> {
    return this.reports.comparable(user, query);
  }

  @Get('workload')
  @RequirePermission('reports', 'view')
  @ApiOkResponse({ type: RecruiterWorkloadResponse })
  @ApiForbiddenResponse({ description: 'Your role cannot open this report.' })
  workload(
    @CurrentUser() user: SessionUser,
    @Query() query: WorkloadQuery,
  ): Promise<RecruiterWorkloadResponse> {
    return this.reports.workload(user, query);
  }

  /** The assign picker's load lookup (T-2070): gated like assigning, people outside the caller's reach are left out. */
  @Get('workload/assignees')
  @RequirePermission('requirements', 'assign')
  @ApiOkResponse({ type: AssigneeLoadResponse })
  @ApiBadRequestResponse({ description: 'The people are not valid.' })
  assigneeLoad(
    @CurrentUser() user: SessionUser,
    @Query() query: AssigneeLoadQuery,
  ): Promise<AssigneeLoadResponse> {
    return this.capacity.assigneeLoad(user, query.userIds);
  }

  /** One page of the people the caller may assign, with their load (T-2454): the assign pickers read it a page at a time. */
  @Get('workload/assignable-people')
  @RequirePermission('requirements', 'assign')
  @ApiOkResponse({ type: AssignablePeoplePage })
  assignablePeople(
    @CurrentUser() user: SessionUser,
    @Query() query: AssignablePeopleQuery,
  ): Promise<AssignablePeoplePage> {
    return this.capacity.assignablePeople(user, query);
  }

  @Put('workload/:userId/capacity')
  @RequirePermission('reports', 'view')
  @ApiOkResponse({ type: JobCapacityResponse })
  @ApiBadRequestResponse({ description: 'Not a valid capacity.' })
  @ApiForbiddenResponse({ description: 'Only the Owner or a Manager.' })
  @ApiNotFoundResponse({ description: 'Not someone you can assign.' })
  setCapacity(
    @CurrentUser() user: SessionUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: SetJobCapacityDto,
  ): Promise<JobCapacityResponse> {
    return this.capacity.set(user, userId, body.capacity);
  }

  @Get('dropouts')
  @RequirePermission('reports', 'view')
  @ApiOkResponse({ type: DropoutsResponse })
  @ApiBadRequestResponse({ description: 'The window is not a valid range.' })
  @ApiForbiddenResponse({ description: 'Your role cannot open this report.' })
  dropouts(
    @CurrentUser() user: SessionUser,
    @Query() query: DropoutsQuery,
  ): Promise<DropoutsResponse> {
    return this.reports.dropouts(user, query);
  }

  @Get('compare')
  @RequirePermission('reports', 'view')
  @ApiOkResponse({ type: RecruiterComparisonResponse })
  @ApiBadRequestResponse({
    description: 'The recruiters or month are not valid.',
  })
  @ApiForbiddenResponse({ description: 'Your role cannot open this report.' })
  @ApiNotFoundResponse({
    description: 'A chosen recruiter is outside your data scope.',
  })
  compare(
    @CurrentUser() user: SessionUser,
    @Query() query: CompareRecruitersQuery,
  ): Promise<RecruiterComparisonResponse> {
    return this.reports.compare(user, query);
  }

  @Get(':kind')
  @RequirePermission('reports', 'view')
  @ApiParam(KIND)
  @ApiOkResponse({ type: ReportResponse })
  @ApiBadRequestResponse({ description: 'A date or status is not valid.' })
  @ApiForbiddenResponse({ description: 'Your role cannot open this report.' })
  @ApiNotFoundResponse({ description: 'There is no such report.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('kind', kindPipe) kind: ReportKind,
    @Query() query: ReportQuery,
  ): Promise<ReportResponse> {
    return this.reports.list(user, kind, query);
  }

  @Get(':kind/export')
  @RequirePermission('reports', 'export', { module: 'reports', action: 'view' })
  @ApiParam(KIND)
  @ApiProduces('text/csv')
  @ApiOkResponse({
    description:
      'The report as a CSV attachment: every matching row, then the totals row.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiBadRequestResponse({
    description:
      'A date or status is not valid, or the report has too many rows to export.',
  })
  @ApiForbiddenResponse({ description: 'Your role cannot open this report.' })
  @ApiNotFoundResponse({ description: 'There is no such report.' })
  async export(
    @CurrentUser() user: SessionUser,
    @Param('kind', kindPipe) kind: ReportKind,
    @Query() query: ExportReportQuery,
  ): Promise<StreamableFile> {
    const file = await this.reports.export(user, kind, query);
    const bytes = Buffer.from(file.csv, 'utf8');
    return new StreamableFile(bytes, {
      type: 'text/csv; charset=utf-8',
      length: bytes.length,
      disposition: attachmentDisposition(file.fileName),
    });
  }
}
