const fs = require('node:fs');
const path = require('node:path');
const { withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');

const TV_BANNER_RESOURCE = 'wavedeck_tv_banner';
const ANDROID_MAIN_ACTION = 'android.intent.action.MAIN';
const ANDROID_LAUNCHER_CATEGORY = 'android.intent.category.LAUNCHER';
const ANDROID_TV_LAUNCHER_CATEGORY =
  'android.intent.category.LEANBACK_LAUNCHER';

function hasValue(entries, key, value) {
  return entries?.some((entry) => entry.$?.[key] === value) ?? false;
}

function addOptionalFeature(manifest, featureName) {
  manifest['uses-feature'] ??= [];
  const existingFeature = manifest['uses-feature'].find(
    (feature) => feature.$?.['android:name'] === featureName,
  );
  if (existingFeature) {
    existingFeature.$['android:required'] = 'false';
  } else {
    manifest['uses-feature'].push({
      $: {
        'android:name': featureName,
        'android:required': 'false',
      },
    });
  }
}

function withAndroidTvManifest(config) {
  return withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;
    const application = manifest.application?.[0];
    if (!application) {
      throw new Error('Android TV setup could not find the application manifest.');
    }

    addOptionalFeature(manifest, 'android.software.leanback');
    addOptionalFeature(manifest, 'android.hardware.touchscreen');

    application.$['android:banner'] = `@drawable/${TV_BANNER_RESOURCE}`;

    const mainActivity = application.activity?.find((activity) =>
      activity['intent-filter']?.some((filter) =>
        hasValue(filter.action, 'android:name', ANDROID_MAIN_ACTION) &&
        hasValue(
          filter.category,
          'android:name',
          ANDROID_LAUNCHER_CATEGORY,
        )
      )
    );
    if (!mainActivity) {
      throw new Error('Android TV setup could not find the launcher activity.');
    }

    mainActivity.$['android:screenOrientation'] = 'unspecified';
    const intentFilters = mainActivity['intent-filter'] ??= [];
    const hasTvLauncher = intentFilters.some((filter) =>
      hasValue(filter.action, 'android:name', ANDROID_MAIN_ACTION) &&
      hasValue(
        filter.category,
        'android:name',
        ANDROID_TV_LAUNCHER_CATEGORY,
      )
    );
    if (!hasTvLauncher) {
      intentFilters.push({
        action: [{ $: { 'android:name': ANDROID_MAIN_ACTION } }],
        category: [{ $: { 'android:name': ANDROID_TV_LAUNCHER_CATEGORY } }],
      });
    }

    return config;
  });
}

module.exports = function withAndroidTv(config) {
  config = withAndroidTvManifest(config);
  return withDangerousMod(config, [
    'android',
    async (config) => {
      const source = path.join(
        config.modRequest.projectRoot,
        'assets',
        'android-tv-banner.png',
      );
      if (!fs.existsSync(source)) {
        throw new Error(`Android TV banner asset is missing: ${source}`);
      }

      const destinationDirectory = path.join(
        config.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'drawable-xhdpi',
      );
      fs.mkdirSync(destinationDirectory, { recursive: true });
      fs.copyFileSync(
        source,
        path.join(destinationDirectory, `${TV_BANNER_RESOURCE}.png`),
      );
      return config;
    },
  ]);
};
