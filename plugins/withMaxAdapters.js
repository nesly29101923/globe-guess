// AppLovin MAX mediation adapters and the AdMob app ID (the Google adapter crashes at start without it).
// Expo managed: the native folders are generated, so the adapters go in through this plugin.
// iOS GADApplicationIdentifier and SKAdNetworkItems are set in app.json ios.infoPlist.
const fs = require('fs');
const path = require('path');
const { AndroidConfig, withAndroidManifest, withAppBuildGradle, withDangerousMod } = require('expo/config-plugins');

// Pinned adapter versions (Maven / CocoaPods, 2026-12-08). Android and iOS number them separately.
const ADAPTERS = {
  google: { android: 'com.applovin.mediation:google-adapter:25.5.0.0', ios: ['AppLovinMediationGoogleAdapter', '13.13.0.0'] },
};

module.exports = function withMaxAdapters(config, { androidAdMobAppId, networks = ['google'] } = {}) {
  const list = networks.map((n) => {
    if (!ADAPTERS[n]) throw new Error(`withMaxAdapters: unknown network "${n}"`);
    return ADAPTERS[n];
  });

  config = withAppBuildGradle(config, (c) => {
    let src = c.modResults.contents;
    const lines = list.map((a) => `    implementation("${a.android}")`).join('\n');
    if (!src.includes('// --- withMaxAdapters ---')) {
      src = src.replace(/dependencies\s*\{/, (m) => `${m}\n    // --- withMaxAdapters ---\n${lines}`);
    }
    c.modResults.contents = src;
    return c;
  });

  if (androidAdMobAppId) {
    config = withAndroidManifest(config, (c) => {
      const app = AndroidConfig.Manifest.getMainApplicationOrThrow(c.modResults);
      AndroidConfig.Manifest.addMetaDataItemToMainApplication(app, 'com.google.android.gms.ads.APPLICATION_ID', androidAdMobAppId);
      return c;
    });
  }

  config = withDangerousMod(config, [
    'ios',
    async (c) => {
      const file = path.join(c.modRequest.platformProjectRoot, 'Podfile');
      let src = fs.readFileSync(file, 'utf8');
      if (!src.includes('# --- withMaxAdapters ---')) {
        const pods = list.map((a) => `  pod '${a.ios[0]}', '${a.ios[1]}'`).join('\n');
        src = src.replace(/^(\s*use_expo_modules!.*)$/m, (m) => `${m}\n  # --- withMaxAdapters ---\n${pods}`);
        fs.writeFileSync(file, src);
      }
      return c;
    },
  ]);

  return config;
};
