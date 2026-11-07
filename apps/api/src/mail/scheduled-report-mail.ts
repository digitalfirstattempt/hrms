import { renderTemplate } from '@fa/shared';
import { sentenceDay } from '../common/date-only.js';
import type { MailWording } from './invoice-mail.js';
import type { MailMessage } from './mail.service.js';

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
 * The mail of a scheduled report (T-811, F-075; wording T-1530): the agency's note (`MailWording`, its
 * own template or the shipped one) and the CSV. The recipients are staff addresses and the file holds
 * only what the schedule's owner may read; the note names nothing but the report, its dates and the row count.
 */
export function scheduledReportMail(
  report: ScheduledReportMailInput,
  to: string[],
  wording: MailWording,
): MailMessage {
  const values = {
    agencyName: oneLine(wording.agencyName),
    reportTitle: oneLine(report.title),
    fromDate: sentenceDay(report.from),
    toDate: sentenceDay(report.to),
    rowCount: `${report.rowCount} ${report.rowCount === 1 ? 'row' : 'rows'}`,
  };
  return {
    to: to.join(', '),
    subject: oneLine(renderTemplate(wording.subject, values)),
    text: renderTemplate(wording.body, values),
    attachments: [
      {
        filename: report.fileName,
        content: Buffer.from(report.csv, 'utf8'),
        contentType: 'text/csv; charset=utf-8',
      },
    ],
  };
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}
