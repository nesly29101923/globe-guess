// Keeps React Native Skia's GPU memory from growing all session on Android.
//
// Skia's Android OpenGL context (react-native-skia/android/cpp/rnskia-android) runs with Skia's default 256 MB
// texture cache and never purges it. Every map image the game paints (the view and the land around it for each
// question, about 20 MB) is uploaded as a new texture; when the image is freed its texture only becomes a
// "purgeable" cache entry, and Adreno and Mali drivers never reuse those. So dead textures piled up to the 256 MB
// budget: on a Test Lab phone memory rose in ~25 MB steps, one per question, 25 MB/min.
//
// This plugin edits Skia's Android sources during prebuild (they are compiled from source in the app build):
// - the context's cache budget is 96 MB (Skia's long-time default) instead of 256 MB;
// - after each frame is presented, textures not used for 1 s are freed (performDeferredCleanup; 3 s still kept the
//   textures of the last question's retired images next to the new ones, a peak of 722 MB on the A54). A texture drawn
//   every frame is never touched, and an image not shown for a while is uploaded again when it comes back.
// Nothing is drawn differently. The edit is idempotent and only warns if a Skia update moved the code.
const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

const MARK = '/* storepilot: gpu cache */';
const CACHE_BYTES = '96 * 1024 * 1024';
const UNUSED_MS = 1000;

function edit(file, anchor, replacement) {
  if (!fs.existsSync(file)) return console.warn(`[withSkiaGpuCache] ${file} not found: Skia GPU cache left as is`);
  const src = fs.readFileSync(file, 'utf8');
  if (src.includes(MARK)) return;
  if (!src.includes(anchor)) return console.warn(`[withSkiaGpuCache] code moved in ${path.basename(file)}: Skia GPU cache left as is`);
  fs.writeFileSync(file, src.replace(anchor, replacement));
}

module.exports = function withSkiaGpuCache(config) {
  return withDangerousMod(config, ['android', (c) => {
    let root;
    try {
      root = path.dirname(require.resolve('@shopify/react-native-skia/package.json', { paths: [c.modRequest.projectRoot] }));
    } catch {
      console.warn('[withSkiaGpuCache] @shopify/react-native-skia not found');
      return c;
    }
    const dir = path.join(root, 'android', 'cpp', 'rnskia-android');
    edit(
      path.join(dir, 'OpenGLContext.h'),
      '    _directContext = GrDirectContexts::MakeGL(backendInterface);\n',
      `    _directContext = GrDirectContexts::MakeGL(backendInterface);\n    ${MARK}\n    if (_directContext != nullptr) _directContext->setResourceCacheLimit(${CACHE_BYTES});\n`,
    );
    edit(
      path.join(dir, 'OpenGLWindowContext.cpp'),
      '  _directContext->flushAndSubmit();\n  _glSurface->present();\n',
      `  _directContext->flushAndSubmit();\n  _glSurface->present();\n  ${MARK}\n  _directContext->performDeferredCleanup(std::chrono::milliseconds(${UNUSED_MS}));\n`,
    );
    return c;
  }]);
};
