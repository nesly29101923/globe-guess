// react-native-applovin-max 9.6.0 imports <React/RCTImageView.h>, a header React Native 0.88 no
// longer ships (it went with the legacy architecture). MAX never uses it, so this gives only that pod
// an empty stand-in header and the iOS build compiles. Drop this plugin once AppLovin removes the import.
const { withPodfile } = require('expo/config-plugins');

const MARK = '# StorePilot: stand-in for <React/RCTImageView.h> in react-native-applovin-max';
const RUBY = `
    ${MARK}
    shim_root = File.join(__dir__, 'storepilot-rn-headers')
    FileUtils.mkdir_p(File.join(shim_root, 'React'))
    File.write(File.join(shim_root, 'React', 'RCTImageView.h'), "// Empty: React Native 0.88 removed RCTImageView; react-native-applovin-max imports it without using it.\\n")
    installer.pods_project.targets.each do |t|
      next unless t.name == 'react-native-applovin-max'
      t.build_configurations.each do |bc|
        paths = bc.build_settings['HEADER_SEARCH_PATHS'] || '$(inherited)'
        paths = paths.split(' ') if paths.is_a?(String)
        bc.build_settings['HEADER_SEARCH_PATHS'] = paths + ["\\"#{shim_root}\\""]
      end
    end
`;

module.exports = function withMaxRnHeaders(config) {
  return withPodfile(config, (c) => {
    const src = c.modResults.contents;
    if (!src.includes(MARK)) {
      if (!/post_install do \|installer\|\n/.test(src)) throw new Error('withMaxRnHeaders: no post_install block in the Podfile');
      c.modResults.contents = src.replace(/post_install do \|installer\|\n/, (m) => m + RUBY);
    }
    return c;
  });
};
