import type { RgbUnspent } from '../../models/interfaces/RGBWallet';

export function hasEligibleInvoiceUtxo(
  unspents?: readonly (string | RgbUnspent)[],
): boolean {
  return (
    unspents?.some(entry => {
      try {
        const unspent: RgbUnspent =
          typeof entry === 'string' ? JSON.parse(entry) : entry;
        return (
          unspent?.utxo?.colorable === true &&
          unspent.rgbAllocations?.length === 0 &&
          unspent.pendingBlinded === 0
        );
      } catch {
        return false;
      }
    }) ?? false
  );
}
