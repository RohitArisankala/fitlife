import { useEffect, useRef } from 'react';
import { Animated, View } from 'react-native';
import { colors, EASE, Text, useReducedMotion } from '@gym/ui';

/** Labelled macro progress bar (e.g. Protein 42 / 100 g) that fills smoothly. */
export function MacroBar({ label, value, target, unit = 'g', color = colors.accent }: { label: string; value: number; target: number; unit?: string; color?: string }) {
  const reduced = useReducedMotion();
  const t = useRef(new Animated.Value(0)).current;
  const p = target > 0 ? Math.min(value / target, 1) : 0;
  useEffect(() => {
    const a = Animated.timing(t, { toValue: p, duration: reduced ? 0 : 900, easing: EASE, useNativeDriver: false });
    a.start();
    return () => a.stop();
  }, [p, t, reduced]);
  const over = value > target && target > 0;
  return (
    <View style={{ gap: 6, flex: 1 }} accessibilityLabel={`${label}: ${Math.round(value)} of ${target} ${unit}`}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ fontWeight: '500', fontSize: 13 }}>{label}</Text>
        <Text variant="caption" style={over ? { color: colors.accent } : undefined}>
          {Math.round(value)}/{target}{unit}
        </Text>
      </View>
      <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.brickRaised, overflow: 'hidden' }}>
        <Animated.View style={{ height: 8, borderRadius: 4, backgroundColor: color, width: t.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }} />
      </View>
    </View>
  );
}
