import * as RNFS from '@dr.pogodin/react-native-fs';
import { v4 as uuidv4 } from 'uuid';
import RGBServices from '../rgb/RGBServices';

export async function restoreDownloadedRgbBackup(url: string, mnemonic: string) {
  const path = `${RNFS.TemporaryDirectoryPath}/${uuidv4()}.rgb_backup`;
  try {
    const { statusCode, bytesWritten } = await RNFS.downloadFile({
      fromUrl: url,
      toFile: path,
    }).promise;
    if (statusCode !== 200 || bytesWritten <= 0) {
      throw new Error('Could not download the RGB backup. Please try again.');
    }

    await RGBServices.restore(mnemonic, path);
  } finally {
    // A partial download may already exist even if the request rejected.
    await RNFS.unlink(path).catch(() => {});
  }
}
