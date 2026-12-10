#!/usr/bin/env node
import { createFleet } from './server.js';

const fleet = await createFleet({
  port: Number(process.env.FLEET_PORT ?? 8090),
  token: process.env.FLEET_TOKEN ?? 'dev-token',
  dataDir: process.env.FLEET_DATA_DIR ?? 'data/fleet',
  log: { info: (m) => console.log(`[fleet] ${m}`) },
});
const stop = async () => {
  await fleet.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
