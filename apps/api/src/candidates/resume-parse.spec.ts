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
    const text = 'Education\nSSC 2010\nHSC 2012\nB.Com 2015\nMBA (Finance) 2017';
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
});
