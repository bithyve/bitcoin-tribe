const React = require('react');
const renderer = require('react-test-renderer');
const { act } = renderer;

jest.mock('@react-navigation/native', () => ({
  CommonActions: { navigate: jest.fn() },
  useNavigation: () => ({ isFocused: () => false, goBack: jest.fn() }),
  useRoute: () => ({ params: { addToRegistry: false } }),
}));
jest.mock('@dr.pogodin/react-native-fs', () => ({
  exists: async () => true,
  hash: async (path, algorithm) => {
    if (algorithm !== 'sha256')
      throw new Error('Unexpected media hash algorithm');
    if (path.startsWith('/mock-crop-cover-')) return 'a'.repeat(64);
    if (path.startsWith('/mock-crop-attachment-')) return 'b'.repeat(64);
    throw new Error('Unexpected media path: ' + path);
  },
}));
jest.mock('@react-native-firebase/messaging', () => ({}));
jest.mock('@react-native-firebase/app', () => ({}));
jest.mock('ecpair', () => () => ({}));
jest.mock('orbis1-sdk-rn', () => ({
  AssetSchema: { NIA: 'NIA', CFA: 'CFA', UDA: 'UDA', IFA: 'IFA' },
}));
jest.mock('react-native-device-info', () => ({}));
jest.mock('react-native-mmkv', () => ({ useMMKVBoolean: () => [false] }));
jest.mock('react-native-paper', () => ({
  useTheme: () => ({ colors: {} }),
  RadioButton: { Android: 'RadioButton' },
}));
jest.mock('react-native-paper/lib/module/core/theming', () => ({
  useTheme: () => ({ colors: {} }),
}));
jest.mock('react-native-paper/lib/module/components/RadioButton', () => ({
  Android: 'RadioButton',
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-image-crop-picker', () => ({
  openPicker: jest.fn(async () => ({ path: 'file:///mock-image.png' })),
}));
jest.mock('react-query', () => ({
  useMutation: () => ({ mutate: jest.fn() }),
}));
jest.mock('realm', () => ({ UpdateMode: { Modified: 'modified' } }));
jest.mock('src/components/AppHeader', () => 'AppHeader');
jest.mock('src/components/AppText', () => 'AppText');
jest.mock('src/components/AppTouchable', () => 'AppTouchable');
jest.mock('src/components/Buttons', () => 'Buttons');
jest.mock('src/components/CollectionConfirmationModal', () => ({
  CreateCollectionConfirmation: 'CreateCollectionConfirmation',
}));
jest.mock('src/components/InProgessPopupContainer', () => 'InProgressPopup');
jest.mock('src/components/KeyboardAvoidView', () => 'KeyboardAvoidView');
jest.mock('src/components/ModalContainer', () => 'ModalContainer');
jest.mock('src/components/PrimaryCTA', () => 'PrimaryCTA');
jest.mock(
  'src/components/ResponsePopupContainer',
  () => 'ResponsePopupContainer',
);
jest.mock('src/components/ScreenContainer', () => 'ScreenContainer');
jest.mock('src/components/SizedBox', () => ({ SizedBox: 'SizedBox' }));
jest.mock('src/components/Slider', () => 'Slider');
jest.mock('src/components/TextField', () => 'TextField');
jest.mock('src/components/Toast', () => jest.fn());
jest.mock('src/contexts/AppContext', () => ({
  AppContext: require('react').createContext({
    appType: jest.requireActual('src/models/enums/AppType').default.ON_CHAIN,
    isWalletOnline: 'online',
  }),
}));
jest.mock('src/contexts/LocalizationContext', () => ({
  LocalizationContext: require('react').createContext({
    translations: { home: {}, common: {}, assets: {} },
  }),
}));
jest.mock('src/hooks/useWallets', () => () => ({
  wallets: [{ specs: { balances: { confirmed: 100000, unconfirmed: 0 } } }],
}));
jest.mock(
  'src/screens/collectiblesCoins/components/FailedToCreatePopupContainer',
  () => 'FailedPopup',
);
jest.mock('src/services/analytics', () => ({
  events: {},
  logCustomEvent: jest.fn(),
}));
jest.mock('src/services/backup/rgbCloudBackup', () => ({}));
jest.mock('src/services/electrum/client', () => ({}));
jest.mock('src/services/electrum/predefinedNodes', () => ({}));
jest.mock('src/services/relay', () => ({
  registerAsset: jest.fn(async () => ({ status: true })),
  registerCollection: jest.fn(async () => ({ created: true })),
}));
jest.mock('src/services/rgbnode/RLNNodeApi', () => ({}));
jest.mock('src/services/twitter', () => ({}));
jest.mock('src/services/wallets/factories/WalletFactory', () => ({}));
jest.mock('src/services/wallets/operations', () => ({}));
jest.mock('src/services/wallets/operations/BIP85', () => ({}));
jest.mock(
  'src/services/wallets/operations/taproot-utils/noble_ecc',
  () => ({}),
);
jest.mock('src/services/wallets/operations/utils', () => ({}));
jest.mock('src/storage', () => {
  const values = new Map();
  const storage = {
    get: jest.fn(key => values.get(key)),
    set: jest.fn((key, value) => values.set(key, value)),
    delete: jest.fn(key => values.delete(key)),
    clearAll: jest.fn(() => values.clear()),
  };
  return {
    Keys: {
      APPID: 'app-id',
      RGB_ISSUANCE_RECEIPTS: 'rgb-issuance-receipts',
      SERVICE_FEE: 'mock-fees',
    },
    Storage: storage,
  };
});
jest.mock('src/storage/realm/dbManager', () => ({
  createObjectBulk: jest.fn(),
  getCollection: jest.fn(),
  getObjectByIndex: jest.fn(),
  getObjectByPrimaryId: jest.fn(),
}));
jest.mock('src/storage/realm/realm', () => ({}));
jest.mock('src/storage/realm/utils', () => ({}));
jest.mock('src/storage/secure-store', () => ({}));
jest.mock('src/utils/config', () => ({
  __esModule: true,
  default: { NETWORK_TYPE: 'TESTNET4', ENVIRONMENT: 'DEVELOPMENT' },
  APP_STAGE: { DEVELOPMENT: 'DEVELOPMENT' },
}));
jest.mock('src/utils/encryption', () => ({}));
jest.mock('src/utils/hexToBase64', () => ({}));
jest.mock('uuid', () => ({
  v4: jest.fn(),
}));
jest.mock('src/assets/images/checkIcon.svg', () => 'CheckIcon');
jest.mock('src/assets/images/checkIcon_light.svg', () => 'CheckIconLight');
jest.mock('src/assets/images/uncheckIcon.svg', () => 'UncheckIcon');
jest.mock('src/assets/images/unCheckIcon_light.svg', () => 'UncheckIconLight');
jest.mock('src/assets/images/pencil_round.svg', () => 'Pencil');
jest.mock('src/assets/images/pencil_round_light.svg', () => 'PencilLight');

const AppType = require('src/models/enums/AppType').default;
const IssueScreen =
  require('src/screens/collectiblesCoins/IssueScreen').default;
const IssueCollection =
  require('src/screens/collectiblesCoins/IssueCollection').default;
const { ApiHandler } = require('src/services/handler/apiHandler');
const Relay = require('src/services/relay');
const RGBServices = require('src/services/rgb/RGBServices').default;
const db = require('src/storage/realm/dbManager');
const { RealmSchema } = require('src/storage/enum');
const { v4 } = require('uuid');
const { Keys, Storage } = require('src/storage');
const imagePicker = require('react-native-image-crop-picker');

let fixtureWalletNumber = 0;

function resetFixture(paidCollection) {
  Storage.clearAll();
  let selectedImage = 0;
  imagePicker.openPicker.mockImplementation(async ({ width }) => {
    const role = width === 500 ? 'cover' : 'attachment';
    return {
      path: 'file:///mock-crop-' + role + '-' + ++selectedImage + '.png',
    };
  });
  const appId = `fixture-app-${++fixtureWalletNumber}`;
  Storage.set(Keys.APPID, appId);
  Storage.set(
    Keys.SERVICE_FEE,
    JSON.stringify({
      collectionFee: {
        address: 'fixture-fee-address',
        fee: paidCollection ? 200 : 0,
      },
      issuanceFee: { fee: 0 },
    }),
  );
  Relay.registerAsset.mockClear();
  Relay.registerCollection.mockClear();
  const stored = new Map();
  const nativeInventory = { nia: [], uda: [] };
  const nativeBalance = { spendable: '1', settled: '1', future: '1' };
  const freeOutput = JSON.stringify({
    utxo: { colorable: true },
    rgbAllocations: [],
    pendingBlinded: 0,
  });
  db.getObjectByIndex.mockImplementation(schema => {
    if (schema === RealmSchema.RgbWallet) return { utxos: [freeOutput] };
    if (schema === RealmSchema.TribeApp)
      return { id: appId, authToken: 'fixture-token' };
    if (schema === RealmSchema.Wallet) return { specs: { transactions: [] } };
    return undefined;
  });
  db.getCollection.mockImplementation(schema => stored.get(schema) ?? []);
  db.getObjectByPrimaryId.mockImplementation((schema, key, lookup) =>
    (stored.get(schema) ?? []).find(row => row[key] === lookup),
  );
  db.createObjectBulk.mockImplementation((schema, incoming) => {
    const key = schema === RealmSchema.Collection ? '_id' : 'assetId';
    const indexed = new Map(
      (stored.get(schema) ?? []).map(row => [row[key], row]),
    );
    for (const row of incoming) indexed.set(row[key], row);
    stored.set(schema, [...indexed.values()]);
  });
  ApiHandler.app = {
    masterFingerprint: 'fixture-wallet',
    xpub: 'fixture-xpub',
    rgbDir: 'fixture-wallet-dir',
  };
  ApiHandler.appType = AppType.ON_CHAIN;
  ApiHandler.backup = jest.fn(async () => {});
  ApiHandler.payServiceFee = jest.fn(async () => ({ txid: 'fixture-fee-tx' }));
  ApiHandler.updateAssetVerificationStatus = jest.fn();
  ApiHandler.getAssetTransactions = jest.fn(async () => []);
  RGBServices.getRgbAssetMetaData = jest.fn(async assetId => ({ assetId }));
  v4.mockReset();
  v4.mockReturnValueOnce('fixtureA-uuid').mockReturnValueOnce('fixtureB-uuid');

  const wallet = {
    sync: jest
      .fn()
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValue(undefined),
    listAssets: jest.fn(async () =>
      JSON.parse(JSON.stringify(nativeInventory)),
    ),
    listTransfers: jest.fn(async () => [{ kind: 'ISSUANCE' }]),
    issueAssetNia: jest.fn(async (ticker, name, precision, amounts) => {
      const asset = {
        assetId: 'fixture-coin-' + (nativeInventory.nia.length + 1),
        ticker,
        name,
        precision,
        issuedSupply: amounts[0],
        balance: nativeBalance,
      };
      nativeInventory.nia.push(asset);
      return asset;
    }),
    issueAssetUda: jest.fn(async (ticker, name, details) => {
      const asset = {
        assetId: 'fixture-collection-' + (nativeInventory.uda.length + 1),
        ticker,
        name,
        details,
        issuedSupply: 1,
        balance: nativeBalance,
        token: {
          attachments: [],
          media: { mime: 'image/png', filePath: '/mock-media' },
        },
      };
      nativeInventory.uda.push(asset);
      return asset;
    }),
  };
  RGBServices.RGBWallet = wallet;
  return { wallet, stored };
}

async function openForm(component, kind, includeAttachment = true) {
  let screen;
  await act(async () => {
    screen = renderer.create(React.createElement(component));
  });
  const fields = screen.root.findAllByType('TextField');
  expect(fields).toHaveLength(3);
  await act(async () => {
    fields[0].props.onChangeText('Restart QA');
    fields[1].props.onChangeText(kind === 'coin' ? 'RQA' : 'Mock metadata');
    fields[2].props.onChangeText('10');
    if (kind === 'collection') {
      await screen.root.findAllByType('AppTouchable')[0].props.onPress();
      if (includeAttachment) {
        const picker = screen.root.find(
          node =>
            node.type?.displayName === 'Pressable' ||
            node.type?.name === 'Pressable',
        );
        await picker.props.onPress();
      }
    }
  });
  return screen;
}

async function pressIssue(screen, kind, paidCollection) {
  const button = screen.root.findByType(
    kind === 'coin' ? 'Buttons' : 'PrimaryCTA',
  );
  expect(button.props.disabled).toBe(false);
  await act(async () => {
    if (kind === 'coin') button.props.primaryOnPress();
    else button.props.onPress();
  });
  if (paidCollection) {
    const payModal = screen.root.findByType('ModalContainer');
    if (payModal.props.visible) {
      await act(async () => {
        screen.root.findByType('CreateCollectionConfirmation').props.onSwiped();
      });
    }
  }
}

it.each([
  {
    label: 'without an optional image',
    includeAttachment: false,
    attachmentPaths: [],
  },
  {
    label: 'with an optional image',
    includeAttachment: true,
    attachmentPaths: ['/mock-crop-attachment-2.png'],
  },
])(
  'passes native collection media paths $label',
  async ({ includeAttachment, attachmentPaths }) => {
    const { wallet } = resetFixture(true);
    const screen = await openForm(IssueCollection, 'collection', includeAttachment);
    await pressIssue(screen, 'collection', true);

    expect(ApiHandler.payServiceFee).toHaveBeenCalledTimes(1);
    expect(wallet.issueAssetUda).toHaveBeenCalledTimes(1);
    expect(wallet.issueAssetUda.mock.calls[0].slice(4)).toEqual([
      '/mock-crop-cover-1.png',
      attachmentPaths,
    ]);

    await act(async () => screen.unmount());
  },
);

const collectionScenario = {
  kind: 'collection',
  form: IssueCollection,
  schema: RealmSchema.Collection,
  nativeMethod: 'issueAssetUda',
  registration: 'registerCollection',
};

it.each([
  {
    label: 'coin',
    kind: 'coin',
    form: IssueScreen,
    schema: RealmSchema.Coin,
    nativeMethod: 'issueAssetNia',
    registration: 'registerAsset',
    paidCollection: false,
  },
  { ...collectionScenario, label: 'collection', paidCollection: false },
  { ...collectionScenario, label: 'paid collection', paidCollection: true },
])(
  'reconciles after interrupted $label issuance and restart',
  async ({
    kind,
    form,
    schema,
    nativeMethod,
    registration,
    paidCollection,
  }) => {
    const originalId = 'fixture-' + kind + '-1';
    const { wallet, stored } = resetFixture(paidCollection);
    const first = await openForm(form, kind);
    await pressIssue(first, kind, paidCollection);
    expect(ApiHandler.payServiceFee).toHaveBeenCalledTimes(
      paidCollection ? 1 : 0,
    );
    expect(wallet[nativeMethod]).toHaveBeenCalledTimes(1);
    expect(wallet.sync).toHaveBeenCalledTimes(1);
    expect(wallet.listAssets).toHaveBeenCalledTimes(1);
    expect(Relay[registration]).not.toHaveBeenCalled();
    expect(stored.get(schema)).toBeUndefined();
    const receipts = JSON.parse(Storage.get(Keys.RGB_ISSUANCE_RECEIPTS));
    expect(Object.values(receipts).map(receipt => receipt.assetId)).toEqual([
      originalId,
    ]);
    await act(async () => first.unmount());

    // Match Home's startup refresh. The native mock retains its issued inventory;
    // the interrupted JavaScript continuation stays unresolved.
    await ApiHandler.refreshRgbWallet();
    const beforeRetry = (stored.get(schema) ?? []).map(asset => asset.assetId);
    expect(beforeRetry).toEqual([originalId]);
    expect(wallet[nativeMethod]).toHaveBeenCalledTimes(1);
    expect(Relay[registration]).not.toHaveBeenCalled();

    const reopened = await openForm(form, kind);
    await pressIssue(reopened, kind, paidCollection);
    expect(wallet[nativeMethod]).toHaveBeenCalledTimes(1);
    expect(ApiHandler.payServiceFee).toHaveBeenCalledTimes(
      paidCollection ? 1 : 0,
    );
    expect((stored.get(schema) ?? []).map(asset => asset.assetId)).toEqual([
      originalId,
    ]);
    expect(Relay[registration]).toHaveBeenCalledTimes(1);
    expect(Relay[registration].mock.calls[0][1].assetId).toBe(originalId);
    if (kind === 'collection') {
      expect(stored.get(schema).map(asset => asset._id)).toEqual(['fixtureA']);
    }
    expect(JSON.parse(Storage.get(Keys.RGB_ISSUANCE_RECEIPTS))).toEqual({});
    await act(async () => reopened.unmount());
  },
);

function restartIssuanceHandler(wallet) {
  jest.doMock('src/storage', () => ({ Keys, Storage }));
  jest.doMock('src/storage/realm/dbManager', () => db);
  jest.doMock('src/services/relay', () => Relay);
  jest.doMock('uuid', () => ({ v4 }));
  let restartedHandler;
  jest.isolateModules(() => {
    restartedHandler = require('src/services/handler/apiHandler').ApiHandler;
    const restartedServices = require('src/services/rgb/RGBServices').default;
    restartedServices.RGBWallet = wallet;
    restartedServices.getRgbAssetMetaData = RGBServices.getRgbAssetMetaData;
  });
  restartedHandler.app = ApiHandler.app;
  restartedHandler.appType = ApiHandler.appType;
  restartedHandler.backup = jest.fn(async () => {});
  restartedHandler.updateAssetVerificationStatus = jest.fn();
  restartedHandler.getAssetTransactions = jest.fn(async () => []);
  return restartedHandler;
}

const coinRequest = {
  name: 'Restart QA',
  ticker: 'RQA',
  supply: '10',
  precision: 0,
};

it.each([
  ['coin', 'issueAssetNia', RealmSchema.Coin, 'registerAsset'],
  ['collection', 'issueAssetUda', RealmSchema.Collection, 'registerCollection'],
])(
  'recovers %s issuance when the native bridge reply is lost',
  async (kind, method, schema, registration) => {
    const { wallet, stored } = resetFixture(false);
    const prepare = jest.fn(async () => {});
    const issue = api =>
      kind === 'coin'
        ? api.issueNewCoin(coinRequest)
        : api.issueNewCollection({
            name: 'Restart QA',
            ticker: 'TCOLP',
            details: 'Mock metadata',
            totalSupplyAmt: 10,
            isFixedSupply: true,
            mediaFilePath: '/mock-crop-cover-1.png',
            attachmentsFilePaths: ['/mock-crop-attachment-2.png'],
            prepareForIssuance: prepare,
          });
    wallet.sync.mockReset().mockResolvedValue(undefined);
    const completeNativeSideEffect = wallet[method].getMockImplementation();
    wallet[method].mockImplementationOnce(async (...args) => {
      await completeNativeSideEffect(...args);
      return new Promise(() => {});
    });

    await act(async () => {
      issue(ApiHandler);
    });
    const originalId = 'fixture-' + kind + '-1';
    expect(wallet[method]).toHaveBeenCalledTimes(1);
    expect(Relay[registration]).not.toHaveBeenCalled();
    const [intent] = Object.values(
      JSON.parse(Storage.get(Keys.RGB_ISSUANCE_RECEIPTS)),
    );
    expect(intent).toMatchObject({ previousAssetIds: [] });
    expect(intent.assetId).toBeUndefined();
    if (kind === 'collection') expect(intent.collectionId).toBe('fixtureA');

    // Discard the JavaScript module state while keeping the wallet and storage.
    const restartedHandler = restartIssuanceHandler(wallet);
    await restartedHandler.refreshRgbWallet();
    expect(stored.get(schema).map(asset => asset.assetId)).toEqual([
      originalId,
    ]);

    await expect(issue(restartedHandler)).resolves.toMatchObject({
      assetId: originalId,
      registrationUnconfirmed: false,
    });
    expect(wallet[method]).toHaveBeenCalledTimes(1);
    expect(wallet.listTransfers).toHaveBeenCalledWith(originalId);
    expect(Relay[registration]).toHaveBeenCalledTimes(1);
    expect(Relay[registration].mock.calls[0][1].assetId).toBe(originalId);
    expect(stored.get(schema).map(asset => asset.assetId)).toEqual([
      originalId,
    ]);
    expect(prepare).toHaveBeenCalledTimes(kind === 'collection' ? 1 : 0);
    expect(JSON.parse(Storage.get(Keys.RGB_ISSUANCE_RECEIPTS))).toEqual({});
  },
);

it.each([
  ['no new matching asset', 0, 'ISSUANCE'],
  ['multiple matching assets', 2, 'ISSUANCE'],
  ['incoming transfer, without issuance evidence', 1, 'RECEIVE_BLIND'],
])(
  'declines to mint again after a lost reply with %s',
  async (_, matches, transferKind) => {
    const { wallet } = resetFixture(false);
    const completeNativeSideEffect =
      wallet.issueAssetNia.getMockImplementation();
    wallet.listTransfers.mockResolvedValue([{ kind: transferKind }]);
    wallet.issueAssetNia.mockImplementationOnce(async (...args) => {
      for (let i = 0; i < matches; i++) {
        await completeNativeSideEffect(...args);
      }
      return new Promise(() => {});
    });
    await act(async () => {
      ApiHandler.issueNewCoin(coinRequest);
    });

    await expect(
      restartIssuanceHandler(wallet).issueNewCoin(coinRequest),
    ).rejects.toThrow('An earlier issuance is unresolved');
    expect(wallet.issueAssetNia).toHaveBeenCalledTimes(1);
    expect(Relay.registerAsset).not.toHaveBeenCalled();
  },
);

it('permits the existing allocation retry after an explicit pre-issuance error', async () => {
  const { wallet } = resetFixture(false);
  wallet.sync.mockReset().mockResolvedValue(undefined);
  wallet.issueAssetNia.mockRejectedValueOnce(
    Object.assign(new Error('No allocation slots'), {
      code: 'InsufficientAllocationSlots',
    }),
  );
  const createUtxos = jest.fn(async () => true);
  const { issueWithUtxoRetry } = require('src/services/rgb/assetIssuance');

  await expect(
    issueWithUtxoRetry(() => ApiHandler.issueNewCoin(coinRequest), createUtxos),
  ).resolves.toMatchObject({
    assetId: 'fixture-coin-1',
    registrationUnconfirmed: false,
  });
  expect(createUtxos).toHaveBeenCalledTimes(1);
  expect(wallet.issueAssetNia).toHaveBeenCalledTimes(2);
  expect(Relay.registerAsset).toHaveBeenCalledTimes(1);
});
