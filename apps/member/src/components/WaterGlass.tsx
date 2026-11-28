import { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { EASE, NATIVE, useReducedMotion } from '@gym/ui';

const WATER = '#5B8DEF';
const WATER_LIGHT = '#8FB3F5';
const GLASS = '#DCE6F7';

/**
 * Wave surface across `width` (four wavelengths, so sliding it by half its width loops seamlessly),
 * filled down to `height`. Crests alternate above and below the mid-line `amp`.
 */
function wavePath(width: number, height: number, amp: number) {
  const half = width / 8;
  let d = `M 0 ${amp}`;
  let up = true;
  for (let x = 0; x < width - 0.5; x += half) {
    d += ` Q ${x + half / 2} ${up ? -amp : amp * 3} ${x + half} ${amp}`;
    up = !up;
  }
  return `${d} L ${width} ${height} L 0 ${height} Z`;
}

/**
 * Animated glass of water: the level rises smoothly to `progress`, two waves drift at different
 * speeds, bubbles rise, and the glass gives a small bounce whenever water is added (`pulseKey`).
 */
export function WaterGlass({
  progress,
  width = 150,
  height = 200,
  pulseKey = 0,
  children,
}: {
  progress: number;
  width?: number;
  height?: number;
  pulseKey?: number;
  children?: React.ReactNode;
}) {
  const reduced = useReducedMotion();
  const level = useRef(new Animated.Value(0)).current;
  const waveA = useRef(new Animated.Value(0)).current;
  const waveB = useRef(new Animated.Value(0)).current;
  const bounce = useRef(new Animated.Value(1)).current;
  const bubbles = useRef([0, 1, 2, 3].map(() => new Animated.Value(0))).current;
  const p = Math.max(0, Math.min(1, progress));
  const amp = 7;
  const path = useMemo(() => wavePath(width * 2, height + amp * 2, amp), [width, height]);

  // Water level.
  useEffect(() => {
    const a = Animated.timing(level, { toValue: p, duration: reduced ? 0 : 900, easing: EASE, useNativeDriver: NATIVE });
    a.start();
    return () => a.stop();
  }, [p, level, reduced]);

  // Waves and bubbles loop forever (paused when reduce-motion is on).
  useEffect(() => {
    if (reduced) return;
    const loop = (v: Animated.Value, ms: number) =>
      Animated.loop(Animated.timing(v, { toValue: 1, duration: ms, easing: Easing.linear, useNativeDriver: NATIVE }));
    const loops = [
      loop(waveA, 2600),
      loop(waveB, 4100),
      ...bubbles.map((b, i) =>
        Animated.loop(
          Animated.sequence([
            Animated.delay(i * 700),
            Animated.timing(b, { toValue: 1, duration: 2400 + i * 300, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE }),
            Animated.timing(b, { toValue: 0, duration: 0, useNativeDriver: NATIVE }),
          ]),
        ),
      ),
    ];
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [reduced, waveA, waveB, bubbles]);

  // Bounce when water is added.
  useEffect(() => {
    if (!pulseKey || reduced) return;
    bounce.setValue(0.94);
    Animated.spring(bounce, { toValue: 1, useNativeDriver: NATIVE, speed: 14, bounciness: 14 }).start();
  }, [pulseKey, bounce, reduced]);

  // The water block is full-height and slides up; translateY keeps it on the native driver.
  const rise = level.interpolate({ inputRange: [0, 1], outputRange: [height + amp, -amp] });
  const driftA = waveA.interpolate({ inputRange: [0, 1], outputRange: [0, -width] });
  const driftB = waveB.interpolate({ inputRange: [0, 1], outputRange: [-width, 0] });

  return (
    <Animated.View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(p * 100) }}
      style={{ width, height, transform: [{ scale: bounce }] }}
    >
      <View
        style={{
          flex: 1,
          borderWidth: 4,
          borderColor: GLASS,
          borderTopWidth: 0,
          borderBottomLeftRadius: 34,
          borderBottomRightRadius: 34,
          borderTopLeftRadius: 6,
          borderTopRightRadius: 6,
          overflow: 'hidden',
          backgroundColor: 'rgba(220,230,247,0.25)',
        }}
      >
        <Animated.View style={{ position: 'absolute', left: 0, top: 0, width: width * 2, height: height + amp * 2, transform: [{ translateY: rise }, { translateX: driftB }], opacity: 0.55 }}>
          <Svg width={width * 2} height={height + amp * 2}>
            <Path d={path} fill={WATER_LIGHT} />
          </Svg>
        </Animated.View>
        <Animated.View style={{ position: 'absolute', left: 0, top: 4, width: width * 2, height: height + amp * 2, transform: [{ translateY: rise }, { translateX: driftA }] }}>
          <Svg width={width * 2} height={height + amp * 2}>
            <Path d={path} fill={WATER} />
          </Svg>
        </Animated.View>
        {p > 0.05 &&
          bubbles.map((b, i) => (
            <Animated.View
              key={i}
              style={{
                position: 'absolute',
                bottom: 8,
                left: width * (0.2 + i * 0.18),
                width: 6 + (i % 2) * 3,
                height: 6 + (i % 2) * 3,
                borderRadius: 6,
                backgroundColor: 'rgba(255,255,255,0.7)',
                opacity: b.interpolate({ inputRange: [0, 0.1, 0.8, 1], outputRange: [0, 0.9, 0.6, 0] }),
                transform: [{ translateY: b.interpolate({ inputRange: [0, 1], outputRange: [0, -Math.max(20, height * p * 0.85)] }) }],
              }}
            />
          ))}
        <View style={{ ...absoluteFill, alignItems: 'center', justifyContent: 'center' }}>{children}</View>
      </View>
    </Animated.View>
  );
}

const absoluteFill = { position: 'absolute' as const, left: 0, right: 0, top: 0, bottom: 0 };
