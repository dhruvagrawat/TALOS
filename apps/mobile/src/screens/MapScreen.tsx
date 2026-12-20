import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { AlertBanner, Header } from '../components/Header';
import { MapView, type MapHandle } from '../components/MapView';
import { Button } from '../components/ui';
import { dist, speed, speedUnit } from '../lib/format';
import { haversine, validLatLon } from '../lib/geo';
import { useTalos } from '../lib/store';
import type { LatLon } from '../lib/types';
import { C } from '../theme';

type Place = { name: string; detail: string; p: LatLon };

/**
 * Destination search uses OpenStreetMap Nominatim. Its usage policy allows at
 * most one request a second and no autocomplete, so the app searches only when
 * you press search, and identifies itself in the User-Agent.
 */
async function geocode(q: string, near: LatLon | null): Promise<Place[]> {
  const params = new URLSearchParams({ q, format: 'jsonv2', limit: '8', addressdetails: '0' });
  if (near) {
    const d = 0.25; // ~25 km box, preferred but not exclusive
    params.set('viewbox', `${near.lon - d},${near.lat + d},${near.lon + d},${near.lat - d}`);
  }
  const r = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    headers: { 'User-Agent': 'TALOS-mobile/0.1 (+https://github.com/dhruvagrawat/TALOS)', 'Accept-Language': 'en' },
  });
  if (!r.ok) throw new Error(`search failed (HTTP ${r.status})`);
  const list = (await r.json()) as any[];
  return list
    .map((x) => ({ name: String(x.name || x.display_name?.split(',')[0] || 'Place'), detail: String(x.display_name ?? ''), p: { lat: Number(x.lat), lon: Number(x.lon) } }))
    .filter((x) => validLatLon(x.p));
}

export function MapScreen() {
  const { status, route, hazards, setDestination, settings, toast } = useTalos();
  const map = useRef<MapHandle>(null);
  const [follow, setFollow] = useState(true);
  const [pick, setPick] = useState<{ p: LatLon; name?: string } | null>(null);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Place[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const lastSearch = useRef(0);

  const car = status?.localization?.latLon && validLatLon(status.localization.latLon) ? { p: status.localization.latLon, heading: status.localization.heading } : null;
  const dest = pick?.p ?? status?.route?.destination ?? (route?.length ? route[route.length - 1] : null);

  const data = useMemo(() => ({ car, route, tracks: status?.tracks ?? [], hazards, dest: dest ?? null, follow }), [car?.p.lat, car?.p.lon, car?.heading, route, status?.tracks, hazards, dest?.lat, dest?.lon, follow]);

  const search = async () => {
    const text = q.trim();
    if (text.length < 2) return;
    // "28.61, 77.23" → straight to that point
    const m = text.match(/^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (m) {
      const p = { lat: Number(m[1]), lon: Number(m[2]) };
      if (validLatLon(p)) {
        setPick({ p, name: `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}` });
        map.current?.flyTo(p, 16);
        setResults(null);
        Keyboard.dismiss();
        return;
      }
    }
    const wait = 1100 - (Date.now() - lastSearch.current);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastSearch.current = Date.now();
    setBusy(true);
    try {
      const list = await geocode(text, car?.p ?? null);
      setResults(list);
      if (!list.length) toast('warn', 'No places found');
    } catch (e) {
      toast('error', `Search unavailable: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const go = async () => {
    if (!pick) return;
    setSending(true);
    const r = await setDestination(pick.p);
    setSending(false);
    if (r.ok) {
      setPick(null);
      setFollow(true);
      setTimeout(() => map.current?.fit(), 400);
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <Header title="Map" />
      <AlertBanner />
      <View style={{ flex: 1 }}>
        <MapView ref={map} data={data} tiles={settings.mapTiles || undefined} onLongPress={(p) => setPick({ p })} onUserPan={() => setFollow(false)} />

        {/* search */}
        <View style={styles.searchWrap}>
          <View style={styles.search}>
            <Ionicons name="search" size={18} color={C.mute} />
            <TextInput
              value={q}
              onChangeText={setQ}
              placeholder="Search a place or paste lat, lon"
              placeholderTextColor={C.mute}
              style={styles.searchInput}
              returnKeyType="search"
              onSubmitEditing={search}
              autoCorrect={false}
            />
            {busy ? <ActivityIndicator color={C.accent} /> : q ? (
              <Pressable onPress={() => { setQ(''); setResults(null); }} hitSlop={10} accessibilityLabel="Clear search">
                <Ionicons name="close-circle" size={18} color={C.mute} />
              </Pressable>
            ) : null}
          </View>
          {results?.length ? (
            <ScrollView style={styles.results} keyboardShouldPersistTaps="handled">
              {results.map((r, i) => (
                <Pressable
                  key={i}
                  style={({ pressed }) => [styles.result, pressed && { backgroundColor: C.ink4 }]}
                  onPress={() => {
                    setPick({ p: r.p, name: r.name });
                    setResults(null);
                    Keyboard.dismiss();
                    setFollow(false);
                    map.current?.flyTo(r.p, 16);
                  }}
                >
                  <Text style={styles.rName} numberOfLines={1}>{r.name}</Text>
                  <Text style={styles.rDetail} numberOfLines={1}>
                    {car ? `${dist(haversine(car.p, r.p))} · ` : ''}{r.detail}
                  </Text>
                </Pressable>
              ))}
              <Text style={styles.attrib}>Search © OpenStreetMap contributors (Nominatim)</Text>
            </ScrollView>
          ) : null}
        </View>

        {/* map buttons */}
        <View style={styles.fabs}>
          <Pressable style={[styles.fab, follow && { borderColor: C.accent }]} onPress={() => { setFollow(true); if (car) map.current?.flyTo(car.p, 17); }} accessibilityLabel="Follow the car">
            <Ionicons name="navigate" size={20} color={follow ? C.accent : C.fg} />
          </Pressable>
          <Pressable style={styles.fab} onPress={() => { setFollow(false); map.current?.fit(); }} accessibilityLabel="Show the whole route">
            <Ionicons name="git-commit-outline" size={20} color={C.fg} />
          </Pressable>
        </View>

        {/* bottom sheet: pick → confirm */}
        <View style={styles.sheet}>
          {pick ? (
            <>
              <Text style={styles.sheetTitle} numberOfLines={1}>{pick.name ?? 'Dropped pin'}</Text>
              <Text style={styles.sheetSub}>
                {pick.p.lat.toFixed(5)}, {pick.p.lon.toFixed(5)}{car ? ` · ${dist(haversine(car.p, pick.p))} away` : ''}
              </Text>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                <Button title="Cancel" kind="ghost" onPress={() => setPick(null)} style={{ flex: 1 }} />
                <Button title={sending ? 'Planning…' : 'Drive here'} kind="primary" onPress={go} disabled={sending} style={{ flex: 2 }} />
              </View>
            </>
          ) : (
            <Text style={styles.sheetSub}>
              {car ? `${speed(status?.localization?.speed, settings.units)} ${speedUnit(settings.units)} · ${status?.tracks?.length ?? 0} objects tracked · ${hazards.length} hazards` : 'Waiting for the car’s position'}
              {'\n'}Long-press the map or search to set a destination.
            </Text>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  searchWrap: { position: 'absolute', top: 10, left: 12, right: 12 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.ink2 + 'f5', borderColor: C.line2, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, height: 46 },
  searchInput: { flex: 1, color: C.fg, fontSize: 15 },
  results: { marginTop: 6, maxHeight: 300, backgroundColor: C.ink2, borderColor: C.line2, borderWidth: 1, borderRadius: 14 },
  result: { paddingHorizontal: 14, paddingVertical: 10, borderBottomColor: C.line, borderBottomWidth: StyleSheet.hairlineWidth },
  rName: { color: C.fg, fontSize: 15, fontWeight: '600' },
  rDetail: { color: C.mute, fontSize: 12, marginTop: 2 },
  attrib: { color: C.mute, fontSize: 10.5, padding: 10 },
  fabs: { position: 'absolute', right: 12, top: 70, gap: 10 },
  fab: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.ink2 + 'f0', borderColor: C.line2, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  sheet: { position: 'absolute', left: 12, right: 12, bottom: 12, backgroundColor: C.ink2 + 'f5', borderColor: C.line2, borderWidth: 1, borderRadius: 18, padding: 14 },
  sheetTitle: { color: C.fg, fontSize: 17, fontWeight: '700' },
  sheetSub: { color: C.fg2, fontSize: 13, lineHeight: 19, marginTop: 2 },
});
