import { OFFER_LETTER_DEFAULT_BODY } from '@fa/shared';
import { renderOfferBody, unknownPlaceholders } from './offer-letter-text.js';

const VALUES = {
  candidateName: 'Deepa',
  designation: 'Analyst',
  clientName: 'Deepa Textiles',
  joiningDate: '2026-11-03',
  annualCtcPaise: 60_000_000,
};

describe('renderOfferBody', () => {
  it('fills every placeholder, with the date in words and the CTC in INR', () => {
    expect(
      renderOfferBody(
        '{{candidateName}} joins {{clientName}} as {{designation}} on {{joiningDate}} at {{ctc}}.',
        VALUES,
      ),
    ).toBe(
      'Deepa joins Deepa Textiles as Analyst on 3 Nov 2026 at INR 6,00,000.00.',
    );
  });

  it('fills a placeholder with spaces inside and a repeated one', () => {
    expect(
      renderOfferBody('{{ candidateName }} / {{candidateName}}', VALUES),
    ).toBe('Deepa / Deepa');
  });

  it('leaves an unknown name as typed', () => {
    expect(renderOfferBody('Hello {{boss}}', VALUES)).toBe('Hello {{boss}}');
  });

  it('fills the default text but for the agency name, which is filled when the letter is saved (T-2508d)', () => {
    const text = renderOfferBody(OFFER_LETTER_DEFAULT_BODY, VALUES);
    expect(text.replace('{{agencyName}}', '')).not.toContain('{{');
    expect(text).toContain('through {{agencyName}}.');
    expect(text).toContain('Dear Deepa,');
  });
});

describe('unknownPlaceholders', () => {
  it('lists each unknown name once and ignores the known ones', () => {
    expect(
      unknownPlaceholders(
        '{{ctc}} {{agencyName}} {{salary}} {{salary}} {{ bonus }} {{joiningDate}}',
      ),
    ).toEqual(['salary', 'bonus']);
  });

  it('finds none in plain text', () => {
    expect(unknownPlaceholders('No placeholders, just { braces }.')).toEqual(
      [],
    );
  });
});
