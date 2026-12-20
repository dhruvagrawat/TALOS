// Metro config: lets the app import the shared, dependency-free drive-log
// package from the monorepo (packages/datalog) without publishing it.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const datalog = path.resolve(__dirname, '../../packages/datalog');

config.watchFolders = [...(config.watchFolders ?? []), datalog];
config.resolver.extraNodeModules = { ...(config.resolver.extraNodeModules ?? {}), '@talos/datalog': datalog };
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')];

// @talos/datalog falls back to node:zlib when reading zips on the server; the app
// only writes zips, so Node built-ins resolve to an empty module.
const empty = path.resolve(__dirname, 'src/lib/empty-module.js');
const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  if (name.startsWith('node:')) return { type: 'sourceFile', filePath: empty };
  return upstream ? upstream(context, name, platform) : context.resolveRequest(context, name, platform);
};

module.exports = config;
