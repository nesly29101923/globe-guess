// Added by StorePilot: native debug symbols in every Android release build, so Google Play shows
// function names (not bare addresses) in crash and ANR reports. Safe to keep; changes nothing at runtime.
const { withAppBuildGradle } = require('expo/config-plugins');

function gradleWithSymbols(src, language) {
  if (/debugSymbolLevel/.test(src)) return src;
  const line = language === 'kt' ? 'ndk { debugSymbolLevel = "FULL" }' : "ndk { debugSymbolLevel 'FULL' }";
  return src.replace(/defaultConfig\s*\{/, (m) => `${m}\n        // StorePilot: native debug symbols in the bundle, so Play can read crash reports\n        ${line}`);
}

module.exports = function withStorePilotDebugSymbols(config) {
  return withAppBuildGradle(config, (c) => {
    c.modResults.contents = gradleWithSymbols(c.modResults.contents, c.modResults.language);
    return c;
  });
};
