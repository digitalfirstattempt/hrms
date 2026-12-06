import { describe, expect, it } from 'vitest';
import { parseResumeText } from './resume-parse.js';

const TODAY = '2026-11-13';

describe('parseResumeText', () => {
  it('reads name, phone, email, date of birth and gender', () => {
    const text = [
      'Deepa Sharma',
      'Email: Deepa.Sharma@Example.test | Mobile: +91 98765 43210',
      'Date of Birth: 10/03/1995',
      'Gender: Female',
      'Experience: Sales executive',
    ].join('\n');
    expect(parseResumeText(text, TODAY)).toEqual({
      name: 'Deepa Sharma',
      phone: '9876543210',
      email: 'deepa.sharma@example.test',
      dateOfBirth: '1995-03-10',
      gender: 'FEMALE',
      skills: null,
      education: null,
      experienceMonths: null,
    });
  });

  it('skips a heading and reads a written-out birth date', () => {
    const text = 'RESUME\nName: Deepa K\nDOB: 5th March, 1990\nSex: Male';
    const parsed = parseResumeText(text, TODAY);
    expect(parsed.name).toBe('Deepa K');
    expect(parsed.dateOfBirth).toBe('1990-03-05');
    expect(parsed.gender).toBe('MALE');
  });

  it('leaves a field null when it is not sure', () => {
    const parsed = parseResumeText(
      'Curriculum Vitae\nDOB: 31/02/1990\nCall 12345',
      TODAY,
    );
    expect(parsed).toEqual({
      name: null,
      phone: null,
      email: null,
      dateOfBirth: null,
      gender: null,
      skills: null,
      education: null,
      experienceMonths: null,
    });
  });

  it('reads the skills section up to the next heading', () => {
    const text = [
      'Deepa Sharma',
      'Key Skills:',
      '• Tally ERP 9 • GST filing',
      'MS Excel, Advanced Excel; Tally ERP 9',
      'Software: SAP FICO',
      'Education',
      'B.Com, Pune University, 2016',
    ].join('\n');
    expect(parseResumeText(text, TODAY).skills).toBe(
      'Tally ERP 9, GST filing, MS Excel, Advanced Excel, SAP FICO',
    );
  });

  it('reads skills listed on the heading line', () => {
    expect(
      parseResumeText('Skills: Cold calling | CRM | Hindi', TODAY).skills,
    ).toBe('Cold calling, CRM, Hindi');
  });

  it('drops long sentences from the skills section', () => {
    const text =
      'Technical Skills\nI have worked on many different kinds of accounting tools over the years\nTally';
    expect(parseResumeText(text, TODAY).skills).toBe('Tally');
  });

  it('picks the highest qualification', () => {
    const text =
      'Education\nSSC 2010\nHSC 2012\nB.Com 2015\nMBA (Finance) 2017';
    expect(parseResumeText(text, TODAY).education).toBe('MBA');
    expect(parseResumeText('12th from State Board', TODAY).education).toBe(
      '12th',
    );
  });

  it('does not read a degree out of an email or a plain word', () => {
    const text = 'deepa@mba.com\nBe on time, ma\nwww.bcom.test';
    expect(parseResumeText(text, TODAY).education).toBeNull();
  });

  it('refuses an implausible birth year', () => {
    expect(parseResumeText('DOB: 01/01/2024', TODAY).dateOfBirth).toBeNull();
  });

  describe('experience (T-2354)', () => {
    const exp = (text: string) => parseResumeText(text, TODAY).experienceMonths;

    it('reads whole years', () => {
      expect(exp('Total experience: 5 years')).toBe(60);
      expect(exp('Experience - 1 year')).toBe(12);
      expect(exp('Exp: 2 yrs')).toBe(24);
      expect(exp('Work ex: 3 yr in sales')).toBe(36);
    });

    it('reads a plus sign as the figure before it', () => {
      expect(exp('Total experience: 7+ years')).toBe(84);
      expect(exp('Experienced telecaller with 4 + yrs')).toBe(48);
    });

    it('reads decimal years rounded to the month', () => {
      expect(exp('5.5 years of experience')).toBe(66);
      expect(exp('Experience: 5.5 yrs')).toBe(66);
      expect(exp('Experience: 2.25 years')).toBe(27);
      expect(exp('Experience: 0.5 years')).toBe(6);
    });

    it('reads years and months together', () => {
      expect(exp('Total experience: 3 years 4 months')).toBe(40);
      expect(exp('Experience: 3 yrs and 4 mos')).toBe(40);
      expect(exp('Experience: 3 years, 11 months')).toBe(47);
      expect(exp('Experience: 2 Years & 1 Month')).toBe(25);
    });

    it('reads months alone', () => {
      expect(exp('Experience: 8 months')).toBe(8);
      expect(exp('Exp: 18 mths')).toBe(18);
    });

    it('reads zero as a fresher', () => {
      expect(exp('Experience: 0 years')).toBe(0);
    });

    it('reads the figure on the line after a Total experience label', () => {
      expect(exp('Total Experience\n\n6 years')).toBe(72);
    });

    it('does not read the next line after a plain experience heading', () => {
      expect(exp('Work Experience\nABC Traders (2 years)')).toBeNull();
    });

    it('does not read the next line when the label is the last line', () => {
      expect(exp('Deepa\nTotal experience')).toBeNull();
    });

    it('takes the first experience line with a duration', () => {
      const text = [
        'Experience: Sales executive',
        'Total experience: 4 years',
        'Experience at ABC: 2 years',
      ].join('\n');
      expect(exp(text)).toBe(48);
    });

    it('ignores durations on lines that do not name experience', () => {
      expect(exp('Age: 28 years\nNotice period: 2 months')).toBeNull();
      expect(exp('Expected CTC: 5 years of growth')).toBeNull();
    });

    it('is null when there is no text about experience', () => {
      expect(exp('')).toBeNull();
      expect(exp('Deepa Sharma\nSkills: Tally')).toBeNull();
    });

    it('accepts exactly 50 years and refuses more', () => {
      expect(exp('Experience: 50 years')).toBe(600);
      expect(exp('Experience: 51 years')).toBeNull();
      expect(exp('Experience: 49 years 12 months')).toBeNull();
      expect(exp('Experience: 100 years')).toBeNull();
      expect(exp('Experience: 601 months')).toBeNull();
      expect(exp('Experience: 600 months')).toBe(600);
    });

    it('refuses a months part of 12 or more after years', () => {
      expect(exp('Experience: 2 years 14 months')).toBeNull();
    });

    it('does not read the tail of a longer number', () => {
      expect(exp('Experience: 2019.5 years')).toBeNull();
    });
  });
});

describe('parseResumeText, more cases (T-1647)', () => {
  const parse = (text: string, today = TODAY) => parseResumeText(text, today);

  describe('name', () => {
    it('reads a Name label, and trusts the label even when the value looks like a heading', () => {
      expect(parse('Name: Deepa Sharma').name).toBe('Deepa Sharma');
      // The label skips the heading filter (the person said "Name:"), so this is returned as written.
      expect(parse('Name: Resume Builder').name).toBe('Resume Builder');
    });

    it('skips a heading line and takes the next plain-name line', () => {
      expect(parse('Curriculum Vitae\nDeepa Sharma\nPune').name).toBe(
        'Deepa Sharma',
      );
    });

    it('skips lines with more than 4 words, a digit or over 60 characters', () => {
      expect(parse('One two three four five\nDeepa Sharma').name).toBe(
        'Deepa Sharma',
      );
      expect(parse('Deepa 2\nDeepa Sharma').name).toBe('Deepa Sharma');
      expect(parse(`${'A'.repeat(61)}\nDeepa Sharma`).name).toBe(
        'Deepa Sharma',
      );
    });

    it('accepts exactly 4 words and exactly 60 characters', () => {
      expect(parse('Deepa Anita Kumari Sharma').name).toBe(
        'Deepa Anita Kumari Sharma',
      );
      expect(parse('A'.repeat(60)).name).toBe('A'.repeat(60));
    });

    it('only looks at the first 8 non-blank lines', () => {
      const filler = Array.from({ length: 8 }, (_, i) => `Line ${i} 1`);
      expect(parse([...filler, 'Deepa Sharma'].join('\n')).name).toBeNull();
    });

    it('is null for empty text', () => {
      expect(parse('').name).toBeNull();
    });
  });

  describe('phone and email', () => {
    it('takes the first valid Indian mobile in the text', () => {
      expect(parse('Ph: +91 98765-43210 alt 9123456789').phone).toBe(
        '9876543210',
      );
    });

    it('is null for a number that starts with 5 or 0 after the prefix', () => {
      expect(parse('Call 5123456789').phone).toBeNull();
      expect(parse('Call 0123456789').phone).toBeNull();
    });

    it('lower-cases the email and is null without one', () => {
      expect(parse('Mail: Deepa.S@Example.COM').email).toBe(
        'deepa.s@example.com',
      );
      expect(parse('no address here').email).toBeNull();
    });
  });

  describe('date of birth', () => {
    it('reads dd/mm/yyyy after a DOB label', () => {
      expect(parse('DOB: 05/11/1995', '2026-12-06').dateOfBirth).toBe(
        '1995-11-05',
      );
    });

    it('accepts a birth year of exactly 14 and exactly 90 years before the current year', () => {
      expect(parse('DOB: 01/01/2012', '2026-12-06').dateOfBirth).toBe(
        '2012-01-01',
      );
      expect(parse('DOB: 01/01/1936', '2026-12-06').dateOfBirth).toBe(
        '1936-01-01',
      );
    });

    it('refuses a year under 14 or over 90 years back', () => {
      expect(parse('DOB: 01/01/2013', '2026-12-06').dateOfBirth).toBeNull();
      expect(parse('DOB: 01/01/1935', '2026-12-06').dateOfBirth).toBeNull();
    });

    it('refuses an impossible day and accepts a leap day', () => {
      expect(parse('DOB 31/02/1995').dateOfBirth).toBeNull();
      expect(parse('DOB 29/02/1997').dateOfBirth).toBeNull();
      expect(parse('DOB: 29/02/2000').dateOfBirth).toBe('2000-02-29');
    });

    it('reads a word month and refuses an unknown one', () => {
      expect(parse('Born on 5th Nov, 1995').dateOfBirth).toBe('1995-11-05');
      expect(parse('Date of Birth: 12 December 1990').dateOfBirth).toBe(
        '1990-12-12',
      );
      expect(parse('Born 5 Foo 1995').dateOfBirth).toBeNull();
    });

    it('is null without a birth label', () => {
      expect(parse('Joined 05/11/1995').dateOfBirth).toBeNull();
    });
  });

  describe('gender', () => {
    it('reads male, female and other in any case', () => {
      expect(parse('Gender: female').gender).toBe('FEMALE');
      expect(parse('Sex - Other').gender).toBe('OTHER');
      expect(parse('GENDER: MALE').gender).toBe('MALE');
    });

    it('is null for another word', () => {
      expect(parse('Gender: unknown').gender).toBeNull();
    });
  });

  describe('skills', () => {
    it('stops at the next heading and removes repeats without regard to case', () => {
      const text = 'Skills\nTally, excel, Excel\nExperience\nSales, CRM';
      expect(parse(text).skills).toBe('Tally, excel');
    });

    it('drops items over 40 characters or over 4 words', () => {
      const text = [
        'Skills',
        `Tally, ${'x'.repeat(41)}, one two three four five, GST`,
      ].join('\n');
      expect(parse(text).skills).toBe('Tally, GST');
    });

    it('keeps at most 30 items', () => {
      const items = Array.from({ length: 40 }, (_, i) => `S${i}`);
      const out = parse(`Skills: ${items.join(', ')}`).skills ?? '';
      expect(out.split(', ')).toHaveLength(30);
      expect(out.split(', ')[29]).toBe('S29');
    });

    it('stops before an item that would pass the length limit', () => {
      const items = Array.from(
        { length: 20 },
        (_, i) => `${String(i).padStart(2, '0')}${'k'.repeat(30)}`,
      );
      const out = parse(`Skills: ${items.join(', ')}`).skills ?? '';
      expect(out.length).toBeLessThanOrEqual(500);
      // 32 chars each + ", " = 34 per extra item: 15 items need 32*15 + 2*14 = 508 > 500, so 14 fit.
      expect(out.split(', ')).toHaveLength(14);
    });

    it('is null without a skills heading or with an empty body', () => {
      expect(parse('Deepa Sharma\nTally').skills).toBeNull();
      expect(parse('Skills:\nEducation\nB.Com').skills).toBeNull();
    });
  });

  describe('education', () => {
    it('picks the highest level, and the first in the text within it', () => {
      expect(parse('B.Com 2015\nMBA 2017').education).toBe('MBA');
      expect(parse('M.A. and B.A.').education).toBe('M.A.');
      expect(parse('Ph.D in Economics\nMBA').education).toBe('Ph.D');
    });

    it('does not match short forms written in lower case without dots', () => {
      expect(parse('ba in marketing').education).toBeNull();
      expect(parse('be and ma').education).toBeNull();
      expect(parse('B.A.').education).toBe('B.A.');
    });

    it('ignores a degree inside an email', () => {
      expect(parse('x@mba.com').education).toBeNull();
    });
  });

  describe('experience', () => {
    it('tries the next experience line when the first one has no figure', () => {
      expect(
        parse('Experience: 2 years 14 months\nTotal experience: 3 years')
          .experienceMonths,
      ).toBe(36);
    });

    it('does not read "expected" as experience', () => {
      expect(
        parse('Expected CTC 12 LPA, expected joining 30 days').experienceMonths,
      ).toBeNull();
    });
  });
});
