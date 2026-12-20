import * as Haptics from 'expo-haptics';
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';
import { C, mono } from '../theme';

export function Card({ children, style, title, right }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; title?: string; right?: React.ReactNode }) {
  return (
    <View style={[s.card, style]}>
      {title ? (
        <View style={s.cardHead}>
          <Text style={s.label}>{title}</Text>
          {right}
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function Label({ children, style }: { children: React.ReactNode; style?: any }) {
  return <Text style={[s.label, style]}>{children}</Text>;
}

export function Stat({ label, value, unit, color, small }: { label: string; value: string; unit?: string; color?: string; small?: boolean }) {
  return (
    <View style={s.stat}>
      <Text style={s.statLabel} numberOfLines={1}>{label}</Text>
      <Text style={[s.statValue, small && { fontSize: 15 }, color ? { color } : null]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
        {unit ? <Text style={s.statUnit}> {unit}</Text> : null}
      </Text>
    </View>
  );
}

export function Row({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: 'row', gap: 10 }, style]}>{children}</View>;
}

export function KV({ k, v, color }: { k: string; v: string; color?: string }) {
  return (
    <View style={s.kv}>
      <Text style={s.kvK}>{k}</Text>
      <Text style={[s.kvV, color ? { color } : null]} numberOfLines={1}>{v}</Text>
    </View>
  );
}

export function Chip({ text, color = C.mute, filled, pulse }: { text: string; color?: string; filled?: boolean; pulse?: boolean }) {
  const a = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!pulse) return;
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(a, { toValue: 0.35, duration: 550, useNativeDriver: true }),
      Animated.timing(a, { toValue: 1, duration: 550, useNativeDriver: true }),
    ]));
    loop.start();
    return () => {
      loop.stop();
      a.setValue(1);
    };
  }, [pulse, a]);
  return (
    <View style={[s.chip, { borderColor: color + '66', backgroundColor: filled ? color + '22' : 'transparent' }]}>
      <Animated.View style={[s.dot, { backgroundColor: color, opacity: a }]} />
      <Text style={[s.chipText, { color }]}>{text}</Text>
    </View>
  );
}

export function Button({ title, onPress, kind = 'default', disabled, icon, style, compact }: { title: string; onPress?: () => void; kind?: 'default' | 'primary' | 'danger' | 'ghost'; disabled?: boolean; icon?: React.ReactNode; style?: StyleProp<ViewStyle>; compact?: boolean }) {
  const bg = kind === 'primary' ? C.accent : kind === 'danger' ? C.stop : kind === 'ghost' ? 'transparent' : C.ink4;
  const fg = kind === 'primary' ? C.ink : kind === 'danger' ? '#fff' : C.fg;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => {
        Haptics.selectionAsync();
        onPress?.();
      }}
      style={({ pressed }) => [s.btn, compact && s.btnCompact, { backgroundColor: bg, opacity: disabled ? 0.4 : pressed ? 0.75 : 1, borderColor: kind === 'ghost' ? C.line2 : 'transparent' }, style]}
    >
      {icon}
      <Text style={[s.btnText, { color: fg }, compact && { fontSize: 13 }]}>{title}</Text>
    </Pressable>
  );
}

/**
 * Press-and-hold confirmation. Engaging an autopilot should never be one
 * accidental tap in a moving car; disengaging always is (see EngageBar).
 */
export function HoldButton({ title, holdMs = 1000, onConfirm, disabled, color = C.go, sub }: { title: string; holdMs?: number; onConfirm: () => void; disabled?: boolean; color?: string; sub?: string }) {
  const p = useRef(new Animated.Value(0)).current;
  const anim = useRef<Animated.CompositeAnimation | null>(null);
  const [holding, setHolding] = useState(false);
  const start = () => {
    if (disabled) return;
    setHolding(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    anim.current = Animated.timing(p, { toValue: 1, duration: holdMs, easing: Easing.linear, useNativeDriver: false });
    anim.current.start(({ finished }) => {
      if (finished) {
        onConfirm();
        p.setValue(0);
        setHolding(false);
      }
    });
  };
  const cancel = () => {
    anim.current?.stop();
    Animated.timing(p, { toValue: 0, duration: 150, useNativeDriver: false }).start();
    setHolding(false);
  };
  return (
    <Pressable onPressIn={start} onPressOut={cancel} disabled={disabled} accessibilityRole="button" accessibilityHint={`Press and hold for ${holdMs / 1000} seconds`} style={[s.hold, { borderColor: color, opacity: disabled ? 0.35 : 1 }]}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: color + '33', width: p.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }]} />
      <Text style={[s.holdText, { color }]}>{holding ? 'Keep holding…' : title}</Text>
      {sub ? <Text style={s.holdSub}>{sub}</Text> : null}
    </Pressable>
  );
}

export function Sparkline({ values, height = 38, color = C.accent, max }: { values: number[]; height?: number; color?: string; max?: number }) {
  const n = 80;
  const v = values.slice(-n);
  const m = max ?? Math.max(1, ...v);
  return (
    <View style={{ height, flexDirection: 'row', alignItems: 'flex-end', gap: 1 }}>
      {Array.from({ length: n }, (_, i) => {
        const x = v[i - (n - v.length)];
        return <View key={i} style={{ flex: 1, height: x === undefined ? 1 : Math.max(1, (x / m) * height), backgroundColor: x === undefined ? C.line : color, opacity: x === undefined ? 1 : 0.35 + 0.65 * (i / n), borderRadius: 1 }} />;
      })}
    </View>
  );
}

export function Bar({ value, color = C.accent, height = 6 }: { value: number; color?: string; height?: number }) {
  return (
    <View style={{ height, backgroundColor: C.line, borderRadius: height, overflow: 'hidden' }}>
      <View style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, height, backgroundColor: color, borderRadius: height }} />
    </View>
  );
}

export function Field({ label, hint, ...props }: TextInputProps & { label: string; hint?: string }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput placeholderTextColor={C.mute} autoCapitalize="none" autoCorrect={false} style={s.input} {...props} />
      {hint ? <Text style={s.hint}>{hint}</Text> : null}
    </View>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <View style={s.seg}>
      {options.map((o) => (
        <Pressable key={o.value} onPress={() => { Haptics.selectionAsync(); onChange(o.value); }} style={[s.segItem, value === o.value && s.segOn]} accessibilityRole="button" accessibilityState={{ selected: value === o.value }}>
          <Text style={[s.segText, value === o.value && { color: C.ink }]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export const s = StyleSheet.create({
  card: { backgroundColor: C.ink2, borderColor: C.line, borderWidth: 1, borderRadius: 18, padding: 14, gap: 10 },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { color: C.mute, fontSize: 11, letterSpacing: 1.2, textTransform: 'uppercase', fontWeight: '600' },
  hint: { color: C.mute, fontSize: 12, lineHeight: 17 },
  stat: { flex: 1, gap: 2, minWidth: 0 },
  statLabel: { color: C.mute, fontSize: 10.5, letterSpacing: 1, textTransform: 'uppercase', fontWeight: '600' },
  statValue: { color: C.fg, fontSize: 20, fontWeight: '700', fontFamily: mono, fontVariant: ['tabular-nums'] },
  statUnit: { color: C.mute, fontSize: 12, fontWeight: '500' },
  kv: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 7, borderBottomColor: C.line, borderBottomWidth: StyleSheet.hairlineWidth, gap: 12 },
  kvK: { color: C.fg2, fontSize: 13.5 },
  kvV: { color: C.fg, fontSize: 13.5, fontFamily: mono, flexShrink: 1, textAlign: 'right' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, alignSelf: 'flex-start' },
  dot: { width: 7, height: 7, borderRadius: 4 },
  chipText: { fontSize: 11.5, fontWeight: '700', letterSpacing: 0.6 },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 14, paddingVertical: 13, paddingHorizontal: 16, borderWidth: 1 },
  btnCompact: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 11 },
  btnText: { fontSize: 15, fontWeight: '700' },
  hold: { borderWidth: 1.5, borderRadius: 18, height: 66, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  holdText: { fontSize: 17, fontWeight: '800', letterSpacing: 0.5 },
  holdSub: { color: C.mute, fontSize: 11.5, marginTop: 2 },
  input: { backgroundColor: C.ink3, borderColor: C.line2, borderWidth: 1, borderRadius: 12, color: C.fg, paddingHorizontal: 12, paddingVertical: 11, fontSize: 15 },
  seg: { flexDirection: 'row', backgroundColor: C.ink3, borderRadius: 12, padding: 3, borderWidth: 1, borderColor: C.line },
  segItem: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: 9 },
  segOn: { backgroundColor: C.accent },
  segText: { color: C.fg2, fontWeight: '700', fontSize: 13 },
});
