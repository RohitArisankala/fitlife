import { useEffect, useRef, useState } from 'react';
import { Animated, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { colors, EASE, useReducedMotion } from '@gym/ui';

/**
 * Circular progress ring that sweeps to its value. Over 100% the ring stays full and a second,
 * brighter lap shows the overshoot.
 *
 * The sweep is driven by an Animated.Value listener feeding plain <Circle> props, rather than
 * Animated.createAnimatedComponent(Circle): on web, react-native-svg forwards unknown props to the
 * DOM, so the animated wrapper's `collapsable={false}` would end up on a real <circle> element.
 */
export function Ring({
  progress,
  size = 150,
  stroke = 14,
  color = colors.accent,
  track = colors.brickRaised,
  children,
}: {
  progress: number;
  size?: number;
  stroke?: number;
  color?: string;
  track?: string;
  children?: React.ReactNode;
}) {
  const reduced = useReducedMotion();
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, progress);
  const t = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState(0);

  useEffect(() => {
    const id = t.addListener(({ value }) => setShown(value));
    return () => t.removeListener(id);
  }, [t]);

  useEffect(() => {
    if (reduced) {
      t.setValue(p);
      return;
    }
    const a = Animated.timing(t, { toValue: p, duration: 1100, easing: EASE, useNativeDriver: false });
    a.start();
    return () => a.stop();
  }, [p, t, reduced]);

  const firstLap = Math.min(shown, 1);
  const overLap = Math.min(Math.max(shown - 1, 0), 1);

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={track} strokeWidth={stroke} fill="none" />
        {firstLap > 0.001 && (
          <Circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={stroke} fill="none" strokeLinecap="round" strokeDasharray={`${c} ${c}`} strokeDashoffset={c * (1 - firstLap)} />
        )}
        {overLap > 0.001 && (
          <Circle cx={size / 2} cy={size / 2} r={r} stroke="#FFFFFF" strokeOpacity={0.55} strokeWidth={stroke * 0.45} fill="none" strokeLinecap="round" strokeDasharray={`${c} ${c}`} strokeDashoffset={c * (1 - overLap)} />
        )}
      </Svg>
      {children}
    </View>
  );
}
