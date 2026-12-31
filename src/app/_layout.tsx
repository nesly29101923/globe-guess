import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect } from 'react';
import { AppState, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { FxLayer } from '../components/fx';
import { preloadSounds, startAudio } from '../feedback/sfx';
import { maybeAskConsent, needsConsentMessage } from '../game/consent';
import { AdHost, PromptHost } from '../game/hosts';
import { refreshNotifications } from '../game/notify';
import { analytics } from '../services/analytics';
import { purchases } from '../services/purchases';
import { installRealProviders, startAttribution } from '../services/real';
import { remoteConfig } from '../services/remoteConfig';
import { flushSave, useGame } from '../store/store';
import { fontFiles } from '../theme';
import { iconFont } from '../components/Icon';
import { warmAllIdle } from '../map/shapes';
import { colors, darkColors } from '../theme';
import { ThemeProvider, useResolvedDark } from '../theme/usePalette';
import { FpsMeter } from '../components/FpsMeter';

SplashScreen.preventAutoHideAsync().catch(() => {});

let adsStarted = false;
function startAdsOnce() {
  if (adsStarted) return;
  adsStarted = true;
  maybeAskConsent();
}

export default function RootLayout() {
  // the icon font loads with the text fonts, so no icon pops in late
  const [fontsLoaded, fontError] = useFonts({ ...fontFiles, ...iconFont });
  const ready = useGame((g) => g.ready);
  const dark = useResolvedDark();
  const pal = dark ? darkColors : colors;
  const showFps = useGame((g) => g.save.settings.showFps);

  useEffect(() => {
    installRealProviders();
    void startAttribution(needsConsentMessage()); // Tenjin at every app open, not after the ads SDK
    useGame.getState().init();
    void startAudio();
    remoteConfig.refresh();
    purchases.init();
    const g = useGame.getState();
    if (g.save.sessions <= 1 && g.save.totalRounds === 0) analytics.log('first_open', {});
    // AppLovin MAX (consent flow, then the ads SDK and its networks) starts once the menu is on screen, not here
    // behind the splash: its start does main-thread work that held the first frame back (start time 5.55 s on a
    // low-end phone). No ad is shown that early anyway, and its consent message still comes at first launch.
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') {
        flushSave();
        refreshNotifications();
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if ((fontsLoaded || fontError) && ready) {
      SplashScreen.hideAsync()
        .catch(() => {})
        .finally(() => {
          preloadSounds(); // not behind the splash: it held the first frame back
          setTimeout(startAdsOnce, 300); // a moment after the first frame of the menu
        });
      warmAllIdle(); // map shapes parse in the background, a few ms at a time
    }
  }, [fontsLoaded, fontError, ready]);

  if ((!fontsLoaded && !fontError) || !ready) return <View style={{ flex: 1, backgroundColor: pal.bg }} />;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider dark={dark}>
        <StatusBar style={dark ? 'light' : 'dark'} />
        {/* freezeOnBlur: screens under the top one (home under a round) stop re-rendering while hidden */}
        <Stack screenOptions={{ headerShown: false, animation: 'fade', contentStyle: { backgroundColor: pal.bg }, freezeOnBlur: true }} />
        <FxLayer />
        <PromptHost />
        <AdHost />
        {showFps ? <FpsMeter /> : null}
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
