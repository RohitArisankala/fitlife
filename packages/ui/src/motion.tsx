import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text as RNText,
  View,
  type PressableProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { theme } from '@gym/shared';

const { colors, motion } = theme;

/** Transform/opacity animations run on the UI thread on device, so they stay smooth while JS is busy. */
export const NATIVE = Platform.OS !== 'web';
export const EASE = Easing.bezier(0.22, 1, 0.36, 1);

/** Respects the system "reduce motion" setting. */
export function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => alive && setReduced(v));
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return reduced;
}

/** Fades and lifts content into place. Use `delay` to stagger siblings. */
export function FadeIn({
  children,
  delay = 0,
  distance = 14,
  style,
}: {
  children: React.ReactNode;
  delay?: number;
  distance?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const reduced = useReducedMotion();
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) {
      t.setValue(1);
      return;
    }
    const anim = Animated.timing(t, { toValue: 1, duration: motion.slow, delay, easing: EASE, useNativeDriver: NATIVE });
    anim.start();
    return () => anim.stop();
  }, [t, delay, reduced]);
  return (
    <Animated.View
      style={[
        style,
        { opacity: t, transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [distance, 0] }) }] },
      ]}
    >
      {children}
    </Animated.View>
  );
}

/** Pressable that springs down slightly under the finger. */
export function PressableScale({
  children,
  style,
  scaleTo = 0.97,
  disabled,
  ...rest
}: Omit<PressableProps, 'style' | 'children'> & { children: React.ReactNode; style?: StyleProp<ViewStyle>; scaleTo?: number }) {
  const s = useRef(new Animated.Value(1)).current;
  const to = (v: number) => Animated.spring(s, { toValue: v, useNativeDriver: NATIVE, speed: 40, bounciness: 6 }).start();
  // Layout props that position the element in its parent must sit on the outer Pressable.
  const flat = StyleSheet.flatten(style) ?? {};
  const outer: ViewStyle = { flex: flat.flex, flexGrow: flat.flexGrow, flexShrink: flat.flexShrink, alignSelf: flat.alignSelf };
  return (
    <Pressable disabled={disabled} onPressIn={() => to(scaleTo)} onPressOut={() => to(1)} style={outer} {...rest}>
      <Animated.View style={[style, { transform: [{ scale: s }] }]}>{children}</Animated.View>
    </Pressable>
  );
}

/** Number that counts up to its value when it appears or changes. */
export function CountUp({
  value,
  format = (n) => String(Math.round(n)),
  duration = 900,
  style,
}: {
  value: number;
  format?: (n: number) => string;
  duration?: number;
  style?: StyleProp<TextStyle>;
}) {
  const reduced = useReducedMotion();
  const anim = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState(reduced ? value : 0);
  useEffect(() => {
    if (reduced) {
      setShown(value);
      return;
    }
    const id = anim.addListener(({ value: v }) => setShown(v));
    const a = Animated.timing(anim, { toValue: value, duration, easing: EASE, useNativeDriver: false });
    a.start();
    return () => {
      a.stop();
      anim.removeListener(id);
    };
  }, [anim, value, duration, reduced]);
  return (
    <RNText style={[{ fontVariant: ['tabular-nums'] }, style]} accessibilityLabel={format(value)}>
      {format(shown)}
    </RNText>
  );
}

/** Segmented progress bar: ticks light up one after another. Designed for dark cards. */
export function SegmentBar({ progress, segments = 20, height = 20 }: { progress: number; segments?: number; height?: number }) {
  const reduced = useReducedMotion();
  const filled = Math.round(Math.max(0, Math.min(1, progress)) * segments);
  const ticks = useRef(Array.from({ length: segments }, () => new Animated.Value(0))).current;
  useEffect(() => {
    const anims = ticks.map((t, i) =>
      Animated.timing(t, { toValue: i < filled ? 1 : 0, duration: reduced ? 0 : motion.base, easing: EASE, useNativeDriver: NATIVE }),
    );
    const run = Animated.stagger(reduced ? 0 : 28, anims);
    run.start();
    return () => run.stop();
  }, [filled, ticks, reduced]);
  return (
    <View
      style={{ flexDirection: 'row', gap: 2, height, flex: 1 }}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
    >
      {ticks.map((t, i) => (
        <View key={i} style={{ flex: 1, borderRadius: 2, backgroundColor: colors.brickRaised, overflow: 'hidden' }}>
          <Animated.View style={{ flex: 1, backgroundColor: colors.accent, opacity: t }} />
        </View>
      ))}
    </View>
  );
}

/** Small bar chart (e.g. a week of activity). Bars rise from the baseline. Designed for dark cards. */
export function BarChart({ data, height = 96 }: { data: Array<{ label: string; value: number; highlight?: boolean }>; height?: number }) {
  const reduced = useReducedMotion();
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) {
      t.setValue(1);
      return;
    }
    t.setValue(0);
    const a = Animated.timing(t, { toValue: 1, duration: 700, delay: 120, easing: EASE, useNativeDriver: NATIVE });
    a.start();
    return () => a.stop();
    // Re-run when the values change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, reduced, data.map((d) => d.value).join(',')]);
  return (
    <View style={{ flexDirection: 'row', gap: 6 }}>
      {data.map((d, i) => {
        const v = Math.max(0, Math.min(1, d.value));
        return (
          <View key={i} style={{ flex: 1, alignItems: 'center', gap: 6 }} accessibilityLabel={`${d.label}: ${Math.round(v * 100)} percent`}>
            <View style={{ height, alignSelf: 'stretch', borderRadius: 6, backgroundColor: colors.brickRaised, overflow: 'hidden' }}>
              <Animated.View
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: 0,
                  height: Math.max(v * height, v > 0 ? 8 : 0),
                  borderRadius: 6,
                  backgroundColor: d.highlight ? colors.accent : colors.onBrickMuted,
                  transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [height, 0] }) }],
                }}
              />
            </View>
            <RNText style={{ fontSize: 10, color: colors.onBrickMuted }}>{d.label}</RNText>
          </View>
        );
      })}
    </View>
  );
}
