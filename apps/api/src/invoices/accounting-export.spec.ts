import {
  accountingCsv,
  type DisputeRow,
  type NoteRow,
  type ReceiptRow,
  type SalesRow,
} from './accounting-export.js';

const sale: SalesRow = {
  number: 'FA/26-27/0007',
  code: 7,
  invoiceDate: '2026-04-05',
  dueDate: '2026-05-05',
  clientName: '=Deepa, "Textiles"',
  clientGstin: '27BBBBB1111B1Z5',
  placeOfSupply: 'Maharashtra (27)',
  sacCode: '998512',
  costCentre: 'CC-Pune, Plant',
  taxTreatment: 'STANDARD',
  subtotalPaise: 1_000_005,
  exemptPaise: 0,
  cgstPaise: 90_000,
  sgstPaise: 90_000,
  igstPaise: 0,
  totalPaise: 1_180_005,
  void: false,
};

const receipt: ReceiptRow = {
  code: 3,
  receivedOn: '2026-04-20',
  reference: null,
  method: 'CASH',
  amountPaise: 5,
  tdsPaise: 100_000,
  invoiceNumber: 'FA/26-27/0007',
  clientName: 'Deepa Textiles',
};

const dispute: DisputeRow = {
  recordedOn: '2026-11-03',
  clientName: '=Deepa, "Textiles"',
  invoiceNumber: 'FA/26-27/0007',
  kind: 'DISPUTE',
  reason: 'DAYS',
  status: 'RESOLVED',
  contestedPaise: 20_005,
  note: {
    number: 'CN/26-27/0001',
    kind: 'CREDIT',
    subtotalPaise: 10_000,
    totalPaise: 11_800,
  },
};

describe('accountingCsv', () => {
  it('writes a Tally sales voucher: DD-MM-YYYY dates, rupees by integer maths, escaped party name', () => {
    const [head, row] = accountingCsv('SALES', 'TALLY', [sale]).split('\r\n');
    expect(head).toBe(
      '﻿Voucher Date,Voucher Type Name,Voucher Number,Reference No,Party Ledger Name,Party GSTIN,Place of Supply,Sales Ledger,SAC,Taxable Value,CGST,SGST,IGST,Invoice Amount,Due Date,Voucher Status,Cost Centre,Tax Treatment,Non-GST Value',
    );
    expect(row).toBe(
      `05-04-2026,Sales,FA/26-27/0007,INV-0007,"'=Deepa, ""Textiles""",27BBBBB1111B1Z5,Maharashtra (27),Placement Fees,998512,10000.05,900.00,900.00,0.00,11800.05,05-05-2026,Active,"CC-Pune, Plant",Taxable at the standard rate,0.00`,
    );
  });

  it('splits a pure-agent reimbursement out of the taxable value (D-1135)', () => {
    const mixed = { ...sale, subtotalPaise: 1_000_000, exemptPaise: 200_000 };
    const [, tally] = accountingCsv('SALES', 'TALLY', [mixed]).split('\r\n');
    expect(tally).toContain(',998512,8000.00,');
    expect(tally.endsWith(',2000.00')).toBe(true);
    const [zohoHead, zoho] = accountingCsv('SALES', 'ZOHO', [mixed]).split(
      '\r\n',
    );
    expect(zohoHead).toContain('Non-GST Item Price');
    expect(zoho).toContain(',8000.00,');
    expect(zoho.endsWith(',2000.00')).toBe(true);
    const [, voided] = accountingCsv('SALES', 'TALLY', [
      { ...mixed, void: true },
    ]).split('\r\n');
    expect(voided).toContain(',998512,0.00,');
  });

  it('leaves the cost centre empty for an invoice with none, in Tally and Zoho', () => {
    const [, none] = accountingCsv('SALES', 'TALLY', [
      { ...sale, costCentre: null },
    ]).split('\r\n');
    expect(none.endsWith(',Active,,Taxable at the standard rate,0.00')).toBe(
      true,
    );
    const [zohoHead, zohoRow] = accountingCsv('SALES', 'ZOHO', [sale]).split(
      '\r\n',
    );
    expect(
      zohoHead.endsWith(
        ',Invoice Status,Cost Centre,Tax Treatment,Non-GST Item Price',
      ),
    ).toBe(true);
    expect(
      zohoRow.endsWith(
        ',Sent,"CC-Pune, Plant",Taxable at the standard rate,0.00',
      ),
    ).toBe(true);
    const [, zohoNone] = accountingCsv('SALES', 'ZOHO', [
      { ...sale, costCentre: null },
    ]).split('\r\n');
    expect(zohoNone.endsWith(',Sent,,Taxable at the standard rate,0.00')).toBe(
      true,
    );
  });

  it('writes a Zoho invoice with ISO dates and marks a void invoice', () => {
    const [, row] = accountingCsv('SALES', 'ZOHO', [
      { ...sale, void: true },
    ]).split('\r\n');
    expect(row).toContain('2026-04-05,FA/26-27/0007,INV-0007');
    expect(
      row.endsWith(
        ',2026-05-05,Void,"CC-Pune, Plant",Taxable at the standard rate,0.00',
      ),
    ).toBe(true);
  });

  it('writes receipts with the payment code, an empty reference and TDS', () => {
    const [, tally] = accountingCsv('RECEIPTS', 'TALLY', [receipt]).split(
      '\r\n',
    );
    expect(tally).toBe(
      '20-04-2026,Receipt,PMT-0003,,Deepa Textiles,FA/26-27/0007,Cash,Cash,0.05,1000.00',
    );
    const [, zoho] = accountingCsv('RECEIPTS', 'ZOHO', [receipt]).split('\r\n');
    expect(zoho).toBe(
      '2026-04-20,PMT-0003,,Deepa Textiles,FA/26-27/0007,Cash,0.05,1000.00',
    );
  });

  it('writes only the header for no rows', () => {
    expect(accountingCsv('RECEIPTS', 'ZOHO', []).split('\r\n')).toHaveLength(2);
  });

  it('writes a dispute with its note in each package layout, money from integer paise', () => {
    const [head, tally] = accountingCsv('DISPUTES', 'TALLY', [dispute]).split(
      '\r\n',
    );
    expect(head).toContain('Credited Taxable Value,Debited Taxable Value');
    expect(tally).toBe(
      `03-11-2026,"'=Deepa, ""Textiles""",FA/26-27/0007,Dispute,Days or headcount,Resolved,200.05,100.00,0.00,0.00,Credit note,CN/26-27/0001,118.00`,
    );
    const [, zoho] = accountingCsv('DISPUTES', 'ZOHO', [dispute]).split('\r\n');
    expect(zoho.startsWith('2026-11-03,')).toBe(true);
  });

  it('puts a debit note under Debited, an upheld dispute under Upheld, and leaves a note-less row blank', () => {
    const note = {
      ...dispute.note!,
      kind: 'DEBIT' as const,
      number: 'DN/26-27/0001',
    };
    const [, debit] = accountingCsv('DISPUTES', 'ZOHO', [
      { ...dispute, note },
    ]).split('\r\n');
    expect(debit).toContain(
      ',200.05,0.00,100.00,0.00,Debit note,DN/26-27/0001,',
    );
    const [, upheld] = accountingCsv('DISPUTES', 'TALLY', [
      { ...dispute, status: 'UPHELD', note: null },
    ]).split('\r\n');
    expect(upheld.endsWith('Upheld,200.05,0.00,0.00,200.05,,,')).toBe(true);
  });

  it('lists credit and debit notes with their CN and DN numbers in each layout', () => {
    const credit: NoteRow = {
      number: 'CN/26-27/0001',
      kind: 'CREDIT',
      noteDate: '2026-11-03',
      clientName: 'Deepa Textiles',
      invoiceNumber: 'FA/26-27/0007',
      subtotalPaise: 10_000,
      exemptPaise: 0,
      cgstPaise: 900,
      sgstPaise: 900,
      igstPaise: 0,
      totalPaise: 11_800,
    };
    const debit: NoteRow = {
      ...credit,
      number: 'DN/26-27/0001',
      kind: 'DEBIT',
    };
    const [head, cn, dn] = accountingCsv('NOTES', 'TALLY', [
      credit,
      debit,
    ]).split('\r\n');
    expect(head).toContain('Voucher Type Name,Voucher Number');
    expect(cn).toBe(
      '03-11-2026,Credit Note,CN/26-27/0001,Deepa Textiles,FA/26-27/0007,Placement Fees,100.00,9.00,9.00,0.00,118.00,0.00',
    );
    expect(dn).toContain(',Debit Note,DN/26-27/0001,');
    const [, zoho] = accountingCsv('NOTES', 'ZOHO', [credit]).split('\r\n');
    expect(zoho.startsWith('2026-11-03,Credit note,CN/26-27/0001,')).toBe(true);
  });
});
