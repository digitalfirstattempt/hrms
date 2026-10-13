import { attachmentDisposition } from './content-disposition.js';

describe('attachmentDisposition', () => {
  it('quotes an ASCII-safe filename and adds the exact UTF-8 name', () => {
    expect(attachmentDisposition('Deepa résumé "v2".pdf')).toBe(
      `attachment; filename="Deepa r_sum_ _v2_.pdf"; filename*=UTF-8''Deepa%20r%C3%A9sum%C3%A9%20%22v2%22.pdf`,
    );
  });
});
