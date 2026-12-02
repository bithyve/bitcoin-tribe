import ElectrumCli from 'electrum-client';
import ElectrumClient, {
  ELECTRUM_NOT_CONNECTED_ERR,
} from 'src/services/electrum/client';
import { ApiHandler } from 'src/services/handler/apiHandler';
import WalletOperations from 'src/services/wallets/operations';
import { NetworkType, TxPriority } from 'src/services/wallets/enums';
import dbManager from 'src/storage/realm/dbManager';

jest.mock('electrum-client', () => jest.fn());
jest.mock('src/services/electrum/torrific', () => ({}));
jest.mock('src/services/wallets/factories/WalletFactory', () => ({}));
jest.mock('src/utils/config', () => ({ NETWORK_TYPE: 'TESTNET4' }));
jest.mock('react-native-device-info', () => ({}));
jest.mock('src/services/wallets/operations/utils', () => ({
  getNetworkByType: jest.fn(),
}));
jest.mock('src/utils/encryption', () => ({}));
jest.mock('src/storage/secure-store', () => ({}));
jest.mock('src/storage/realm/dbManager', () => ({
  getCollection: jest.fn(() => []),
  updateObjectById: jest.fn(),
}));
jest.mock('src/services/wallets/operations', () => ({
  calculateAverageTxFee: jest.fn(async () => ({})),
  syncWalletsViaElectrumClient: jest.fn(async wallets => ({
    synchedWallets: wallets,
  })),
  transferST2: jest.fn(),
}));
jest.mock('src/storage', () => ({
  Keys: { AVERAGE_TX_FEE_BY_NETWORK: 'fees' },
  Storage: { set: jest.fn() },
}));
jest.mock('src/services/relay', () => ({}));
jest.mock('src/services/rgb/RGBServices', () => ({}));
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

const sender = {
  id: 'wallet-fixture',
  networkType: NetworkType.TESTNET4,
  specs: {},
};

const send = {
  sender,
  recipient: { address: 'recipient-fixture', amount: 100000 },
  txPrerequisites: { low: {} },
  txPriority: TxPriority.LOW,
};

function deferredTransport() {
  let resolve;
  const initialized = new Promise(done => {
    resolve = done;
  });
  return {
    transport: {
      initElectrum: jest.fn(() => initialized),
      close: jest.fn(),
    },
    accept: () => resolve(['fixture-electrum', '1.4']),
  };
}

beforeEach(() => {
  ElectrumClient.setActivePeer([], []);
  dbManager.getCollection.mockReturnValue([]);
  WalletOperations.transferST2.mockReset().mockResolvedValue({
    txid: 'fixture-tx',
  });
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

it('shares the configured handshake with wallet refresh before submitting the BTC send', async () => {
  const { transport, accept } = deferredTransport();
  ElectrumCli.mockReturnValueOnce(transport);

  const refresh = ApiHandler.refreshWallets({ wallets: [sender] });
  const submit = ApiHandler.sendPhaseTwo(send);

  const earlySubmissions = WalletOperations.transferST2.mock.calls.length;
  accept();

  await expect(submit).resolves.toEqual({ txid: 'fixture-tx' });
  await expect(refresh).resolves.toEqual({ synchedWallets: [sender] });
  expect(earlySubmissions).toBe(0);
  expect(ElectrumCli).toHaveBeenCalledTimes(1);
  expect(ElectrumCli.mock.calls[0].slice(2)).toEqual([
    '50053',
    'electrum.iriswallet.com',
    'tls',
  ]);
  expect(WalletOperations.transferST2).toHaveBeenCalledTimes(1);
});

it('stops before submission after a failed connection and allows a later send to reconnect', async () => {
  const failed = jest.spyOn(ElectrumClient, 'connect').mockResolvedValueOnce({
    connected: false,
    error: ELECTRUM_NOT_CONNECTED_ERR,
  });
  await expect(ApiHandler.sendPhaseTwo(send)).rejects.toThrow(
    ELECTRUM_NOT_CONNECTED_ERR,
  );
  expect(WalletOperations.transferST2).not.toHaveBeenCalled();
  failed.mockRestore();

  const { transport, accept } = deferredTransport();
  ElectrumCli.mockReturnValueOnce(transport);
  const submit = ApiHandler.sendPhaseTwo(send);
  accept();

  await expect(submit).resolves.toEqual({ txid: 'fixture-tx' });
  expect(WalletOperations.transferST2).toHaveBeenCalledTimes(1);
});

it('does not retry a submission whose result is unknown', async () => {
  const { transport, accept } = deferredTransport();
  ElectrumCli.mockReturnValueOnce(transport);
  WalletOperations.transferST2.mockRejectedValueOnce(new Error('response lost'));

  const submit = ApiHandler.sendPhaseTwo(send);
  accept();

  await expect(submit).rejects.toThrow('response lost');
  expect(ElectrumCli).toHaveBeenCalledTimes(1);
  expect(WalletOperations.transferST2).toHaveBeenCalledTimes(1);
});

it('ignores an old socket completing or failing after a configured peer changed', async () => {
  const old = deferredTransport();
  const current = deferredTransport();
  ElectrumCli
    .mockReturnValueOnce(old.transport)
    .mockReturnValueOnce(current.transport);

  const oldPeer = { host: 'old-fixture', port: '1' };
  const newPeer = { host: 'new-fixture', port: '2' };
  ElectrumClient.setActivePeer([], [], oldPeer);
  const stale = ElectrumClient.connect();
  ElectrumClient.setActivePeer([], [], newPeer);
  const active = ElectrumClient.connect();

  current.accept();
  await expect(active).resolves.toMatchObject({
    connected: true,
    connectedTo: newPeer.host,
  });
  old.transport.onError(new Error('stale socket'));
  old.accept();

  await expect(stale).resolves.toMatchObject({ connected: false });
  expect(current.transport.close).not.toHaveBeenCalled();
  expect(() => ElectrumClient.checkConnection()).not.toThrow();
});
