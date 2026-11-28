import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { View } from 'react-native';
import { BarChart, Button, Card, CountUp, EmptyState, Joined, ListItem, Loader, numberStyle, Screen, Stat, Text, TopBar, useApi } from '@gym/ui';
import { shortDate, WORDMARK } from '../../lib/format';

function streak(dates: string[]) {
  const days = new Set(dates.map((d) => new Date(d).toDateString()));
  let n = 0;
  const cur = new Date();
  if (!days.has(cur.toDateString())) cur.setDate(cur.getDate() - 1);
  while (days.has(cur.toDateString())) {
    n++;
    cur.setDate(cur.getDate() - 1);
  }
  return n;
}

export default function Progress() {
  const { data, error, reload } = useApi<{ logs: any[] }>('/me/workout-logs');
  useFocusEffect(useCallback(() => void reload(), [reload]));
  if (!data) return <Loader error={error} onRetry={reload} />;
  const logs = data.logs;
  const totalMin = Math.round(logs.reduce((s, l) => s + (l.durationSec ?? 0), 0) / 60);

  // Minutes trained on each of the last 7 days, scaled to the busiest day.
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    const mins = logs
      .filter((l) => new Date(l.completedAt).toDateString() === d.toDateString())
      .reduce((s, l) => s + Math.max((l.durationSec ?? 0) / 60, 1), 0);
    return { label: d.toLocaleDateString('en-IN', { weekday: 'short' }), mins, today: i === 6 };
  });
  const peak = Math.max(...week.map((d) => d.mins), 1);

  return (
    <Screen safeTop tabBarSpace>
      <TopBar wordmark={WORDMARK} badge="Progress" />
      <Joined>
        <Card style={{ flexDirection: 'row' }}>
          <View style={{ flex: 1 }}>
            <Stat label="Day streak" caption="Keep it going">
              <CountUp value={streak(logs.map((l) => l.completedAt))} style={numberStyle} />
            </Stat>
          </View>
          <View style={{ flex: 1 }}>
            <Stat label="Workouts" caption="All time">
              <CountUp value={logs.length} style={numberStyle} />
            </Stat>
          </View>
          <View style={{ flex: 1 }}>
            <Stat label="Minutes" caption="All time">
              <CountUp value={totalMin} style={numberStyle} />
            </Stat>
          </View>
        </Card>
        <Card>
          <Text style={{ fontWeight: '500' }}>Last 7 days</Text>
          <Text variant="caption">Minutes trained per day</Text>
          <View style={{ marginTop: 8 }}>
            <BarChart data={week.map((d) => ({ label: d.label, value: d.mins / peak, highlight: d.today || d.mins === peak }))} />
          </View>
        </Card>
      </Joined>

      <Card tone="light">
        <Text variant="label">History</Text>
        {logs.length === 0 ? (
          <>
            <EmptyState title="No workouts yet" body="Your completed workouts will appear here." />
            <Button title="Find a workout" onPress={() => router.push('/(tabs)/explore')} />
          </>
        ) : (
          logs.map((l, i) => (
            <ListItem
              key={l.id}
              title={l.workout.title}
              last={i === logs.length - 1}
              subtitle={`${shortDate(l.completedAt)} · ${Math.round((l.durationSec ?? 0) / 60)} min${l.perceivedEffort ? ` · effort ${l.perceivedEffort}/10` : ''}`}
            />
          ))
        )}
      </Card>
      <Text variant="caption" style={{ textAlign: 'center' }}>Body measurements, nutrition trends and milestones arrive in the next release.</Text>
    </Screen>
  );
}
