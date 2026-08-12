const { getSentryExpoConfig } = require('@sentry/react-native/metro');
const { withNativeWind } = require('nativewind/metro');

// getSentryExpoConfig обвива expo/metro-config и инжектира Debug ID-та в
// bundle-а и source map-овете — без него качените карти не се съпоставят.
const config = getSentryExpoConfig(__dirname);

// Allow importing drizzle-kit generated .sql migrations as assets
config.resolver.sourceExts.push('sql');

module.exports = withNativeWind(config, { input: './src/global.css' });
