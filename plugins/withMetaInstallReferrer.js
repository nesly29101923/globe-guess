// Meta's install referrer on Android, so Tenjin can credit installs from Facebook and Instagram ads: the app may
// query the Facebook and Instagram apps (<queries>), and facebook_app_id names the game's Meta app
// (Tenjin Android SDK README, "Meta Install Referrer integration").
const { AndroidConfig, withAndroidManifest, withStringsXml } = require('expo/config-plugins');

const PACKAGES = ['com.facebook.katana', 'com.instagram.android'];

module.exports = function withMetaInstallReferrer(config, { appId } = {}) {
  if (!appId) return config;
  config = withAndroidManifest(config, (c) => {
    const manifest = c.modResults.manifest;
    manifest.queries = manifest.queries ?? [];
    if (manifest.queries.length === 0) manifest.queries.push({});
    const queries = manifest.queries[0];
    queries.package = queries.package ?? [];
    for (const name of PACKAGES) {
      if (!queries.package.some((p) => p.$?.['android:name'] === name)) queries.package.push({ $: { 'android:name': name } });
    }
    return c;
  });
  return withStringsXml(config, (c) => {
    c.modResults = AndroidConfig.Strings.setStringItem(
      [{ $: { name: 'facebook_app_id', translatable: 'false' }, _: String(appId) }],
      c.modResults,
    );
    return c;
  });
};
