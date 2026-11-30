import React, { useEffect, useContext, useState } from 'react';
import { Alert, StyleSheet, ImageBackground } from 'react-native';
import LottieView from 'lottie-react-native';
import { useMMKVBoolean, useMMKVString } from 'react-native-mmkv';
import { useMutation } from 'react-query';
import { AppContext } from 'src/contexts/AppContext';
import { LocalizationContext } from 'src/contexts/LocalizationContext';
import { NavigationRoutes } from 'src/navigation/NavigationRoutes';
import { Keys } from 'src/storage';
import PinMethod from 'src/models/enums/PinMethod';
import { ApiHandler } from 'src/services/handler/apiHandler';
import dbManager from 'src/storage/realm/dbManager';
import { RealmSchema } from 'src/storage/enum';
import { TribeApp } from 'src/models/interfaces/TribeApp';

function Splash({ navigation }) {
  const [isThemeDark] = useMMKVBoolean(Keys.THEME_MODE);
  const { setKey, setAppType } = useContext(AppContext);
  const {
    translations: { assets, common },
  } = useContext(LocalizationContext);
  const { mutate, data, isError, isSuccess } = useMutation(ApiHandler.login);
  const [appId] = useMMKVString(Keys.APPID);
  const [pinMethod] = useMMKVString(Keys.PIN_METHOD);
  const [animationFinished, setAnimationFinished] = useState(false);
  const autoLogin = Boolean(appId) && pinMethod === PinMethod.DEFAULT;

  useEffect(() => {
    if (autoLogin) mutate();
  }, [autoLogin, mutate]);

  useEffect(() => {
    if (!animationFinished) return;
    if (!appId) {
      navigation.replace(NavigationRoutes.WALLETSETUPOPTION);
    } else if (!autoLogin) {
      navigation.replace(NavigationRoutes.LOGIN);
    } else if (isError || (isSuccess && !data?.key)) {
      Alert.alert(
        assets.unexpectedErrorTitle,
        assets.unexpectedErrorSubTitle,
        [{ text: common.retry, onPress: () => mutate() }],
        { cancelable: false },
      );
    } else if (data?.key) {
      const app: TribeApp = dbManager.getObjectByIndex(RealmSchema.TribeApp);
      setKey(data.key);
      setAppType(app.appType);
      navigation.replace(NavigationRoutes.APPSTACK);
    }
  }, [
    animationFinished,
    appId,
    autoLogin,
    isError,
    isSuccess,
    data,
    navigation,
    setKey,
    setAppType,
    mutate,
    assets.unexpectedErrorTitle,
    assets.unexpectedErrorSubTitle,
    common.retry,
  ]);

  return (
    <ImageBackground
      source={
        isThemeDark
          ? require('src/assets/images/background.png')
          : require('src/assets/images/backgroundLight.png')
      }
      resizeMode="cover"
      style={styles.backImage}
    >
      <LottieView
        source={
          isThemeDark
            ? require('src/assets/images/jsons/logoAnimation.json')
            : require('src/assets/images/jsons/logoAnimation_light.json')
        }
        autoPlay
        loop={false}
        style={styles.splashImageStyle}
        onAnimationFailure={() => setAnimationFinished(true)}
        onAnimationFinish={() => setAnimationFinished(true)}
      />
    </ImageBackground>
  );
}
const styles = StyleSheet.create({
  backImage: {
    height: '100%',
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    flex: 1,
    paddingHorizontal: 0,
    paddingBottom: 0,
    paddingTop: 0,
  },
  splashImageStyle: {
    width: 400,
    height: 400,
  },
});
export default Splash;
