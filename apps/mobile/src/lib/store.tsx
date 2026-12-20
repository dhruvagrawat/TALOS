import * as Haptics from 'expo-haptics';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { CoreClient, type CoreLink, type Reply } from './core';
import { DemoLink } from './demo';
import { DEFAULTS, loadSettings, saveSettings, type Settings } from './settings';
import { ACTIVE_STATES, type CoreEvent, type Hazard, type LatLon, type LinkState, type Status } from './types';

export interface LinkInfo {
  state: LinkState;
  rttMs: number | null;
  stale: boolean;
  error?: string;
}

export interface Toast {
  id: number;
  kind: 'ok' | 'warn' | 'error';
  text: string;
}

interface Ctx {
  ready: boolean;
  settings: Settings;
  updateSettings(patch: Partial<Settings>): Promise<void>;
  link: CoreLink | null;
  info: LinkInfo;
  status: Status | null;
  /** when the last status arrived (ms since epoch) */
  statusAt: number;
  events: CoreEvent[];
  thumbs: Record<string, { uri: string; at: number }>;
  route: LatLon[] | null;
  hazards: Hazard[];
  speedHistory: number[];
  active: boolean;
  engage(on: boolean): Promise<Reply>;
  setDestination(p: LatLon): Promise<Reply>;
  reportHazard(h: string, at?: LatLon | null): Promise<Reply>;
  refreshHazards(): Promise<void>;
  toast(kind: Toast['kind'], text: string): void;
  toasts: Toast[];
  clearEvents(): void;
}

const Context = createContext<Ctx | null>(null);

export function useTalos(): Ctx {
  const c = useContext(Context);
  if (!c) throw new Error('useTalos outside <TalosProvider>');
  return c;
}

export function TalosProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const [link, setLink] = useState<CoreLink | null>(null);
  const [info, setInfo] = useState<LinkInfo>({ state: 'idle', rttMs: null, stale: false });
  const [status, setStatus] = useState<Status | null>(null);
  const [statusAt, setStatusAt] = useState(0);
  const [events, setEvents] = useState<CoreEvent[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, { uri: string; at: number }>>({});
  const [route, setRoute] = useState<LatLon[] | null>(null);
  const [hazards, setHazards] = useState<Hazard[]>([]);
  const [speedHistory, setSpeedHistory] = useState<number[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const lastSafety = useRef<string | undefined>(undefined);
  const wasActive = useRef(false);
  const lastMode = useRef<string | undefined>(undefined);
  const seenEvents = useRef(new Set<string>());
  const toastId = useRef(0);
  const thumbBuf = useRef<Record<string, { uri: string; at: number }>>({});

  const toast = useCallback((kind: Toast['kind'], text: string) => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-2), { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 6000 : 3500);
  }, []);

  useEffect(() => {
    loadSettings().then((s) => {
      setSettings(s);
      setReady(true);
    });
  }, []);

  const addEvents = useCallback((list: CoreEvent[]) => {
    const fresh = list.filter((e) => {
      const k = `${e.t}|${e.type}|${e.message}`;
      if (seenEvents.current.has(k)) return false;
      seenEvents.current.add(k);
      return true;
    });
    if (seenEvents.current.size > 2000) seenEvents.current = new Set([...seenEvents.current].slice(-500));
    if (fresh.length) setEvents((ev) => [...fresh.reverse(), ...ev].slice(0, 300));
  }, []);

  // (re)create the link when the source or address changes
  useEffect(() => {
    if (!ready) return;
    setStatus(null);
    setRoute(null);
    setThumbs({});
    thumbBuf.current = {};
    setSpeedHistory([]);
    lastSafety.current = undefined;
    const listener = {
      status: (s: Status) => {
        setStatus(s);
        setStatusAt(Date.now());
        if (s.route?.geometry?.length) setRoute(s.route.geometry);
        else if (s.route === null) setRoute(null);
        if (s.events?.length) addEvents(s.events);
        const v = s.localization?.speed;
        setSpeedHistory((h) => [...h.slice(-239), Number.isFinite(v) ? (v as number) : 0]);
        const st = s.safety?.state;
        if (st && st !== lastSafety.current) {
          if (lastSafety.current !== undefined) {
            if (st === 'MRM' || st === 'FAULT') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
            else if (st === 'DEGRADED') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
            else Haptics.selectionAsync();
          }
          lastSafety.current = st;
        }
        const mode = s.plan?.mode;
        if (mode === 'AEB' && lastMode.current !== 'AEB') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
        lastMode.current = mode;
        wasActive.current = !!st && ACTIVE_STATES.includes(st);
      },
      event: (e: CoreEvent) => addEvents([e]),
      route: (g: LatLon[]) => setRoute(g),
      thumb: (sensor: string, uri: string) => {
        thumbBuf.current = { ...thumbBuf.current, [sensor]: { uri, at: Date.now() } };
      },
      link: (state: LinkState, i: { rttMs: number | null; stale: boolean; error?: string }) => {
        setInfo({ state, ...i });
        if ((state === 'closed' || i.stale) && wasActive.current) {
          // the car keeps its own supervisor; the driver still needs to know at once
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        }
      },
    };
    const l: CoreLink = settings.source === 'demo' ? new DemoLink(listener) : new CoreClient(settings.coreUrl, listener);
    setLink(l);
    l.start();
    // thumbnails can arrive at 10+ Hz per camera: render them at most 4×/s
    const flush = setInterval(() => setThumbs((t) => (t === thumbBuf.current ? t : thumbBuf.current)), 250);
    return () => {
      clearInterval(flush);
      l.stop();
    };
  }, [ready, settings.source, settings.coreUrl, addEvents]);

  const refreshHazards = useCallback(async () => {
    if (!link) return;
    setHazards(await link.hazards());
  }, [link]);

  useEffect(() => {
    refreshHazards();
    const t = setInterval(refreshHazards, 30000);
    return () => clearInterval(t);
  }, [refreshHazards]);

  const updateSettings = useCallback(async (patch: Partial<Settings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    await saveSettings(next);
  }, [settings]);

  const active = !!status?.safety?.state && ACTIVE_STATES.includes(status.safety.state) && info.state === 'open';

  const engage = useCallback(async (on: boolean) => {
    if (!link) return { ok: false, reason: 'not connected' };
    const r = await link.engage(on);
    if (!r.ok) {
      toast('error', r.reason ?? (on ? 'engage refused' : 'disengage failed'));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } else Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    return r;
  }, [link, toast]);

  const setDestination = useCallback(async (p: LatLon) => {
    if (!link) return { ok: false, reason: 'not connected' };
    const r = await link.setDestination(p);
    if (r.ok) toast('ok', typeof r.lengthM === 'number' ? `Route planned · ${(r.lengthM / 1000).toFixed(1)} km` : 'Route planned');
    else toast('error', r.reason ?? 'no route');
    return r;
  }, [link, toast]);

  const reportHazard = useCallback(async (h: string, at?: LatLon | null) => {
    if (!link) return { ok: false, reason: 'not connected' };
    const r = await link.reportHazard(h, at);
    if (r.ok) {
      toast('ok', `Reported ${h.replace(/_/g, ' ')}`);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      refreshHazards();
    } else toast('error', r.reason ?? 'report failed');
    return r;
  }, [link, toast, refreshHazards]);

  const value = useMemo<Ctx>(() => ({
    ready, settings, updateSettings, link, info, status, statusAt, events, thumbs, route, hazards, speedHistory, active,
    engage, setDestination, reportHazard, refreshHazards, toast, toasts,
    clearEvents: () => setEvents([]),
  }), [ready, settings, updateSettings, link, info, status, statusAt, events, thumbs, route, hazards, speedHistory, active, engage, setDestination, reportHazard, refreshHazards, toast, toasts]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}
