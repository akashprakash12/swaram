const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

if (!config.resolver.assetExts.includes('tflite')) {
  config.resolver.assetExts.push('tflite');
}

config.resolver.blockList = [
  /node_modules\/react-native-fast-tflite\/android\/src\/main\/cpp\/lib\/headers\/external\/?.*/,
];

module.exports = config;
