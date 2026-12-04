import { describe, expect, it } from 'vitest';
import { parseSheetLead } from '../src/lib/sheet-lead-parser';

const lines = (...l: string[]) => l.join('\n');
const tail = ['123456789', 'AHL', '10000/46.36', '111000025', '000123456'];

describe('parseSheetLead — unlabeled layouts', () => {
  it('reads the 10-line layout with only the name labeled', () => {
    const r = parseSheetLead(lines('Full Name: JANE Q DOE', '5551234567', '1 Main St, Town, OK 74455, USA -PO BOX 2', '1955-03-12', 'OK', ...tail));
    expect(r?.fields).toMatchObject({
      customerName: 'JANE Q DOE', phone: '5551234567', state: 'Oklahoma', dob: '1955-03-12',
      ssn: '123456789', coverageAmount: 10000, monthlyPremiums: 46, accountNumber: '000123456',
    });
  });

  it('splits a date of birth joined to the address', () => {
    const r = parseSheetLead(lines('Full Name: JANE DOE', '5551234567', '205 Elm St Town, 1970-10-05', 'TX', ...tail));
    expect(r?.fields).toMatchObject({ mailingAddress: '205 Elm St Town', dob: '1970-10-05', state: 'Texas', routingNumber: '111000025' });
  });

  it('reads an unlabeled name above labeled lines', () => {
    const r = parseSheetLead(lines('Jane Q Doe  ', 'Phone Number: 5551234567  ', 'State: TN  ', 'Beneficiary: N/A'));
    expect(r?.fields).toEqual({ customerName: 'Jane Q Doe', phone: '5551234567', state: 'Tennessee' });
  });

  it('keeps only the name when the lines are shifted', () => {
    const r = parseSheetLead(lines('Full Name: JANE DOE', '1 Main St', '5551234567', '1955-03-12', 'OK', ...tail));
    expect(r?.fields).toEqual({ customerName: 'JANE DOE' });
  });
});
