import { RgbLibErrors } from 'orbis1-sdk-rn';
import { SHA256 } from 'crypto-js';
import { Keys, Storage } from 'src/storage';

type SendAttempt = { assetId: string };

// These native errors come from preflight validation or input selection.
const preSubmissionErrors = new Set<string>([
  RgbLibErrors.InsufficientAllocationSlots,
  'InsufficientAssignments',
  'InsufficientBitcoins',
  'InvalidFeeRate',
  'InvalidTransportEndpoints',
]);

function readSendAttempts(): Record<string, SendAttempt> {
  const saved = Storage.get(Keys.RGB_SEND_ATTEMPTS);
  return typeof saved === 'string' ? JSON.parse(saved) : {};
}

export async function sendOnChainAssetOnce<T>(
  scope: [walletId: string, network: string, recipientId: string],
  assetId: string,
  findTransfer: (assetId: string) => Promise<{ status: string; txid?: string } | undefined>,
  send: () => Promise<T>,
): Promise<T> {
  const key = SHA256(JSON.stringify(scope)).toString();
  const attempts = readSendAttempts();
  const previous = attempts[key];
  if (previous) {
    const transfer = await findTransfer(previous.assetId).catch(() => undefined);
    if (transfer?.status === 'FAILED') {
      throw new Error('The previous transfer failed. Ask the recipient for a new invoice.');
    }
    if (transfer?.txid) {
      throw new Error('A transfer for this invoice is already in your transfer history.');
    }
    throw new Error('A previous attempt for this invoice is unresolved. Refresh your wallet and check your transfer history before sending again.');
  }

  // Record the invoice before crossing the bridge, where submission can outlive JS.
  attempts[key] = { assetId };
  Storage.set(Keys.RGB_SEND_ATTEMPTS, JSON.stringify(attempts));
  try {
    return await send();
  } catch (error) {
    if (preSubmissionErrors.has(error?.code)) {
      const current = readSendAttempts();
      delete current[key];
      Storage.set(Keys.RGB_SEND_ATTEMPTS, JSON.stringify(current));
    }
    throw error;
  }
}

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
