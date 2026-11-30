import React from 'react';
import { afterEach, expect, it, jest } from '@jest/globals';
import { useIsFocused } from '@react-navigation/native';
import { useQuery } from '@realm/react';
import { QueryClient, QueryClientProvider } from 'react-query';
import renderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import useWallets from 'src/hooks/useWallets';
import AppType from 'src/models/enums/AppType';
import WalletTransactionList from 'src/screens/wallet/components/WalletTransactionList';
import { ApiHandler } from 'src/services/handler/apiHandler';

jest.mock('@react-navigation/native', () => ({ useIsFocused: jest.fn() }));
jest.mock('@realm/react', () => ({ useQuery: jest.fn() }));
jest.mock('react-native/Libraries/Lists/FlatList', () => ({ default: 'FlatList' }));
jest.mock('react-native-mmkv', () => ({ useMMKVBoolean: () => [false] }));
jest.mock('react-native-paper/lib/module/core/theming', () => ({
  useTheme: () => ({ colors: {} }),
}));
jest.mock('src/assets/images/noTransaction.svg', () => () => null);
jest.mock('src/assets/images/noTransaction_light.svg', () => () => null);
jest.mock('src/components/EmptyStateView', () => () => null);
jest.mock('src/components/LoadingSpinner', () => () => null);
jest.mock('src/components/RefreshControlView', () => () => null);
jest.mock('src/components/Toast', () => () => {});
jest.mock('src/contexts/LocalizationContext', () => ({
  LocalizationContext: require('react').createContext({
    translations: { wallet: {} },
  }),
}));
jest.mock('src/hooks/useWallets', () => jest.fn());
jest.mock('src/screens/wallet/components/WalletTransactions', () => () => null);
jest.mock('src/services/handler/apiHandler', () => ({
  ApiHandler: { refreshWallets: jest.fn() },
}));
jest.mock('src/storage', () => ({ Keys: { THEME_MODE: 'themeMode' } }));

const initialWallet = {
  id: 'test-wallet',
} as ReturnType<typeof useWallets>['wallets'][number];
const pending = {
  txid: 'test-transaction',
  amount: 100,
  confirmations: 0,
  inputs: [],
  outputs: [],
};
const queryClient = new QueryClient();
let screen: ReactTestRenderer;

const updateScreen = async (focused: boolean, autoRefresh?: boolean) => {
  jest.mocked(useIsFocused).mockReturnValue(focused);
  const tree = (
    <QueryClientProvider client={queryClient}>
      <WalletTransactionList transactions={[pending]} autoRefresh={autoRefresh} />
    </QueryClientProvider>
  );
  await act(async () => {
    if (screen) {
      screen.update(tree);
    } else {
      screen = renderer.create(tree);
    }
  });
};

afterEach(async () => {
  await act(async () => screen?.unmount());
  screen = undefined;
  queryClient.clear();
  jest.clearAllMocks();
});

it('refreshes Bitcoin history on entry and refocus using the latest wallet snapshot', async () => {
  jest.mocked(useQuery).mockReturnValue([{ appType: AppType.ON_CHAIN }] as never);
  jest.mocked(useWallets).mockReturnValue({ wallets: [initialWallet] });

  await updateScreen(true);
  expect(ApiHandler.refreshWallets).toHaveBeenCalledTimes(1);
  expect(ApiHandler.refreshWallets).toHaveBeenLastCalledWith({
    wallets: [initialWallet],
    metaData: null,
  });

  const updatedWallet = { ...initialWallet, notes: 'updated snapshot' };
  jest.mocked(useWallets).mockReturnValue({ wallets: [updatedWallet] });
  await updateScreen(true);
  await updateScreen(false);
  expect(ApiHandler.refreshWallets).toHaveBeenCalledTimes(1);

  await updateScreen(true);
  expect(ApiHandler.refreshWallets).toHaveBeenCalledTimes(2);
  expect(ApiHandler.refreshWallets).toHaveBeenLastCalledWith({
    wallets: [updatedWallet],
    metaData: null,
  });
});

it('honors explicit opt-out and preserves the default for node-connected history', async () => {
  jest.mocked(useQuery).mockReturnValue([{ appType: AppType.ON_CHAIN }] as never);
  jest.mocked(useWallets).mockReturnValue({ wallets: [initialWallet] });

  await updateScreen(true, false);
  expect(ApiHandler.refreshWallets).not.toHaveBeenCalled();

  jest.mocked(useQuery).mockReturnValue([{ appType: AppType.NODE_CONNECT }] as never);
  await updateScreen(true);
  expect(ApiHandler.refreshWallets).not.toHaveBeenCalled();
});
