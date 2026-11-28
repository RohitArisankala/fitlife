import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text as RNText, View } from 'react-native';
import { api, Card, PressableScale, Row, Text, colors, numberStyle, uid, useApi } from '@gym/ui';
import { localDay } from '../lib/day';
import { fmt, type TodayTracking } from '../lib/tracking';
import { useStepSync } from '../lib/useStepSync';
import { MacroBar } from './MacroBar';
import { Ring } from './Ring';
import { WaterGlass } from './WaterGlass';

/** Today's calories, water and steps at a glance, each opening its full tracker. */
export function TrackingCards() {
  const day = localDay();
  const { data, reload, setData } = useApi<TodayTracking>(`/me/tracking/today?day=${day}`);
  const sync = useStepSync();
  const [pulse, setPulse] = useState(0);

  useFocusEffect(
    useCallback(() => {
      void sync.refresh().then(() => reload());
    }, [sync.refresh, reload]),
  );

  async function addGlass() {
    if (!data) return;
    setData({ ...data, water: { ...data.water, totalMl: data.water.totalMl + 250 } });
    setPulse((p) => p + 1);
    try {
      const w = await api<{ totalMl: number; goalMl: number }>('/me/water', { body: { day, amountMl: 250, clientId: uid() } });
      setData((d) => (d ? { ...d, water: { totalMl: w.totalMl, goalMl: w.goalMl } } : d));
    } catch {
      reload();
    }
  }

  if (!data) return null;
  const { totals, targets } = data.nutrition;
  const left = targets.calories - totals.calories;

  return (
    <View style={{ gap: 4 }}>
      <PressableScale accessibilityRole="button" accessibilityLabel="Open food diary" onPress={() => router.push('/nutrition')} scaleTo={0.985}>
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
          <Ring progress={totals.calories / Math.max(targets.calories, 1)} size={104} stroke={11}>
            <RNText style={[numberStyle, { fontSize: 22 }]}>{fmt(Math.abs(left))}</RNText>
            <Text variant="caption" style={{ fontSize: 11 }}>{left >= 0 ? 'kcal left' : 'kcal over'}</Text>
          </Ring>
          <View style={{ flex: 1, gap: 8 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: '500' }}>Calories</Text>
              <Text variant="caption">{fmt(totals.calories)} / {fmt(targets.calories)}</Text>
            </Row>
            <MacroBar label="Protein" value={totals.proteinG} target={targets.proteinG} />
            <MacroBar label="Carbs" value={totals.carbsG} target={targets.carbsG} color="#F2C879" />
            <MacroBar label="Fat" value={totals.fatG} target={targets.fatG} color="#F29C9C" />
          </View>
        </Card>
      </PressableScale>

      <View style={{ flexDirection: 'row', gap: 4 }}>
        <Card style={{ alignItems: 'center', gap: 10, flex: 1 }}>
            {/* The quick-add button sits outside the tappable area (nested buttons aren't allowed). */}
            <PressableScale accessibilityRole="button" accessibilityLabel="Open water tracker" onPress={() => router.push('/water')} scaleTo={0.97} style={{ alignItems: 'center', gap: 10, alignSelf: 'stretch' }}>
              <Row style={{ justifyContent: 'space-between', alignSelf: 'stretch' }}>
                <Text style={{ fontWeight: '500' }}>Water</Text>
                <Text variant="caption">{fmt(data.water.goalMl)} ml</Text>
              </Row>
              <WaterGlass progress={data.water.totalMl / Math.max(data.water.goalMl, 1)} width={72} height={96} pulseKey={pulse} />
              <RNText style={[numberStyle, { fontSize: 20 }]}>{fmt(data.water.totalMl)} ml</RNText>
            </PressableScale>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="Add a 250 millilitre glass"
              onPress={addGlass}
              scaleTo={0.9}
              style={{ backgroundColor: colors.accent, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 8 }}
            >
              <RNText style={{ color: colors.accentInk, fontWeight: '700', fontSize: 12, letterSpacing: 0.8 }}>+ 250 ML</RNText>
            </PressableScale>
        </Card>

        <PressableScale accessibilityRole="button" accessibilityLabel="Open steps" onPress={() => router.push('/steps')} scaleTo={0.97} style={{ flex: 1 }}>
          <Card style={{ alignItems: 'center', gap: 10, flex: 1 }}>
            <Row style={{ justifyContent: 'space-between', alignSelf: 'stretch' }}>
              <Text style={{ fontWeight: '500' }}>Steps</Text>
              <Text variant="caption">{fmt(data.steps.goal)}</Text>
            </Row>
            <Ring progress={data.steps.steps / Math.max(data.steps.goal, 1)} size={104} stroke={11} color="#9EE6B8">
              <RNText style={[numberStyle, { fontSize: 20 }]}>{fmt(data.steps.steps)}</RNText>
            </Ring>
            <Text variant="caption" style={{ textAlign: 'center' }}>
              {sync.status?.kind === 'needs-permission' ? 'Tap to connect' : data.steps.steps >= data.steps.goal ? 'Goal reached' : `${fmt(data.steps.goal - data.steps.steps)} to go`}
            </Text>
          </Card>
        </PressableScale>
      </View>
    </View>
  );
}
