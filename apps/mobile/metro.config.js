// The shared package is linked with a `file:` dependency (not an npm workspace, so the web and
// mobile apps keep independent React versions). Metro must be allowed to watch that folder.
const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, "../../packages/shared")];
module.exports = config;
