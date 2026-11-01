import { sentenceDay } from '../common/date-only.js';
import type { MailMessage } from './mail.service.js';

const COMPANY = 'First Attempt';

/** What the mail says about one scheduled report. */
export type ScheduledReportMailInput = {
  title: string;
  /** Inclusive India days the report covers (`YYYY-MM-DD`). */
  from: string;
  to: string;
  rowCount: number;
  fileName: string;
  csv: string;
};

/**
 * The fixed mail of a scheduled report (T-811, F-075): a short note and the CSV. The recipients are
 * staff addresses and the file holds only what the schedule's owner may read; the note names nothing
 * but the report, its dates and the row count.
 */
export function scheduledReportMail(
  report: ScheduledReportMailInput,
  to: string[],
): MailMessage {
  const rows = `${report.rowCount} ${report.rowCount === 1 ? 'row' : 'rows'}`;
  const text = [
    'Hello,',
    '',
    `Attached is the ${report.title} report for ${sentenceDay(report.from)} to ${sentenceDay(report.to)} (${rows}).`,
    '',
    'You get this email because someone at First Attempt set up a schedule for it in the HRMS. Reply to this email if it should stop.',
    '',
    'Thank you,',
    COMPANY,
  ].join('\n');
  return {
    to: to.join(', '),
    subject: `${report.title} report, ${sentenceDay(report.from)} to ${sentenceDay(report.to)}`,
    text,
    attachments: [
      {
        filename: report.fileName,
        content: Buffer.from(report.csv, 'utf8'),
        contentType: 'text/csv; charset=utf-8',
      },
    ],
  };
}
