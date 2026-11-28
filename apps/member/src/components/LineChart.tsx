import { useEffect, useRef, useState } from 'react';
import { Animated, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { colors, EASE, NATIVE, Text, useReducedMotion, useSurface } from '@gym/ui';

/**
 * Smooth trend line for measurements. The path draws in from the left; the latest point is
 * highlighted. Values are plotted in time order with real spacing between dates.
 */
export function LineChart({ points, height = 140, unit }: { points: Array<{ at: string | Date; value: number }>; height?: number; unit: string }) {
  const [width, setWidth] = useState(0);
  const dark = useSurface() === 'dark';
  const reduced = useReducedMotion();
  const reveal = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const [shown, setShown] = useState(reduced ? 1 : 0);

  useEffect(() => {
    if (reduced) return;
    reveal.setValue(0);
    const id = reveal.addListener(({ value }) => setShown(value));
    Animated.timing(reveal, { toValue: 1, duration: 700, easing: EASE, useNativeDriver: false }).start();
    return () => reveal.removeListener(id);
  }, [points.length, reduced, reveal]);

  if (points.length === 0) return null;
  const ink = dark ? colors.onBrick : colors.ink;
  const soft = dark ? colors.lineOnBrick : colors.line;
  const ts = points.map((p) => new Date(p.at).getTime());
  const vs = points.map((p) => p.value);
  const tMin = Math.min(...ts);
  const tMax = Math.max(...ts);
  const pad = Math.max((Math.max(...vs) - Math.min(...vs)) * 0.2, 0.5);
  const vMin = Math.min(...vs) - pad;
  const vMax = Math.max(...vs) + pad;
  const inset = 8;
  const x = (t: number) => inset + (tMax === tMin ? (width - inset * 2) / 2 : ((t - tMin) / (tMax - tMin)) * (width - inset * 2));
  const y = (v: number) => inset + (1 - (v - vMin) / (vMax - vMin)) * (height - inset * 2);
  const xy = points.map((p, i) => [x(ts[i]), y(p.value)] as const);
  // Catmull-Rom style smoothing into cubic curves.
  let d = `M ${xy[0][0]} ${xy[0][1]}`;
  for (let i = 1; i < xy.length; i++) {
    const [x0, y0] = xy[i - 1];
    const [x1, y1] = xy[i];
    const cx = (x1 - x0) / 2.5;
    d += ` C ${x0 + cx} ${y0} ${x1 - cx} ${y1} ${x1} ${y1}`;
  }
  const last = xy[xy.length - 1];
  const fmt = (v: number) => `${+v.toFixed(1)} ${unit}`;

  return (
    <View onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)} style={{ gap: 4 }}>
      {width > 0 && (
        <View style={{ height, overflow: 'hidden' }}>
          <Svg width={width} height={height}>
            {[0.25, 0.5, 0.75].map((f) => (
              <Line key={f} x1={0} x2={width} y1={height * f} y2={height * f} stroke={soft} strokeWidth={1} strokeDasharray="3 5" />
            ))}
            <Path d={d} stroke={ink} strokeWidth={2.5} fill="none" strokeLinecap="round" strokeDasharray={`${width * 1.6} ${width * 1.6}`} strokeDashoffset={width * 1.6 * (1 - shown)} />
            {xy.length < 40 && xy.map(([px, py], i) => <Circle key={i} cx={px} cy={py} r={2.5} fill={ink} opacity={shown} />)}
            <Circle cx={last[0]} cy={last[1]} r={6} fill={colors.accent} stroke={ink} strokeWidth={2} opacity={shown} />
          </Svg>
        </View>
      )}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text variant="caption">{new Date(tMin).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</Text>
        <Text variant="caption">
          low {fmt(Math.min(...vs))} · high {fmt(Math.max(...vs))}
        </Text>
        <Text variant="caption">{new Date(tMax).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</Text>
      </View>
    </View>
  );
}
