import { describe, expect, it } from 'vitest';
import { extractPhones } from '../src/lib/confirmed-sales';

describe('extractPhones', () => {
  it('reads plain numbers, as the raw sheet read returns them', () => {
    expect([...extractPhones(['8126211846', '4178382757'])]).toEqual(['8126211846', '4178382757']);
  });

  it('splits cells holding several numbers', () => {
    expect([...extractPhones(['4067454515/4067454513  / 5093251693', '3868725478  // 3865237149'])]).toEqual([
      '4067454515', '4067454513', '5093251693', '3868725478', '3865237149',
    ]);
  });

  it('normalizes formatted numbers and a leading country code', () => {
    expect([...extractPhones(['(812) 621-1846', '+1 417.838.2757', '1-385-562-3386'])]).toEqual([
      '8126211846', '4178382757', '3855623386',
    ]);
  });

  it('ignores headers, months, date serials, notes and longer digit runs', () => {
    const cells = ['Phone Number ', 'JULY', '46204', 'clbk monday at 10 keep the premiums to less than 100', '#VALUE!', '0', '000436771994', ''];
    expect(extractPhones(cells).size).toBe(0);
  });

  it('de-duplicates', () => {
    expect(extractPhones(['8126211846', '812-621-1846']).size).toBe(1);
  });
});
