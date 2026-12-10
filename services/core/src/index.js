#!/usr/bin/env node
import { createCore } from './server.js';

const core = await createCore();
const shutdown = async () => {
  core.brain.finishRide();
  await core.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
