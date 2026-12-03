import { Alert, StyleSheet, View } from 'react-native';
import React, { useContext, useRef, useState } from 'react';
import { validateMnemonic } from 'bip39';
import ScreenContainer from 'src/components/ScreenContainer';
import AppHeader from 'src/components/AppHeader';
import SecondaryCTA from 'src/components/SecondaryCTA';
import { LocalizationContext } from 'src/contexts/LocalizationContext';
import { AppTheme } from 'src/theme';
import { useTheme } from 'react-native-paper';
import ImportBackup from 'src/assets/images/import_rgb_backup.svg';
import { hp } from 'src/constants/responsive';
import {
  errorCodes,
  isErrorWithCode,
  keepLocalCopy,
  pick,
} from '@react-native-documents/picker';
import UploadFile from 'src/assets/images/uploadFile.svg';
import UploadAssetFileButton from '../collectiblesCoins/components/UploadAssetFileButton';
import UploadFileLight from 'src/assets/images/uploadFile_light.svg';
import { useMMKVBoolean } from 'react-native-mmkv';
import { Keys, Storage } from 'src/storage';
import Toast from 'src/components/Toast';
import { ApiHandler } from 'src/services/handler/apiHandler';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import ResponsePopupContainer from 'src/components/ResponsePopupContainer';
import InProgessPopupContainer from 'src/components/InProgessPopupContainer';
import { decrypt, hash512 } from 'src/utils/encryption';
import config from 'src/utils/config';
import * as SecureStore from 'src/storage/secure-store';
import { AppContext } from 'src/contexts/AppContext';
import { NavigationRoutes } from 'src/navigation/NavigationRoutes';
import { AppStackParams } from 'src/navigation/types';
import AppType from 'src/models/enums/AppType';
import PinMethod from 'src/models/enums/PinMethod';
import { events, logCustomEvent } from 'src/services/analytics';

const styles = StyleSheet.create({
  containerImg: {
    alignSelf: 'center',
    marginVertical: hp(40),
  },
  phraseOnlyOption: {
    marginTop: hp(10),
  },
});

const ImportRgbBackup = () => {
  const { translations } = useContext(LocalizationContext);
  const { common, onBoarding } = translations;
  const theme: AppTheme = useTheme();
  const [isThemeDark] = useMMKVBoolean(Keys.THEME_MODE);
  const [visibleLoader, setVisibleLoader] = useState(false);
  const recoveryAction = useRef<'picker' | 'confirmation' | 'restore' | null>(
    null,
  );
  const route =
    useRoute<RouteProp<AppStackParams, NavigationRoutes.IMPORTRGBBACKUP>>();
  const navigation = useNavigation<NativeStackNavigationProp<AppStackParams>>();
  const { setKey } = useContext(AppContext);

  const runRestore = async (
    restore: () => Promise<void>,
    onFailure: (error: unknown) => void,
    successMessage = onBoarding.appRecoveryMsg,
  ) => {
    recoveryAction.current = 'restore';
    setVisibleLoader(true);
    try {
      await restore();
      const hash = hash512(config.ENC_KEY_STORAGE_IDENTIFIER);
      const key = decrypt(hash, await SecureStore.fetch(hash));
      setKey(key);
      setVisibleLoader(false);
      Toast(successMessage);
      logCustomEvent(events.APP_RECOVERED);
      setTimeout(() => {
        navigation.replace(NavigationRoutes.APPSTACK);
      }, 400);
    } catch (error) {
      recoveryAction.current = null;
      setVisibleLoader(false);
      onFailure(error);
    }
  };

  const pickFile = async () => {
    if (recoveryAction.current) return;
    recoveryAction.current = 'picker';
    try {
      const [file] = await pick({
        transitionStyle: 'flipHorizontal',
        mode: 'import',
        allowMultiSelection: false,
      });
      if (!file?.name?.toLowerCase().endsWith('.rgb_backup')) {
        Toast('Invalid RGB backup file', true);
        return;
      }

      const [copy] = await keepLocalCopy({
        files: [{ uri: file.uri, fileName: file.name }],
        destination: 'documentDirectory',
      });
      if (copy?.status !== 'success') {
        Toast('Could not open the RGB backup file. Please try again.', true);
        return;
      }

      const filePath = copy.localUri.startsWith('file://')
        ? decodeURIComponent(copy.localUri.slice('file://'.length))
        : copy.localUri;
      await runRestore(
        () =>
          ApiHandler.restoreWithBackupFile({
            mnemonic: route.params.mnemonic,
            filePath,
          }),
        error => Toast(`Failed to restore ${error}`, true),
      );
    } catch (pickerError) {
      if (
        isErrorWithCode(pickerError) &&
        pickerError.code === errorCodes.OPERATION_CANCELED
      ) {
        return;
      }
      Toast('Could not open the RGB backup file. Please try again.', true);
    } finally {
      if (recoveryAction.current === 'picker') recoveryAction.current = null;
    }
  };

  const confirmPhraseRecovery = () => {
    if (recoveryAction.current) return;
    const mnemonic = route.params?.mnemonic;
    if (!mnemonic || !validateMnemonic(mnemonic)) {
      Toast(onBoarding.invalidMnemonic, true);
      return;
    }
    if (Storage.get(Keys.APPID)) {
      Toast(onBoarding.walletRecoveryAlreadySetUp, true);
      return;
    }

    recoveryAction.current = 'confirmation';
    Alert.alert(
      onBoarding.recoverWithPhraseOnly,
      onBoarding.recoverWithPhraseOnlyInfo,
      [
        {
          text: common.cancel,
          style: 'cancel',
          onPress: () => {
            if (recoveryAction.current === 'confirmation')
              recoveryAction.current = null;
          },
        },
        {
          text: onBoarding.recoverWithPhraseOnly,
          onPress: () => {
            if (recoveryAction.current !== 'confirmation') return;
            if (Storage.get(Keys.APPID)) {
              recoveryAction.current = null;
              Toast(onBoarding.walletRecoveryAlreadySetUp, true);
              return;
            }
            return runRestore(
              async () => {
                await ApiHandler.setupNewApp({
                  appName: '',
                  appType: AppType.ON_CHAIN,
                  pinMethod: PinMethod.DEFAULT,
                  passcode: '',
                  mnemonic,
                  authToken: '',
                  requireBitcoinWallet: true,
                });
                if (!Storage.get(Keys.APPID)) {
                  throw new Error(onBoarding.walletRecoveryFailed);
                }
              },
              () => Toast(onBoarding.walletRecoveryFailed, true),
              onBoarding.bitcoinWalletRecovered,
            );
          },
        },
      ],
    );
  };

  return (
    <ScreenContainer>
      <View>
        <ResponsePopupContainer
          visible={visibleLoader}
          enableClose={true}
          backColor={theme.colors.modalBackColor}
          borderColor={theme.colors.modalBackColor}
        >
          <InProgessPopupContainer
            title={onBoarding.recoverLoadingTitle}
            subTitle={onBoarding.recoverLoadingSubTitle}
            illustrationPath={
              isThemeDark
                ? require('src/assets/images/jsons/backupAndRecovery.json')
                : require('src/assets/images/jsons/backupAndRecovery_light.json')
            }
          />
        </ResponsePopupContainer>
      </View>
      <AppHeader
        title={'Recover Your Wallet'}
        subTitle={onBoarding.chooseRecoveryMethod}
      />
      <View style={styles.containerImg}>
        <ImportBackup />
      </View>

      <UploadAssetFileButton
        onPress={pickFile}
        title={'Choose File'}
        icon={isThemeDark ? <UploadFile /> : <UploadFileLight />}
      />
      <View style={styles.phraseOnlyOption}>
        <SecondaryCTA
          title={onBoarding.recoverWithPhraseOnly}
          onPress={confirmPhraseRecovery}
          disabled={visibleLoader}
        />
      </View>
    </ScreenContainer>
  );
};

export default ImportRgbBackup;
