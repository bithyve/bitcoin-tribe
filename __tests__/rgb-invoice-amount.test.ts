import { describe, expect, it } from '@jest/globals';
import {
  isRgbInvoiceAmountInput,
  parseRgbInvoiceAmount,
} from '../src/services/rgb/rgbInvoiceAmount';

describe('RGB invoice amount', () => {
  it.each([
    ['0.29', 2, 29],
    ['0,29', 2, 29],
    ['12', 0, 12],
    ['12', 2, 1200],
    ['12.3', 2, 1230],
    ['12,', 2, 1200],
    ['0.000000000000000001', 18, 1],
    ['90071992547409.91', 2, Number.MAX_SAFE_INTEGER],
    ['9007199254740991', 0, Number.MAX_SAFE_INTEGER],
  ])(
    'converts %s at precision %i to %i atomic units',
    (input, precision, expected) => {
      expect(parseRgbInvoiceAmount(input, precision)).toBe(expected);
    },
  );

  it.each([
    ['0.291', 2],
    ['1.0', 0],
    ['1,000.01', 2],
    ['1e2', 2],
    ['-1', 2],
    ['01.2', 2],
    ['1.29\n', 2],
    ['1', -1],
    ['1', 2.5],
    ['1', 19],
  ])('rejects input %j at precision %i', (input, precision) => {
    expect(isRgbInvoiceAmountInput(input, precision)).toBe(false);
    expect(parseRgbInvoiceAmount(input, precision)).toBeNull();
  });

  it('rejects atomic amounts outside the native bridge safe-integer range', () => {
    expect(isRgbInvoiceAmountInput('90071992547409.92', 2)).toBe(true);
    expect(parseRgbInvoiceAmount('90071992547409.92', 2)).toBeNull();
    expect(parseRgbInvoiceAmount('18446744073709551615', 0)).toBeNull();
  });

  it('supports clearing the field and distinguishes zero when entering a decimal', () => {
    expect(isRgbInvoiceAmountInput('', 2)).toBe(true);
    expect(parseRgbInvoiceAmount('', 2)).toBeNull();
    expect(isRgbInvoiceAmountInput('0.', 2)).toBe(true);
    expect(parseRgbInvoiceAmount('0.', 2)).toBe(0);
    expect(parseRgbInvoiceAmount('0,00', 2)).toBe(0);
    expect(isRgbInvoiceAmountInput('0', 0)).toBe(false);
  });
});
