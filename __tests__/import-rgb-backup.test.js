const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const React = require('react');
const { act, create } = require('react-test-renderer');

const mockRestore = jest.fn();

jest.mock('@react-native-documents/picker', () => ({
  pick: jest.fn(),
  keepLocalCopy: jest.fn(),
  isErrorWithCode: () => false,
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({}),
  useRoute: () => ({ params: { mnemonic: 'test-fixture' } }),
}));
jest.mock('react-query', () => ({
  useMutation: () => ({ mutate: mockRestore, status: 'idle', isLoading: false }),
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
jest.mock('src/components/Toast', () => jest.fn());
jest.mock('src/contexts/AppContext', () => ({
  AppContext: require('react').createContext({}),
}));
jest.mock('src/contexts/LocalizationContext', () => ({
  LocalizationContext: require('react').createContext({
    translations: { onBoarding: {} },
  }),
}));
jest.mock(
  'src/screens/collectiblesCoins/components/UploadAssetFileButton',
  () => 'UploadAssetFileButton',
);
jest.mock('src/services/analytics', () => ({}));
jest.mock('src/services/handler/apiHandler', () => ({ ApiHandler: {} }));
jest.mock('src/storage', () => ({ Keys: {} }));
jest.mock('src/storage/secure-store', () => ({}));
jest.mock('src/utils/config', () => ({}));
jest.mock('src/utils/encryption', () => ({}));

const { pick, keepLocalCopy } = require('@react-native-documents/picker');
const ImportRgbBackup = require('src/screens/onBoarding/ImportRgbBackup').default;

it.each(['backup.rgb_backup', 'My résumés #50%.rgb_backup'])(
  'passes a filesystem path for the selected backup %s',
  async filename => {
    mockRestore.mockClear();
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tribe-backup-import-'));
    const filePath = path.join(folder, filename);
    fs.writeFileSync(filePath, 'test archive placeholder');
    pick.mockResolvedValueOnce([{ name: filename, uri: 'content://test' }]);
    keepLocalCopy.mockResolvedValueOnce([
      { status: 'success', localUri: pathToFileURL(filePath).href },
    ]);
    let screen;
    try {
      await act(async () => {
        screen = create(React.createElement(ImportRgbBackup));
      });
      await act(async () => {
        const picker = screen.root.findByType('UploadAssetFileButton');
        await picker.props.onPress();
      });
      expect(mockRestore).toHaveBeenCalledTimes(1);
      expect(fs.existsSync(mockRestore.mock.calls[0][0].filePath)).toBe(true);
      expect(mockRestore).toHaveBeenCalledWith({
        mnemonic: 'test-fixture',
        filePath,
      });
    } finally {
      if (screen) act(() => screen.unmount());
      fs.unlinkSync(filePath);
      fs.rmdirSync(folder);
    }
  },
);
