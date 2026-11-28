import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Text as RNText, View } from 'react-native';
import { api, Banner, Button, Card, EASE, NATIVE, PressableScale, Row, Screen, Text, colors, numberStyle, uid, useApi, useReducedMotion } from '@gym/ui';
import { DaySwitcher } from '../components/DaySwitcher';
import { WaterGlass } from '../components/WaterGlass';
import { localDay } from '../lib/day';
import { fmt } from '../lib/tracking';

interface Water {
  day: string;
  totalMl: number;
  goalMl: number;
  entries: Array<{ id: string; amountMl: number; at: string }>;
}

const QUICK = [
  { ml: 150, label: 'Small glass', icon: '◔' },
  { ml: 250, label: 'Glass', icon: '◑' },
  { ml: 500, label: 'Bottle', icon: '◕' },
  { ml: 1000, label: 'Large bottle', icon: '●' },
];

/** Water tracker with an animated glass. Adding water bounces the glass and floats a "+250 ml" tag. */
export default function WaterScreen() {
  const [day, setDay] = useState(localDay());
  const { data, error, reload, setData } = useApi<Water>(`/me/water?day=${day}`);
  const [pulse, setPulse] = useState(0);
  const [toast, setToast] = useState<{ key: number; ml: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useFocusEffect(useCallback(() => void reload(), [reload]));

  async function add(ml: number) {
    if (!data || busy) return;
    // Optimistic: the glass fills immediately, then the server's total replaces it.
    setData({ ...data, totalMl: data.totalMl + ml });
    setPulse((p) => p + 1);
    setToast({ key: Date.now(), ml });
    setBusy(true);
    setMsg(null);
    try {
      setData(await api<Water>('/me/water', { body: { day, amountMl: ml, clientId: uid() } }));
    } catch (e) {
      setMsg((e as Error).message);
      reload();
    } finally {
      setBusy(false);
    }
  }

  async function undo(id: string) {
    try {
      setData(await api<Water>(`/me/water/${id}`, { method: 'DELETE' }));
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  const total = data?.totalMl ?? 0;
  const goal = data?.goalMl ?? 2500;
  const progress = total / Math.max(goal, 1);
  const reached = total >= goal;

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Water' }} />
      <DaySwitcher day={day} setDay={setDay} />

      <Card style={{ alignItems: 'center', paddingVertical: 26, gap: 14 }}>
        <View>
          <WaterGlass progress={progress} width={160} height={220} pulseKey={pulse}>
            <RNText style={[numberStyle, { color: progress > 0.45 ? '#FFFFFF' : colors.onBrick, fontSize: 30 }]}>{Math.round(progress * 100)}%</RNText>
          </WaterGlass>
          {toast && <FloatTag key={toast.key} ml={toast.ml} />}
        </View>
        <View style={{ alignItems: 'center' }}>
          <RNText style={[numberStyle, { fontSize: 28 }]}>
            {fmt(total)} <RNText style={{ fontSize: 16, color: colors.onBrickMuted }}>/ {fmt(goal)} ml</RNText>
          </RNText>
          <Text variant="caption">{reached ? 'Goal reached. Nicely done!' : `${fmt(goal - total)} ml to go`}</Text>
        </View>
        {reached && <Celebrate />}
      </Card>

      <Row style={{ flexWrap: 'nowrap', gap: 6 }}>
        {QUICK.map((q) => (
          <PressableScale
            key={q.ml}
            accessibilityRole="button"
            accessibilityLabel={`Add ${q.ml} millilitres (${q.label})`}
            onPress={() => add(q.ml)}
            scaleTo={0.92}
            style={{ flex: 1, alignItems: 'center', gap: 4, paddingVertical: 14, borderRadius: 18, borderWidth: 1, borderColor: colors.ink, backgroundColor: colors.canvas }}
          >
            <RNText style={{ fontSize: 22, color: '#5B8DEF' }}>{q.icon}</RNText>
            <Text style={{ fontWeight: '600' }}>+{q.ml >= 1000 ? `${q.ml / 1000} L` : `${q.ml}`}</Text>
            <Text variant="caption">{q.label}</Text>
          </PressableScale>
        ))}
      </Row>
      {msg && <Banner tone="error" text={msg} />}

      {data && data.entries.length > 0 && (
        <Card tone="light">
          <Text variant="label">Today's log</Text>
          {[...data.entries].reverse().map((e) => (
            <Row key={e.id} style={{ justifyContent: 'space-between', paddingVertical: 6 }}>
              <Text>
                {fmt(e.amountMl)} ml <Text variant="caption">· {new Date(e.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</Text>
              </Text>
              <Button title="Undo" variant="ghost" compact onPress={() => undo(e.id)} />
            </Row>
          ))}
        </Card>
      )}
      {error && !data && <Banner tone="error" text={error} />}
      <Button title="Change daily goal" variant="ghost" compact onPress={() => router.push('/targets')} />
    </Screen>
  );
}

/** "+250 ml" label that floats up and fades out. */
function FloatTag({ ml }: { ml: number }) {
  const reduced = useReducedMotion();
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(t, { toValue: 1, duration: reduced ? 600 : 1100, easing: EASE, useNativeDriver: NATIVE }).start();
  }, [t, reduced]);
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        alignSelf: 'center',
        top: 40,
        opacity: t.interpolate({ inputRange: [0, 0.2, 0.75, 1], outputRange: [0, 1, 1, 0] }),
        transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [0, reduced ? 0 : -70] }) }],
      }}
    >
      <View style={{ backgroundColor: colors.accent, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 }}>
        <RNText style={{ color: colors.accentInk, fontWeight: '700' }}>+{ml} ml</RNText>
      </View>
    </Animated.View>
  );
}

/** Small burst of drops when the goal is reached. */
function Celebrate() {
  const reduced = useReducedMotion();
  const drops = useRef([...Array(8)].map(() => new Animated.Value(0))).current;
  useEffect(() => {
    if (reduced) return;
    Animated.stagger(40, drops.map((d) => Animated.timing(d, { toValue: 1, duration: 900, easing: EASE, useNativeDriver: NATIVE }))).start();
  }, [drops, reduced]);
  if (reduced) return null;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 120, alignSelf: 'center' }}>
      {drops.map((d, i) => {
        const angle = (i / drops.length) * Math.PI * 2;
        return (
          <Animated.View
            key={i}
            style={{
              position: 'absolute',
              width: 10,
              height: 10,
              borderRadius: 5,
              backgroundColor: i % 2 ? '#5B8DEF' : colors.accent,
              opacity: d.interpolate({ inputRange: [0, 0.7, 1], outputRange: [1, 1, 0] }),
              transform: [
                { translateX: d.interpolate({ inputRange: [0, 1], outputRange: [0, Math.cos(angle) * 110] }) },
                { translateY: d.interpolate({ inputRange: [0, 1], outputRange: [0, Math.sin(angle) * 110] }) },
              ],
            }}
          />
        );
      })}
    </View>
  );
}
