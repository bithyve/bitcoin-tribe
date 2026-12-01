import { AppState, Image, Keyboard, Platform, StyleSheet, View } from 'react-native';
import React, {
  useContext,
  useState,
  useMemo,
  useRef,
} from 'react';
import {
  CommonActions,
  useNavigation,
  useRoute,
  type ParamListBase,
  type RouteProp,
} from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Modal, Portal, Switch, useTheme } from 'react-native-paper';
import { useMMKVBoolean, useMMKVString } from 'react-native-mmkv';
import { useMutation } from 'react-query';
import idx from 'idx';
import Clipboard from '@react-native-clipboard/clipboard';
import { useQuery } from '@realm/react';
import ScreenContainer from 'src/components/ScreenContainer';
import AppHeader from 'src/components/AppHeader';
import { LocalizationContext } from 'src/contexts/LocalizationContext';
import { AppTheme } from 'src/theme';
import { hp } from 'src/constants/responsive';
import { ApiHandler } from 'src/services/handler/apiHandler';
import { parseRgbInvoiceAmount } from 'src/services/rgb/rgbInvoiceAmount';
import Toast from 'src/components/Toast';
import TextField from 'src/components/TextField';
import Buttons from 'src/components/Buttons';
import AppText from 'src/components/AppText';
import AppTouchable from 'src/components/AppTouchable';
import GradientView from 'src/components/GradientView';
import {
  Asset,
  AssetSchema,
  AssetType,
  AssetVisibility,
  Coin,
  Collectible,
  InflatableFungibleAsset,
  UniqueDigitalAsset,
  WalletOnlineStatus,
} from 'src/models/interfaces/RGBWallet';
import { TxPriority } from 'src/services/wallets/enums';
import { Keys } from 'src/storage';
import ClearIcon from 'src/assets/images/clearIcon.svg';
import ClearIconLight from 'src/assets/images/clearIcon_light.svg';
import {
  AverageTxFees,
  AverageTxFeesByNetwork,
} from 'src/services/wallets/interfaces';
import { numberWithCommas } from 'src/utils/numberWithCommas';
import config, { APP_STAGE } from 'src/utils/config';
import FeePriorityButton from '../send/components/FeePriorityButton';
import ModalContainer from 'src/components/ModalContainer';
import SendAssetSuccess from './components/SendAssetSuccess';
import Colors from 'src/theme/Colors';
import { RealmSchema } from 'src/storage/enum';
import KeyboardAvoidView from 'src/components/KeyboardAvoidView';
import ModalLoading from 'src/components/ModalLoading';
import InfoIcon from 'src/assets/images/infoIcon.svg';
import InfoIconLight from 'src/assets/images/infoIcon_light.svg';
import DonationTransferInfoModal from './components/DonationTransferInfoModal';
import AssetIcon from 'src/components/AssetIcon';
import dbManager from 'src/storage/realm/dbManager';
import { NavigationRoutes } from 'src/navigation/NavigationRoutes';
import { formatTUsdt } from 'src/utils/snakeCaseToCamelCaseCase';
import { AppContext } from 'src/contexts/AppContext';
import { events, logCustomEvent } from 'src/services/analytics';
import {
  createFeeCalculator,
  type FeeQuote,
  type GasFreeTransferRequest,
} from 'orbis1-sdk-rn';
import Fonts from 'src/constants/Fonts';
import PaymentMethodButton, { PaymentMethodType } from '../send/components/PaymentMethodButton';
import { saveGasFreeTransaction } from 'src/utils/gasFreeTransactions';
import { TribeApp } from 'src/models/interfaces/TribeApp';
import AppType from 'src/models/enums/AppType';
import { sendAssetWithUtxoRetry, sendOnChainAssetOnce } from './sendAssetWithUtxoRetry';

const gasFreeFeeCalculator = createFeeCalculator();

/** Orbis1 gas-free transfers expect 6 decimal asset precision. */
const GAS_FREE_ASSET_PRECISION = 6;

type AssetSendResult = {
  txid?: string;
  error?: string;
};

type QuotedAssetTransfer = {
  quote: FeeQuote;
  invoice: string;
  amount: number;
};

type SendAssetRoute = RouteProp<{
  [NavigationRoutes.SENDASSET]: {
    assetId: string;
    rgbInvoice?: string;
    amount?: string;
    isUDA?: boolean;
  };
}, NavigationRoutes.SENDASSET>;

function formatAtomicAmount(amount: string | number, precision: number) {
  const digits = String(amount).replace(/^0+(?=\d)/, '');
  if (!/^\d+$/.test(digits)) return '';
  if (precision === 0) return digits;

  const padded = digits.padStart(precision + 1, '0');
  const whole = padded.slice(0, -precision);
  const fraction = padded.slice(-precision).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

type ItemProps = {
  name: string;
  details?: string;
  image?: string;
  tag?: string;
  onPressAsset?: (item: any) => void;
  assetId?: string;
  amount?: string | number;
  verified?: boolean;
  iconUrl?: string;
};

const AssetItem = ({
  name,
  details,
  image,
  tag,
  onPressAsset,
  assetId,
  amount,
  verified,
  iconUrl,
}: ItemProps) => {
  const theme: AppTheme = useTheme();
  const [isThemeDark] = useMMKVBoolean(Keys.THEME_MODE);
  const styles = useMemo(() => getStyles(theme, 100, undefined), [theme]);
  return (
    <AppTouchable onPress={onPressAsset}>
      <GradientView
        style={styles.assetItemWrapper}
        colors={[
          theme.colors.cardGradient1,
          theme.colors.cardGradient2,
          theme.colors.cardGradient3,
        ]}>
        {image ? (
          <View style={styles.identiconWrapper}>
            <Image
              source={{
                uri: image,
              }}
              style={styles.imageStyle}
            />
          </View>
        ) : (
          <View style={styles.identiconWrapper}>
            {/* <View style={styles.identiconWrapper2}> */}
            <AssetIcon
              iconUrl={iconUrl}
              assetID={assetId}
              size={50}
              verified={verified}
            />
            {/* </View> */}
          </View>
        )}
        <View style={styles.assetDetailsWrapper}>
          <AppText numberOfLines={1} variant="body2" style={styles.nameText}>
            {name}
          </AppText>
          <AppText numberOfLines={1} variant="body2" style={styles.detailsText}>
            {details}
          </AppText>
        </View>
        <View style={styles.amountWrapper}>
          <View
            style={[
              styles.amountTextWrapper,
              {
                backgroundColor:
                  tag === 'Coin'
                    ? isThemeDark
                      ? theme.colors.accent
                      : theme.colors.accent1
                    : theme.colors.accent4,
              },
            ]}>
            <AppText
              variant="smallCTA"
              style={[
                styles.amountText,
                {
                  color: isThemeDark
                    ? Colors.Black
                    : tag === 'Coin'
                      ? Colors.White
                      : Colors.Black,
                },
              ]}>
              {numberWithCommas(amount)}
            </AppText>
          </View>
        </View>
      </GradientView>
    </AppTouchable>
  );
};

const SendAssetScreen = () => {
  const { assetId, rgbInvoice, amount, isUDA } = useRoute<SendAssetRoute>().params;
  const theme: AppTheme = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<ParamListBase>>();
  const { translations } = useContext(LocalizationContext);
  const {
    sendScreen,
    common,
    assets,
    wallet: walletTranslation,
  } = translations;
  const iconRef = useRef(null);
  const app = useQuery<TribeApp>(RealmSchema.TribeApp)[0] as TribeApp;

  const [averageTxFeeJSON] = useMMKVString(Keys.AVERAGE_TX_FEE_BY_NETWORK);
  const averageTxFeeByNetwork: AverageTxFeesByNetwork = averageTxFeeJSON
    ? JSON.parse(averageTxFeeJSON)
    : {};
  const averageTxFee: AverageTxFees =
    averageTxFeeByNetwork[config.NETWORK_TYPE];
  const coins = useQuery<Coin>(RealmSchema.Coin);
  const collectibles = useQuery<Collectible>(RealmSchema.Collectible);
  const udas = useQuery<UniqueDigitalAsset>(RealmSchema.UniqueDigitalAsset);
  const ifas = useQuery<InflatableFungibleAsset>(RealmSchema.IFA);
  const allAssets: Partial<Asset>[] = [...coins, ...collectibles, ...udas, ...ifas];
  const assetData = allAssets.find(item => item.assetId === assetId);
  const [invoice, setInvoice] = useState(rgbInvoice || '');
  const invoiceRef = useRef(rgbInvoice || '');
  const precision = assetData?.precision || assetData?.metaData?.precision || 0;
  const [assetAmount, setAssetAmount] = useState(
    assetData?.assetSchema.toUpperCase() === AssetSchema.UDA
      ? '1'
      : amount && amount !== '0'
        ? formatAtomicAmount(amount, precision)
        : '',
  );
  const recipientAmount = parseRgbInvoiceAmount(assetAmount.replace(/,/g, ''), precision);

  const [inputHeight, setInputHeight] = useState(100);
  const [loading, setLoading] = useState(false);
  const submission = useRef<'idle' | 'sending' | 'sent'>('idle');
  const [visible, setVisible] = useState(false);
  const [visibleDonationTranferInfo, setVisibleDonationTranferInfo] =
    useState(false);
  const [visibleSpendableErrInfo, setVisibleSpendableErrInfo] = useState(false);
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 });
  const [validatingInvoiceLoader, setValidatingInvoiceLoader] = useState(false);
  const [customFee, setCustomFee] = useState('');
  const [amountValidationError, setAmountValidationError] = useState('');
  const [invoiceValidationError, setInvoiceValidationError] = useState('');
  const [customAmtValidationError, setCustomAmtValidationError] = useState('');
  const [successStatus, setSuccessStatus] = useState(false);
  const [isThemeDark] = useMMKVBoolean(Keys.THEME_MODE);
  const [selectedPriority, setSelectedPriority] = useState(TxPriority.LOW);
  const [isDonation, setIsDonation] = useState(false);
  const selectedFeeRate = selectedPriority === TxPriority.CUSTOM
    ? Number(customFee)
    : averageTxFee?.[selectedPriority]?.feePerByte;
  const adjustedFeeRate = selectedFeeRate === 1 ? 2 : selectedFeeRate;
  // The on-chain native bridge converts fee rates to unsigned integers.
  const feeRate = app.appType === AppType.ON_CHAIN && adjustedFeeRate !== undefined
    ? Math.trunc(adjustedFeeRate)
    : adjustedFeeRate;
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType | null>(PaymentMethodType.SATS);
  const [quotedTransfer, setQuotedTransfer] = useState<QuotedAssetTransfer | null>(null);
  const gasFreeQuote = quotedTransfer?.quote;
  const [quoteExpiration, setQuoteExpiration] = useState<number | null>(null);
  const [requestingQuote, setRequestingQuote] = useState(false);
  const { mutate: backupMutate } = useMutation(ApiHandler.backup);
  
  // Check if gas-free feature is available
  const isGasFreeAvailable = useMemo(() => {
    return ApiHandler.isGasFreeAvailable();
  }, []);

  const canUseGasFree =
    isGasFreeAvailable && precision === GAS_FREE_ASSET_PRECISION;


  /** SDK local fee estimate (0.1% / min / max) — shown before requesting a live quote. */
  const gasFreeServiceFeeEstimate = useMemo(() => {
    if (
      paymentMethod !== PaymentMethodType.DOLLARS ||
      precision !== GAS_FREE_ASSET_PRECISION
    ) {
      return null;
    }
    if (!recipientAmount) return null;
    return gasFreeFeeCalculator.estimateFeeInAsset(recipientAmount, 1, precision);
  }, [paymentMethod, recipientAmount, precision]);

  const styles = getStyles(theme, inputHeight, tooltipPos);
  const { isWalletOnline } = useContext(AppContext);
  const isButtonDisabled = useMemo(() => {
    if (
      isWalletOnline === WalletOnlineStatus.Error ||
      isWalletOnline === WalletOnlineStatus.InProgress
    ) {
      return true;
    }
    return (
      !invoice ||
      !recipientAmount ||
      (paymentMethod === PaymentMethodType.SATS && (!Number.isFinite(feeRate) || feeRate <= 0))
    );
  }, [isWalletOnline, invoice, recipientAmount, paymentMethod, feeRate]);

  const handleAmountInputChange = text => {
    let regex;
    if (precision === 0) {
      regex = /^[1-9]\d*$/;
    } else {
      regex = new RegExp(`^(0|[1-9]\\d*)(\\.\\d{0,${precision}})?$`);
    }
    if (text === '' || regex.test(text)) {
      const numericValue = parseFloat(text || '0');
      if (Number(assetData?.balance.spendable) / 10 ** precision === 0) {
        Keyboard.dismiss();
        Toast(
          sendScreen.spendableBalanceMsg + assetData?.balance.spendable,
          true,
        );
      } else if (
        numericValue <=
        Number(assetData?.balance.spendable) / 10 ** precision
      ) {
        setAssetAmount(text);
      } else {
        Keyboard.dismiss();
        Toast(
          assets.checkSpendableAmt +
            Number(assetData?.balance.spendable) / 10 ** precision,
          true,
        );
      }
    }
  };

  const getFeeRateByPriority = (priority: TxPriority) => {
    return idx(averageTxFee, _ => _[priority].feePerByte) || 0;
  };
  const getEstimatedBlocksByPriority = (priority: TxPriority) => {
    return idx(averageTxFee, _ => _[priority].estimatedBlocks) || 0;
  };

  const validateDecodedInvoice = (
    decodedInvoice: Awaited<ReturnType<typeof ApiHandler.decodeInvoice>>,
  ) => {
    if (decodedInvoice.network?.toUpperCase() !== config.NETWORK_TYPE) {
      throw new Error('This invoice is not valid for the current network.');
    }
    if (decodedInvoice.assetId && decodedInvoice.assetId !== assetId) {
      throw new Error(assets.invoiceMisamatchMsg);
    }
  };

  const sendAsset = async () => {
    if (submission.current !== 'idle') return;
    submission.current = 'sending';
    setLoading(true);
    let submitting = false;

    try {
      if (!recipientAmount) throw new Error('Enter a valid transfer amount.');
      const decodedInvoice = await ApiHandler.decodeInvoice(invoice);
      validateDecodedInvoice(decodedInvoice);

      if (paymentMethod === PaymentMethodType.DOLLARS) {
        if (precision !== GAS_FREE_ASSET_PRECISION) {
          throw new Error('Gas-free transfers are only available for assets with 6 decimal places.');
        }
        if (!gasFreeQuote) {
          throw new Error('Gas-free quote not found. Please try again.');
        }
        if (quotedTransfer.invoice !== invoice || quotedTransfer.amount !== recipientAmount) {
          throw new Error('The amount or invoice changed. Request a new quote.');
        }

        const request: GasFreeTransferRequest = {
          userId: app.publicId,
          assetId,
          transferAmount: recipientAmount,
          recipientInvoice: invoice,
          transportEndpoints: decodedInvoice.transportEndpoints,
        };
        const totalRequired = recipientAmount + gasFreeQuote.serviceFeeAmount;
        const spendable = Number(assetData?.balance.spendable);
        if (totalRequired > spendable) {
          const shortfall = (totalRequired - spendable) / (10 ** precision);
          throw new Error(
            `Insufficient balance. You need ${shortfall.toFixed(precision)} more ${assetData?.ticker || 'tokens'} to cover the service fee.`,
          );
        }

        submitting = true;
        const result = await ApiHandler.confirmGasFreeTransfer(request, gasFreeQuote);
        if (!result?.txid) {
          throw new Error('Gas-free transfer did not return a transaction ID.');
        }
        submission.current = 'sent';

        saveGasFreeTransaction({
          txid: result.txid,
          assetId,
          recipientAmount,
          recipientInvoice: invoice,
          timestamp: Date.now(),
          feeQuote: {
            quoteId: gasFreeQuote.quoteId,
            serviceFeeAmount: gasFreeQuote.serviceFeeAmount,
            serviceFeeInvoice: gasFreeQuote.serviceFeeInvoice,
            serviceFeeRecipientId: gasFreeQuote.serviceFeeRecipientId,
            miningFeeSats: gasFreeQuote.miningFeeSats,
            feeRateSatPerVByte: gasFreeQuote.feeRateSatPerVByte,
            serviceFeePercentage: gasFreeQuote.serviceFeePercentage,
            expiresAt: gasFreeQuote.expiresAt,
            createdAt: gasFreeQuote.createdAt,
          },
        });
        setSuccessStatus(true);
        logCustomEvent(events.SEND_ASSET);
        return;
      }

      if (paymentMethod !== PaymentMethodType.SATS) {
        throw new Error('Invalid payment method');
      }
      if (!Number.isFinite(feeRate) || feeRate <= 0) {
        throw new Error('Select a valid fee rate.');
      }
      const request = {
        assetId,
        blindedUTXO: decodedInvoice.recipientId,
        amount: recipientAmount,
        consignmentEndpoints: decodedInvoice.transportEndpoints[0],
        feeRate,
        isDonation,
        schema: assetData?.assetSchema.toUpperCase(),
        witnessSats: decodedInvoice.recipientId.includes(':wvout') ? 330 : 0,
      };
      const screenIsActive = () =>
        AppState.currentState === 'active' && navigation.isFocused();
      const prepareRetry = async () => {
        submitting = false;
        if (!screenIsActive()) return false;
        try {
          if (!(await ApiHandler.createUtxos())) {
            throw new Error(walletTranslation.failedToCreateUTXO);
          }
        } catch (error) {
          if (`${error}`.includes('Insufficient sats for RGB')) {
            throw new Error(assets.insufficientSats.replace('{amount}', '2000'));
          }
          throw error;
        }
        return screenIsActive();
      };
      const submit = () => {
        submitting = true;
        return ApiHandler.sendAsset(request);
      };
      const response: AssetSendResult = app.appType === AppType.ON_CHAIN
        ? await sendAssetWithUtxoRetry(
            () => sendOnChainAssetOnce(
              [app.publicId, config.NETWORK_TYPE, decodedInvoice.recipientId],
              assetId,
              issuedAssetId => ApiHandler.findOnChainAssetSend(issuedAssetId, decodedInvoice.recipientId),
              submit,
            ),
            prepareRetry,
          )
        : await submit();
      if (!response?.txid) {
        if (response?.error === 'details=Error from bdk: UTXO not found in the internal database') {
          throw new Error('Unable to sync your UTXOs. Refresh your wallet from the Home screen.');
        }
        throw new Error(response?.error || 'The wallet did not return a transaction ID.');
      }

      submission.current = 'sent';
      setSuccessStatus(true);
      logCustomEvent(events.SEND_ASSET);
      backupMutate();
    } catch (error) {
      setVisible(false);
      const message = error?.message || error?.code || `${error}`;
      Toast(
        submitting ? `${message} Check your transfer history before retrying.` : message,
        true,
      );
    } finally {
      if (submission.current === 'sending') {
        submission.current = 'idle';
      }
      setLoading(false);
    }
  };

  const validateAndSetInvoice = async (rawText: string, fromPaste = false) => {
    const cleanedText = rawText.replace(/\s/g, '');
    const currentInput = invoiceRef.current;
    try {
      fromPaste && setValidatingInvoiceLoader(true);
      if (!cleanedText) {
        if (fromPaste) {
          Toast('Clipboard is empty. Please copy a valid invoice.', true);
        } else {
          setInvoiceValidationError('Invoice cannot be empty.');
        }
        return;
      }

      const decodedInvoice = await ApiHandler.decodeInvoice(cleanedText);
      if (invoiceRef.current !== currentInput) return;
      validateDecodedInvoice(decodedInvoice);
      invoiceRef.current = cleanedText;
      setInvoice(cleanedText);
      setInvoiceValidationError('');
      if (decodedInvoice.assignment?.amount) {
        setAssetAmount(formatAtomicAmount(decodedInvoice.assignment.amount, precision));
      }
    } catch (error) {
      if (invoiceRef.current === currentInput) {
        setInvoiceValidationError(error?.message || 'Invalid invoice');
      }
    } finally {
      fromPaste && setValidatingInvoiceLoader(false);
    }
  };

  const handlePasteAddress = async () => {
    const clipboardValue = await Clipboard.getString();
    await validateAndSetInvoice(clipboardValue, true);
  };

  const handleInvoiceInputChange = (text: string) => {
    const cleaned = text.replace(/\s/g, '');
    invoiceRef.current = cleaned;
    setInvoice(cleaned);
    setInvoiceValidationError('');
  };

  const handleInvoiceBlur = () => {
    void validateAndSetInvoice(invoiceRef.current, false);
  };

  const setMaxAmount = () => {
    const spendable = Number(assetData?.balance?.spendable);
    if (isNaN(spendable)) return;

    let maxAmountBaseUnits = spendable;

    if (
      paymentMethod === PaymentMethodType.DOLLARS &&
      precision === GAS_FREE_ASSET_PRECISION
    ) {
      const { feeInAsset } = gasFreeFeeCalculator.estimateFeeInAsset(
        spendable,
        1,
        precision,
      );
      maxAmountBaseUnits = Math.max(0, spendable - feeInAsset);
    }

    setAssetAmount(formatAtomicAmount(maxAmountBaseUnits, precision));
  };

  const handleCustomFeeInput = text => {
    const isValidNumber = /^\d*\.?\d*$/.test(text);
    if (text.startsWith('0') && !text.startsWith('0.')) {
      setCustomFee(text.replace(/^0+/, ''));
      setCustomAmtValidationError(sendScreen.validationZeroNotAllowed);
      return;
    }
    const numericValue = parseFloat(text);
    if (!isValidNumber || isNaN(numericValue) || numericValue < 1) {
      setCustomFee('');
      return;
    }
    setCustomAmtValidationError('');
    setCustomFee(text);
  };

  const openTooltip = () => {
    iconRef.current?.measureInWindow((x, y) => {
      setTooltipPos({ x, y });
      setVisibleSpendableErrInfo(true);
    });
  };

  const clearInvoice = () => {
    invoiceRef.current = '';
    setInvoice('');
    setInvoiceValidationError('');
  };

  return (
    <ScreenContainer>
      <AppHeader title={assets.sendAssetTitle} subTitle={''} />
      <View>
        <ModalLoading visible={validatingInvoiceLoader} />
      </View>
      <KeyboardAvoidView style={styles.container}>
        <AssetItem
          name={formatTUsdt(assetData?.name)}
          details={
            assetData?.assetSchema.toUpperCase() === AssetSchema.Collectible
              ? formatTUsdt(assetData?.details)
              : formatTUsdt(assetData?.ticker)
          }
          image={
            assetData?.assetSchema.toUpperCase() !== AssetSchema.Coin
              ? Platform.select({
                  android: `file://${
                    assetData?.media?.filePath ||
                    assetData?.token?.media.filePath
                  }`,
                  ios:
                    assetData?.media?.filePath ||
                    assetData?.token?.media?.filePath,
                })
              : null
          }
          tag={
            assetData?.assetSchema.toUpperCase() === AssetSchema.Coin
              ? assets.coin
              : assets.collectible
          }
          assetId={assetId}
          amount={
            precision === 0
              ? assetData?.balance.spendable
              : Number(assetData?.balance.spendable) / 10 ** precision
          }
          verified={assetData?.issuer?.verified}
          iconUrl={assetData?.iconUrl}
        />
        <AppText variant="body2" style={styles.labelstyle}>
          {sendScreen.recipientInvoice}
        </AppText>
        <TextField
          value={invoice}
          onChangeText={handleInvoiceInputChange}
          placeholder={assets.invoice}
          style={styles.input}
          multiline={true}
          returnKeyType="done"
          onContentSizeChange={event => {
            setInputHeight(event.nativeEvent.contentSize.height);
          }}
          numberOfLines={3}
          contentStyle={invoice ? styles.contentStyle : styles.contentStyle1}
          inputStyle={styles.inputStyle}
          rightText={!invoice && sendScreen.paste}
          rightIcon={
            invoice && isThemeDark ? <ClearIcon /> : <ClearIconLight />
          }
          onRightTextPress={() =>
            invoice ? clearInvoice() : handlePasteAddress()
          }
          rightCTAStyle={styles.rightCTAStyle}
          rightCTATextColor={theme.colors.accent1}
          error={invoiceValidationError}
          onBlur={handleInvoiceBlur}
        />
        <AppText variant="body2" style={styles.labelstyle}>
          {sendScreen.enterAmount}
        </AppText>
        <TextField
          value={assetAmount}
          onChangeText={handleAmountInputChange}
          placeholder={assets.amount}
          keyboardType="numeric"
          style={styles.input}
          inputStyle={styles.inputStyle}
          rightText={common.max}
          onRightTextPress={setMaxAmount}
          rightCTAStyle={styles.rightCTAStyle}
          rightCTATextColor={theme.colors.accent1}
          disabled={assetData?.assetSchema.toUpperCase() === AssetType.UDA}
          error={amountValidationError}
          errorInfo={Number(assetData?.balance.spendable) === 0}
          onPressErrorInfo={() => openTooltip()}
          errInfoIconRef={iconRef}
        />
        <View style={styles.availableBalanceWrapper}>
          <AppText variant="body2" style={styles.labelstyle}>
            {sendScreen.availableBalance}
          </AppText>
          <View style={styles.balanceWrapper}>
            <AppText variant="body2" style={styles.availableBalanceText}>
              {precision === 0
                ? numberWithCommas(Number(assetData?.balance.spendable))
                : Number(assetData?.balance.spendable) / 10 ** precision}
            </AppText>
          </View>
        </View>
        {/* Select Payment Method */}
        <View style={styles.divider} />

        {config.ENVIRONMENT !== APP_STAGE.PRODUCTION && (
          <View>
            <AppText variant="body2" style={styles.labelstyle}>
              {sendScreen.selectPaymentMethod}
            </AppText>
            <PaymentMethodButton
              paymentMethod={paymentMethod}
              setPaymentMethod={setPaymentMethod}
              disableDollars={!canUseGasFree}
              onDisabledDollarsPress={() => {
                if (!isGasFreeAvailable) {
                  Toast('Gas-free is not available.', true);
                  return;
                }
                Toast(
                  'Gas-free transfers are only available for assets with 6 decimal places.',
                  true,
                );
              }}
            />
          </View>
        )}

        {paymentMethod == PaymentMethodType.SATS && (
          <>
            <AppText variant="body2" style={styles.labelstyle}>
              {sendScreen.fee}
            </AppText>
            <View style={styles.feeContainer}>
              <FeePriorityButton
                title={sendScreen.low}
                priority={TxPriority.LOW}
                selectedPriority={selectedPriority}
                setSelectedPriority={() => {
                  if (averageTxFee && averageTxFee[TxPriority.LOW]) {
                    setSelectedPriority(TxPriority.LOW);
                  } else {
                    Toast(
                      'Unable to load transaction fee data. Please try again later.',
                      true,
                    );
                  }
                }}
                feeRateByPriority={getFeeRateByPriority(TxPriority.LOW)}
                estimatedBlocksByPriority={getEstimatedBlocksByPriority(
                  TxPriority.LOW,
                )}
              />
              <FeePriorityButton
                title={sendScreen.medium}
                priority={TxPriority.MEDIUM}
                selectedPriority={selectedPriority}
                setSelectedPriority={() => {
                  if (averageTxFee && averageTxFee[TxPriority.MEDIUM]) {
                    setSelectedPriority(TxPriority.MEDIUM);
                  } else {
                    Toast(
                      'Unable to load transaction fee data. Please try again later.',
                      true,
                    );
                  }
                }}
                feeRateByPriority={getFeeRateByPriority(TxPriority.MEDIUM)}
                estimatedBlocksByPriority={getEstimatedBlocksByPriority(
                  TxPriority.MEDIUM,
                )}
              />
              <FeePriorityButton
                title={sendScreen.high}
                priority={TxPriority.HIGH}
                selectedPriority={selectedPriority}
                setSelectedPriority={() => {
                  if (averageTxFee && averageTxFee[TxPriority.HIGH]) {
                    setSelectedPriority(TxPriority.HIGH);
                  } else {
                    Toast(
                      'Unable to load transaction fee data. Please try again later.',
                      true,
                    );
                  }
                }}
                feeRateByPriority={getFeeRateByPriority(TxPriority.HIGH)}
                estimatedBlocksByPriority={getEstimatedBlocksByPriority(
                  TxPriority.HIGH,
                )}
              />
              <FeePriorityButton
                title={sendScreen.custom}
                priority={TxPriority.CUSTOM}
                selectedPriority={selectedPriority}
                setSelectedPriority={() => {
                  setSelectedPriority(TxPriority.CUSTOM);
                }}
                feeRateByPriority={0}
                estimatedBlocksByPriority={1}
              />
            </View>
          </>
        )}
        {/* Gas Free Fee section  */}
        {paymentMethod == PaymentMethodType.DOLLARS && (
          <>
            <View style={styles.orbis1BannerCtr}>
              <AppText variant="caption" style={{ color: 'white' }}>
                GasFree powered by Orbis1
              </AppText>
            </View>

            <AppText variant="body2" style={styles.labelstyle}>
              {sendScreen.fee}
            </AppText>
            <View style={styles.gasFreeFeeContainer}>
              <View style={styles.gasFreeFeeTxtCtr}>
                <AppText
                  variant="subtitle2"
                  style={{ fontFamily: Fonts.LufgaMedium }}
                >
                  {sendScreen.estimatedFee}
                </AppText>
                <AppText
                  variant="subtitle2"
                  style={{
                    color: theme.colors.accent1,
                    fontFamily: Fonts.LufgaMedium,
                  }}
                >
                  {gasFreeServiceFeeEstimate != null
                    ? `$${gasFreeServiceFeeEstimate.feeUsd.toFixed(2)}`
                    : '—'}
                </AppText>
              </View>
              <AppText variant="caption" style={{ color: '#787878' }}>
                {sendScreen.exactFeeShownOnConfirmation}
              </AppText>
            </View>
          </>
        )}

        {selectedPriority === TxPriority.CUSTOM && (
          <View style={styles.inputWrapper}>
            <AppText variant="body2" style={styles.labelstyle}>
              {sendScreen.customFee}
            </AppText>
            <TextField
              value={customFee}
              onChangeText={handleCustomFeeInput}
              placeholder={sendScreen.enterCustomFee}
              keyboardType={'numeric'}
              inputStyle={styles.customFeeInputStyle}
              contentStyle={styles.feeInputContentStyle}
              rightText={'sat/vB'}
              onRightTextPress={() => {}}
              rightCTATextColor={theme.colors.headingColor}
              error={customAmtValidationError}
              onSubmitEditing={() => {
                setCustomAmtValidationError('');
              }}
            />
          </View>
        )}

        {paymentMethod === PaymentMethodType.SATS && (
          <View style={styles.containerSwitch}>
            <AppText variant="body1" style={styles.sendDonationTitle}>
              {assets.sendAsDonation}
            </AppText>
            <View style={styles.switchWrapper}>
              <AppTouchable onPress={() => setVisibleDonationTranferInfo(true)}>
                {isThemeDark ? (
                  <InfoIcon width={30} height={30} />
                ) : (
                  <InfoIconLight width={30} height={30} />
                )}
              </AppTouchable>

              <Switch
                value={isDonation}
                onValueChange={value => setIsDonation(value)}
                color={theme.colors.accent1}
              />
            </View>
          </View>
        )}

        <ModalContainer
          title={
            successStatus
              ? sendScreen.successTitle
              : sendScreen.sendConfirmation
          }
          subTitle={!successStatus ? sendScreen.sendConfirmationSubTitle : ''}
          visible={visible}
          enableCloseIcon={false}
          onDismiss={() => {
            if (submission.current !== 'idle') return;
            setVisible(false);
          }}
        >
          <SendAssetSuccess
            // transID={idx(sendTransactionMutation, _ => _.data.txid) || ''}
            assetName={formatTUsdt(assetData?.name)}
            amount={assetAmount && assetAmount.replace(/,/g, '')}
            ticker={assetData?.ticker}
            feeRate={String(feeRate ?? 0)}
            selectedPriority={selectedPriority}
            onSuccessStatus={successStatus}
            gasFreeFee={
              gasFreeQuote
                ? `${gasFreeQuote.serviceFeeAmount / 10 ** precision} ${
                    assetData?.ticker || ''
                  }`
                : '0'
            }
            isGasFree={paymentMethod === PaymentMethodType.DOLLARS}
            quoteExpiration={quoteExpiration}
            onQuoteExpired={() => {
              setVisible(false);
              Toast('Quote expired. Please try again.', true);
            }}
            onSuccessPress={() => {
              setVisible(false);
              setTimeout(() => {
                if (isUDA) {
                  dbManager.updateObjectByPrimaryId(
                    RealmSchema.UniqueDigitalAsset,
                    'assetId',
                    assetId,
                    {
                      visibility: AssetVisibility.HIDDEN,
                    },
                  );
                  navigation.replace(NavigationRoutes.HOME);
                } else {
                  navigation.dispatch(
                    CommonActions.setParams({
                      params: { askReview: true },
                      key: navigation.getState().routes[
                        navigation.getState().index - 1
                      ]?.key,
                    }),
                  );
                  navigation.goBack();
                }
              }, 600);
            }}
            onPress={sendAsset}
            estimateBlockTime={
              selectedPriority === TxPriority.CUSTOM
                ? 1
                : getEstimatedBlocksByPriority(selectedPriority)
            }
          />
        </ModalContainer>
      </KeyboardAvoidView>
      <View style={styles.buttonWrapper}>
        <Buttons
          primaryTitle={
            requestingQuote ? 'Preparing Transaction...' : common.next
          }
          primaryOnPress={async () => {
            if (!recipientAmount) return;
            if (recipientAmount > Number(assetData?.balance.spendable)) {
              Keyboard.dismiss();
              if (Number(assetData?.balance.spendable) === 0) {
                setAmountValidationError(
                  sendScreen.spendableBalanceMsg + assetData?.balance.spendable,
                );
                return;
              }
              setAmountValidationError(
                assets.checkSpendableAmt + assetData?.balance.spendable,
              );
              return;
            }
            Keyboard.dismiss();

            // For gas-free (DOLLARS) payment, request fee quote first
            if (paymentMethod === PaymentMethodType.DOLLARS) {
              if (precision !== GAS_FREE_ASSET_PRECISION) {
                Toast(
                  'Gas-free transfers are only available for assets with 6 decimal places.',
                  true,
                );
                return;
              }
              setRequestingQuote(true);
              try {
                const quote = await ApiHandler.requestGasFreeQuote(
                  app.publicId,
                  assetId,
                  recipientAmount,
                  invoice,
                );
                setQuotedTransfer({ quote, invoice, amount: recipientAmount });

                // Calculate expiration time
                const expiresAt = new Date(quote.expiresAt).getTime();
                setQuoteExpiration(expiresAt);

                setRequestingQuote(false);
                setVisible(true);
              } catch (error) {
                setRequestingQuote(false);
                Toast(`Failed to get gas-free quote: ${error.message}`, true);
              }
            } else {
              // For regular (SATS) payment, show modal directly
              setVisible(true);
            }
          }}
          disabled={
            isButtonDisabled ||
            loading ||
            requestingQuote ||
            amountValidationError.length > 0 ||
            customAmtValidationError.length > 0 ||
            invoiceValidationError.length > 0
          }
          width={'100%'}
        />
      </View>
      <View>
        <DonationTransferInfoModal
          visible={visibleDonationTranferInfo}
          primaryCtaTitle={common.okay}
          primaryOnPress={() => setVisibleDonationTranferInfo(false)}
        />
      </View>
      <Portal>
        <Modal
          visible={visibleSpendableErrInfo}
          onDismiss={() => setVisibleSpendableErrInfo(false)}
          contentContainerStyle={styles.tooltipContainer}
        >
          <AppText variant="caption" style={styles.tooltipText}>
            {sendScreen.spendableBalErrorInfo}
          </AppText>
        </Modal>
      </Portal>
    </ScreenContainer>
  );
};

const getStyles = (theme: AppTheme, inputHeight, tooltipPos) =>
  StyleSheet.create({
    container: {
      flex: 1,
    },
    input: {
      // marginVertical: hp(10),
    },
    inputStyle: {
      width: '80%',
      paddingBottom: hp(5),
    },
    invoiceInputStyle: {
      borderRadius: hp(20),
      height: Math.max(100, inputHeight),
    },
    contentStyle: {
      borderRadius: 0,
      marginVertical: hp(25),
      marginBottom: 0,
      height: Math.max(95, inputHeight),
      marginTop: 0,
    },
    contentStyle1: {
      height: hp(50),
    },
    buttonWrapper: {
      marginVertical: hp(5),
    },
    assetItemWrapper: {
      flexDirection: 'row',
      width: '100%',
      padding: hp(15),
      borderColor: theme.colors.borderColor,
      borderWidth: 1,
      alignItems: 'center',
      borderRadius: 15,
      height: hp(70),
      marginBottom: hp(10),
    },
    imageStyle: {
      height: hp(50),
      width: hp(50),
      borderRadius: 10,
    },
    assetDetailsWrapper: {
      width: '37%',
      paddingLeft: hp(20),
    },
    amountWrapper: {
      width: '48%',
      alignItems: 'flex-end',
    },
    identiconWrapper: {
      width: '15%',
      height: '100%',
      justifyContent: 'center',
    },
    identiconView: {
      height: 50,
      width: 50,
      borderRadius: 50,
    },
    amountTextWrapper: {
      paddingHorizontal: hp(10),
      paddingVertical: hp(3),
      borderRadius: 10,
    },
    amountText: {
      color: Colors.Black,
    },
    nameText: {
      color: theme.colors.headingColor,
    },
    detailsText: {
      color: theme.colors.secondaryHeadingColor,
    },
    labelstyle: {
      marginTop: hp(15),
      marginBottom: hp(10),
      color: theme.colors.secondaryHeadingColor,
    },
    inputWrapper: {
      paddingBottom: 16,
    },
    feeContainer: {
      flexDirection: 'row',
    },
    customFeeInputStyle: {
      width: '80%',
    },
    feeInputContentStyle: {
      marginTop: 0,
    },
    rightCTAStyle: {
      width: '20%',
      alignItems: 'center',
      justifyContent: 'center',
    },
    containerSwitch: {
      flexDirection: 'row',
      width: '100%',
      justifyContent: 'space-between',
      marginVertical: hp(20),
      paddingBottom: hp(30),
      alignItems: 'center',
    },
    sendDonationTitle: {
      color: theme.colors.headingColor,
      width: '72%',
    },
    availableBalanceWrapper: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    balanceWrapper: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    availableBalanceText: {
      color: theme.colors.headingColor,
    },
    switchWrapper: {
      flexDirection: 'row',
      alignItems: 'center',
      width: '26%',
      justifyContent: 'space-between',
    },
    tooltipContainer: {
      position: 'absolute',
      backgroundColor: theme.colors.modalBackColor,
      padding: 12,
      borderRadius: 8,
      width: 270,
      alignSelf: 'flex-end',
      right: 15,
      top: tooltipPos?.y ? tooltipPos.y - 15 : 20,
    },
    tooltipText: {
      color: theme.colors.headingColor,
      fontSize: 14,
    },
    orbis1BannerCtr: {
      marginTop: hp(15),
      padding: 7,
      experimental_backgroundImage: `linear-gradient(90deg, ${theme.colors.primaryBackground}, #383213, ${theme.colors.primaryBackground})`,
      alignItems: 'center',
    },
    gasFreeFeeContainer: {
      borderWidth: 1,
      borderColor: theme.colors.borderColor,
      borderRadius: 15,
      padding: 17,
    },
    gasFreeFeeTxtCtr: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginBottom: hp(4),
    },
    divider: {
      height: 1,
      width: '100%',
      backgroundColor: theme.colors.borderColor,
      marginVertical: hp(7),
    },
  });

export default SendAssetScreen;
