import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { WebView as RNWebView, type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';

// react-native-webview 14 declares `class WebView<P = undefined>` with props
// `WebViewProps & P`, which is `never` under TypeScript 6. Same component, sane type.
type WebViewHandle = { injectJavaScript(js: string): void };
const WebView = RNWebView as unknown as React.ComponentType<WebViewProps & { ref?: React.Ref<WebViewHandle> }>;
import { C } from '../theme';
import type { Hazard, LatLon, Track } from '../lib/types';

/**
 * Map in a WebView running Leaflet: works in Expo Go with no API keys.
 * Tiles: openstreetmap.org standard tiles, darkened with a CSS filter (no key
 * needed; follow the OSM tile usage policy: light, interactive use only). Any
 * XYZ tile server can be set in Settings. Leaflet and tiles load from the
 * internet; without it the map says so and everything else keeps working.
 *
 * Long-press anywhere to pick a destination; the parent confirms it.
 */

export type MapData = {
  car?: { p: LatLon; heading?: number | null } | null;
  route?: LatLon[] | null;
  tracks?: Track[];
  hazards?: Hazard[];
  dest?: LatLon | null;
  follow?: boolean;
  phone?: LatLon | null;
};

export type MapHandle = { flyTo(p: LatLon, zoom?: number): void; fit(): void };

const HTML = `<!doctype html><html><head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" crossorigin="">
<style>
html,body,#m{margin:0;height:100%;background:#07090b}
.leaflet-container{background:#07090b;font:12px system-ui}
.dark .leaflet-tile-pane{filter:invert(1) hue-rotate(180deg) brightness(.92) contrast(.88) saturate(.45)}
.leaflet-control-attribution{background:rgba(7,9,11,.7)!important;color:#7f8c97!important}
.leaflet-control-attribution a{color:#9fb!important}
.car{width:30px;height:30px;transition:transform .25s linear}
.hz{font-size:18px;text-shadow:0 0 4px #000}
#off{position:absolute;inset:0;display:none;align-items:center;justify-content:center;color:#7f8c97;font:14px system-ui;text-align:center;padding:24px}
</style></head><body><div id="m"></div><div id="off">Map tiles need an internet connection.<br>Driving data and controls still work.</div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" crossorigin=""></script>
<script>
(function(){
  function post(o){ window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(o)); }
  if (typeof L === 'undefined') { document.getElementById('off').style.display='flex'; post({type:'offline'}); window.__u=function(){}; return; }
  var map = L.map('m', { zoomControl:false, attributionControl:true }).setView([28.6129,77.2295], 15);
  var TILES = __TILES__;
  if (TILES.dark) document.body.className = 'dark';
  L.tileLayer(TILES.url, { maxZoom:19, attribution: TILES.attribution }).addTo(map);
  var route = L.polyline([], { color:'#2ee6d6', weight:5, opacity:.85 }).addTo(map);
  var routeGlow = L.polyline([], { color:'#2ee6d6', weight:13, opacity:.15 }).addTo(map);
  var tracks = L.layerGroup().addTo(map), hz = L.layerGroup().addTo(map);
  var carIcon = L.divIcon({ className:'', iconSize:[30,30], iconAnchor:[15,15], html:'<svg class="car" id="carsvg" viewBox="0 0 30 30"><circle cx="15" cy="15" r="13" fill="#2ee6d6" opacity=".18"/><path d="M15 4 L23 24 L15 19.5 L7 24 Z" fill="#2ee6d6" stroke="#07090b" stroke-width="1.5"/></svg>' });
  var car = null, dest = null, phone = null, follow = true, userMoved = 0;
  map.on('dragstart', function(){ userMoved = Date.now(); post({type:'userpan'}); });
  map.on('contextmenu', function(e){ post({type:'longpress', lat:e.latlng.lat, lon:e.latlng.lng}); });
  var COLORS = { car:'#4aa3ff', bus:'#ffb020', truck:'#ffb020', motorcycle:'#c58cff', bicycle:'#c58cff', pedestrian:'#ff4d3d', person:'#ff4d3d', auto:'#2bd97c' };
  var HZ = { pothole:'🕳️', speed_breaker:'〰️', waterlogging:'🌊', construction:'🚧', accident:'💥', stalled_vehicle:'🚗', signal_out:'🚦', animal:'🐄' };
  var fitted = false;
  window.__fit = function(){ var b = route.getBounds(); if (b.isValid()) map.fitBounds(b, { padding:[40,40] }); };
  window.__fly = function(lat, lon, z){ map.flyTo([lat, lon], z || map.getZoom(), { duration:.6 }); };
  window.__u = function(d){
    follow = d.follow !== false;
    if (d.route) { var ll = d.route.map(function(p){ return [p.lat,p.lon]; }); route.setLatLngs(ll); routeGlow.setLatLngs(ll); if (!fitted && ll.length > 1 && !d.car) { window.__fit(); fitted = true; } }
    else { route.setLatLngs([]); routeGlow.setLatLngs([]); }
    if (d.car && d.car.p) {
      var p = [d.car.p.lat, d.car.p.lon];
      if (!car) { car = L.marker(p, { icon: carIcon, zIndexOffset: 1000, interactive:false }).addTo(map); map.setView(p, 17); }
      else car.setLatLng(p);
      var el = document.getElementById('carsvg'); if (el && d.car.heading != null) el.style.transform = 'rotate(' + d.car.heading + 'deg)';
      if (follow && Date.now() - userMoved > 8000) map.panTo(p, { animate:true, duration:.25, noMoveStart:true });
    } else if (car) { map.removeLayer(car); car = null; }
    tracks.clearLayers();
    (d.tracks || []).forEach(function(t){ if (t.lat == null || t.lon == null) return; var c = COLORS[t.cls] || '#b6c1ca';
      L.circleMarker([t.lat,t.lon], { radius: t.cls === 'pedestrian' || t.cls === 'person' ? 4 : 6, color:c, weight:2, fillColor:c, fillOpacity:.35, interactive:false }).addTo(tracks); });
    hz.clearLayers();
    (d.hazards || []).forEach(function(h){ L.marker([h.lat,h.lon], { icon: L.divIcon({ className:'hz', html: HZ[h.type] || '⚠️', iconSize:[22,22] }) })
      .bindPopup('<b>' + String(h.type||'hazard').replace(/[<>&]/g,'') + '</b><br>' + (h.count||1) + ' report(s)' + (h.confidence != null ? ', ' + Math.round(h.confidence*100) + '% confidence' : '')).addTo(hz); });
    if (d.dest) { if (!dest) dest = L.circleMarker([d.dest.lat,d.dest.lon], { radius:8, color:'#fff', weight:3, fillColor:'#2ee6d6', fillOpacity:1 }).addTo(map); else dest.setLatLng([d.dest.lat,d.dest.lon]); }
    else if (dest) { map.removeLayer(dest); dest = null; }
    if (d.phone) { if (!phone) phone = L.circleMarker([d.phone.lat,d.phone.lon], { radius:6, color:'#4aa3ff', weight:2, fillColor:'#4aa3ff', fillOpacity:.6 }).addTo(map); else phone.setLatLng([d.phone.lat,d.phone.lon]); }
  };
  post({type:'ready'});
})();
</script></body></html>`;

/** Browser preview (expo start --web): same page in an iframe, same messages. */
const WebFrame = forwardRef<WebViewHandle, { html: string; onMessage: (e: WebViewMessageEvent) => void }>(function WebFrame({ html: page, onMessage }, ref) {
  const frame = useRef<any>(null);
  useImperativeHandle(ref, () => ({
    injectJavaScript: (js: string) => {
      try {
        frame.current?.contentWindow?.eval(js);
      } catch {
        /* frame not ready */
      }
    },
  }));
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source === frame.current?.contentWindow) onMessage({ nativeEvent: { data: String(e.data) } } as WebViewMessageEvent);
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, [onMessage]);
  const html = page.replace('<script src=', '<script>window.ReactNativeWebView={postMessage:function(m){parent.postMessage(m,"*")}}</script><script src=');
  return React.createElement('iframe', { ref: frame, srcDoc: html, style: { border: 0, width: '100%', height: '100%', background: C.ink } });
});

export const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

function pageFor(tiles: string) {
  const url = /^https:\/\/[^\s"'<>]+\{z\}[^\s"'<>]*$/.test(tiles) ? tiles : OSM_TILES;
  const conf = { url, dark: url === OSM_TILES, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' };
  return HTML.replace('__TILES__', () => JSON.stringify(conf));
}

export const MapView = forwardRef<MapHandle, { data: MapData; tiles?: string; onLongPress?: (p: LatLon) => void; onUserPan?: () => void; style?: any }>(function MapView({ data, tiles = OSM_TILES, onLongPress, onUserPan, style }, ref) {
  const html = React.useMemo(() => pageFor(tiles), [tiles]);
  const web = useRef<WebViewHandle>(null);
  const [ready, setReady] = useState(false);
  const [offline, setOffline] = useState(false);

  useImperativeHandle(ref, () => ({
    flyTo: (p, zoom) => web.current?.injectJavaScript(`window.__fly && window.__fly(${+p.lat}, ${+p.lon}, ${zoom ? +zoom : 0}); true;`),
    fit: () => web.current?.injectJavaScript('window.__fit && window.__fit(); true;'),
  }));

  useEffect(() => {
    if (!ready) return;
    web.current?.injectJavaScript(`window.__u && window.__u(${JSON.stringify(data)}); true;`);
  }, [ready, data]);

  const onMessage = (e: WebViewMessageEvent) => {
    let m: any;
    try {
      m = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (m.type === 'ready') setReady(true);
    else if (m.type === 'offline') setOffline(true);
    else if (m.type === 'longpress' && Number.isFinite(m.lat) && Number.isFinite(m.lon)) onLongPress?.({ lat: m.lat, lon: m.lon });
    else if (m.type === 'userpan') onUserPan?.();
  };

  return (
    <View style={[styles.wrap, style]}>
      {Platform.OS === 'web' ? (
        <WebFrame ref={web} html={html} onMessage={onMessage} />
      ) : (
      <WebView
        ref={web}
        originWhitelist={['*']}
        source={{ html, baseUrl: 'https://talos.local/' }}
        onMessage={onMessage}
        style={{ backgroundColor: C.ink }}
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        overScrollMode="never"
        onError={() => setOffline(true)}
        onShouldStartLoadWithRequest={(req) => {
          // attribution links etc. open in the browser, never inside the map
          if (req.url.startsWith('https://talos.local') || req.url.startsWith('about:') || req.url.startsWith('data:')) return true;
          if (/^https?:/i.test(req.url)) Linking.openURL(req.url).catch(() => {});
          return false;
        }}
      />
      )}
      {offline ? null : !ready ? (
        <View style={[StyleSheet.absoluteFill, styles.loading]} pointerEvents="none">
          <Text style={{ color: C.mute }}>Loading map…</Text>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { flex: 1, overflow: 'hidden', backgroundColor: C.ink },
  loading: { alignItems: 'center', justifyContent: 'center', backgroundColor: C.ink },
});
