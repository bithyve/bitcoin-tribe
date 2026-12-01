import { expect, it, jest } from '@jest/globals';
import {
  beginAssetIssuance,
  finishIssuedAsset,
  issueWithUtxoRetry,
  requireRgbIssuanceAmount,
} from '../src/services/rgb/assetIssuance';

it('requires a positive integer supply the native bridge can represent exactly', () => {
  expect(requireRgbIssuanceAmount('3000000000')).toBe(3000000000);
  expect(requireRgbIssuanceAmount('9007199254740991')).toBe(
    Number.MAX_SAFE_INTEGER,
  );
  expect(() => requireRgbIssuanceAmount('9007199254740993')).toThrow(RangeError);
  expect(() => requireRgbIssuanceAmount(0)).toThrow(RangeError);
});

it('accepts one issue tap while native issuance and the success screen are pending', async () => {
  const issuing = { current: false };
  const nativeIssue = jest.fn<() => Promise<{ assetId: string }>>();
  let resolveIssue: (issued: { assetId: string }) => void;
  nativeIssue.mockReturnValue(
    new Promise(resolve => {
      resolveIssue = resolve;
    }),
  );
  const pressIssue = async () => {
    if (beginAssetIssuance(issuing)) return nativeIssue();
    return undefined;
  };

  const pending = pressIssue();
  await expect(pressIssue()).resolves.toBeUndefined();
  resolveIssue({ assetId: 'issued-rgb-id' });
  await expect(pending).resolves.toEqual({ assetId: 'issued-rgb-id' });
  await expect(pressIssue()).resolves.toBeUndefined();
  expect(nativeIssue).toHaveBeenCalledTimes(1);
});

it.each(['timeout', 'not registered'])(
  'retains the issued asset after a registry %s',
  async problem => {
    const nativeIssue = jest.fn(async () => ({ assetId: 'issued-rgb-id' }));
    const createUtxos = jest.fn(async () => true);
    const register = jest.fn(async () => {
      if (problem === 'timeout')
        throw new Error('Relay timed out after issuance');
      return false;
    });

    await expect(
      issueWithUtxoRetry(async () => {
        const issued = await nativeIssue();
        return finishIssuedAsset(issued, register);
      }, createUtxos),
    ).resolves.toEqual({
      assetId: 'issued-rgb-id',
      registrationUnconfirmed: true,
    });
    expect(nativeIssue).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledTimes(1);
    expect(createUtxos).not.toHaveBeenCalled();
  },
);

it('retains the loaded collection when registration finishes', async () => {
  const collection = { _id: 'collection-id', assetId: 'issued-rgb-id' };
  const issued = {
    assetId: collection.assetId,
    collectionId: collection._id,
    collection: undefined as typeof collection | undefined,
  };

  await expect(
    finishIssuedAsset(issued, async () => {
      await Promise.resolve();
      issued.collection = collection;
      return true;
    }),
  ).resolves.toEqual({
    assetId: collection.assetId,
    collectionId: collection._id,
    collection,
    registrationUnconfirmed: false,
  });
});

it('reserves sats and retries issuance once after an explicit allocation failure', async () => {
  const error = Object.assign(new Error('No allocation slots'), {
    code: 'InsufficientAllocationSlots',
  });
  const issue = jest
    .fn<() => Promise<{ assetId: string }>>()
    .mockRejectedValue(error);
  const createUtxos = jest.fn(async () => true);

  await expect(issueWithUtxoRetry(issue, createUtxos)).rejects.toBe(error);
  expect(issue).toHaveBeenCalledTimes(2);
  expect(createUtxos).toHaveBeenCalledTimes(1);
});

it('surfaces an ambiguous issuance failure without retrying', async () => {
  const error = new Error('Response timed out');
  const issue = jest
    .fn<() => Promise<{ assetId: string }>>()
    .mockRejectedValue(error);
  const createUtxos = jest.fn(async () => true);

  await expect(issueWithUtxoRetry(issue, createUtxos)).rejects.toBe(error);
  expect(issue).toHaveBeenCalledTimes(1);
  expect(createUtxos).not.toHaveBeenCalled();
});
