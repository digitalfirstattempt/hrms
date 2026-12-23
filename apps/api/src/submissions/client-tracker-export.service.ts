import { BadRequestException, Injectable } from '@nestjs/common';
import {
  CLIENT_FORM_TIME_UNKNOWN,
  CLIENT_TRACKER_COLUMN_LABEL,
  CLIENT_TRACKER_EXPORT_MAX_ROWS,
  CLIENT_TRACKER_FORM_LABEL,
  POST_INTERVIEW_STATUS_LABEL,
  clientTrackerAnswerColumns,
  clientTrackerColumns,
  clientTrackerExportFileName,
  formatExperience,
  interviewTenseLabel,
  isRejectionOvertaken,
  lineupStageText,
  type ClientTrackerColumn,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { indiaDay, indiaDayTime } from '../common/date-only.js';
import { recordSensitiveListRead } from '../common/sensitive-read.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import {
  loadStageNames,
  type StageNamer,
} from '../pipeline-config/pipeline-rules.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { csvLines } from '../reports/report-csv.js';
import {
  clientTrackerOrderBy,
  clientTrackerWhere,
  trackerFields,
} from './client-tracker.js';
import type { ExportClientTrackerQuery } from './dto/client-tracker.query.js';
import type { ClientTrackerRow } from './dto/client-tracker.response.js';
import { reqCode } from './reuse-notice.js';
import { TRACKER_SELECT, toTrackerRow } from './submissions.service.js';

const dayTime = (iso: string) => indiaDayTime(new Date(iso));

/** Each fixed column's text in the file: the page's words, with days as `YYYY-MM-DD` and times as India `YYYY-MM-DD HH:mm`. */
const CELL: Record<
  ClientTrackerColumn,
  (row: ClientTrackerRow, stageName: StageNamer) => string | null
> = {
  clientFormFilledAt: (r) => {
    if (!r.clientFormFilled) return null;
    return r.clientFormFilledAt
      ? dayTime(r.clientFormFilledAt)
      : CLIENT_FORM_TIME_UNKNOWN;
  },
  clientForm: (r) =>
    CLIENT_TRACKER_FORM_LABEL[r.clientFormFilled ? 'FILLED' : 'NOT_FILLED'],
  createdAt: (r) => dayTime(r.createdAt),
  name: (r) => r.candidate.name,
  phone: (r) => r.candidate.phone,
  email: (r) => r.candidate.email,
  education: (r) => r.candidate.education,
  experience: (r) => formatExperience(r.candidate.experienceMonths),
  dob: (r) => r.candidate.dateOfBirth,
  client: (r) => r.requirement.client.name,
  position: (r) => `${r.requirement.title} (${reqCode(r.requirement.code)})`,
  owner: (r) => r.owner.name,
  vendor: (r) => r.vendor?.name ?? null,
  stage: (r, stageName) => lineupStageText(r, stageName(r.stage)),
  outcome: (r) =>
    r.postInterviewStatus && !isRejectionOvertaken(r)
      ? POST_INTERVIEW_STATUS_LABEL[r.postInterviewStatus]
      : null,
  interview: (r) => {
    if (!r.interviewAt) return null;
    const when = r.interviewTimeSet
      ? dayTime(r.interviewAt)
      : `${indiaDay(new Date(r.interviewAt))} (time not set)`;
    return `${when} · ${interviewTenseLabel(r.interviewUpcoming)}`;
  },
};

/** The client tracker as a CSV (T-2512, D-22512). */
@Injectable()
export class ClientTrackerExportService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Every row the page's filters match in the caller's scope, in the page's order, with its columns: the client's own
   * questions too when a client is chosen. Over `CLIENT_TRACKER_EXPORT_MAX_ROWS` rows is a 400, never a cut-short file.
   * The `CLIENT_TRACKER_EXPORT` read is written in the same transaction, so a file that is delivered is always recorded.
   */
  async export(
    caller: SessionUser,
    query: ExportClientTrackerQuery,
    now = new Date(),
  ): Promise<{ fileName: string; csv: string }> {
    const where = clientTrackerWhere(caller, query);
    const { rows, fields, stageName } = await this.prisma.$transaction(
      async (db) => {
        const total = await db.submission.count({ where });
        if (total > CLIENT_TRACKER_EXPORT_MAX_ROWS) {
          throw new BadRequestException(
            `This export has ${total} rows and a file holds at most ${CLIENT_TRACKER_EXPORT_MAX_ROWS}. Choose a client, a position or fewer days, then export again.`,
          );
        }
        const found = await db.submission.findMany({
          where,
          select: TRACKER_SELECT,
          orderBy: clientTrackerOrderBy(query.sort),
          take: CLIENT_TRACKER_EXPORT_MAX_ROWS,
        });
        const fields =
          query.clientId && total > 0
            ? await trackerFields(db, caller, query.clientId)
            : [];
        const stageName = await loadStageNames(db, caller.agencyId);
        await recordSensitiveListRead(
          db,
          caller.id,
          'CLIENT_TRACKER_EXPORT',
          found.length,
          query,
        );
        return {
          rows: found.map((row) => toTrackerRow(row, now)),
          fields,
          stageName,
        };
      },
      READ_TRANSACTION,
    );
    const clientChosen = query.clientId !== undefined;
    const columns = clientTrackerColumns(clientChosen);
    const answers = clientChosen
      ? clientTrackerAnswerColumns(fields, rows)
      : [];
    return {
      fileName: clientTrackerExportFileName(indiaDay(now)),
      csv: csvLines([
        [
          ...columns.map((key) => CLIENT_TRACKER_COLUMN_LABEL[key]),
          ...answers.map((a) => a.label),
        ],
        ...rows.map((row) => [
          ...columns.map((key) => CELL[key](row, stageName)),
          ...answers.map(
            ({ fieldId }) =>
              row.clientFieldAnswers.find((a) => a.fieldId === fieldId)
                ?.value ?? null,
          ),
        ]),
      ]),
    };
  }
}
