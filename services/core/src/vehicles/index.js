import { SimVehicle } from './sim.js';
import { DryRunVehicle } from './dryrun.js';

/**
 * Vehicle adapters translate TALOS commands {steer (rad, + = right), accel (m/s²)}
 * into whatever the vehicle understands.
 *
 *  sim     the browser simulator (connected over /ws/sim)
 *  dryrun  logs commands — use it on a real car to validate perception/planning
 *          while a human drives (shadow mode). This is the default for real hardware.
 *
 * Real drive-by-wire adapters (CAN via comma.ai panda/red panda, OBD-II based
 * longitudinal-only, vendor APIs) implement the same 4-method interface. See
 * docs/VEHICLE_INTEGRATION.md — they are deliberately NOT shipped enabled.
 */
export function createVehicle(kind, log) {
  switch (kind) {
    case 'sim':
      return new SimVehicle(log);
    case 'dryrun':
      return new DryRunVehicle(log);
    default:
      throw new Error(`unknown vehicle adapter "${kind}" (expected sim | dryrun)`);
  }
}
