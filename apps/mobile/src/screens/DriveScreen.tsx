import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { AlertBanner, Header } from '../components/Header';
import { Bar, Button, Card, Chip, HoldButton, KV, Row, Sparkline, Stat } from '../components/ui';
import { ago, compass, dash, dist, duration, num, speed, speedUnit } from '../lib/format';
import { useTalos } from '../lib/store';
import { C, MODE_COLOR, MODE_LABEL, mono, SAFETY_COLOR } from '../theme';

const SIGNAL_COLOR: Record<string, string> = { green: C.go, amber: C.signal, yellow: C.signal, red: C.stop, unknown: C.signal };

export function DriveScreen() {
  const { status, settings, speedHistory, active, info, link } = useTalos();
  const u = settings.units;
  const loc = status?.localization;
  const plan = status?.plan;
  const st = status?.safety?.state ?? 'DISENGAGED';
  const mode = plan?.mode ?? 'IDLE';
  const v = loc?.speed;
  const target = plan?.targetSpeed;
  const accel = status?.command?.accel;
  const steer = status?.command?.steer;
  const remaining = plan?.remaining ?? null;
  const eta = Number.isFinite(remaining as number) && (v ?? 0) > 1 ? (remaining as number) / Math.max(3, v as number) : null;
  const connected = info.state === 'open' && !info.stale;
  const sensors = status?.sensors ?? [];
  const sensorsOk = sensors.filter((x) => (x.stats?.ageMs ?? 0) < 1000 && (x.stats?.fps ?? 1) > 0).length;

  return (
    <View style={{ flex: 1 }}>
      <Header title="Drive" />
      <AlertBanner />
      <ScrollView contentContainerStyle={styles.body}>
        {/* hero: speed + autonomy state */}
        <Card style={{ paddingVertical: 18 }}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <Chip text={st} color={SAFETY_COLOR[st] ?? C.mute} filled pulse={st === 'MRM' || st === 'FAULT'} />
            <Text style={[styles.mode, { color: MODE_COLOR[mode] ?? C.fg2 }]}>{MODE_LABEL[mode] ?? mode}</Text>
          </Row>
          <View style={styles.speedRow}>
            <Text style={styles.speed} accessibilityLabel={`Speed ${speed(v, u)} ${speedUnit(u)}`}>{speed(v, u)}</Text>
            <View style={{ paddingBottom: 18 }}>
              <Text style={styles.speedUnit}>{speedUnit(u)}</Text>
              <Text style={styles.target}>target {speed(target, u)}</Text>
            </View>
          </View>
          <Sparkline values={speedHistory} max={Math.max(15, ...speedHistory)} color={MODE_COLOR[mode] ?? C.accent} />
          <Row style={{ marginTop: 6 }}>
            <View style={{ flex: 1, gap: 5 }}>
              <Text style={styles.mini}>ACCEL {num(accel, 1)} m/s²</Text>
              <Bar value={Math.abs(accel ?? 0) / 4} color={(accel ?? 0) < -2.5 ? C.stop : (accel ?? 0) < 0 ? C.signal : C.go} />
            </View>
            <View style={{ flex: 1, gap: 5 }}>
              <Text style={styles.mini}>STEER {num(Number.isFinite(steer as number) ? ((steer as number) * 180) / Math.PI : null, 1)}°</Text>
              <View style={styles.steerTrack}>
                <View style={[styles.steerKnob, { left: `${50 + Math.max(-1, Math.min(1, (steer ?? 0) / 0.5)) * 48}%` }]} />
              </View>
            </View>
          </Row>
        </Card>

        <Row>
          <Card style={{ flex: 1 }}>
            <Stat label="Lead" value={plan?.lead?.gap != null ? `${num(plan.lead.gap, 0)} m` : dash} color={plan?.lead?.kind === 'pedestrian' ? C.stop : undefined} />
            <Text style={styles.sub}>{plan?.lead ? `${plan.lead.kind ?? 'object'}${plan.lead.v != null ? ` · ${speed(plan.lead.v, u)} ${speedUnit(u)}` : ''}` : 'clear road'}</Text>
          </Card>
          <Card style={{ flex: 1 }}>
            <Stat label="Signal" value={plan?.signal?.state ? plan.signal.state.toUpperCase() : dash} color={SIGNAL_COLOR[plan?.signal?.state ?? ''] ?? undefined} />
            <Text style={styles.sub}>{plan?.signal?.distance != null ? `${num(plan.signal.distance, 0)} m to stop line` : 'none ahead'}</Text>
          </Card>
        </Row>

        <Row>
          <Card style={{ flex: 1 }}>
            <Stat label="Remaining" value={dist(remaining)} />
            <Text style={styles.sub}>{eta != null ? `ETA ~${duration(eta)}` : status?.route ? 'route set' : 'no route'}</Text>
          </Card>
          <Card style={{ flex: 1 }}>
            <Stat label="Heading" value={compass(loc?.heading)} small />
            <Text style={styles.sub}>{loc?.latLon ? `${loc.latLon.lat.toFixed(5)}, ${loc.latLon.lon.toFixed(5)}` : 'no fix'}</Text>
          </Card>
        </Row>

        <Card title="Systems" right={<Text style={styles.sub}>{status?.t ? 'updated live' : 'waiting for data'}</Text>}>
          <KV k="Link" v={link?.kind === 'demo' ? 'demo feed (simulated)' : connected ? `${info.rttMs ?? dash} ms round trip` : info.state} color={connected ? C.go : C.signal} />
          <KV k="Vehicle adapter" v={status?.vehicle ? `${status.vehicle.adapter ?? dash} · ${status.vehicle.connected ? 'connected' : 'not connected'}` : dash} color={status?.vehicle?.connected === false ? C.signal : undefined} />
          <KV k="Localisation" v={loc?.source ? `${loc.source} · ${ago(loc.ageMs)}` : 'no source'} color={!loc?.source || (loc.ageMs ?? 0) > 1000 ? C.signal : undefined} />
          <KV k="Sensors" v={sensors.length ? `${sensorsOk}/${sensors.length} live` : 'none'} color={sensors.length && sensorsOk < sensors.length ? C.signal : undefined} />
          <KV k="Control loop" v={status?.loop ? `${status.loop.hz ?? dash} Hz · ${num(status.loop.tickMs, 2)} ms · ${status.loop.engine ?? ''}` : dash} />
          <KV k="Perception" v={status?.perception ? `${status.perception.backend ?? dash}${status.perception.latencyMs != null ? ` · ${status.perception.latencyMs} ms` : ''}` : dash} />
          <KV k="Fleet" v={status?.fleet ? `${status.fleet.online ? 'online' : 'offline'} · ${status.fleet.queued ?? 0} queued · ${status.fleet.sent ?? 0} sent` : dash} />
          <KV k="Lateral error" v={plan?.lateralError != null ? `${num(plan.lateralError * 100, 0)} cm` : dash} />
          {status?.ride ? <KV k="This ride" v={`${dist(status.ride.distanceM)} · ${duration(status.ride.durationS)}`} /> : null}
          <KV k="Safety reason" v={status?.safety?.reason ?? dash} />
        </Card>
        <View style={{ height: 140 }} />
      </ScrollView>
      <EngageBar active={active} connected={connected} healthOk={status?.safety?.health?.ok !== false} canDrive={status?.vehicle?.connected !== false} />
    </View>
  );
}

/** One-tap disengage, hold-to-engage. Always visible at the bottom of Drive. */
function EngageBar({ active, connected, healthOk, canDrive }: { active: boolean; connected: boolean; healthOk: boolean; canDrive: boolean }) {
  const { engage, status } = useTalos();
  const fault = status?.safety?.state === 'FAULT';
  return (
    <View style={styles.engage}>
      {active ? (
        <Button title="DISENGAGE" kind="danger" onPress={() => engage(false)} style={{ height: 66, borderRadius: 18 }} />
      ) : fault ? (
        <Button title="ACKNOWLEDGE FAULT" kind="danger" onPress={() => engage(false)} style={{ height: 66, borderRadius: 18 }} />
      ) : (
        <HoldButton
          title="HOLD TO ENGAGE"
          onConfirm={() => engage(true)}
          disabled={!connected || !healthOk}
          sub={!connected ? 'not connected to the car' : !healthOk ? 'a critical sensor is offline' : !canDrive ? 'adapter offline: plan only' : 'hands on the wheel, eyes on the road'}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 16, gap: 10 },
  mode: { fontSize: 15, fontWeight: '800', letterSpacing: 0.3 },
  speedRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, marginTop: 4 },
  speed: { color: C.fg, fontSize: 104, lineHeight: 112, fontWeight: '800', fontFamily: mono, fontVariant: ['tabular-nums'], letterSpacing: -4 },
  speedUnit: { color: C.fg2, fontSize: 16, fontWeight: '700' },
  target: { color: C.mute, fontSize: 13, marginTop: 2, fontFamily: mono },
  mini: { color: C.mute, fontSize: 10.5, letterSpacing: 1, fontWeight: '700', fontFamily: mono },
  sub: { color: C.mute, fontSize: 12 },
  steerTrack: { height: 6, backgroundColor: C.line, borderRadius: 6 },
  steerKnob: { position: 'absolute', top: -3, width: 4, height: 12, marginLeft: -2, backgroundColor: C.accent, borderRadius: 2 },
  engage: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 14, paddingBottom: 10, backgroundColor: C.ink + 'f2', borderTopColor: C.line, borderTopWidth: 1 },
});
