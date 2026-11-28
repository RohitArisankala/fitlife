import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text as RNText, View } from 'react-native';
import { api, BarChart, Banner, Button, Card, Input, Joined, Loader, numberStyle, Row, Screen, Text, useApi } from '@gym/ui';
import { Ring } from '../components/Ring';
import { localDay } from '../lib/day';
import { useStepSync } from '../lib/useStepSync';
import { fmt } from '../lib/tracking';

interface StepsWeek {
  goal: number;
  days: Array<{ day: string; steps: number; source: string | null }>;
}

/** Steps: today's total from Health Connect (Android) or Motion & Fitness (iPhone), a 7-day chart and manual entry. */
export default function StepsScreen() {
  const today = localDay();
  const { data, error, reload } = useApi<StepsWeek>(`/me/steps?endDay=${today}&days=7`);
  const sync = useStepSync();
  const [manual, setManual] = useState('');
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);

  useFocusEffect(
    useCallback(() => {
      void sync.refresh().then(() => reload());
    }, [sync.refresh, reload]),
  );

  async function saveManual() {
    const n = Math.round(Number(manual));
    if (!(n >= 0)) return;
    try {
      await api('/me/steps', { method: 'PUT', body: { day: today, steps: n, source: 'manual' } });
      setManual('');
      setMsg({ tone: 'success', text: 'Steps saved.' });
      reload();
    } catch (e) {
      setMsg({ tone: 'error', text: (e as Error).message });
    }
  }

  if (!data) return <Loader error={error} onRetry={reload} />;
  const todaySteps = data.days[data.days.length - 1]?.steps ?? 0;
  const peak = Math.max(data.goal, ...data.days.map((d) => d.steps), 1);
  const weekTotal = data.days.reduce((s, d) => s + d.steps, 0);
  const st = sync.status;

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Steps' }} />
      <Joined>
        <Card style={{ alignItems: 'center', paddingVertical: 22 }}>
          <Ring progress={todaySteps / Math.max(data.goal, 1)} size={180} color="#9EE6B8">
            <RNText style={[numberStyle, { fontSize: 34 }]}>{fmt(todaySteps)}</RNText>
            <Text variant="caption">of {fmt(data.goal)} steps</Text>
          </Ring>
          <Text variant="caption" style={{ marginTop: 6 }}>
            {todaySteps >= data.goal ? 'Goal reached. Great work!' : `${fmt(data.goal - todaySteps)} to go today`}
          </Text>
        </Card>
        <Card>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={{ fontWeight: '500' }}>Last 7 days</Text>
            <Text variant="caption">{fmt(weekTotal)} total · avg {fmt(weekTotal / 7)}</Text>
          </Row>
          <View style={{ marginTop: 8 }}>
            <BarChart
              data={data.days.map((d) => ({
                label: new Date(`${d.day}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short' }),
                value: d.steps / peak,
                highlight: d.day === today || d.steps >= data.goal,
              }))}
            />
          </View>
        </Card>
      </Joined>

      {st && st.kind === 'ready' && (
        <Banner tone="success" text={`Synced from ${sync.providerName}${sync.lastSynced ? ` at ${sync.lastSynced.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}` : ''}.`} />
      )}
      {st && st.kind === 'needs-permission' && (
        <Card tone="accent">
          <Text variant="heading">Count steps automatically</Text>
          <Text>{st.message}</Text>
          <Button title={`Connect ${sync.providerName}`} onPress={() => sync.connect().then(() => reload())} />
        </Card>
      )}
      {st && st.kind === 'unavailable' && (
        <Card tone="light">
          <Text>{st.message}</Text>
          {st.actionLabel && sync.openSettings && <Button title={st.actionLabel} variant="secondary" onPress={sync.openSettings} />}
        </Card>
      )}

      {st && st.kind !== 'ready' && (
        <Card tone="light">
          <Text variant="label">Enter today's steps</Text>
          {st.kind === 'unsupported' && <Text variant="caption">{st.message}</Text>}
          <Row style={{ flexWrap: 'nowrap', alignItems: 'flex-end' }}>
            <View style={{ flex: 1 }}>
              <Input label="Steps" keyboardType="number-pad" value={manual} onChangeText={setManual} placeholder={String(todaySteps || 5000)} />
            </View>
            <Button title="Save" compact disabled={!manual.trim()} onPress={saveManual} />
          </Row>
        </Card>
      )}
      {msg && <Banner tone={msg.tone} text={msg.text} />}
      <Button title="Change daily goal" variant="ghost" compact onPress={() => router.push('/targets')} />
      <Text variant="caption" style={{ textAlign: 'center' }}>
        Steps are read only, never shared, and you can turn access off at any time in your phone's settings.
      </Text>
    </Screen>
  );
}
