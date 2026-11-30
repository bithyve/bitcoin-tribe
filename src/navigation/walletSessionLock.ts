import { AppState, AppStateStatus } from 'react-native';
import PinMethod from '../models/enums/PinMethod';

export const WALLET_SESSION_TIMEOUT_MS = 5 * 60 * 1000;

function isInactive(state: AppStateStatus) {
  return state === 'inactive' || state === 'background';
}

export function subscribeToWalletSessionLock(
  pinMethod: string | undefined,
  onExpire: () => void,
) {
  if (pinMethod !== PinMethod.PIN && pinMethod !== PinMethod.BIOMETRIC) {
    return undefined;
  }

  let inactiveSince = isInactive(AppState.currentState) ? Date.now() : undefined;
  const subscription = AppState.addEventListener('change', nextState => {
    if (isInactive(nextState)) {
      inactiveSince ??= Date.now();
    } else if (nextState === 'active' && inactiveSince !== undefined) {
      const elapsed = Date.now() - inactiveSince;
      inactiveSince = undefined;
      if (elapsed < 0 || elapsed >= WALLET_SESSION_TIMEOUT_MS) {
        onExpire();
      }
    }
  });

  return () => subscription.remove();
}
