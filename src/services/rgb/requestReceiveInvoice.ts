export class InvoiceUtxoError extends Error {
  constructor(readonly reason?: unknown) {
    super('Unable to create UTXOs for the invoice');
  }
}

function getErrorCode(error: unknown) {
  if (!error || typeof error !== 'object' || !('code' in error)) {
    return undefined;
  }
  const { code } = error;
  return code && typeof code === 'object' && 'type' in code ? code.type : code;
}

export function isInsufficientInvoiceSats(error: unknown) {
  return (
    getErrorCode(error) === 'InsufficientBitcoins' ||
    (error instanceof Error && error.message === 'Insufficient sats for RGB')
  );
}

type ReceiveInvoiceResponse = {
  invoice?: string;
  error?: string;
  errorCode?: unknown;
};

export async function requestReceiveInvoice<T extends ReceiveInvoiceResponse>({
  assetId,
  amount,
  blinded,
  reserveUtxos,
  createUtxos,
  receive,
}: {
  assetId: string | null;
  amount: number;
  blinded: boolean;
  reserveUtxos: boolean;
  createUtxos: () => Promise<boolean>;
  receive: (assetId: string | null, amount: number) => Promise<T>;
}): Promise<T & { invoice: string }> {
  let utxosAttempted = false;
  const reserve = async () => {
    utxosAttempted = true;
    let created: boolean;
    try {
      created = await createUtxos();
    } catch (error) {
      throw new InvoiceUtxoError(error);
    }
    if (!created) {
      throw new InvoiceUtxoError();
    }
  };

  if (blinded && reserveUtxos) {
    await reserve();
  }

  // Each retry uses up either the one reservation or the specific asset fallback.
  for (;;) {
    try {
      const response = await receive(assetId, amount);
      if (response?.error) {
        throw Object.assign(new Error(response.error), {
          code: response.errorCode,
        });
      }
      if (!response?.invoice) {
        throw new Error('No invoice returned');
      }
      return { ...response, invoice: response.invoice };
    } catch (error) {
      if (assetId && getErrorCode(error) === 'AssetNotFound') {
        assetId = null;
        amount = 0;
      } else if (
        blinded &&
        !utxosAttempted &&
        (getErrorCode(error) === 'InsufficientAllocationSlots' ||
          isInsufficientInvoiceSats(error))
      ) {
        await reserve();
      } else {
        throw error;
      }
    }
  }
}
