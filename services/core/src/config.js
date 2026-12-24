/** Runtime configuration, from environment variables (see .env.example). */
export function loadConfig(env = process.env) {
  const num = (v, d) => (v === undefined || v === '' ? d : Number(v));
  return {
    port: num(env.TALOS_PORT, 8080),
    host: env.TALOS_HOST ?? '0.0.0.0',
    vehicle: env.TALOS_VEHICLE ?? 'sim',
    perception: env.TALOS_PERCEPTION ?? 'passthrough',
    perceptionUrl: env.TALOS_PERCEPTION_URL ?? 'http://localhost:8500/detect',
    bandwidthKbps: num(env.TALOS_BANDWIDTH_KBPS, 6000),
    tlsCert: env.TALOS_TLS_CERT,
    tlsKey: env.TALOS_TLS_KEY,
    fleetUrl: env.TALOS_FLEET_URL ?? 'http://localhost:8090',
    fleetToken: env.TALOS_FLEET_TOKEN ?? 'dev-token',
    osrmUrl: env.TALOS_OSRM_URL ?? 'https://router.project-osrm.org',
    controlHz: num(env.TALOS_CONTROL_HZ, 20),
    brainEngine: env.TALOS_BRAIN_ENGINE ?? 'rust', // 'rust' (WebAssembly build of crates/talos-brain) or 'js'
    sensorTimeoutMs: num(env.TALOS_SENSOR_TIMEOUT_MS, 400), // critical camera silence before a minimal-risk stop
    staticRoot: env.TALOS_STATIC_ROOT, // defaults to the monorepo root
    log: env.TALOS_LOG ?? 'info',
    token: env.TALOS_TOKEN ?? '', // when set, every control path needs it (Bearer header or ?token=)
    allowedOrigins: (env.TALOS_ALLOWED_ORIGINS ?? '').split(',').filter(Boolean), // extra web origins allowed to connect
  };
}
