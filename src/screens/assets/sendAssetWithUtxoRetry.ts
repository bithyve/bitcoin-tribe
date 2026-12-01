import { RgbLibErrors } from 'orbis1-sdk-rn';

export async function sendAssetWithUtxoRetry<T>(
  send: () => Promise<T>,
  prepareRetry?: () => Promise<boolean>,
): Promise<T> {
  try {
    return await send();
  } catch (error) {
    // The native wallet reports missing allocation slots during transaction
    // preparation, before it signs, posts consignments, or broadcasts.
    if (
      !prepareRetry ||
      error?.code !== RgbLibErrors.InsufficientAllocationSlots ||
      !(await prepareRetry())
    ) {
      throw error;
    }
  }

  return send();
}
