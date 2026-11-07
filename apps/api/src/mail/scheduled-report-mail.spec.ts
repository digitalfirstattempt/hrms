import { describe, expect, it } from 'vitest';
import { NOTIFICATION_TEMPLATE_DEFAULTS } from '@fa/shared';
import { scheduledReportMail } from './scheduled-report-mail.js';

const shipped = {
  agencyName: 'Deepa Staffing',
  ...NOTIFICATION_TEMPLATE_DEFAULTS.SCHEDULED_REPORT_EMAIL,
};

const input = {
  title: 'Recruiter performance',
  from: '2026-10-26',
  to: '2026-11-01',
  rowCount: 1,
  fileName: 'recruiter-performance-2026-10-26-to-2026-11-01.csv',
  csv: 'Name\r\nDeepa\r\n',
};

describe('scheduledReportMail', () => {
  it('names the report and dates, joins the addresses and attaches the CSV', () => {
    const mail = scheduledReportMail(input, ['a@x.test', 'b@x.test'], shipped);
    expect(mail.to).toBe('a@x.test, b@x.test');
    expect(mail.subject).toBe(
      'Recruiter performance report, 26 Oct 2026 to 1 Nov 2026',
    );
    expect(mail.text).toContain('(1 row)');
    expect(mail.text).toContain('someone at Deepa Staffing set up');
    expect(mail.attachments).toHaveLength(1);
    expect(mail.attachments?.[0]).toMatchObject({
      filename: input.fileName,
      contentType: 'text/csv; charset=utf-8',
    });
    expect(mail.attachments?.[0].content.toString('utf8')).toBe(input.csv);
  });

  it('says rows for any other count', () => {
    expect(
      scheduledReportMail({ ...input, rowCount: 0 }, ['a@x.test'], shipped)
        .text,
    ).toContain('(0 rows)');
  });

  it('uses the agency wording on one line', () => {
    const mail = scheduledReportMail(input, ['a@x.test'], {
      agencyName: 'Deepa Staffing',
      subject: 'Report {{reportTitle}}\nfor {{agencyName}}',
      body: '{{rowCount}} from {{fromDate}}',
    });
    expect(mail.subject).toBe(
      'Report Recruiter performance for Deepa Staffing',
    );
    expect(mail.text).toBe('1 row from 26 Oct 2026');
  });
});
