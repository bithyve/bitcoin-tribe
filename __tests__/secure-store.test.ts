import { expect, it, jest } from '@jest/globals';
import * as Keychain from 'react-native-keychain';
import { remove } from '../src/storage/secure-store';

jest.mock('../src/utils/config', () => ({ ENC_KEY_STORAGE_IDENTIFIER: 'test' }));
jest.mock('react-native-keychain', () => ({
  resetGenericPassword: jest.fn(),
}));

it('remove resolves true when resetGenericPassword succeeds', async () => {
  jest.mocked(Keychain.resetGenericPassword).mockResolvedValue(true);
  await expect(remove('test')).resolves.toBe(true);
});
