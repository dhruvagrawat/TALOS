/**
 * Shadow-mode adapter: never touches the vehicle. Logs what TALOS *would* do,
 * once per second, so you can compare against the human driver.
 */
export class DryRunVehicle {
  name = 'dryrun';
  constructor(log) {
    this.log = log;
    this.lastLog = 0;
    this.last = null;
  }
  get connected() {
    return true;
  }
  attach() {}
  detach() {}
  send(cmd) {
    this.last = cmd;
    const now = Date.now();
    if (cmd.active && now - this.lastLog > 1000) {
      this.lastLog = now;
      this.log.info(`[dry-run] steer=${(cmd.steer * 57.3).toFixed(1)}° accel=${cmd.accel.toFixed(2)} m/s² state=${cmd.state}`);
    }
    return true;
  }
  sendRaw() {}
}
