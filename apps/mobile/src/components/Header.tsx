import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTalos } from '../lib/store';
import { C } from '../theme';
import { Chip } from './ui';

export function LinkChip() {
  const { info, settings, link } = useTalos();
  if (link?.kind === 'demo') return <Chip text="DEMO FEED" color={C.accent2} filled />;
  if (info.state === 'open' && info.stale) return <Chip text="NO DATA" color={C.signal} filled pulse />;
  if (info.state === 'open') return <Chip text={info.rttMs != null ? `LIVE · ${info.rttMs} ms` : 'LIVE'} color={C.go} filled />;
  if (info.state === 'connecting') return <Chip text="CONNECTING" color={C.signal} pulse />;
  if (!settings.coreUrl) return <Chip text="NOT SET UP" color={C.mute} />;
  return <Chip text="OFFLINE" color={C.stop} pulse />;
}

export function Header({ title, right }: { title: string; right?: React.ReactNode }) {
  return (
    <View style={styles.head}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
        <Text style={styles.brand}>TALOS</Text>
        <Text style={styles.title}>{title}</Text>
      </View>
      {right ?? <LinkChip />}
    </View>
  );
}

/** Red/amber banner for anything the driver must know right now. */
export function AlertBanner() {
  const { info, status, active, link, settings } = useTalos();
  let msg: string | null = null;
  let color = C.signal;
  const st = status?.safety?.state;
  if (link?.kind === 'core' && (info.state !== 'open' || info.stale)) {
    if (active || st === 'ENGAGED') {
      msg = 'Link to the car lost. The car’s own safety supervisor is in charge: be ready to take over.';
      color = C.stop;
    } else if (settings.coreUrl) msg = info.error ? `Can’t reach TALOS Core: ${info.error}` : 'Connecting to TALOS Core…';
  } else if (st === 'FAULT') {
    msg = `FAULT: ${status?.safety?.reason ?? 'unknown'}. Drive manually; disengage to acknowledge.`;
    color = C.stop;
  } else if (st === 'MRM') {
    msg = `Minimal-risk stop: ${status?.safety?.reason ?? ''}. Take over now.`;
    color = C.stop;
  } else if (st === 'DEGRADED') msg = `Degraded: ${status?.safety?.reason ?? ''}`;
  else if (status?.plan?.mode === 'AEB') {
    msg = 'Emergency braking';
    color = C.stop;
  } else if (status?.vehicle && status.vehicle.connected === false) msg = `Vehicle adapter “${status.vehicle.adapter ?? '?'}” is not connected: TALOS can plan but not drive.`;
  else if (status?.safety?.health?.missingCritical?.length) msg = `Critical sensor offline: ${status.safety.health.missingCritical.join(', ')}`;
  if (!msg) return null;
  return (
    <View style={[styles.banner, { borderColor: color + '88', backgroundColor: color + '1f' }]} accessibilityRole="alert" accessibilityLiveRegion="assertive">
      <View style={[styles.bar, { backgroundColor: color }]} />
      <Text style={[styles.bannerText, { color: color === C.stop ? '#ffd9d4' : '#ffe9c2' }]}>{msg}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 6, paddingBottom: 10 },
  brand: { color: C.accent, fontWeight: '900', letterSpacing: 3, fontSize: 14 },
  title: { color: C.fg, fontWeight: '700', fontSize: 20 },
  banner: { marginHorizontal: 16, marginBottom: 10, borderWidth: 1, borderRadius: 14, padding: 12, paddingLeft: 16, overflow: 'hidden' },
  bar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 },
  bannerText: { fontSize: 13.5, lineHeight: 19, fontWeight: '600' },
});
