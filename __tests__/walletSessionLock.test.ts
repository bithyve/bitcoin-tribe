import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AppState, AppStateStatus } from 'react-native';
import PinMethod from '../src/models/enums/PinMethod';
import {
  subscribeToWalletSessionLock,
  WALLET_SESSION_TIMEOUT_MS,
} from '../src/navigation/walletSessionLock';

jest.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: jest.fn(),
  },
}));

describe('wallet session expiry', () => {
  let changeAppState: (state: AppStateStatus) => void;
  const remove = jest.fn();
  const onExpire = jest.fn();
  const addEventListener = jest.mocked(AppState.addEventListener);

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(1_000_000);
    AppState.currentState = 'active';
    addEventListener.mockImplementation((_event, listener) => {
      changeAppState = listener;
      return { remove };
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it.each([PinMethod.PIN, PinMethod.BIOMETRIC])(
    'expires a %s session on resume at the inactivity threshold',
    pinMethod => {
      subscribeToWalletSessionLock(pinMethod, onExpire);

      changeAppState('inactive');
      jest.advanceTimersByTime(1000);
      changeAppState('background');
      jest.advanceTimersByTime(WALLET_SESSION_TIMEOUT_MS - 1000);
      changeAppState('inactive');
      expect(onExpire).not.toHaveBeenCalled();

      changeAppState('active');
      changeAppState('active');
      expect(onExpire).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps separate short background periods from adding up', () => {
    subscribeToWalletSessionLock(PinMethod.PIN, onExpire);

    changeAppState('background');
    jest.advanceTimersByTime(WALLET_SESSION_TIMEOUT_MS - 1);
    changeAppState('active');
    changeAppState('background');
    jest.advanceTimersByTime(WALLET_SESSION_TIMEOUT_MS - 1);
    changeAppState('active');

    expect(onExpire).not.toHaveBeenCalled();
  });

  it('handles a subscription created while the app is inactive', () => {
    AppState.currentState = 'background';
    subscribeToWalletSessionLock(PinMethod.PIN, onExpire);

    jest.advanceTimersByTime(WALLET_SESSION_TIMEOUT_MS);
    changeAppState('active');

    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('expires the session when the device clock moves backwards', () => {
    subscribeToWalletSessionLock(PinMethod.PIN, onExpire);
    changeAppState('background');

    jest.setSystemTime(Date.now() - 1000);
    changeAppState('active');

    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it.each([PinMethod.DEFAULT, undefined])(
    'keeps auto-login behavior for %s',
    pinMethod => {
      expect(subscribeToWalletSessionLock(pinMethod, onExpire)).toBeUndefined();
      expect(addEventListener).not.toHaveBeenCalled();
    },
  );

  it('removes the AppState listener when the subscription ends', () => {
    const unsubscribe = subscribeToWalletSessionLock(PinMethod.PIN, onExpire);

    unsubscribe?.();

    expect(remove).toHaveBeenCalledTimes(1);
  });
});
