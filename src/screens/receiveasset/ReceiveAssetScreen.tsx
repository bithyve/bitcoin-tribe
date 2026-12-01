import React, { useContext, useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { useMutation } from 'react-query';
import { useQuery } from '@realm/react';
import {
  CommonActions,
  useNavigation,
  useRoute,
} from '@react-navigation/native';
import { useMMKVBoolean } from 'react-native-mmkv';
import { useTheme } from 'react-native-paper';
import AppHeader from 'src/components/AppHeader';
import ScreenContainer from 'src/components/ScreenContainer';
import FooterNote from 'src/components/FooterNote';
import { LocalizationContext } from 'src/contexts/LocalizationContext';
import ShowQRCode from 'src/components/ShowQRCode';
import ReceiveQrClipBoard from '../receive/components/ReceiveQrClipBoard';
import { ApiHandler } from 'src/services/handler/apiHandler';
import { InvoiceMode } from 'src/models/interfaces/RGBWallet';
import useRgbWallets from 'src/hooks/useRgbWallets';
import Toast from 'src/components/Toast';
import { Keys } from 'src/storage';
import { RealmSchema } from 'src/storage/enum';
import { TribeApp } from 'src/models/interfaces/TribeApp';
import { hp, wp } from 'src/constants/responsive';
import AppType from 'src/models/enums/AppType';
import ResponsePopupContainer from 'src/components/ResponsePopupContainer';
import InProgessPopupContainer from 'src/components/InProgessPopupContainer';
import { AppTheme } from 'src/theme';
import { NavigationRoutes } from 'src/navigation/NavigationRoutes';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  InvoiceUtxoError,
  isInsufficientInvoiceSats,
} from 'src/services/rgb/requestReceiveInvoice';
import { hasEligibleInvoiceUtxo } from './hasEligibleInvoiceUtxo';

function ReceiveAssetScreen() {
  const { translations, formatString } = useContext(LocalizationContext);
  const {
    receciveScreen,
    common,
    assets,
    wallet: walletTranslation,
  } = translations;
  const theme: AppTheme = useTheme();
  const route = useRoute();
  const navigation = useNavigation();
  const {
    assetId = '',
    amount: requestedAmount = '',
    selectedType = 'bitcoin',
    invoiceExpiry = 86400,
    invoiceType = InvoiceMode.Blinded,
    useWatchTower = false,
  } = (route.params ?? {}) as {
    assetId?: string;
    amount?: number | string;
    selectedType?: 'bitcoin' | 'lightning';
    invoiceExpiry?: number;
    invoiceType?: InvoiceMode;
    useWatchTower?: boolean;
  };
  const [isThemeDark] = useMMKVBoolean(Keys.THEME_MODE);
  const rgbWallet = useRgbWallets({}).wallets[0];
  const app: TribeApp = useQuery(RealmSchema.TribeApp)[0];
  const { mutate: backupMutate } = useMutation(ApiHandler.backup);
  const isLightning = selectedType === 'lightning';
  const isOnChainWallet = app.appType === AppType.ON_CHAIN;
  const blinded = invoiceType === InvoiceMode.Blinded;
  const insets = useSafeAreaInsets();
  const styles = getStyles(insets);
  const generationStarted = useRef(false);

  const { mutate, isLoading: loading, data } = useMutation<{
    invoice: string;
    watchTowerWarning?: string;
  }>(
    () => {
      const amount = Number(requestedAmount);
      if (!Number.isSafeInteger(amount) || amount < 0) {
        throw new Error('Invalid invoice amount');
      }
      if (isLightning) {
        return ApiHandler.receiveAssetOnLN({
          assetId,
          amount,
          expiry: invoiceExpiry,
        });
      }
      return ApiHandler.receiveAsset({
        assetId,
        amount,
        linkedAsset: isOnChainWallet ? assetId : '',
        linkedAmount: isOnChainWallet ? amount : 0,
        expiry: invoiceExpiry,
        blinded,
        useWatchTower: isOnChainWallet && useWatchTower,
        reserveUtxos:
          blinded &&
          (isOnChainWallet || assetId === '') &&
          !hasEligibleInvoiceUtxo(rgbWallet?.utxos),
      });
    },
    {
      retry: false,
      onSuccess: result => {
        if (!isLightning) {
          backupMutate();
        }
        if (result.watchTowerWarning) {
          Toast(result.watchTowerWarning, true);
        }
      },
      onError: error => {
        if (!navigation.isFocused()) return;
        if (error instanceof InvoiceUtxoError) {
          if (isInsufficientInvoiceSats(error.reason)) {
            Toast(formatString(assets.insufficientSats, { amount: 2000 }), true);
          } else if (error.reason === undefined) {
            Toast(walletTranslation.failedToCreateUTXO, true);
          } else {
            Toast(assets.assetProcessErrorMsg, true);
          }
          ApiHandler.viewUtxos().catch(() => {});
          ApiHandler.refreshRgbWallet().catch(() => {});
        } else {
          Toast(error instanceof Error ? error.message : String(error), true);
        }
        if (!isLightning) {
          navigation.goBack();
        }
      },
    },
  );

  useEffect(() => {
    if (!generationStarted.current) {
      generationStarted.current = true;
      mutate();
    }
  }, [mutate]);

  const qrValue = data?.invoice;

  return (
    <ScreenContainer>
      <AppHeader
        title={assets.receiveAssetTitle}
        subTitle={assets.receiveAssetSubTitle}
        enableBack={true}
        onBackNavigation={() =>
          navigation.canGoBack()
            ? navigation.goBack()
            : navigation.dispatch(
                CommonActions.reset({
                  index: 0,
                  routes: [{ name: NavigationRoutes.HOME }],
                }),
              )
        }
      />

      <View>
        <ResponsePopupContainer
          visible={loading}
          enableClose={true}
          backColor={theme.colors.modalBackColor}
          borderColor={theme.colors.modalBackColor}
        >
          <InProgessPopupContainer
            title={assets.requestInvoiceProcessTitle}
            subTitle={assets.requestInvoiceProcessSubTitle}
            illustrationPath={
              isThemeDark
                ? require('src/assets/images/jsons/recieveAssetIllustrationDark.json')
                : require('src/assets/images/jsons/recieveAssetIllustrationLight.json')
            }
          />
        </ResponsePopupContainer>
      </View>
      {!loading && qrValue && (
        <View>
          <View style={styles.detailsContainer}>
            <ShowQRCode
              value={qrValue}
              title={
                selectedType === 'bitcoin'
                  ? receciveScreen.invoiceAddress
                  : receciveScreen.lightningAddress
              }
              qrTitleColor={
                selectedType === 'bitcoin'
                  ? theme.colors.btcCtaBackColor
                  : theme.colors.accent1
              }
            />
            <ReceiveQrClipBoard
              qrCodeValue={qrValue}
              message={assets.invoiceCopiedMsg}
            />
          </View>
        </View>
      )}
      <FooterNote
        title={common.note}
        subTitle={formatString(receciveScreen.noteSubTitle, {
          time: invoiceExpiry / 3600,
          type: invoiceType === InvoiceMode.Witness ? 'witness' : 'blinded',
        })}
        customStyle={styles.advanceOptionStyle}
      />
    </ScreenContainer>
  );
}

const getStyles = insets =>
  StyleSheet.create({
    advanceOptionStyle: {
      backgroundColor: 'transparent',
      position: 'absolute',
      bottom: insets.bottom,
      left: wp(20),
      right: wp(20),
    },
    detailsContainer: {
      height: '74%',
      marginTop: hp(20),
    },
    addAmountModalContainerStyle: {
      width: '96%',
      alignSelf: 'center',
    },
    footerView: {
      height: '8%',
      marginHorizontal: wp(16),
      marginVertical: wp(10),
    },
  });

export default ReceiveAssetScreen;
