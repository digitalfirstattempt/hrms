import { jdFileName, jdText, NO_JOB_TEXT } from './jd-file.js';

describe('jdText', () => {
  it('is the title, the location and the job text', () => {
    expect(
      jdText({
        title: 'Sales executive',
        location: 'Surat',
        description: 'Field work.\r\nWeekly reports.',
      }),
    ).toBe(
      'Sales executive\nLocation: Surat\n\nField work.\nWeekly reports.\n',
    );
  });

  it('leaves the location line out and says so when there is no job text', () => {
    expect(
      jdText({
        title: 'Accounts assistant',
        location: null,
        description: null,
      }),
    ).toBe(`Accounts assistant\n\n${NO_JOB_TEXT}\n`);
    expect(jdText({ title: 'A', location: null, description: '   ' })).toBe(
      `A\n\n${NO_JOB_TEXT}\n`,
    );
  });
});

describe('jdFileName', () => {
  it('keeps the title and adds -JD.txt, without path characters', () => {
    expect(jdFileName('Sales executive')).toBe('Sales executive-JD.txt');
    expect(jdFileName('../../etc/passwd')).toBe('.. .. etc passwd-JD.txt');
    expect(jdFileName('QA: "lead"\t?')).toBe('QA lead-JD.txt');
  });

  it('falls back when nothing is left and caps a long title', () => {
    expect(jdFileName('///')).toBe('Job description-JD.txt');
    expect(jdFileName('x'.repeat(300))).toBe(`${'x'.repeat(120)}-JD.txt`);
  });
});
