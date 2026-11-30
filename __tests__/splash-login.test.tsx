import React from 'react';
import { expect, it, jest } from '@jest/globals';
import { act, create } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from 'react-query';
import LottieView from 'lottie-react-native';
import { useMMKVString } from 'react-native-mmkv';
import Splash from '../src/screens/splash/Splash';
import { ApiHandler } from '../src/services/handler/apiHandler';
import { NavigationRoutes } from '../src/navigation/NavigationRoutes';

jest.mock('lottie-react-native', () => () => null);
jest.mock('react-native-paper', () => ({ useTheme: () => ({}) }));
jest.mock('react-native-mmkv', () => ({
  useMMKVBoolean: () => [false],
  useMMKVString: jest.fn(),
}));
jest.mock('../src/contexts/AppContext', () => ({
  AppContext: require('react').createContext({
    setKey: jest.fn(),
    setAppType: jest.fn(),
  }),
}));
jest.mock('../src/contexts/LocalizationContext', () => ({
  LocalizationContext: require('react').createContext({
    translations: { assets: {}, common: {} },
  }),
}));
jest.mock('../src/storage', () => ({
  Keys: { APPID: 'APPID', PIN_METHOD: 'PIN_METHOD', SETUPAPP: 'SETUPAPP' },
  Storage: {
    get: (key: string) => (key === 'APPID' ? 'restored-wallet' : undefined),
  },
}));
jest.mock('../src/storage/realm/dbManager', () => ({
  getObjectByIndex: () => ({ appType: 'ON_CHAIN' }),
}));
jest.mock('../src/services/handler/apiHandler', () => ({
  ApiHandler: { login: jest.fn() },
}));

it('waits for the restored wallet login when the splash animation ends first', async () => {
  jest
    .mocked(useMMKVString)
    .mockImplementation(key => [
      key === 'APPID' ? 'restored-wallet' : 'DEFAULT',
      jest.fn(),
    ]);
  let resolveLogin: (
    value: Awaited<ReturnType<typeof ApiHandler.login>>,
  ) => void;
  jest.mocked(ApiHandler.login).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        resolveLogin = resolve;
      }),
  );
  const navigation = { replace: jest.fn() };
  const client = new QueryClient();
  let renderer: ReturnType<typeof create>;
  await act(() => {
    renderer = create(
      <QueryClientProvider client={client}>
        <Splash navigation={navigation} />
      </QueryClientProvider>,
    );
  });

  await act(async () => {
    renderer.root.findByType(LottieView).props.onAnimationFinish();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(ApiHandler.login).toHaveBeenCalledTimes(1);
  expect(navigation.replace).not.toHaveBeenCalled();

  await act(async () => {
    resolveLogin({ key: 'restored-wallet-key', isWalletOnline: false });
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(navigation.replace).toHaveBeenCalledTimes(1);
  expect(navigation.replace).toHaveBeenCalledWith(NavigationRoutes.APPSTACK);
  await act(() => renderer.unmount());
  client.clear();
});
