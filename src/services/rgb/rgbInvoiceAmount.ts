const MAX_RGB_PRECISION = 18;

function matchingAmount(input: string, precision: number) {
  if (
    !Number.isInteger(precision) ||
    precision < 0 ||
    precision > MAX_RGB_PRECISION
  ) {
    return null;
  }

  const pattern =
    precision === 0
      ? /^([1-9]\d*)$/
      : new RegExp(`^(0|[1-9]\\d*)(?:[.,](\\d{0,${precision}}))?$`);
  const match = pattern.exec(input);
  return match?.[0] === input ? match : null;
}

export function isRgbInvoiceAmountInput(input: string, precision: number) {
  return input === '' || matchingAmount(input, precision) !== null;
}

export function parseRgbInvoiceAmount(input: string, precision: number) {
  const match = matchingAmount(input, precision);
  if (!match) {
    return null;
  }

  const [, whole, fraction = ''] = match;
  // Build the atomic integer in decimal before converting for the native
  // bridge, whose assignment accepts a JavaScript number.
  const atomicAmount = Number(whole + fraction.padEnd(precision, '0'));
  return Number.isSafeInteger(atomicAmount) ? atomicAmount : null;
}
