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
