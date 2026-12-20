import React, { useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { AlertBanner, Header } from '../components/Header';
import { Button, Card, Label } from '../components/ui';
import { clock } from '../lib/format';
import { useTalos } from '../lib/store';
import { HAZARDS, type CoreEvent } from '../lib/types';
import { C, mono } from '../theme';

const TYPE_COLOR: Record<string, string> = {
  safety: C.signal,
  aeb: C.stop,
  collision: C.stop,
  fault: C.stop,
  override: C.signal,
  route: C.accent,
  hazard: C.accent2,
  sensor: C.signal,
  system: C.mute,
};

const FILTERS = ['all', 'safety', 'route', 'hazard', 'sensor'] as const;

export function EventsScreen() {
  const { events, reportHazard, status, clearEvents } = useTalos();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [sending, setSending] = useState<string | null>(null);
  const list = filter === 'all' ? events : events.filter((e) => e.type === filter || (filter === 'safety' && ['aeb', 'collision', 'fault', 'override'].includes(e.type)));

  const report = async (id: string) => {
    setSending(id);
    await reportHazard(id, status?.localization?.latLon ?? null);
    setSending(null);
  };

  return (
    <View style={{ flex: 1 }}>
      <Header title="Events" />
      <AlertBanner />
      <FlatList
        data={list}
        keyExtractor={(e, i) => `${e.t}-${i}`}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 30, gap: 8 }}
        ListHeaderComponent={
          <View style={{ gap: 10, marginBottom: 6 }}>
            <Card title="Report a hazard here" right={<Text style={styles.sub}>shared with every TALOS car</Text>}>
              <View style={styles.hz}>
                {HAZARDS.map((h) => (
                  <Button key={h.id} title={sending === h.id ? '…' : h.label} compact onPress={() => report(h.id)} disabled={!!sending} style={styles.hzBtn} />
                ))}
              </View>
              <Text style={styles.sub}>Pinned at the car’s current position. Reports from several cars raise a hazard’s confidence; old ones fade after about 10 days.</Text>
            </Card>
            <View style={styles.filters}>
              {FILTERS.map((f) => (
                <Pressable key={f} onPress={() => setFilter(f)} style={[styles.filter, filter === f && styles.filterOn]} accessibilityRole="button" accessibilityState={{ selected: filter === f }}>
                  <Text style={[styles.filterText, filter === f && { color: C.ink }]}>{f}</Text>
                </Pressable>
              ))}
              <View style={{ flex: 1 }} />
              <Pressable onPress={clearEvents} hitSlop={8}>
                <Text style={styles.clear}>Clear</Text>
              </Pressable>
            </View>
            <Label>{list.length} events this session</Label>
          </View>
        }
        ListEmptyComponent={<Text style={styles.empty}>Nothing yet. Engagements, route changes, safety transitions, emergency braking and hazard reports appear here as they happen.</Text>}
        renderItem={({ item }) => <EventRow e={item} />}
      />
    </View>
  );
}

function EventRow({ e }: { e: CoreEvent }) {
  const color = TYPE_COLOR[e.type] ?? C.fg2;
  return (
    <View style={styles.row}>
      <View style={[styles.rail, { backgroundColor: color }]} />
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={[styles.type, { color }]}>{e.type.toUpperCase()}</Text>
          <Text style={styles.time}>{clock(e.t)}</Text>
        </View>
        <Text style={styles.msg}>{e.message ?? ''}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sub: { color: C.mute, fontSize: 12, lineHeight: 17 },
  hz: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  hzBtn: { flexGrow: 1, minWidth: '45%' },
  filters: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  filter: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: C.line2 },
  filterOn: { backgroundColor: C.accent, borderColor: C.accent },
  filterText: { color: C.fg2, fontSize: 12.5, fontWeight: '700', textTransform: 'capitalize' },
  clear: { color: C.mute, fontSize: 13 },
  empty: { color: C.mute, fontSize: 14, lineHeight: 20, paddingVertical: 20 },
  row: { flexDirection: 'row', gap: 12, backgroundColor: C.ink2, borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 12, overflow: 'hidden' },
  rail: { width: 3, borderRadius: 2 },
  type: { fontSize: 11, fontWeight: '800', letterSpacing: 1 },
  time: { color: C.mute, fontSize: 12, fontFamily: mono },
  msg: { color: C.fg, fontSize: 14, lineHeight: 19 },
});
