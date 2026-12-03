const React = require('react');
const { act, create } = require('react-test-renderer');
const { entropyToMnemonic } = require('bip39');

const mockRestore = jest.fn();

jest.mock('react-native-paper', () => ({
  TextInput: 'SeedInput',
  useTheme: () => ({ colors: {} }),
}));
jest.mock(
  'react-native-paper/lib/module/components/TextInput/TextInput',
  () => 'SeedInput',
);
jest.mock('react-native-paper/lib/module/core/theming', () => ({
  useTheme: () => ({ colors: {} }),
}));
jest.mock('react-native-mmkv', () => ({ useMMKVBoolean: () => [false] }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({}) }));
jest.mock('react-query', () => ({
  useMutation: () => ({
    mutateAsync: mockRestore,
    status: 'idle',
    isLoading: false,
  }),
}));
jest.mock('react-native-keyboard-aware-scroll-view', () => ({
  KeyboardAwareFlatList: ({ data, renderItem }) =>
    data?.map((item, index) =>
      require('react').createElement(
        require('react').Fragment,
        { key: item.id },
        renderItem({ item, index }),
      ),
    ) || null,
}));
jest.mock('src/components/AppText', () => 'AppText');
jest.mock('src/components/AppTouchable', () => 'Suggestion');
jest.mock('src/components/Buttons', () => 'RecoveryNext');
jest.mock('src/components/InProgessPopupContainer', () => 'InProgressPopup');
jest.mock('src/components/ResponsePopupContainer', () => 'ResponsePopup');
jest.mock('src/components/Toast', () => jest.fn());
jest.mock('src/contexts/AppContext', () => ({
  AppContext: require('react').createContext({}),
}));
jest.mock('src/contexts/LocalizationContext', () => ({
  LocalizationContext: require('react').createContext({
    translations: {
      common: { next: 'Next' },
      onBoarding: {
        enterRecoveryPhrase: 'Enter all words',
        invalidMnemonic: 'Invalid Mnemonic',
      },
    },
  }),
}));
jest.mock(
  'src/screens/onBoarding/components/RecoverRGBStatModal',
  () => 'RecoverRGBStatModal',
);
jest.mock('src/services/analytics', () => ({}));
jest.mock('src/services/handler/apiHandler', () => ({ ApiHandler: {} }));
jest.mock('src/storage', () => ({ Keys: {} }));
jest.mock('src/storage/secure-store', () => ({}));
jest.mock('src/utils/config', () => ({}));
jest.mock('src/utils/encryption', () => ({}));

const Toast = require('src/components/Toast');
const RecoveryForm =
  require('src/screens/onBoarding/components/EnterSeedContainer').default;

let screen;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  act(() => {
    screen = create(React.createElement(RecoveryForm));
  });
});

afterEach(() => {
  act(() => screen.unmount());
  jest.useRealTimers();
});

async function submit() {
  await act(async () => {
    screen.root.findByType('RecoveryNext').props.primaryOnPress();
    jest.runOnlyPendingTimers();
  });
}

it('gives incomplete-phrase feedback before trying to restore an empty form', async () => {
  await submit();

  expect(Toast).toHaveBeenCalledWith('Enter all words', true);
  expect(mockRestore).not.toHaveBeenCalled();
});

it('restores the accepted word when the last field blurs during selection', async () => {
  const phrase = entropyToMnemonic('00112233445566778899aabbccddeeff');
  const words = phrase.split(' ');
  const lastWord = words[11];
  const fields = screen.root.findAllByType('SeedInput');
  act(() => {
    fields.slice(0, 11).forEach((field, index) => {
      field.props.onChangeText(words[index]);
    });
    fields[11].props.onChangeText(lastWord.slice(0, -1));
  });
  const suggestion = screen.root
    .findAllByType('Suggestion')
    .find(item => item.props.testID === `btn_suggested_${lastWord}`);

  act(() => {
    fields[11].props.onBlur();
    suggestion.props.onPress();
  });
  expect(screen.root.findAllByType('SeedInput')[11].props.value).toBe(lastWord);
  await submit();

  expect(mockRestore).toHaveBeenCalledTimes(1);
  expect(mockRestore).toHaveBeenCalledWith(phrase);
});
