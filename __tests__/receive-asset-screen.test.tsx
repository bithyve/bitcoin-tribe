import React from 'react';
import { afterEach, expect, it, jest } from '@jest/globals';
import { useRoute } from '@react-navigation/native';
import { useQuery } from '@realm/react';
import { QueryClient, QueryClientProvider } from 'react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ShowQRCode from 'src/components/ShowQRCode';
import Toast from 'src/components/Toast';
import useRgbWallets from 'src/hooks/useRgbWallets';
import AppType from 'src/models/enums/AppType';
import ReceiveAssetScreen from 'src/screens/receiveasset/ReceiveAssetScreen';
import { ApiHandler } from 'src/services/handler/apiHandler';

const mockNavigation = { isFocused: jest.fn(() => true), goBack: jest.fn() };
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: jest.fn(),
}));
jest.mock('@realm/react', () => ({ useQuery: jest.fn() }));
jest.mock('react-native-mmkv', () => ({ useMMKVBoolean: () => [false] }));
jest.mock('react-native-paper/lib/module/core/theming', () => ({
  useTheme: () => ({ colors: {} }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0 }),
}));
jest.mock('src/components/AppHeader', () => () => null);
jest.mock('src/components/FooterNote', () => () => null);
jest.mock('src/components/InProgessPopupContainer', () => () => null);
jest.mock('src/components/ResponsePopupContainer', () => () => null);
jest.mock('src/components/ScreenContainer', () => 'ScreenContainer');
jest.mock('src/components/ShowQRCode', () => () => null);
jest.mock('src/components/Toast', () => jest.fn());
jest.mock('src/constants/responsive', () => ({ hp: Number, wp: Number }));
jest.mock('src/contexts/LocalizationContext', () => ({
  LocalizationContext: require('react').createContext({
    translations: { assets: {}, common: {}, receciveScreen: {}, wallet: {} },
    formatString: () => '',
  }),
}));
jest.mock('src/hooks/useRgbWallets', () => jest.fn());
jest.mock(
  'src/screens/receive/components/ReceiveQrClipBoard',
  () => () => null,
);
jest.mock('src/services/handler/apiHandler', () => ({
  ApiHandler: {
    receiveAsset: jest.fn(),
    receiveAssetOnLN: jest.fn(),
    backup: jest.fn(),
  },
}));
jest.mock('src/storage', () => ({ Keys: { THEME_MODE: 'themeMode' } }));

const queryClient = new QueryClient();
let screen: ReactTestRenderer;

async function mountScreen() {
  await act(async () => {
    screen = create(
      <QueryClientProvider client={queryClient}>
        <ReceiveAssetScreen />
      </QueryClientProvider>,
    );
  });
}

afterEach(async () => {
  await act(async () => screen?.unmount());
  queryClient.clear();
  jest.clearAllMocks();
});

it('creates one on-chain invoice, keeps the linked request, and displays it with a Watchtower warning', async () => {
  jest.mocked(useRoute).mockReturnValue({
    key: 'receive-screen',
    name: 'ReceiveAsset',
    params: {
      assetId: 'test-asset',
      amount: 17,
      invoiceExpiry: 3600,
      useWatchTower: true,
    },
  });
  jest
    .mocked(useQuery)
    .mockReturnValue([{ appType: AppType.ON_CHAIN }] as never);
  jest.mocked(useRgbWallets).mockReturnValue({
    wallets: [
      {
        utxos: [
          { utxo: { colorable: true }, rgbAllocations: [], pendingBlinded: 1 },
        ],
        receiveData: { invoice: 'earlier-invoice' },
      },
    ] as unknown as ReturnType<typeof useRgbWallets>['wallets'],
  });
  let resolveInvoice: (
    value: Awaited<ReturnType<typeof ApiHandler.receiveAsset>>,
  ) => void;
  jest.mocked(ApiHandler.receiveAsset).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        resolveInvoice = resolve;
      }),
  );

  await mountScreen();
  expect(screen.root.findAllByType(ShowQRCode)).toHaveLength(0);
  expect(ApiHandler.receiveAsset).toHaveBeenCalledTimes(1);
  expect(ApiHandler.receiveAsset).toHaveBeenCalledWith({
    assetId: 'test-asset',
    amount: 17,
    linkedAsset: 'test-asset',
    linkedAmount: 17,
    expiry: 3600,
    blinded: true,
    useWatchTower: true,
    reserveUtxos: true,
  });

  await act(async () => {
    resolveInvoice({
      invoice: 'issued-invoice',
      watchTowerWarning: 'Watchtower unavailable',
    });
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(screen.root.findByType(ShowQRCode).props.value).toBe('issued-invoice');
  expect(ApiHandler.receiveAsset).toHaveBeenCalledTimes(1);
  expect(ApiHandler.backup).toHaveBeenCalledTimes(1);
  expect(Toast).toHaveBeenCalledWith('Watchtower unavailable', true);
});

it('requests only a Lightning invoice when that mode is selected', async () => {
  jest.mocked(useRoute).mockReturnValue({
    key: 'receive-screen',
    name: 'ReceiveAsset',
    params: { selectedType: 'lightning' },
  });
  jest
    .mocked(useQuery)
    .mockReturnValue([{ appType: AppType.NODE_CONNECT }] as never);
  jest.mocked(useRgbWallets).mockReturnValue({ wallets: [] });
  jest
    .mocked(ApiHandler.receiveAssetOnLN)
    .mockResolvedValueOnce({ invoice: 'lightning-invoice' });

  await mountScreen();
  await act(async () => new Promise(resolve => setTimeout(resolve, 0)));

  expect(ApiHandler.receiveAsset).not.toHaveBeenCalled();
  expect(ApiHandler.receiveAssetOnLN).toHaveBeenCalledTimes(1);
  expect(screen.root.findByType(ShowQRCode).props.value).toBe(
    'lightning-invoice',
  );
});

it('does not navigate away from the next screen when invoice creation fails late', async () => {
  jest.mocked(useRoute).mockReturnValue({
    key: 'receive-screen',
    name: 'ReceiveAsset',
    params: { assetId: 'test-asset', amount: 17 },
  });
  jest.mocked(useQuery).mockReturnValue([
    { appType: AppType.ON_CHAIN },
  ] as never);
  jest.mocked(useRgbWallets).mockReturnValue({ wallets: [] });
  let rejectInvoice: (error: Error) => void;
  jest.mocked(ApiHandler.receiveAsset).mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectInvoice = reject;
      }),
  );
  await mountScreen();
  expect(ApiHandler.receiveAsset).toHaveBeenCalledTimes(1);

  mockNavigation.isFocused.mockReturnValueOnce(false);
  await act(async () => {
    screen.unmount();
    screen = undefined;
    rejectInvoice(new Error('Disconnected'));
    await new Promise(resolve => setTimeout(resolve, 0));
  });

  expect(mockNavigation.goBack).not.toHaveBeenCalled();
  expect(Toast).not.toHaveBeenCalled();
});
