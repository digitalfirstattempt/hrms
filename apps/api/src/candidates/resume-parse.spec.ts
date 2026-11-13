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
    });
  });

  it('refuses an implausible birth year', () => {
    expect(parseResumeText('DOB: 01/01/2024', TODAY).dateOfBirth).toBeNull();
  });
});
