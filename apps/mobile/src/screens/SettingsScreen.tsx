import * as Location from 'expo-location';
import React, { useEffect, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Header } from '../components/Header';
import { Button, Card, Field, KV, Row, Segmented } from '../components/ui';
import { normalizeCoreUrl } from '../lib/core';
import { DemoLink } from '../lib/demo';
import { APP_ID } from '../lib/recorder';
import type { Settings } from '../lib/settings';
import { useTalos } from '../lib/store';
import { C } from '../theme';

const LICENSES: Settings['license'][] = ['CC-BY-4.0', 'CC0-1.0', 'CC-BY-SA-4.0', 'ODbL-1.0'];

export function SettingsScreen() {
  const { settings, updateSettings, link, info, toast } = useTalos();
  const [draft, setDraft] = useState(settings);
  useEffect(() => setDraft(settings), [settings]);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings);
  const urls = normalizeCoreUrl(draft.coreUrl);

  const save = async () => {
    if (draft.source === 'core' && !urls) return toast('error', 'Enter the address of TALOS Core, e.g. 192.168.1.20:8080');
    if (draft.fleetUrl && !/^https?:\/\/[^/\s]+/i.test(draft.fleetUrl)) return toast('error', 'Fleet address must start with http:// or https://');
    await updateSettings(draft);
    toast('ok', 'Saved');
  };

  const addZone = async () => {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return toast('error', 'Location permission needed');
    try {
      const l = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const zones = [...draft.privateZones, { name: `Zone ${draft.privateZones.length + 1}`, lat: l.coords.latitude, lon: l.coords.longitude, radiusM: 300 }];
      set('privateZones', zones);
      await updateSettings({ ...draft, privateZones: zones });
      toast('ok', 'Private zone added (300 m around you)');
    } catch (e) {
      toast('error', `No location: ${(e as Error).message}`);
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <Header title="Settings" />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, gap: 10, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
        <Card title="Connect to">
          <Segmented value={draft.source} onChange={(v) => set('source', v)} options={[{ value: 'demo', label: 'Demo car' }, { value: 'core', label: 'TALOS Core' }]} />
          {draft.source === 'demo' ? (
            <Text style={styles.p}>A simulated car drives round India Gate inside the app, so you can try every screen without hardware. Nothing it shows is real.</Text>
          ) : (
            <>
              <Field label="TALOS Core address" value={draft.coreUrl} onChangeText={(v) => set('coreUrl', v)} placeholder="192.168.1.20:8080" keyboardType="url" hint={urls ? `→ ${urls.ws.replace(/token=[^&]+/, "token=•••")}` : 'The laptop or in-car computer running `npm start -w @talos/core`. Phone and Core must be on the same network (car hotspot works).'} />
            </>
          )}
          {link?.kind === 'demo' && settings.source === 'demo' ? (
            <Button title="Simulate a camera fault (demo)" compact kind="ghost" onPress={() => (link as DemoLink).injectFault()} />
          ) : null}
          <KV k="Status" v={link?.kind === 'demo' ? 'demo feed' : info.state === 'open' ? `connected${info.rttMs != null ? ` · ${info.rttMs} ms` : ''}` : info.error ?? info.state} color={info.state === 'open' ? C.go : C.signal} />
        </Card>

        <Card title="Drive recording">
          <Field label="Fleet server" value={draft.fleetUrl} onChangeText={(v) => set('fleetUrl', v)} placeholder="https://fleet.example.org" keyboardType="url" hint="Where uploads go (POST /v1/contributions). Leave empty to keep drives on the phone and share files manually." />
          <Field label="Fleet token (optional)" value={draft.fleetToken} onChangeText={(v) => set('fleetToken', v)} placeholder="only if the server asks for one" secureTextEntry />
          <Field label="Public handle (optional)" value={draft.handle} onChangeText={(v) => set('handle', v)} placeholder="shown as the contributor; leave empty to stay anonymous" />
          <Row>
            <View style={{ flex: 1 }}>
              <Field label="Make" value={draft.vehicleMake} onChangeText={(v) => set('vehicleMake', v)} placeholder="Maruti" autoCapitalize="words" />
            </View>
            <View style={{ flex: 1 }}>
              <Field label="Model" value={draft.vehicleModel} onChangeText={(v) => set('vehicleModel', v)} placeholder="Swift" autoCapitalize="words" />
            </View>
          </Row>
          <Row>
            <View style={{ flex: 1 }}>
              <Field label="Mount height (m)" value={String(draft.mountHeight)} onChangeText={(v) => set('mountHeight', Number(v.replace(',', '.')) as any)} keyboardType="decimal-pad" />
            </View>
            <View style={{ flex: 1 }}>
              <Field label="City" value={draft.city} onChangeText={(v) => set('city', v)} autoCapitalize="words" />
            </View>
          </Row>
          <Text style={styles.label}>Licence for shared drives</Text>
          <Segmented value={draft.license} onChange={(v) => set('license', v)} options={LICENSES.map((l) => ({ value: l, label: l.replace('-4.0', '').replace('-1.0', '') }))} />
        </Card>

        <Card title="Privacy">
          <Text style={styles.label}>Trim from both ends of every drive</Text>
          <Segmented value={String(draft.trimEndsM) as any} onChange={(v) => set('trimEndsM', Number(v))} options={[{ value: '0', label: 'Off' }, { value: '200', label: '200 m' }, { value: '500', label: '500 m' }, { value: '1000', label: '1 km' }]} />
          <Text style={styles.p}>Start and end points usually are your home or office, so they are cut before a drive is saved. Timestamps are rounded to the minute. Private zones are cut wherever the drive passes through them.</Text>
          {draft.privateZones.map((z, i) => (
            <Row key={i} style={{ alignItems: 'center' }}>
              <Text style={[styles.p, { flex: 1 }]}>{z.name} · {z.radiusM} m</Text>
              <Button title="Remove" compact kind="ghost" onPress={async () => { const zones = draft.privateZones.filter((_, j) => j !== i); set('privateZones', zones); await updateSettings({ ...draft, privateZones: zones }); }} />
            </Row>
          ))}
          <Button title="Add private zone here" compact onPress={addZone} />
        </Card>

        <Card title="Display">
          <Segmented value={draft.units} onChange={(v) => set('units', v)} options={[{ value: 'kmh', label: 'km/h' }, { value: 'mph', label: 'mph' }]} />
          <Field label="Map tiles (optional)" value={draft.mapTiles} onChangeText={(v) => set('mapTiles', v)} placeholder="https://tiles.example.org/{z}/{x}/{y}.png" keyboardType="url" hint="Default: openstreetmap.org tiles, darkened. For heavy use, point this at your own tile server (https only)." />
          <Segmented value={draft.keepAwake ? 'on' : 'off'} onChange={(v) => set('keepAwake', v === 'on')} options={[{ value: 'on', label: 'Keep screen on while recording' }, { value: 'off', label: 'Allow sleep' }]} />
        </Card>

        <Button title={dirty ? 'Save changes' : 'Saved'} kind="primary" onPress={save} disabled={!dirty} />

        <Card title="About">
          <KV k="App" v={APP_ID} />
          <KV k="Protocol" v="TALOS viewer v1 · TDL v1" />
          <Text style={styles.p}>TALOS is open source (MIT). The app never sends anything anywhere except TALOS Core, the fleet server you set, map tiles and place search.</Text>
          <Row>
            <Button title="Docs" compact kind="ghost" onPress={() => Linking.openURL('https://talos.dhruvagrawat.com/docs/mobile-app/')} style={{ flex: 1 }} />
            <Button title="Source" compact kind="ghost" onPress={() => Linking.openURL('https://github.com/dhruvagrawat/TALOS')} style={{ flex: 1 }} />
          </Row>
        </Card>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  p: { color: C.fg2, fontSize: 13.5, lineHeight: 19 },
  label: { color: C.mute, fontSize: 11, letterSpacing: 1.2, textTransform: 'uppercase', fontWeight: '600' },
});
