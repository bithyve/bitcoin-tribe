import { parseRgbInvoiceAmount } from './rgbInvoiceAmount';

export function requireRgbIssuanceAmount(supply: string | number) {
  const amount = parseRgbInvoiceAmount(String(supply), 0);
  if (amount === null) {
    throw new RangeError(
      'Enter a positive supply within the supported range for this precision.',
    );
  }
  return amount;
}

type IssuanceResponse = {
  assetId?: string;
  error?: string;
  name?: string;
};

export function beginAssetIssuance(issuing: { current: boolean }): boolean {
  if (issuing.current) return false;
  issuing.current = true;
  return true;
}

export async function finishIssuedAsset<T extends { assetId: string }>(
  issued: T,
  register: () => Promise<boolean>,
) {
  try {
    const registered = await register();
    return { ...issued, registrationUnconfirmed: !registered };
  } catch {
    return { ...issued, registrationUnconfirmed: true };
  }
}

export async function issueWithUtxoRetry<T extends IssuanceResponse>(
  issue: () => Promise<T>,
  createUtxos: () => Promise<unknown>,
) {
  try {
    const result = await issue();
    if (
      result?.assetId ||
      (result?.error !== 'Insufficient sats for RGB' &&
        result?.name !== 'NoAvailableUtxos')
    ) {
      return result;
    }
  } catch (error) {
    if (error?.code !== 'InsufficientAllocationSlots') throw error;
  }

  if (!(await createUtxos())) {
    throw new Error('Could not reserve sats for asset issuance.');
  }
  return issue();
}

export const issuanceRegistrationUnconfirmed =
  'Asset created. Registry registration could not be confirmed.';
