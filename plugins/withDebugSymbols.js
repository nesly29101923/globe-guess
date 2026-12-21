// Puts the native debug symbols (Hermes, worklets, Skia ...) into the Android app bundle, so Google Play can
// symbolicate native crashes and ANRs instead of showing bare addresses. Play reads them from the .aab on upload.
const { withAppBuildGradle } = require('expo/config-plugins');

const MARK = '// withDebugSymbols';

module.exports = function withDebugSymbols(config, { level = 'FULL' } = {}) {
  return withAppBuildGradle(config, (c) => {
    if (c.modResults.contents.includes(MARK)) return c;
    c.modResults.contents = c.modResults.contents.replace(
      /defaultConfig\s*\{/,
      (m) => `${m}\n        ${MARK}\n        ndk { debugSymbolLevel '${level}' }`,
    );
    return c;
  });
};
