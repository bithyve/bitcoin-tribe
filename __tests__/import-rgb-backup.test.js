const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { entropyToMnemonic } = require('bip39');
const React = require('react');
const { Alert } = require('react-native');
const { act, create } = require('react-test-renderer');

const mockRestore = jest.fn();
const mockSetup = jest.fn();
const mockReplace = jest.fn();
const mockSetKey = jest.fn();
const mockGet = jest.fn();
const mockTranslations = {
  common: { cancel: 'Cancel' },
  onBoarding: {
    recoverWithPhraseOnly: 'Recover with phrase only',
    recoverWithPhraseOnlyInfo: 'An Asset Backup is required for RGB assets.',
    walletRecoveryAlreadySetUp: 'Wallet already set up',
    walletRecoveryFailed: 'Could not recover your Bitcoin wallet',
    bitcoinWalletRecovered: 'Bitcoin wallet recovered',
    invalidMnemonic: 'Invalid mnemonic',
    appRecoveryMsg: 'App recovery successful',
  },
};
const fixtureMnemonic = entropyToMnemonic(Buffer.alloc(16, 1));
let mockMnemonic;

jest.mock('@react-native-documents/picker', () => ({
  pick: jest.fn(),
  keepLocalCopy: jest.fn(),
  isErrorWithCode: () => false,
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ replace: mockReplace }),
  useRoute: () => ({ params: { mnemonic: mockMnemonic } }),
}));
jest.mock('react-native-mmkv', () => ({ useMMKVBoolean: () => [false] }));
jest.mock('react-native-paper', () => ({ useTheme: () => ({ colors: {} }) }));
jest.mock('react-native-paper/lib/module/core/theming', () => ({
  useTheme: () => ({ colors: {} }),
}));
jest.mock('src/assets/images/import_rgb_backup.svg', () => 'ImportBackup');
jest.mock('src/assets/images/uploadFile.svg', () => 'UploadFile');
jest.mock('src/assets/images/uploadFile_light.svg', () => 'UploadFile');
jest.mock('src/components/AppHeader', () => 'AppHeader');
jest.mock('src/components/InProgessPopupContainer', () => 'InProgressPopup');
jest.mock('src/components/ResponsePopupContainer', () => 'ResponsePopup');
jest.mock('src/components/ScreenContainer', () => 'ScreenContainer');
jest.mock('src/components/SecondaryCTA', () => 'SecondaryCTA');
jest.mock('src/components/Toast', () => jest.fn());
jest.mock('src/contexts/AppContext', () => ({
  AppContext: require('react').createContext({ setKey: mockSetKey }),
}));
jest.mock('src/contexts/LocalizationContext', () => ({
  LocalizationContext: require('react').createContext({
    translations: mockTranslations,
  }),
}));
jest.mock(
  'src/screens/collectiblesCoins/components/UploadAssetFileButton',
  () => 'UploadAssetFileButton',
);
jest.mock('src/services/analytics', () => ({
  events: { APP_RECOVERED: 'APP_RECOVERED' },
  logCustomEvent: jest.fn(),
}));
jest.mock('src/services/handler/apiHandler', () => ({
  ApiHandler: {
    restoreWithBackupFile: mockRestore,
    setupNewApp: mockSetup,
  },
}));
jest.mock('src/storage', () => ({
  Keys: { APPID: 'APPID' },
  Storage: { get: mockGet },
}));
jest.mock('src/storage/secure-store', () => ({
  fetch: async () => 'test-encrypted-key',
}));
jest.mock('src/utils/config', () => ({}));
jest.mock('src/utils/encryption', () => ({
  hash512: () => 'test-hash',
  decrypt: () => 'test-key',
}));

const { pick, keepLocalCopy } = require('@react-native-documents/picker');
const Toast = require('src/components/Toast');
const AppType = require('src/models/enums/AppType').default;
const PinMethod = require('src/models/enums/PinMethod').default;
const { NavigationRoutes } = require('src/navigation/NavigationRoutes');
const ImportRgbBackup =
  require('src/screens/onBoarding/ImportRgbBackup').default;

let screen;
let alert;
let localWalletId;

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers();
  mockMnemonic = fixtureMnemonic;
  localWalletId = undefined;
  mockGet.mockImplementation(() => localWalletId);
  mockSetup.mockImplementation(async () => {
    localWalletId = 'test-wallet-id';
  });
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  act(() => {
    screen = create(React.createElement(ImportRgbBackup));
  });
});

afterEach(() => {
  act(() => screen.unmount());
  alert.mockRestore();
  jest.clearAllTimers();
  jest.useRealTimers();
});

const chooseFile = () =>
  screen.root.findByType('UploadAssetFileButton').props.onPress();
const choosePhrase = () =>
  screen.root.findByType('SecondaryCTA').props.onPress();
const confirmationButtons = () => alert.mock.calls.at(-1)[2];

it.each(['backup.rgb_backup', 'My résumés #50%.rgb_backup'])(
  'passes a filesystem path for the selected backup %s',
  async filename => {
    const folder = fs.mkdtempSync(
      path.join(os.tmpdir(), 'tribe-backup-import-'),
    );
    const filePath = path.join(folder, filename);
    fs.writeFileSync(filePath, 'test archive placeholder');
    pick.mockResolvedValueOnce([{ name: filename, uri: 'content://test' }]);
    keepLocalCopy.mockResolvedValueOnce([
      { status: 'success', localUri: pathToFileURL(filePath).href },
    ]);
    try {
      await act(chooseFile);
      expect(mockRestore).toHaveBeenCalledTimes(1);
      expect(fs.existsSync(mockRestore.mock.calls[0][0].filePath)).toBe(true);
      expect(mockRestore).toHaveBeenCalledWith({
        mnemonic: fixtureMnemonic,
        filePath,
      });
      expect(mockSetup).not.toHaveBeenCalled();
    } finally {
      fs.unlinkSync(filePath);
      fs.rmdirSync(folder);
    }
  },
);

it('requires confirmation and restores Bitcoin with the exact validated phrase', async () => {
  act(choosePhrase);
  expect(mockSetup).not.toHaveBeenCalled();
  expect(alert).toHaveBeenCalledWith(
    mockTranslations.onBoarding.recoverWithPhraseOnly,
    mockTranslations.onBoarding.recoverWithPhraseOnlyInfo,
    expect.any(Array),
  );
  const [, confirm] = confirmationButtons();
  mockMnemonic = entropyToMnemonic(Buffer.alloc(16, 2));
  act(() => screen.update(React.createElement(ImportRgbBackup)));
  await act(confirm.onPress);

  expect(mockSetup).toHaveBeenCalledWith({
    appName: '',
    appType: AppType.ON_CHAIN,
    pinMethod: PinMethod.DEFAULT,
    passcode: '',
    mnemonic: fixtureMnemonic,
    authToken: '',
    requireBitcoinWallet: true,
  });
  expect(pick).not.toHaveBeenCalled();
  expect(mockRestore).not.toHaveBeenCalled();
  expect(mockSetKey).toHaveBeenCalledWith('test-key');
  expect(Toast).toHaveBeenCalledWith(
    mockTranslations.onBoarding.bitcoinWalletRecovered,
  );
  act(() => {
    jest.advanceTimersByTime(400);
  });
  expect(mockReplace).toHaveBeenCalledWith(NavigationRoutes.APPSTACK);
});

it('shares the picker guard through confirmation and phrase recovery', async () => {
  let finishSetup;
  mockSetup.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finishSetup = () => {
          localWalletId = 'test-wallet-id';
          resolve();
        };
      }),
  );

  act(() => {
    choosePhrase();
    choosePhrase();
  });
  await act(chooseFile);
  expect(alert).toHaveBeenCalledTimes(1);
  expect(pick).not.toHaveBeenCalled();

  const [, confirm] = confirmationButtons();
  let recovery;
  await act(async () => {
    recovery = confirm.onPress();
    await confirm.onPress();
    await chooseFile();
  });
  expect(mockSetup).toHaveBeenCalledTimes(1);
  expect(pick).not.toHaveBeenCalled();

  await act(async () => {
    finishSetup();
    await recovery;
  });
});

it('allows picking a file after canceling and blocks phrase recovery while picking', async () => {
  act(choosePhrase);
  const [cancel] = confirmationButtons();
  act(cancel.onPress);
  expect(mockSetup).not.toHaveBeenCalled();

  let finishPicking;
  pick.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finishPicking = () => resolve([]);
      }),
  );
  let picker;
  await act(async () => {
    picker = chooseFile();
    choosePhrase();
  });
  expect(alert).toHaveBeenCalledTimes(1);
  expect(pick).toHaveBeenCalledTimes(1);
  expect(mockSetup).not.toHaveBeenCalled();

  await act(async () => {
    finishPicking();
    await picker;
  });
  act(choosePhrase);
  expect(alert).toHaveBeenCalledTimes(2);
});

it('rejects an invalid phrase or an already configured local wallet', async () => {
  mockMnemonic = 'invalid';
  act(() => screen.update(React.createElement(ImportRgbBackup)));
  act(choosePhrase);
  expect(Toast).toHaveBeenCalledWith(
    mockTranslations.onBoarding.invalidMnemonic,
    true,
  );
  expect(alert).not.toHaveBeenCalled();

  mockMnemonic = fixtureMnemonic;
  act(() => screen.update(React.createElement(ImportRgbBackup)));
  act(choosePhrase);
  const [, confirm] = confirmationButtons();
  localWalletId = 'test-wallet-id';
  await act(confirm.onPress);
  act(choosePhrase);
  expect(alert).toHaveBeenCalledTimes(1);
  expect(Toast).toHaveBeenCalledWith(
    mockTranslations.onBoarding.walletRecoveryAlreadySetUp,
    true,
  );
  expect(mockSetup).not.toHaveBeenCalled();
});

it('shows failure and allows retry if setup resolves before the wallet is ready', async () => {
  mockSetup.mockResolvedValueOnce(undefined);
  act(choosePhrase);
  const [, confirm] = confirmationButtons();
  await act(confirm.onPress);
  act(() => {
    jest.advanceTimersByTime(400);
  });
  expect(mockSetKey).not.toHaveBeenCalled();
  expect(mockReplace).not.toHaveBeenCalled();
  expect(Toast).toHaveBeenCalledWith(
    mockTranslations.onBoarding.walletRecoveryFailed,
    true,
  );

  act(choosePhrase);
  const [, retry] = confirmationButtons();
  await act(retry.onPress);
  expect(mockSetup).toHaveBeenCalledTimes(2);
  act(() => {
    jest.advanceTimersByTime(400);
  });
  expect(mockReplace).toHaveBeenCalledWith(NavigationRoutes.APPSTACK);
});
