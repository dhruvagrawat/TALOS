import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { TalosProvider, useTalos } from './src/lib/store';
import { DriveScreen } from './src/screens/DriveScreen';
import { EventsScreen } from './src/screens/EventsScreen';
import { MapScreen } from './src/screens/MapScreen';
import { RecordScreen } from './src/screens/RecordScreen';
import { SensorsScreen } from './src/screens/SensorsScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { C } from './src/theme';

const TABS = [
  { id: 'drive', label: 'Drive', icon: 'speedometer-outline', Screen: DriveScreen },
  { id: 'map', label: 'Map', icon: 'map-outline', Screen: MapScreen },
  { id: 'sensors', label: 'Sensors', icon: 'videocam-outline', Screen: SensorsScreen },
  { id: 'events', label: 'Events', icon: 'pulse-outline', Screen: EventsScreen },
  { id: 'record', label: 'Record', icon: 'radio-button-on-outline', Screen: RecordScreen },
  { id: 'settings', label: 'Settings', icon: 'settings-outline', Screen: SettingsScreen },
] as const;

type TabId = (typeof TABS)[number]['id'];

function Shell() {
  const { ready, toasts, events, status } = useTalos();
  const [tab, setTab] = useState<TabId>('drive');
  const [seen, setSeen] = useState(0);
  if (!ready)
    return (
      <View style={[styles.root, { alignItems: 'center', justifyContent: 'center' }]}>
        <ActivityIndicator color={C.accent} />
      </View>
    );
  const unseen = tab === 'events' ? 0 : Math.max(0, events.length - seen);
  const alarm = status?.safety?.state === 'MRM' || status?.safety?.state === 'FAULT';
  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <StatusBar style="light" />
      {/* every screen stays mounted: the recorder and the map keep running when you switch tabs */}
      <View style={{ flex: 1 }}>
        {TABS.map(({ id, Screen }) => (
          <View key={id} style={[StyleSheet.absoluteFill, { display: tab === id ? 'flex' : 'none' }]}>
            <Screen />
          </View>
        ))}
      </View>
      <View style={styles.toasts} pointerEvents="none">
        {toasts.map((t) => (
          <View key={t.id} style={[styles.toast, { borderColor: t.kind === 'error' ? C.stop : t.kind === 'warn' ? C.signal : C.go }]}>
            <Text style={styles.toastText}>{t.text}</Text>
          </View>
        ))}
      </View>
      <View style={styles.tabs} accessibilityRole="tablist">
        {TABS.map(({ id, label, icon }) => {
          const on = tab === id;
          const badge = id === 'events' && unseen > 0;
          const color = on ? C.accent : id === 'drive' && alarm ? C.stop : C.mute;
          return (
            <Pressable
              key={id}
              style={styles.tab}
              onPress={() => {
                if (id === 'events' || tab === 'events') setSeen(events.length);
                setTab(id);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={label}
            >
              <View>
                <Ionicons name={icon as any} size={22} color={color} />
                {badge ? <View style={styles.badge}><Text style={styles.badgeText}>{unseen > 9 ? '9+' : unseen}</Text></View> : null}
              </View>
              <Text style={[styles.tabText, { color }]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <TalosProvider>
        <Shell />
      </TalosProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.ink },
  tabs: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.ink2, paddingTop: 8, paddingBottom: 6 },
  tab: { flex: 1, alignItems: 'center', gap: 3 },
  tabText: { fontSize: 10.5, fontWeight: '700', letterSpacing: 0.3 },
  badge: { position: 'absolute', top: -4, right: -10, backgroundColor: C.accent, borderRadius: 8, minWidth: 16, height: 16, paddingHorizontal: 3, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: C.ink, fontSize: 9.5, fontWeight: '900' },
  toasts: { position: 'absolute', left: 16, right: 16, top: 64, gap: 8 },
  toast: { backgroundColor: C.ink3, borderWidth: 1, borderLeftWidth: 4, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11 },
  toastText: { color: C.fg, fontSize: 14, fontWeight: '600' },
});
