import { afterEach, expect, it, jest } from '@jest/globals';
import AppType from '../src/models/enums/AppType';
import type { RGBWallet } from '../src/models/interfaces/RGBWallet';
import { ApiHandler } from '../src/services/handler/apiHandler';
import RGBServices from '../src/services/rgb/RGBServices';
import type { RLNNodeApiServices } from '../src/services/rgbnode/RLNNodeApi';
import { RealmSchema } from '../src/storage/enum';

jest.mock('src/services/wallets/factories/WalletFactory', () => ({}));
jest.mock('src/utils/config', () => ({}));
jest.mock('react-native-device-info', () => ({}));
jest.mock('src/services/wallets/operations/utils', () => ({}));
jest.mock('src/utils/encryption', () => ({}));
jest.mock('src/storage/secure-store', () => ({}));
jest.mock('src/storage/realm/dbManager', () => ({}));
jest.mock('src/services/wallets/operations', () => ({}));
jest.mock('src/services/electrum/client', () => ({}));
jest.mock('src/storage', () => ({}));
jest.mock('src/services/relay', () => ({}));
jest.mock('src/services/rgb/RGBServices', () => ({ refresh: jest.fn() }));
jest.mock('realm', () => ({}));
jest.mock('@dr.pogodin/react-native-fs', () => ({}));
jest.mock('@react-native-firebase/messaging', () => ({}));
jest.mock('@react-native-firebase/app', () => ({}));
jest.mock('ecpair', () => () => ({}));
jest.mock('src/services/twitter', () => ({}));
jest.mock('uuid', () => ({}));
jest.mock('src/components/Toast', () => ({}));
jest.mock('src/utils/DeepLinking', () => ({}));
jest.mock('src/storage/realm/realm', () => ({}));
jest.mock('orbis1-sdk-rn', () => ({}));
jest.mock('src/services/backup/rgbCloudBackup', () => ({}));

// The app constructor initializes the shared wallet context for static handlers.
// eslint-disable-next-line no-new
new ApiHandler({} as RGBWallet, AppType.ON_CHAIN, '');

const asset = { assetId: 'test-asset', schema: RealmSchema.Coin };

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

it('waits for the transfer refresh and wallet sync before reading history and shares a pending refresh', async () => {
  let completeTransferRefresh: () => void;
  let completeWalletSync: () => void;
  jest.mocked(RGBServices.refresh).mockImplementationOnce(
    () => new Promise<void>(resolve => { completeTransferRefresh = resolve; }),
  );
  const syncWallet = jest.spyOn(ApiHandler, 'refreshRgbWallet').mockImplementationOnce(
    () => new Promise<void>(resolve => { completeWalletSync = resolve; }),
  );
  const transfers = [{ status: 'SETTLED' }];
  const readHistory = jest.spyOn(ApiHandler, 'getAssetTransactions').mockResolvedValueOnce(transfers);

  const refresh = ApiHandler.refreshAssetTransactions(asset);
  expect(ApiHandler.refreshAssetTransactions(asset)).toBe(refresh);
  expect(RGBServices.refresh).toHaveBeenCalledTimes(1);
  expect(RGBServices.refresh).toHaveBeenCalledWith(AppType.ON_CHAIN, undefined, null, []);
  expect(syncWallet).not.toHaveBeenCalled();
  expect(readHistory).not.toHaveBeenCalled();

  completeTransferRefresh();
  await Promise.resolve();
  expect(syncWallet).toHaveBeenCalledTimes(1);
  expect(readHistory).not.toHaveBeenCalled();

  completeWalletSync();
  await expect(refresh).resolves.toEqual(transfers);
  expect(readHistory).toHaveBeenCalledWith(asset);
});

it('keeps cached history after an offline refresh and starts a new refresh on retry', async () => {
  jest.mocked(RGBServices.refresh)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(undefined);
  jest.spyOn(ApiHandler, 'refreshRgbWallet').mockResolvedValueOnce(undefined);
  const readHistory = jest.spyOn(ApiHandler, 'getAssetTransactions').mockResolvedValueOnce([]);

  await expect(ApiHandler.refreshAssetTransactions(asset)).rejects.toThrow('offline');
  expect(readHistory).not.toHaveBeenCalled();

  await expect(ApiHandler.refreshAssetTransactions(asset)).resolves.toEqual([]);
  expect(RGBServices.refresh).toHaveBeenCalledTimes(2);
  expect(readHistory).toHaveBeenCalledTimes(1);
});

it('uses the RLN refresh endpoint with indexer sync and treats endpoint errors as refresh failures', async () => {
  const { default: services } = jest.requireActual<
    typeof import('../src/services/rgb/RGBServices')
  >('../src/services/rgb/RGBServices');
  const refreshtransfers = jest.fn<RLNNodeApiServices['refreshtransfers']>()
    .mockResolvedValueOnce({ error: 'Indexer unavailable' })
    .mockResolvedValueOnce({});
  const api = { refreshtransfers } as unknown as RLNNodeApiServices;

  await expect(services.refresh(AppType.NODE_CONNECT, api, null, []))
    .rejects.toThrow('Indexer unavailable');
  await expect(services.refresh(AppType.SUPPORTED_RLN, api, null, []))
    .resolves.toBeUndefined();
  expect(refreshtransfers.mock.calls).toEqual([
    [{ skip_sync: false }],
    [{ skip_sync: false }],
  ]);
});
