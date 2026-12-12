// StorePilot's frame probe for Expo / React Native games (publish quality, sp-quality probe).
// It only runs in StorePilot's "storepilot-quality" test build (EXPO_PUBLIC_STOREPILOT_PROBE=1, set by
// sp-quality build in eas.json); in store builds the variable is missing and this file does nothing.
// Every 2 seconds it writes one logcat line "STOREPILOT_PROBE {...}" with the JS frame times (ms) since the
// last line; sp-quality results reads them from Test Lab's logcat. Pauses (app in the background) are skipped.
/* eslint-disable */
if (process.env.EXPO_PUBLIC_STOREPILOT_PROBE === '1' && typeof requestAnimationFrame === 'function') {
  const log = (msg) => {
    // nativeLoggingHook reaches logcat even when a babel plugin strips console.* from release builds.
    if (typeof global !== 'undefined' && typeof global.nativeLoggingHook === 'function') global.nativeLoggingHook(msg, 1);
    else console.log(msg);
  };
  const t0 = Date.now();
  let last = 0;
  let frames = [];
  let flushedAt = Date.now();
  const tick = (now) => {
    if (last) {
      const d = now - last;
      if (d > 0 && d < 2000) frames.push(Math.round(d * 10) / 10);
    }
    last = now;
    if (Date.now() - flushedAt >= 2000 && frames.length) {
      log(`STOREPILOT_PROBE ${JSON.stringify({ t: Math.round((Date.now() - t0) / 100) / 10, ms: frames })}`);
      frames = [];
      flushedAt = Date.now();
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  log(`STOREPILOT_PROBE ${JSON.stringify({ start: true })}`);
  // Test Lab's Robo ends the whole test the moment it leaves the app (a privacy link opens the browser), so in
  // this test build web, store and mail links do nothing. Store builds never run this file's code.
  try {
    const { Linking } = require('react-native');
    const open = Linking.openURL.bind(Linking);
    Linking.openURL = (url) => (/^(https?|market|mailto|itms-apps|intent):/i.test(String(url)) ? (log(`STOREPILOT_PROBE ${JSON.stringify({ blockedLink: String(url).slice(0, 120) })}`), Promise.resolve(false)) : open(url));
  } catch (e) {}
  // Robo pressing Back on the home screen closes the game and ends the test. Registered first, this listener is
  // asked last: navigation's own Back handling still works, only the Back that would quit the app is swallowed.
  try {
    const { BackHandler } = require('react-native');
    BackHandler.addEventListener('hardwareBackPress', () => { log(`STOREPILOT_PROBE ${JSON.stringify({ blockedBack: true })}`); return true; });
  } catch (e) {}
}

// UI thread (added by sp-quality probe because the game uses react-native-reanimated): Skia and Reanimated draw
// on the UI thread, so its frame times are what the player sees. A worklet runs requestAnimationFrame on Reanimated's
// UI runtime (driven by the display) and sends the times back every 2 seconds.
if (process.env.EXPO_PUBLIC_STOREPILOT_PROBE === '1') {
  try {
    const R = require('react-native-reanimated');
    const send = (ms) => {
      const msg = `STOREPILOT_PROBE ${JSON.stringify({ ui: true, ms })}`;
      if (typeof global !== 'undefined' && typeof global.nativeLoggingHook === 'function') global.nativeLoggingHook(msg, 1);
      else console.log(msg);
    };
    R.runOnUI(() => {
      'worklet';
      let last = 0;
      let since = 0;
      let buf = [];
      const tick = (now) => {
        if (last) {
          const d = now - last;
          if (d > 0 && d < 2000) buf.push(Math.round(d * 10) / 10);
        }
        last = now;
        if (!since) since = now;
        if (now - since >= 2000 && buf.length) {
          R.runOnJS(send)(buf);
          buf = [];
          since = now;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })();
  } catch (e) {
    console.log(`STOREPILOT_PROBE ${JSON.stringify({ uiError: String(e && e.message || e) })}`);
  }
}
