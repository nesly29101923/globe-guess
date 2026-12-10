// react-native-applovin-max imports <React/RCTImageView.h>. With dynamic frameworks (which
// react-native-firebase needs) React Native's image headers are not visible to that pod, so the iOS
// build stops there. This gives only that pod a folder React/ with links to RN's image headers.
const { withPodfile } = require('expo/config-plugins');

const MARK = '# StorePilot: RN image headers for react-native-applovin-max';
const RUBY = `
    ${MARK}
    rn_image = File.join(File.dirname(\`node --print "require.resolve('react-native/package.json')"\`.strip), 'Libraries', 'Image')
    shim_root = File.join(__dir__, 'storepilot-rn-headers')
    FileUtils.mkdir_p(File.join(shim_root, 'React'))
    Dir[File.join(rn_image, '*.h')].each { |h| FileUtils.ln_sf(h, File.join(shim_root, 'React', File.basename(h))) }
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
