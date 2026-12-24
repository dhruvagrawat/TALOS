#!/usr/bin/env node
import { createFleet } from './server.js';

const fleet = await createFleet({
  port: Number(process.env.FLEET_PORT ?? 8090),
  token: process.env.FLEET_TOKEN ?? 'dev-token',
  contribToken: process.env.FLEET_CONTRIB_TOKEN || null,
  maxUploadMB: Number(process.env.FLEET_MAX_UPLOAD_MB ?? 512),
  uploadsPerHour: Number(process.env.FLEET_UPLOADS_PER_HOUR ?? 30),
  trustProxy: process.env.FLEET_TRUST_PROXY === '1',
  allowDevToken: process.env.FLEET_ALLOW_DEV_TOKEN === '1',
  dataDir: process.env.FLEET_DATA_DIR ?? 'data/fleet',
  log: { info: (m) => console.log(`[fleet] ${m}`) },
});
const stop = async () => {
  await fleet.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
