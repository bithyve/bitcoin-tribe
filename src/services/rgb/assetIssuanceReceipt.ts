import { SHA256 } from 'crypto-js';
import { Keys, Storage } from 'src/storage';
import {
  isIssuanceAllocationError,
  isIssuanceAllocationResult,
} from './assetIssuance';

type IssuanceResponse = {
  assetId?: string;
  name?: string;
  collectionId?: string;
  error?: string;
};

type Receipt = IssuanceResponse & { assetId: string };
type FailedIssuance = IssuanceResponse & { assetId?: undefined };

type Intent = {
  assetId?: undefined;
  previousAssetIds: string[];
  collectionId?: string;
};

type IssuanceRecovery = {
  snapshot: () => Promise<Intent>;
  findIssuedAsset: (intent: Intent) => Promise<Receipt | undefined>;
};

type IssuanceOptions = {
  prepare?: () => Promise<void>;
  recovery?: IssuanceRecovery;
};

const nativeIssuances = new Map<
  string,
  Promise<IssuanceResponse | undefined>
>();

export function issuanceRequestKey(
  walletId: string,
  network: string,
  kind: string,
  request: (string | number | boolean)[],
) {
  return SHA256(
    JSON.stringify([walletId, network, kind, ...request]),
  ).toString();
}

function readReceipts(): Record<string, Receipt | Intent> {
  const stored = Storage.get(Keys.RGB_ISSUANCE_RECEIPTS);
  return typeof stored === 'string' ? JSON.parse(stored) : {};
}

function writeReceipt(key: string, value?: Receipt | Intent) {
  const receipts = readReceipts();
  if (value) receipts[key] = value;
  else delete receipts[key];
  Storage.set(Keys.RGB_ISSUANCE_RECEIPTS, JSON.stringify(receipts));
}

async function findOrIssue(
  key: string,
  issue: (intent?: Intent) => Promise<IssuanceResponse | undefined>,
  { prepare, recovery }: IssuanceOptions,
) {
  const active = nativeIssuances.get(key);
  if (active) return active;

  const pending = (async () => {
    const saved = readReceipts()[key];
    if (saved && 'previousAssetIds' in saved) {
      const recovered = await recovery?.findIssuedAsset(saved);
      if (!recovered) {
        throw new Error(
          'An earlier issuance is unresolved. Check your assets before retrying.',
        );
      }
      writeReceipt(key, recovered);
      return recovered;
    }
    if (saved) return saved;

    const intent = await recovery?.snapshot();
    await prepare?.();
    // Native issuance may finish before JavaScript receives the asset ID.
    if (intent) writeReceipt(key, intent);
    try {
      const response = await issue(intent);
      if (response?.assetId) {
        const { assetId, name, collectionId } = response;
        writeReceipt(key, { assetId, name, collectionId });
      } else if (intent && isIssuanceAllocationResult(response)) {
        writeReceipt(key);
      }
      return response;
    } catch (error) {
      if (intent && isIssuanceAllocationError(error)) writeReceipt(key);
      throw error;
    }
  })();
  nativeIssuances.set(key, pending);
  try {
    return await pending;
  } finally {
    nativeIssuances.delete(key);
  }
}

export async function issueWithRegistrationReceipt<
  T extends { assetId: string; registrationUnconfirmed: boolean },
>(
  key: string,
  issue: (intent?: Intent) => Promise<IssuanceResponse | undefined>,
  register: (issued: Receipt) => Promise<T>,
  options: IssuanceOptions = {},
): Promise<T | FailedIssuance | undefined> {
  const response = await findOrIssue(key, issue, options);
  if (!response?.assetId) return response as FailedIssuance | undefined;

  const result = await register({ ...response, assetId: response.assetId });
  if (
    !result.registrationUnconfirmed &&
    readReceipts()[key]?.assetId === result.assetId
  ) {
    writeReceipt(key);
  }
  return result;
}
