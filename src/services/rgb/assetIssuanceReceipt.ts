import { SHA256 } from 'crypto-js';
import { Keys, Storage } from 'src/storage';

type IssuanceResponse = {
  assetId?: string;
  name?: string;
  collectionId?: string;
  error?: string;
};

type Receipt = IssuanceResponse & { assetId: string };
type FailedIssuance = IssuanceResponse & { assetId?: undefined };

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

function readReceipts(): Record<string, Receipt> {
  const stored = Storage.get(Keys.RGB_ISSUANCE_RECEIPTS);
  return typeof stored === 'string' ? JSON.parse(stored) : {};
}

async function findOrIssue(
  key: string,
  issue: () => Promise<IssuanceResponse | undefined>,
) {
  const saved = readReceipts()[key];
  if (saved) return saved;

  const active = nativeIssuances.get(key);
  if (active) return active;

  const pending = issue().then(response => {
    if (response?.assetId) {
      const receipts = readReceipts();
      const { assetId, name, collectionId } = response;
      receipts[key] = { assetId, name, collectionId };
      // Store the native ID before synchronization or registration can suspend.
      Storage.set(Keys.RGB_ISSUANCE_RECEIPTS, JSON.stringify(receipts));
    }
    return response;
  });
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
  issue: () => Promise<IssuanceResponse | undefined>,
  register: (issued: Receipt) => Promise<T>,
): Promise<T | FailedIssuance | undefined> {
  const response = await findOrIssue(key, issue);
  if (!response?.assetId) return response as FailedIssuance | undefined;

  const result = await register({ ...response, assetId: response.assetId });
  if (!result.registrationUnconfirmed) {
    const receipts = readReceipts();
    if (receipts[key]?.assetId === result.assetId) {
      delete receipts[key];
      Storage.set(Keys.RGB_ISSUANCE_RECEIPTS, JSON.stringify(receipts));
    }
  }
  return result;
}
