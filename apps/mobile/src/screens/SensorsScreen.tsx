import React from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AlertBanner, Header } from '../components/Header';
import { Card, Chip, KV } from '../components/ui';
import { ago, dash, num } from '../lib/format';
import { useTalos } from '../lib/store';
import type { SensorInfo } from '../lib/types';
import { C, mono } from '../theme';

function health(s: SensorInfo, critical: string[], stale: string[]) {
  if (critical.includes(s.id)) return { text: 'OFFLINE', color: C.stop };
  if (stale.includes(s.id)) return { text: 'STALE', color: C.signal };
  const age = s.stats?.ageMs;
  if (age == null) return { text: 'NO DATA', color: C.mute };
  if (age > 1000) return { text: 'STALE', color: C.signal };
  return { text: 'LIVE', color: C.go };
}

export function SensorsScreen() {
  const { status, thumbs, link } = useTalos();
  const sensors = status?.sensors ?? [];
  const cams = sensors.filter((s) => s.kinds?.includes('camera'));
  const others = sensors.filter((s) => !s.kinds?.includes('camera'));
  const critical = status?.safety?.health?.missingCritical ?? [];
  const stale = status?.safety?.health?.stale ?? [];
  const now = Date.now();

  return (
    <View style={{ flex: 1 }}>
      <Header title="Sensors" />
      <AlertBanner />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, gap: 10, paddingBottom: 30 }}>
        {!sensors.length ? (
          <Card>
            <Text style={styles.empty}>No sensors reported yet. Cameras, GNSS and IMUs appear here as soon as TALOS Core registers them.</Text>
          </Card>
        ) : null}

        {cams.map((s) => {
          const h = health(s, critical, stale);
          const th = thumbs[s.id];
          const thumbAge = th ? now - th.at : null;
          return (
            <Card key={s.id} title={`${s.name ?? s.id}${s.position ? ` · ${s.position}` : ''}`} right={<Chip text={h.text} color={h.color} filled pulse={h.color === C.stop} />}>
              <View style={[styles.frame, { aspectRatio: s.width && s.height ? s.width / s.height : 16 / 9 }]}>
                {th ? (
                  <Image source={{ uri: th.uri }} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0} />
                ) : (
                  <Text style={styles.noFrame}>{link?.kind === 'demo' ? 'The demo feed has no camera images' : 'Waiting for frames…'}</Text>
                )}
                {th && thumbAge != null && thumbAge > 2000 ? (
                  <View style={styles.staleTag}>
                    <Text style={styles.staleText}>frame {ago(thumbAge)} old</Text>
                  </View>
                ) : null}
                {s.detections ? (
                  <View style={styles.detTag}>
                    <Text style={styles.detText}>{s.detections} detections</Text>
                  </View>
                ) : null}
              </View>
              <View style={styles.grid}>
                <Metric k="fps" v={num(s.stats?.fps, 1)} warn={(s.stats?.fps ?? 1) < 5} />
                <Metric k="kbps" v={num(s.stats?.kbps, 0)} />
                <Metric k="latency" v={s.stats?.latencyMs != null ? `${s.stats.latencyMs} ms` : dash} warn={(s.stats?.latencyMs ?? 0) > 150} />
                <Metric k="dropped" v={num(s.stats?.dropped, 0)} />
                <Metric k="age" v={ago(s.stats?.ageMs)} warn={(s.stats?.ageMs ?? 0) > 1000} />
                <Metric k="fov" v={s.fov ? `${s.fov}°` : dash} />
              </View>
            </Card>
          );
        })}

        {others.length ? (
          <Card title="Other sensors">
            {others.map((s) => {
              const h = health(s, critical, stale);
              return <KV key={s.id} k={`${s.name ?? s.id}`} v={`${num(s.stats?.fps, 0)} Hz · ${ago(s.stats?.ageMs)} · ${h.text}`} color={h.color === C.go ? undefined : h.color} />;
            })}
          </Card>
        ) : null}

        <Card title="Safety supervisor">
          <KV k="State" v={status?.safety?.state ?? dash} />
          <KV k="Critical sensors offline" v={critical.length ? critical.join(', ') : 'none'} color={critical.length ? C.stop : C.go} />
          <KV k="Stale sensors" v={stale.length ? stale.join(', ') : 'none'} color={stale.length ? C.signal : undefined} />
          <KV k="Reason" v={status?.safety?.reason ?? dash} />
        </Card>

        <Card title="Perception & tracking">
          <KV k="Backend" v={status?.perception?.backend ?? dash} />
          <KV k="Latency" v={status?.perception?.latencyMs != null ? `${status.perception.latencyMs} ms` : dash} />
          <KV k="Errors" v={num(status?.perception?.errors, 0)} />
          <KV k="Tracked objects" v={String(status?.tracks?.length ?? 0)} />
          {summarise(status?.tracks ?? []).map(([cls, n]) => (
            <KV key={cls} k={`  ${cls}`} v={String(n)} />
          ))}
          <KV k="Bandwidth budget" v={status?.bandwidthKbps ? `${status.bandwidthKbps} kbps` : dash} />
        </Card>
      </ScrollView>
    </View>
  );
}

function summarise(tracks: { cls?: string }[]) {
  const m = new Map<string, number>();
  for (const t of tracks) m.set(t.cls ?? 'object', (m.get(t.cls ?? 'object') ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
}

function Metric({ k, v, warn }: { k: string; v: string; warn?: boolean }) {
  return (
    <View style={styles.metric}>
      <Text style={styles.mk}>{k}</Text>
      <Text style={[styles.mv, warn && { color: C.signal }]}>{v}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { color: C.fg2, fontSize: 14, lineHeight: 20 },
  frame: { width: '100%', backgroundColor: C.ink3, borderRadius: 12, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  noFrame: { color: C.mute, fontSize: 13 },
  staleTag: { position: 'absolute', top: 8, left: 8, backgroundColor: C.signal, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  staleText: { color: C.ink, fontSize: 11, fontWeight: '800' },
  detTag: { position: 'absolute', bottom: 8, right: 8, backgroundColor: 'rgba(0,0,0,.6)', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  detText: { color: C.fg, fontSize: 11, fontFamily: mono },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 },
  metric: { width: '33.33%' },
  mk: { color: C.mute, fontSize: 10.5, textTransform: 'uppercase', letterSpacing: 1, fontWeight: '600' },
  mv: { color: C.fg, fontSize: 15, fontFamily: mono, fontWeight: '600' },
});
