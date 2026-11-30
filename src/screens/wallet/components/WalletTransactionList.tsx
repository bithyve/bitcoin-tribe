import React, { useContext, useEffect, useState } from 'react';
import {
  FlatList,
  Platform,
  RefreshControl,
  StyleSheet,
  View,
} from 'react-native';
import { useTheme } from 'react-native-paper';
import { useIsFocused } from '@react-navigation/native';
import { useMutation } from 'react-query';
import { useMMKVBoolean } from 'react-native-mmkv';
import { useQuery as realmUseQuery } from '@realm/react';
import { hp, windowHeight } from 'src/constants/responsive';
import WalletTransactions from './WalletTransactions';
import { AppTheme } from 'src/theme';
import { Transaction } from 'src/services/wallets/interfaces';
import { Wallet } from 'src/services/wallets/interfaces/wallet';
import { ApiHandler } from 'src/services/handler/apiHandler';
import Toast from 'src/components/Toast';
import EmptyStateView from 'src/components/EmptyStateView';
import { LocalizationContext } from 'src/contexts/LocalizationContext';
import NoTransactionIllustration from 'src/assets/images/noTransaction.svg';
import NoTransactionIllustrationLight from 'src/assets/images/noTransaction_light.svg';
import RefreshControlView from 'src/components/RefreshControlView';
import { Keys } from 'src/storage';
import AppType from 'src/models/enums/AppType';
import { RealmSchema } from 'src/storage/enum';
import { TribeApp } from 'src/models/interfaces/TribeApp';
import LoadingSpinner from 'src/components/LoadingSpinner';
import useWallets from 'src/hooks/useWallets';

function WalletTransactionList({
  transactions,
  autoRefresh,
}: {
  transactions: Transaction[];
  autoRefresh?: boolean;
}) {
  const isFocused = useIsFocused();
  const theme: AppTheme = useTheme();
  const app: TribeApp = realmUseQuery(RealmSchema.TribeApp)[0];
  const [isThemeDark] = useMMKVBoolean(Keys.THEME_MODE);
  const { translations } = useContext(LocalizationContext);
  const walletStrings = translations.wallet;
  const [refreshing, setRefreshing] = useState(false);
  const wallet: Wallet = useWallets({}).wallets[0];
  const { mutate: refreshWallet, isLoading, status } = useMutation(() =>
    ApiHandler.refreshWallets({ wallets: [wallet], metaData: null }),
  );
  const refreshOnFocus = autoRefresh ?? (app?.appType === AppType.ON_CHAIN);
  const hasWallet = Boolean(wallet);

  const pullDownToRefresh = () => {
    setRefreshing(true);
    refreshWallet();
    setTimeout(() => setRefreshing(false), 2000);
  };

  useEffect(() => {
    if (refreshOnFocus && isFocused && hasWallet) {
      refreshWallet();
    }
  }, [refreshOnFocus, isFocused, hasWallet, refreshWallet]);

  useEffect(() => {
    if (status === 'error') {
      Toast(walletStrings.failRefreshWallet, true);
    }
  }, [status, walletStrings.failRefreshWallet]);

  return (
    <View>
      {isLoading && !refreshing ? (
        <LoadingSpinner />
      ) : null}
      <FlatList
        style={styles.container}
        data={transactions}
        refreshControl={
          Platform.OS === 'ios' ? (
            <RefreshControlView
              refreshing={refreshing}
              onRefresh={() => pullDownToRefresh()}
            />
          ) : (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => pullDownToRefresh()}
              colors={[theme.colors.accent1]}
              progressBackgroundColor={theme.colors.inputBackground}
            />
          )
        }
        ListFooterComponent={<View style={styles.footer} />}
        renderItem={({ item }) => (
          <WalletTransactions
            transId={item.transactionKind || item.txid}
            transDate={item.date}
            transAmount={
              app.appType === AppType.NODE_CONNECT ||
              app.appType === AppType.SUPPORTED_RLN
                ? `${item.received || item?.amtMsat / 1000}`
                : `${item.amount}`
            }
            transType={item.transactionType}
            transKind={item.transactionKind}
            transaction={item}
            networkType={item.txid ? 'bitcoin' : 'lightning'}
          />
        )}
        keyExtractor={item => item.txid}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          <EmptyStateView
            style={styles.emptyStateContainer}
            IllustartionImage={
              isThemeDark ? (
                <NoTransactionIllustration />
              ) : (
                <NoTransactionIllustrationLight />
              )
            }
            title={walletStrings.noUTXOYet}
            subTitle={walletStrings.noUTXOYetSubTitle}
          />
        }
      />
    </View>
  );
}
const styles = StyleSheet.create({
  container: {
    height: '100%',
    marginVertical: hp(5),
  },
  emptyStateContainer: {
    marginTop: '20%',
  },
  footer: {
    height: windowHeight * 0.4,
  },
});
export default WalletTransactionList;
