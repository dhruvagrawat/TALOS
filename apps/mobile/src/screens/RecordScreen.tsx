import { useKeepAwake } from 'expo-keep-awake';
import * as Sharing from 'expo-sharing';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Header } from '../components/Header';
import { Bar, Button, Card, Chip, KV, Row, Stat } from '../components/ui';
import { bytes, dash, dist, duration, num, speed, speedUnit } from '../lib/format';
import { calibrate, deleteDrive, driveFile, listDrives, PhoneRecorder, recoverDrive, uploadDrive, type Calibration, type DriveSummary, type LiveStats } from '../lib/recorder';
import { useTalos } from '../lib/store';
import { C, mono } from '../theme';

// The web preview has no app file storage and no motion sensors: recording needs the app on a phone.
const WEB = Platform.OS === 'web';

const GRADE_COLOR: Record<string, string> = { A: C.go, B: C.accent, C: C.signal, D: C.signal, F: C.stop };

function KeepAwake() {
  useKeepAwake('talos-record');
  return null;
}

export function RecordScreen() {
  const { settings, toast } = useTalos();
  const [cal, setCal] = useState<Calibration | null>(null);
  const [calibrating, setCalibrating] = useState(false);
  const [live, setLive] = useState<LiveStats | null>(null);
  const [busy, setBusy] = useState(false);
  const [drives, setDrives] = useState<DriveSummary[]>([]);
  const [unfinished, setUnfinished] = useState<string[]>([]);
  const [uploading, setUploading] = useState<string | null>(null);
  const rec = useRef<PhoneRecorder | null>(null);

  const refresh = useCallback(() => {
    if (WEB) return;
    try {
      const { summaries, unfinished: u } = listDrives();
      setDrives(summaries);
      setUnfinished(u.filter((id) => id !== rec.current?.id));
    } catch (e) {
      toast('error', `Could not read saved drives: ${(e as Error).message}`);
    }
  }, [toast]);

  useEffect(() => {
    refresh();
    return () => {
      // leaving the app mid-recording: the journal survives and is offered for recovery
      if (rec.current?.running) rec.current.stop().catch(() => {});
    };
  }, [refresh]);

  const runCalibration = async () => {
    setCalibrating(true);
    const c = await calibrate(4);
    setCal(c);
    setCalibrating(false);
  };

  const start = async () => {
    setBusy(true);
    const r = new PhoneRecorder(settings, cal, setLive);
    const res = await r.start();
    setBusy(false);
    if (!res.ok) {
      toast('error', res.reason ?? 'Could not start recording');
      r.discard();
      return;
    }
    rec.current = r;
    toast('ok', 'Recording. Keep the app open.');
  };

  const stop = async () => {
    const r = rec.current;
    if (!r) return;
    setBusy(true);
    try {
      const s = await r.stop();
      rec.current = null;
      setLive(null);
      toast(s.shareable ? 'ok' : 'warn', s.shareable ? `Saved · score ${s.score} (${s.grade})` : s.reason ?? 'Saved locally only');
    } catch (e) {
      toast('error', `Could not save: ${(e as Error).message}`);
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const discard = () =>
    Alert.alert('Discard this drive?', 'Nothing has left the phone. The recording will be deleted.', [
      { text: 'Keep recording', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: () => {
          rec.current?.discard();
          rec.current = null;
          setLive(null);
          refresh();
        },
      },
    ]);

  const upload = async (d: DriveSummary) => {
    if (!settings.fleetUrl) return toast('warn', 'Set the fleet server address in Settings first.');
    setUploading(d.id);
    const r = await uploadDrive(d.id, settings);
    setUploading(null);
    if (r) toast(r.status === 201 || r.duplicate ? 'ok' : 'error', r.message);
    refresh();
  };

  const share = async (d: DriveSummary) => {
    const f = driveFile(d.id);
    if (!f.exists) return toast('warn', 'No shareable file for this drive.');
    if (!(await Sharing.isAvailableAsync())) return toast('error', 'Sharing is not available on this device.');
    await Sharing.shareAsync(f.uri, { mimeType: 'application/zip', dialogTitle: 'Share drive log' });
  };

  const remove = (d: DriveSummary) =>
    Alert.alert('Delete this drive?', 'It is removed from this phone. Copies already uploaded stay on the fleet server.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { deleteDrive(d.id); refresh(); } },
    ]);

  const recover = (id: string) => {
    const s = recoverDrive(id, settings);
    toast(s ? 'ok' : 'warn', s ? `Recovered · ${dist(s.distanceM)}` : 'Nothing could be recovered from that recording.');
    refresh();
  };

  const recording = !!rec.current && !!live;
  const m = live?.metrics;

  return (
    <View style={{ flex: 1 }}>
      {recording && settings.keepAwake ? <KeepAwake /> : null}
      <Header title="Record" right={recording ? <Chip text="REC" color={C.stop} filled pulse /> : undefined} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, gap: 10, paddingBottom: 40 }}>
        {!recording ? (
          <>
            <Card title="Record a drive for the open dataset">
              <Text style={styles.p}>
                Your phone logs GPS and motion (accelerometer + gyroscope at 50 Hz) while you drive normally. TALOS turns it into a drive log with a quality score. Shared drives teach the planner how real Delhi traffic behaves: speeds, braking, junctions, potholes.
              </Text>
              <Text style={styles.p}>
                Mount the phone firmly (windscreen or dash, upright), plug in a charger and keep this app open. Never handle the phone while driving.
              </Text>
              {WEB ? <Text style={[styles.p, { color: C.signal }]}>This is the web preview: recording needs the app on an Android phone (Expo Go), where it can store drives and read the motion sensors.</Text> : null}
            </Card>

            <Card title="1 · Parked calibration" right={cal ? <Chip text={cal.ok ? 'OK' : 'CHECK'} color={cal.ok ? C.go : C.signal} filled /> : undefined}>
              <Text style={styles.p}>With the car parked and the phone in its mount, measure gravity and vibration for 4 seconds. This lets the pipeline align the phone to the car.</Text>
              {cal ? (
                <View>
                  <KV k="Gravity" v={`${Math.hypot(...cal.gravity).toFixed(3)} m/s² (${cal.gravityErrPct}% off)`} color={cal.gravityErrPct > 3 ? C.signal : undefined} />
                  <KV k="Noise" v={`${cal.noise} m/s² RMS`} color={cal.noise > 0.35 ? C.signal : undefined} />
                  <KV k="Tilt" v={`pitch ${cal.pitch}° · roll ${cal.roll}°`} />
                  <Text style={[styles.p, { marginTop: 8, color: cal.ok ? C.fg2 : C.signal }]}>{cal.message}</Text>
                </View>
              ) : null}
              <Button title={calibrating ? 'Measuring… keep still' : cal ? 'Calibrate again' : 'Calibrate (4 s)'} onPress={runCalibration} disabled={WEB || calibrating} />
            </Card>

            <Card title="2 · Drive">
              <KV k="Mount height" v={`${settings.mountHeight} m`} />
              <KV k="Privacy trim" v={settings.trimEndsM ? `${settings.trimEndsM} m cut from each end` : 'off'} color={settings.trimEndsM ? undefined : C.signal} />
              <KV k="Private zones" v={String(settings.privateZones.length)} />
              <KV k="Licence" v={settings.license} />
              <Button title={busy ? 'Starting…' : 'Start recording'} kind="primary" onPress={start} disabled={WEB || busy || calibrating} />
              {!cal ? <Text style={styles.hint}>You can skip calibration; the drive will score a little lower on IMU.</Text> : null}
            </Card>
          </>
        ) : (
          <>
            <Card style={{ paddingVertical: 18 }}>
              <Row style={{ alignItems: 'flex-end' }}>
                <Text style={styles.big}>{duration((live?.elapsedMs ?? 0) / 1000)}</Text>
                <Text style={styles.bigSub}>{dist(live?.distanceM)}</Text>
              </Row>
              <Row>
                <Stat label="Speed" value={speed(live?.speed, settings.units)} unit={speedUnit(settings.units)} />
                <Stat label="GPS acc" value={live?.accuracyM != null ? num(live.accuracyM, 0) : dash} unit="m" color={(live?.accuracyM ?? 0) > 15 ? C.signal : undefined} />
                <Stat label="IMU" value={num(live?.imuHz, 0)} unit="Hz" color={(live?.imuHz ?? 50) < 20 ? C.signal : undefined} />
              </Row>
              <Row>
                <Stat label="Fixes" value={String(live?.gpsFixes ?? 0)} small />
                <Stat label="Records" value={String(live?.records ?? 0)} small />
                <Stat label="Mocked" value={String(live?.mockedFixes ?? 0)} small color={live?.mockedFixes ? C.stop : undefined} />
              </Row>
            </Card>

            <Card title="Live quality" right={m ? <Text style={[styles.grade, { color: GRADE_COLOR[m.grade] ?? C.fg }]}>{m.score} · {m.grade}</Text> : <Text style={styles.hint}>first score in 5 s</Text>}>
              {m ? (
                <>
                  {Object.entries(m.breakdown).map(([k, v]) => {
                    const max = k === 'gps' || k === 'camera' ? 30 : 20;
                    return (
                      <View key={k} style={{ gap: 4 }}>
                        <Row style={{ justifyContent: 'space-between' }}>
                          <Text style={styles.part}>{k}</Text>
                          <Text style={styles.partV}>{Math.round(v as number)}/{max}</Text>
                        </Row>
                        <Bar value={(v as number) / max} color={(v as number) / max > 0.7 ? C.go : (v as number) / max > 0.4 ? C.signal : C.stop} />
                      </View>
                    );
                  })}
                  <Text style={styles.hint}>Phone-only drives have no camera points; record dashcam video alongside and import it with talos-log for up to 100.</Text>
                  {m.issues.filter((i) => i.level !== 'info').slice(0, 3).map((i, n) => (
                    <Text key={n} style={[styles.hint, { color: i.level === 'error' ? C.stop : C.signal }]}>• {i.message}{i.hint ? ` (${i.hint})` : ''}</Text>
                  ))}
                </>
              ) : null}
            </Card>

            {live?.warnings.length ? (
              <Card>
                {live.warnings.slice(-3).map((w, i) => (
                  <Text key={i} style={[styles.hint, { color: C.signal }]}>• {w}</Text>
                ))}
              </Card>
            ) : null}

            <Row>
              <Button title="Mark moment" onPress={() => rec.current?.mark('marker')} style={{ flex: 1 }} />
              <Button title="Pothole here" onPress={() => rec.current?.mark('hazard', 'pothole')} style={{ flex: 1 }} />
            </Row>
            <Button title={busy ? 'Saving…' : 'Stop & save'} kind="primary" onPress={stop} disabled={busy} />
            <Button title="Discard" kind="ghost" onPress={discard} disabled={busy} />
          </>
        )}

        {unfinished.length ? (
          <Card title="Interrupted recordings">
            <Text style={styles.p}>These drives stopped unexpectedly (app closed or phone switched off). Finish them to apply the privacy filter and score them.</Text>
            {unfinished.map((id) => (
              <Row key={id} style={{ alignItems: 'center' }}>
                <Text style={[styles.mono, { flex: 1 }]} numberOfLines={1}>{id.slice(0, 8)}</Text>
                <Button title="Finish" compact onPress={() => recover(id)} />
                <Button title="Delete" compact kind="ghost" onPress={() => { deleteDrive(id); refresh(); }} />
              </Row>
            ))}
          </Card>
        ) : null}

        <Card title={`Saved drives · ${drives.length}`}>
          {!drives.length ? <Text style={styles.hint}>No drives yet.</Text> : null}
          {drives.map((d) => (
            <View key={d.id} style={styles.drive}>
              <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={styles.driveTitle}>{new Date(d.createdAt).toLocaleString()}</Text>
                <Text style={[styles.grade, { color: GRADE_COLOR[d.grade] ?? C.fg }]}>{d.score} · {d.grade}</Text>
              </Row>
              <Text style={styles.hint}>
                {dist(d.distanceM)} · {duration(d.durationS)} · {d.events} events · {d.bytes ? bytes(d.bytes) : 'local only'}
              </Text>
              {d.reason ? <Text style={[styles.hint, { color: C.signal }]}>{d.reason}</Text> : null}
              {d.upload ? <Text style={[styles.hint, { color: d.upload.status === 201 || d.upload.duplicate ? C.go : C.stop }]}>{d.upload.message}</Text> : null}
              <Row style={{ marginTop: 6 }}>
                <Button title={uploading === d.id ? 'Uploading…' : d.upload?.status === 201 ? 'Uploaded' : 'Upload'} compact kind="primary" onPress={() => upload(d)} disabled={!d.shareable || uploading === d.id || d.upload?.status === 201} style={{ flex: 1 }} />
                <Button title="Share file" compact onPress={() => share(d)} disabled={!d.shareable} style={{ flex: 1 }} />
                <Button title="Delete" compact kind="ghost" onPress={() => remove(d)} />
              </Row>
            </View>
          ))}
        </Card>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  p: { color: C.fg2, fontSize: 14, lineHeight: 20 },
  hint: { color: C.mute, fontSize: 12.5, lineHeight: 18 },
  big: { color: C.fg, fontSize: 52, fontWeight: '800', fontFamily: mono, fontVariant: ['tabular-nums'], letterSpacing: -2 },
  bigSub: { color: C.fg2, fontSize: 18, fontWeight: '700', marginBottom: 10, marginLeft: 6 },
  grade: { fontSize: 15, fontWeight: '800', fontFamily: mono },
  part: { color: C.fg2, fontSize: 13, textTransform: 'uppercase', letterSpacing: 1, fontWeight: '600' },
  partV: { color: C.fg, fontSize: 13, fontFamily: mono },
  mono: { color: C.fg2, fontFamily: mono },
  drive: { paddingVertical: 10, borderTopColor: C.line, borderTopWidth: StyleSheet.hairlineWidth, gap: 3 },
  driveTitle: { color: C.fg, fontSize: 14.5, fontWeight: '600' },
});
