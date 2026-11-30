import * as RNFS from '@dr.pogodin/react-native-fs';
import { beforeEach, expect, it, jest } from '@jest/globals';
import { v4 as uuidv4 } from 'uuid';
import RGBServices from '../src/services/rgb/RGBServices';
import { restoreDownloadedRgbBackup } from '../src/services/backup/restoreDownloadedRgbBackup';

jest.mock('@dr.pogodin/react-native-fs', () => {
  const { jest: mock } = require('@jest/globals');
  return {
    TemporaryDirectoryPath: '/tmp',
    downloadFile: mock.fn(),
    unlink: mock.fn(),
  };
});
jest.mock('uuid', () => ({
  v4: require('@jest/globals').jest.fn(),
}));
jest.mock('../src/services/rgb/RGBServices', () => ({
  restore: require('@jest/globals').jest.fn(),
}));

const download = jest.mocked(RNFS.downloadFile);
const unlink = jest.mocked(RNFS.unlink);
const restore = jest.mocked(RGBServices.restore);
const backupUrl = 'https://example.test/backup';
const mnemonic = 'disposable phrase';

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(uuidv4).mockReturnValueOnce('first').mockReturnValueOnce('second');
  unlink.mockResolvedValue(undefined);
  restore.mockResolvedValue({});
});

it('does not pass an HTTP error body or an empty file to native restore', async () => {
  download
    .mockReturnValueOnce({
      jobId: 1,
      promise: Promise.resolve({ jobId: 1, statusCode: 404, bytesWritten: 15 }),
    })
    .mockReturnValueOnce({
      jobId: 2,
      promise: Promise.resolve({ jobId: 2, statusCode: 200, bytesWritten: 0 }),
    });

  await expect(restoreDownloadedRgbBackup(backupUrl, mnemonic)).rejects.toThrow(
    'Could not download the RGB backup',
  );
  await expect(restoreDownloadedRgbBackup(backupUrl, mnemonic)).rejects.toThrow(
    'Could not download the RGB backup',
  );
  expect(restore).not.toHaveBeenCalled();
  expect(unlink.mock.calls).toEqual([
    ['/tmp/first.rgb_backup'],
    ['/tmp/second.rgb_backup'],
  ]);
});

it('cleans up an interrupted download and restores from a fresh file on retry', async () => {
  download
    .mockReturnValueOnce({
      jobId: 1,
      promise: Promise.reject(new Error('Network interrupted')),
    })
    .mockReturnValueOnce({
      jobId: 2,
      promise: Promise.resolve({ jobId: 2, statusCode: 200, bytesWritten: 15 }),
    });

  await expect(restoreDownloadedRgbBackup(backupUrl, mnemonic)).rejects.toThrow(
    'Network interrupted',
  );
  await restoreDownloadedRgbBackup(backupUrl, mnemonic);
  expect(restore).toHaveBeenCalledTimes(1);
  expect(restore).toHaveBeenCalledWith(mnemonic, '/tmp/second.rgb_backup');
  expect(unlink.mock.calls).toEqual([
    ['/tmp/first.rgb_backup'],
    ['/tmp/second.rgb_backup'],
  ]);
});

it('keeps the native restore error when temporary file cleanup also fails', async () => {
  download.mockReturnValueOnce({
    jobId: 1,
    promise: Promise.resolve({ jobId: 1, statusCode: 200, bytesWritten: 15 }),
  });
  restore.mockRejectedValueOnce(new Error('Invalid RGB backup'));
  unlink.mockRejectedValueOnce(new Error('File unavailable'));

  await expect(restoreDownloadedRgbBackup(backupUrl, mnemonic)).rejects.toThrow(
    'Invalid RGB backup',
  );
  expect(unlink).toHaveBeenCalledWith('/tmp/first.rgb_backup');
});
