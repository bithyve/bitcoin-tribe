import React from 'react';
import { AppState } from 'react-native';
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import renderer, { act } from 'react-test-renderer';
import { useRoute } from '@react-navigation/native';
import { useQuery } from '@realm/react';
import Toast from 'src/components/Toast';
import AppType from 'src/models/enums/AppType';
import SendAssetScreen from 'src/screens/assets/SendAssetScreen';
import { ApiHandler } from 'src/services/handler/apiHandler';
import { TxPriority } from 'src/services/wallets/enums';
import { Storage } from 'src/storage';
import { RealmSchema } from 'src/storage/enum';
import config from 'src/utils/config';

jest.mock('@react-navigation/native', () => {
  const navigation = { isFocused: () => true };
  return { useNavigation: () => navigation, useRoute: jest.fn() };
});
jest.mock('@react-native-clipboard/clipboard', () => ({}));
jest.mock('@realm/react', () => ({ useQuery: jest.fn() }));
jest.mock('react-native-mmkv', () => ({
  useMMKVBoolean: () => [false],
  useMMKVString: () => [JSON.stringify({
    TESTNET4: {
      low: { feePerByte: 2, estimatedBlocks: 10 },
      high: { feePerByte: 12, estimatedBlocks: 1 },
    },
  })],
}));
jest.mock('react-native-paper/lib/module/core/theming', () => ({
  useTheme: () => ({ colors: {} }),
}));
jest.mock('react-native-paper/lib/module/components/Modal', () => () => null);
jest.mock('react-native-paper/lib/module/components/Portal/Portal', () => 'Portal');
jest.mock('react-native-paper/lib/module/components/Switch/Switch', () => 'Switch');
jest.mock('react-query', () => ({ useMutation: () => ({ mutate: () => {} }) }));
jest.mock('orbis1-sdk-rn', () => ({
  createFeeCalculator: () => ({ estimateFeeInAsset: () => ({ feeUsd: 0.2 }) }),
  RgbLibErrors: { InsufficientAllocationSlots: 'InsufficientAllocationSlots' },
}));
jest.mock('src/assets/images/clearIcon.svg', () => 'ClearIcon');
jest.mock('src/assets/images/clearIcon_light.svg', () => 'ClearIconLight');
jest.mock('src/assets/images/infoIcon.svg', () => 'InfoIcon');
jest.mock('src/assets/images/infoIcon_light.svg', () => 'InfoIconLight');
jest.mock('src/components/AppHeader', () => 'AppHeader');
jest.mock('src/components/AppText', () => 'AppText');
jest.mock('src/components/AppTouchable', () => 'AppTouchable');
jest.mock('src/components/AssetIcon', () => 'AssetIcon');
jest.mock('src/components/Buttons', () => 'Buttons');
jest.mock('src/components/GradientView', () => 'GradientView');
jest.mock('src/components/KeyboardAvoidView', () => 'KeyboardAvoidView');
jest.mock('src/components/ModalContainer', () => 'ModalContainer');
jest.mock('src/components/ModalLoading', () => 'ModalLoading');
jest.mock('src/components/ScreenContainer', () => 'ScreenContainer');
jest.mock('src/components/TextField', () => 'TextField');
jest.mock('src/components/Toast', () => jest.fn());
jest.mock('src/contexts/AppContext', () => ({
  AppContext: require('react').createContext({}),
}));
jest.mock('src/contexts/LocalizationContext', () => ({
  LocalizationContext: require('react').createContext({
    translations: {
      sendScreen: {},
      common: {},
      assets: { invoiceMisamatchMsg: 'Invoice is for a different asset' },
      wallet: {},
    },
  }),
}));
jest.mock('src/screens/assets/components/DonationTransferInfoModal', () => 'DonationTransferInfoModal');
jest.mock('src/screens/assets/components/SendAssetSuccess', () => 'SendAssetSuccess');
jest.mock('src/screens/send/components/FeePriorityButton', () => 'FeePriorityButton');
jest.mock('src/screens/send/components/PaymentMethodButton', () => ({
  __esModule: true,
  default: 'PaymentMethodButton',
  PaymentMethodType: { SATS: 'sats', DOLLARS: 'dollars' },
}));
jest.mock('src/services/analytics', () => ({ events: {}, logCustomEvent: jest.fn() }));
jest.mock('src/services/handler/apiHandler', () => ({
  ApiHandler: {
    createUtxos: jest.fn(),
    confirmGasFreeTransfer: jest.fn(),
    decodeInvoice: jest.fn(),
    findOnChainAssetSend: jest.fn(),
    isGasFreeAvailable: jest.fn(),
    requestGasFreeQuote: jest.fn(),
    sendAsset: jest.fn(),
  },
}));
jest.mock('src/storage', () => ({
  Keys: { RGB_SEND_ATTEMPTS: 'RGB_SEND_ATTEMPTS' },
  Storage: { get: jest.fn(), set: jest.fn() },
}));
jest.mock('src/storage/realm/dbManager', () => ({}));
jest.mock('src/utils/config', () => ({
  __esModule: true,
  default: { NETWORK_TYPE: 'TESTNET4', ENVIRONMENT: 'PRODUCTION' },
  APP_STAGE: { PRODUCTION: 'PRODUCTION' },
}));
jest.mock('src/utils/gasFreeTransactions', () => ({ saveGasFreeTransaction: jest.fn() }));

const initialAppState = AppState.currentState;
const allocationError = Object.assign(new Error('No free allocation slots'), {
  code: 'InsufficientAllocationSlots',
});
const route = {
  params: { assetId: 'test-asset', rgbInvoice: 'rgb-test', amount: '29' },
};
const asset = {
  assetId: 'test-asset',
  assetSchema: 'NIA',
  name: 'Test asset',
  precision: 2,
  balance: { spendable: '100' },
};
const decodedInvoice = {
  network: 'TESTNET4',
  recipientId: 'test-recipient',
  transportEndpoints: ['test-endpoint'],
};

let screen;

const setWallet = (selectedAsset = asset, appType = AppType.ON_CHAIN) => {
  useQuery.mockImplementation(schema => {
    if (schema === RealmSchema.TribeApp) return [{ appType, publicId: 'test-wallet' }];
    return schema === RealmSchema.Coin ? [selectedAsset] : [];
  });
};

beforeEach(() => {
  const storage = new Map();
  Storage.get.mockImplementation(key => storage.get(key));
  Storage.set.mockImplementation((key, value) => storage.set(key, value));
  AppState.currentState = 'active';
  useRoute.mockReturnValue(route);
  setWallet();
  ApiHandler.decodeInvoice.mockResolvedValue(decodedInvoice);
});

afterEach(async () => {
  await act(async () => screen?.unmount());
  AppState.currentState = initialAppState;
  config.ENVIRONMENT = 'PRODUCTION';
  jest.resetAllMocks();
});

const openConfirmation = async () => {
  await act(async () => { screen = renderer.create(<SendAssetScreen />); });
  const highFee = screen.root.findAllByType('FeePriorityButton')
    .find(button => button.props.priority === TxPriority.HIGH);
  await act(async () => highFee.props.setSelectedPriority());
  await act(async () => screen.root.findByType('Buttons').props.primaryOnPress());
  return screen.root.findByType('SendAssetSuccess').props;
};

it('submits the exact amount and fee shown in confirmation only once', async () => {
  ApiHandler.sendAsset.mockResolvedValue({ txid: 'test-transaction' });
  const { amount, feeRate, onPress } = await openConfirmation();
  expect(amount).toBe('0.29');
  expect(Number(feeRate)).toBe(12);
  await act(async () => { await Promise.all([onPress(), onPress()]); });
  await act(async () => onPress());

  expect(ApiHandler.sendAsset).toHaveBeenCalledWith(expect.objectContaining({
    feeRate: 12,
    amount: 29,
  }));
  expect(ApiHandler.decodeInvoice).toHaveBeenCalledTimes(1);
  expect(ApiHandler.sendAsset).toHaveBeenCalledTimes(1);
});

it('prepares outputs and retries only once after a native pre-submission allocation error', async () => {
  ApiHandler.sendAsset.mockRejectedValue(allocationError);
  ApiHandler.createUtxos.mockResolvedValue(true);
  const { onPress } = await openConfirmation();
  await act(async () => onPress());

  expect(ApiHandler.createUtxos).toHaveBeenCalledTimes(1);
  expect(ApiHandler.sendAsset).toHaveBeenCalledTimes(2);
  expect(ApiHandler.sendAsset.mock.calls[1]).toEqual(ApiHandler.sendAsset.mock.calls[0]);
});

it('leaves uncertain submission outcomes for history reconciliation', async () => {
  ApiHandler.sendAsset.mockRejectedValue(new Error('Connection lost'));
  const { onPress } = await openConfirmation();
  await act(async () => onPress());

  expect(ApiHandler.sendAsset).toHaveBeenCalledTimes(1);
  expect(ApiHandler.createUtxos).not.toHaveBeenCalled();
  expect(Toast).toHaveBeenCalledWith(expect.stringContaining('Check your transfer history'), true);
});

it.each([
  'InsufficientBitcoins',
  'InsufficientAssignments',
  'InvalidFeeRate',
  'InvalidTransportEndpoints',
])(
  'allows a retry after the native wallet rejects %s before submission', async code => {
    ApiHandler.sendAsset
      .mockRejectedValueOnce(Object.assign(new Error(code), { code }))
      .mockResolvedValueOnce({ txid: 'fixture-tx' });
    const { onPress } = await openConfirmation();
    await act(async () => onPress());
    await act(async () => onPress());
    expect(ApiHandler.sendAsset).toHaveBeenCalledTimes(2);
    expect(ApiHandler.findOnChainAssetSend).not.toHaveBeenCalled();
    expect(ApiHandler.createUtxos).not.toHaveBeenCalled();
  },
);

it.each([
  ['blinded', 'fixture-blinded-recipient', 0],
  ['witness', 'fixture:wvout:recipient', 330],
])('reconciles a %s send after the native reply is lost', async (_, recipientId, witnessSats) => {
  ApiHandler.decodeInvoice.mockResolvedValue({ ...decodedInvoice, recipientId });
  const ledger = [];
  let spendable = 100;
  ApiHandler.sendAsset.mockImplementation(request => {
    ledger.push({
      recipientId: request.blindedUTXO,
      txid: 'fixture-tx',
      batchTransferIdx: 101,
      status: 'WAITING_CONFIRMATIONS',
    });
    spendable -= request.amount;
    return new Promise(() => {});
  });
  ApiHandler.findOnChainAssetSend.mockImplementation(async (_assetId, recipient) =>
    ledger.find(transfer => transfer.recipientId === recipient),
  );

  const first = await openConfirmation();
  await act(async () => { first.onPress(); });
  expect(ApiHandler.sendAsset).toHaveBeenCalledWith(expect.objectContaining({
    blindedUTXO: recipientId,
    witnessSats,
    amount: 29,
    feeRate: 12,
  }));
  await act(async () => screen.unmount());
  screen = undefined;

  const restarted = await openConfirmation();
  await act(async () => restarted.onPress());
  expect(ApiHandler.findOnChainAssetSend).toHaveBeenCalledWith(asset.assetId, recipientId);
  expect(Toast).toHaveBeenCalledWith('A transfer for this invoice is already in your transfer history.', true);
  expect(ApiHandler.sendAsset).toHaveBeenCalledTimes(1);
  expect(ApiHandler.createUtxos).not.toHaveBeenCalled();
  expect(ledger).toEqual([{
    recipientId,
    txid: 'fixture-tx',
    batchTransferIdx: 101,
    status: 'WAITING_CONFIRMATIONS',
  }]);
  expect(spendable).toBe(71);
});

it('blocks another send for an unresolved invoice even if its transfer history is unavailable', async () => {
  ApiHandler.sendAsset.mockRejectedValue(new Error('Connection lost'));
  ApiHandler.findOnChainAssetSend.mockRejectedValue(new Error('Wallet unavailable'));
  const { onPress } = await openConfirmation();
  await act(async () => onPress());
  await act(async () => onPress());
  expect(ApiHandler.sendAsset).toHaveBeenCalledTimes(1);
  expect(Toast).toHaveBeenCalledWith(expect.stringContaining('previous attempt for this invoice is unresolved'), true);
});

it('does not retry an unstructured service response about insufficient sats', async () => {
  setWallet(asset, AppType.NODE_CONNECT);
  ApiHandler.sendAsset.mockResolvedValue({ error: 'Insufficient sats for RGB' });
  const { onPress } = await openConfirmation();
  await act(async () => onPress());

  expect(ApiHandler.sendAsset).toHaveBeenCalledTimes(1);
  expect(ApiHandler.createUtxos).not.toHaveBeenCalled();
});

it('stops before retrying if the app leaves the foreground after output creation', async () => {
  ApiHandler.sendAsset.mockRejectedValue(allocationError);
  ApiHandler.createUtxos.mockImplementation(async () => {
    AppState.currentState = 'background';
    return true;
  });
  const { onPress } = await openConfirmation();
  await act(async () => onPress());

  expect(ApiHandler.createUtxos).toHaveBeenCalledTimes(1);
  expect(ApiHandler.sendAsset).toHaveBeenCalledTimes(1);
});

it('blocks submission of an amount that overflows the native number bridge', async () => {
  useRoute.mockReturnValue({ params: { ...route.params, amount: '9007199254740993' } });
  const { onPress } = await openConfirmation();
  expect(screen.root.findByType('Buttons').props.disabled).toBe(true);
  await act(async () => onPress());

  expect(ApiHandler.decodeInvoice).not.toHaveBeenCalled();
  expect(ApiHandler.sendAsset).not.toHaveBeenCalled();
});

it.each([
  [{ assetId: 'another-asset' }, 'Invoice is for a different asset'],
  [{ network: 'MAINNET' }, 'This invoice is not valid for the current network.'],
])('validates the invoice again before submission', async (change, message) => {
  ApiHandler.decodeInvoice.mockResolvedValue({ ...decodedInvoice, ...change });
  const { onPress } = await openConfirmation();
  await act(async () => onPress());

  expect(Toast).toHaveBeenCalledWith(message, true);
  expect(ApiHandler.sendAsset).not.toHaveBeenCalled();
});

it('quotes and sends the same exact amount for gas-free payment', async () => {
  config.ENVIRONMENT = 'DEVELOPMENT';
  setWallet({ ...asset, precision: 6 });
  const quote = { serviceFeeAmount: 3, expiresAt: Date.now() + 60_000 };
  ApiHandler.isGasFreeAvailable.mockReturnValue(true);
  ApiHandler.requestGasFreeQuote.mockResolvedValue(quote);
  ApiHandler.confirmGasFreeTransfer.mockResolvedValue({ txid: 'test-transaction' });

  await act(async () => { screen = renderer.create(<SendAssetScreen />); });
  await act(async () => screen.root.findByType('PaymentMethodButton').props.setPaymentMethod('dollars'));
  await act(async () => screen.root.findByType('Buttons').props.primaryOnPress());
  await act(async () => screen.root.findByType('SendAssetSuccess').props.onPress());

  expect(ApiHandler.requestGasFreeQuote).toHaveBeenCalledWith('test-wallet', 'test-asset', 29, 'rgb-test');
  expect(ApiHandler.confirmGasFreeTransfer).toHaveBeenCalledWith(
    expect.objectContaining({ transferAmount: 29, recipientInvoice: 'rgb-test' }),
    quote,
  );
  expect(ApiHandler.sendAsset).not.toHaveBeenCalled();
  expect(ApiHandler.createUtxos).not.toHaveBeenCalled();
});
