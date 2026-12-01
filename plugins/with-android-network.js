const {
  withAndroidManifest,
  withGradleProperties,
} = require('@expo/config-plugins');

const ASYNC_STORAGE_DB_SIZE_MB = '50';

module.exports = function withAndroidNetwork(config) {
  config = withAndroidManifest(config, (config) => {
    const application = config.modResults.manifest.application?.[0];
    if (!application) {
      throw new Error('Android network setup could not find the application manifest.');
    }
    application.$['android:usesCleartextTraffic'] = 'true';
    return config;
  });

  return withGradleProperties(config, (config) => {
    const properties = config.modResults;
    const existing = properties.find(
      (item) =>
        item.type === 'property' && item.key === 'AsyncStorage_db_size_in_MB',
    );
    if (existing) {
      existing.value = ASYNC_STORAGE_DB_SIZE_MB;
    } else {
      properties.push({
        type: 'property',
        key: 'AsyncStorage_db_size_in_MB',
        value: ASYNC_STORAGE_DB_SIZE_MB,
      });
    }
    return config;
  });
};
