import { describe, expect, it, jest } from '@jest/globals';
import { hasEligibleInvoiceUtxo } from '../src/screens/receiveasset/hasEligibleInvoiceUtxo';
import {
  InvoiceUtxoError,
  isInsufficientInvoiceSats,
  requestReceiveInvoice,
} from '../src/services/rgb/requestReceiveInvoice';

const unspent = {
  utxo: {
    btcAmount: 1000,
    colorable: true,
    exists: true,
    outpoint: { txid: 'test-transaction', vout: 0 },
  },
  rgbAllocations: [],
  pendingBlinded: 0,
};

describe('eligible UTXOs for blinded reception', () => {
  it('excludes pending blinded reservations and allocations', () => {
    expect(
      hasEligibleInvoiceUtxo([
        JSON.stringify({ ...unspent, pendingBlinded: 1 }),
        {
          ...unspent,
          rgbAllocations: [{ amount: 1, assetId: 'test-asset', settled: true }],
        },
        { ...unspent, utxo: { ...unspent.utxo, colorable: false } },
      ]),
    ).toBe(false);
  });

  it('accepts an unreserved output in Realm alongside a malformed entry', () => {
    expect(hasEligibleInvoiceUtxo(['invalid', JSON.stringify(unspent)])).toBe(
      true,
    );
  });
});

describe('RGB invoice request retries', () => {
  const response = { invoice: 'test-invoice', recipientId: 'test-recipient' };
  const options = {
    assetId: 'test-asset',
    amount: 17,
    blinded: true,
    reserveUtxos: false,
  };

  it('reuses the requested asset and amount when native code reports no allocation slots', async () => {
    const createUtxos = jest.fn(async () => true);
    const receive = jest
      .fn(async (_assetId: string | null, _amount: number) => response)
      .mockRejectedValueOnce(
        Object.assign(new Error('No slots'), {
          code: 'InsufficientAllocationSlots',
        }),
      );

    await expect(
      requestReceiveInvoice({ ...options, createUtxos, receive }),
    ).resolves.toEqual(response);
    expect(createUtxos).toHaveBeenCalledTimes(1);
    expect(receive).toHaveBeenCalledTimes(2);
    expect(receive).toHaveBeenNthCalledWith(1, 'test-asset', 17);
    expect(receive).toHaveBeenNthCalledWith(2, 'test-asset', 17);
  });

  it('uses the existing generic fallback for an unknown asset after reserving UTXOs once', async () => {
    const createUtxos = jest.fn(async () => true);
    const receive = jest
      .fn<
        (
          assetId: string | null,
          amount: number,
        ) => Promise<{ invoice?: string; error?: string; errorCode?: unknown }>
      >()
      .mockResolvedValueOnce({
        error: 'Unknown asset',
        errorCode: { type: 'AssetNotFound' },
      })
      .mockResolvedValueOnce(response);

    await expect(
      requestReceiveInvoice({
        ...options,
        reserveUtxos: true,
        createUtxos,
        receive,
      }),
    ).resolves.toEqual(response);
    expect(createUtxos).toHaveBeenCalledTimes(1);
    expect(receive).toHaveBeenNthCalledWith(1, 'test-asset', 17);
    expect(receive).toHaveBeenNthCalledWith(2, null, 0);
  });

  it('surfaces a second allocation failure instead of creating another UTXO transaction', async () => {
    const createUtxos = jest.fn(async () => true);
    const receive = jest.fn(async () => ({
      error: 'No slots',
      errorCode: 'InsufficientAllocationSlots',
    }));

    await expect(
      requestReceiveInvoice({ ...options, createUtxos, receive }),
    ).rejects.toThrow('No slots');
    expect(createUtxos).toHaveBeenCalledTimes(1);
    expect(receive).toHaveBeenCalledTimes(2);
  });

  it('keeps the UTXO failure reason and does not request an invoice after failed reservation', async () => {
    const error = Object.assign(new Error('No sats'), {
      code: 'InsufficientBitcoins',
    });
    const createUtxos = jest
      .fn<() => Promise<boolean>>()
      .mockRejectedValue(error);
    const receive = jest.fn(async () => response);

    await expect(
      requestReceiveInvoice({
        ...options,
        reserveUtxos: true,
        createUtxos,
        receive,
      }),
    ).rejects.toBeInstanceOf(InvoiceUtxoError);
    expect(isInsufficientInvoiceSats(error)).toBe(true);
    expect(receive).not.toHaveBeenCalled();
  });

  it('can create a witness invoice without reserved UTXOs', async () => {
    const createUtxos = jest.fn(async () => true);
    const receive = jest.fn(async () => response);

    await expect(
      requestReceiveInvoice({
        ...options,
        blinded: false,
        reserveUtxos: true,
        createUtxos,
        receive,
      }),
    ).resolves.toEqual(response);
    expect(createUtxos).not.toHaveBeenCalled();
    expect(receive).toHaveBeenCalledTimes(1);
  });
});
