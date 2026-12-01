const { withAppBuildGradle } = require('@expo/config-plugins');

const MIN_SDK_VERSION = 26;

module.exports = function withMinSdk(config) {
  return withAppBuildGradle(config, (config) => {
    config.modResults.contents = config.modResults.contents.replace(
      /minSdkVersion\s+rootProject\.ext\.minSdkVersion/,
      `minSdkVersion ${MIN_SDK_VERSION}`,
    );
    return config;
  });
};
