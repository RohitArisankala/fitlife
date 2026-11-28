import { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '@gym/shared';
import { NATIVE, PressableScale, useReducedMotion } from './motion';

const { colors } = theme;

/**
 * Floating tab bar: a dark pill of text tabs with a lavender indicator that slides between them,
 * plus optional round buttons for routes listed in `circle` (route name → glyph).
 * Pass to expo-router: <Tabs tabBar={(p) => <FloatingTabBar {...p} circle={{ profile: '•••' }} />} />
 */
export function FloatingTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  circle = {},
}: {
  // Expo Router's tab bar props (SDK 58); typed structurally so this package needs no router dependency.
  state: { index: number; routes: ReadonlyArray<{ key: string; name: string }> };
  descriptors: Record<string, { options: { title?: string } }>;
  emitter: { emit: (event: any) => unknown };
  navigateToTab: (routeKey: string) => void;
  circle?: Record<string, string>;
}) {
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const pillRoutes = state.routes.filter((r) => !(r.name in circle));
  const circleRoutes = state.routes.filter((r) => r.name in circle);
  const activeKey = state.routes[state.index]?.key;
  const activePill = pillRoutes.findIndex((r) => r.key === activeKey);

  const [pillWidth, setPillWidth] = useState(0);
  const segment = pillRoutes.length ? (pillWidth - 8) / pillRoutes.length : 0;
  const x = useRef(new Animated.Value(0)).current;
  const visible = useRef(new Animated.Value(activePill >= 0 ? 1 : 0)).current;

  useEffect(() => {
    if (!segment) return;
    if (activePill >= 0) {
      if (reduced) x.setValue(activePill * segment);
      else Animated.spring(x, { toValue: activePill * segment, useNativeDriver: NATIVE, speed: 18, bounciness: 5 }).start();
    }
    Animated.timing(visible, { toValue: activePill >= 0 ? 1 : 0, duration: 180, useNativeDriver: NATIVE }).start();
  }, [activePill, segment, x, visible, reduced]);

  function go(route: { key: string; name: string }) {
    const focused = route.key === activeKey;
    const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true }) as { defaultPrevented?: boolean } | undefined;
    if (!focused && !event?.defaultPrevented) navigateToTab(route.key);
  }

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { paddingBottom: Math.max(insets.bottom, 12) }]}>
      <View style={styles.pill} onLayout={(e) => setPillWidth(e.nativeEvent.layout.width)}>
        {segment > 0 && (
          <Animated.View style={[styles.indicator, { width: segment, opacity: visible, transform: [{ translateX: x }] }]} />
        )}
        {pillRoutes.map((route) => {
          const focused = route.key === activeKey;
          const label = descriptors[route.key]?.options.title ?? route.name;
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={label}
              onPress={() => go(route)}
              style={styles.tab}
            >
              <Text style={[styles.tabText, { color: focused ? colors.accentInk : colors.onBrick }]} numberOfLines={1}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {circleRoutes.map((route) => {
        const focused = route.key === activeKey;
        return (
          <PressableScale
            key={route.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={descriptors[route.key]?.options.title ?? route.name}
            onPress={() => go(route)}
            scaleTo={0.9}
            style={[styles.circle, focused && { backgroundColor: colors.accent }]}
          >
            <Text style={{ color: focused ? colors.accentInk : colors.onBrick, fontSize: 15, fontWeight: '700' }}>{circle[route.name]}</Text>
          </PressableScale>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 10,
    // Solid backdrop so scrolling content never shows through the gaps around the bar.
    backgroundColor: colors.canvas,
  },
  pill: { flex: 1, flexDirection: 'row', height: 52, borderRadius: 26, backgroundColor: colors.brick, padding: 4 },
  indicator: { position: 'absolute', top: 4, bottom: 4, left: 4, borderRadius: 22, backgroundColor: colors.accent },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  tabText: { fontSize: 10, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase' },
  circle: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.brick, alignItems: 'center', justifyContent: 'center' },
});
