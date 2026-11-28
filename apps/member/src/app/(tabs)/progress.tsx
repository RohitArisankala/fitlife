import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { Badge, BarChart, Button, Card, CountUp, EmptyState, FadeIn, Joined, ListItem, Loader, numberStyle, PressableScale, Row, Screen, Stat, Text, TopBar, colors, useApi } from '@gym/ui';
import { localDay } from '../../lib/day';
import { shortDate, WORDMARK } from '../../lib/format';
import { fmt } from '../../lib/tracking';

interface Progress {
  workouts: {
    total: number;
    minutes: number;
    streak: { current: number; best: number };
    weeklyGoal: number;
    weeks: Array<{ weekStart: string; activeDays: number; goal: number; met: boolean; current: boolean }>;
  };
  milestones: Array<{ code: string; title: string; detail: string; achieved: boolean; progress: number; target: number }>;
  nutrition: {
    week: Trend;
    month: Trend | null;
    monthLocked: boolean;
  };
}
interface Trend {
  days: number;
  loggedDays: number;
  avgCalories: number;
  avgProteinG: number;
  daysNearTarget: number;
  targetCalories: number;
  targetProteinG: number;
}

/** Progress (PRD §02/§04): workout history, consistency, milestones, nutrition trends and body measurements. */
export default function ProgressTab() {
  const day = localDay();
  const progress = useApi<Progress>(`/me/progress?day=${day}`);
  const logs = useApi<{ logs: any[] }>('/me/workout-logs');
  const [allMilestones, setAllMilestones] = useState(false);
  useFocusEffect(
    useCallback(() => {
      void progress.reload();
      void logs.reload();
    }, [progress.reload, logs.reload]),
  );
  if (!progress.data || !logs.data) return <Loader error={progress.error ?? logs.error} onRetry={() => { void progress.reload(); void logs.reload(); }} />;
  const p = progress.data;
  const list = logs.data.logs;

  // Minutes trained on each of the last 7 days, scaled to the busiest day.
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    const mins = list.filter((l) => new Date(l.completedAt).toDateString() === d.toDateString()).reduce((s, l) => s + Math.max((l.durationSec ?? 0) / 60, 1), 0);
    return { label: d.toLocaleDateString('en-IN', { weekday: 'short' }), mins, today: i === 6 };
  });
  const peak = Math.max(...week.map((d) => d.mins), 1);
  const finishedWeeks = p.workouts.weeks.filter((w) => !w.current);
  const metWeeks = finishedWeeks.filter((w) => w.met).length;
  const achieved = p.milestones.filter((m) => m.achieved);
  const next = p.milestones.filter((m) => !m.achieved).sort((a, b) => b.progress / b.target - a.progress / a.target);
  const shownMilestones = allMilestones ? [...achieved, ...next] : [...next.slice(0, 3), ...achieved.slice(-3)];

  return (
    <Screen safeTop tabBarSpace>
      <TopBar wordmark={WORDMARK} badge="Progress" />
      <Joined>
        <Card style={{ flexDirection: 'row' }}>
          <View style={{ flex: 1 }}>
            <Stat label="Day streak" caption={`Best ${p.workouts.streak.best}`}>
              <CountUp value={p.workouts.streak.current} style={numberStyle} />
            </Stat>
          </View>
          <View style={{ flex: 1 }}>
            <Stat label="Workouts" caption="All time">
              <CountUp value={p.workouts.total} style={numberStyle} />
            </Stat>
          </View>
          <View style={{ flex: 1 }}>
            <Stat label="Minutes" caption="All time">
              <CountUp value={p.workouts.minutes} style={numberStyle} />
            </Stat>
          </View>
        </Card>
        <Card>
          <Text style={{ fontWeight: '500' }}>Consistency</Text>
          <Text variant="caption">
            Days active each week against your {p.workouts.weeklyGoal}-day goal · met {metWeeks} of the last {finishedWeeks.length} weeks
          </Text>
          <View style={{ marginTop: 8 }}>
            <BarChart
              data={p.workouts.weeks.map((w) => ({
                label: w.current ? 'Now' : new Date(`${w.weekStart}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }).replace(' ', '\n'),
                value: w.activeDays / Math.max(w.goal, 1),
                highlight: w.met || w.current,
              }))}
              height={72}
            />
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
        <Row style={{ justifyContent: 'space-between' }}>
          <Text variant="label">Milestones</Text>
          <Text variant="caption">{achieved.length} of {p.milestones.length}</Text>
        </Row>
        <View style={{ gap: 8 }}>
          {shownMilestones.map((m, i) => (
            <FadeIn key={m.code} delay={i * 40} distance={6}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 16, backgroundColor: m.achieved ? colors.accent : colors.surface }}>
                <View style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: m.achieved ? colors.brick : colors.canvas, borderWidth: m.achieved ? 0 : 1, borderColor: colors.line }}>
                  <Text style={{ color: m.achieved ? colors.onBrick : colors.muted, fontWeight: '700' }}>{m.achieved ? '✓' : `${Math.round((m.progress / m.target) * 100)}`}</Text>
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontWeight: '600', color: m.achieved ? colors.accentInk : colors.ink }}>{m.title}</Text>
                  <Text variant="caption" style={m.achieved ? { color: colors.accentInk } : undefined}>
                    {m.achieved ? m.detail : `${fmt(m.progress)} / ${fmt(m.target)} · ${m.detail}`}
                  </Text>
                </View>
              </View>
            </FadeIn>
          ))}
        </View>
        <Button title={allMilestones ? 'Show fewer' : 'See all milestones'} variant="ghost" compact onPress={() => setAllMilestones(!allMilestones)} />
      </Card>

      <Card tone="light">
        <Text variant="label">Nutrition trends</Text>
        <TrendRow title="Last 7 days" t={p.nutrition.week} />
        {p.nutrition.month ? (
          <TrendRow title="Last 30 days" t={p.nutrition.month} />
        ) : (
          <PressableScale accessibilityRole="button" onPress={() => router.push('/plans')} style={{ paddingVertical: 8 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text muted>30-day trends</Text>
              <Badge label="Premium" tone="accent" />
            </Row>
          </PressableScale>
        )}
        <Text variant="caption">Averages count only days you logged, so skipped days never look like fasting.</Text>
        <Button title="Open food diary" variant="secondary" compact onPress={() => router.push('/nutrition')} />
      </Card>

      <PressableScale accessibilityRole="button" onPress={() => router.push('/body')} scaleTo={0.98}>
        <Card tone="accent">
          <Row style={{ justifyContent: 'space-between' }}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text variant="heading">Body & measurements</Text>
              <Text variant="caption" style={{ color: colors.accentInk }}>Weight, waist, body fat and BMI with context. Private to you.</Text>
            </View>
            <Text style={{ fontSize: 22 }}>›</Text>
          </Row>
        </Card>
      </PressableScale>

      <Card tone="light">
        <Text variant="label">History</Text>
        {list.length === 0 ? (
          <>
            <EmptyState title="No workouts yet" body="Your completed workouts will appear here." />
            <Button title="Find a workout" onPress={() => router.push('/(tabs)/explore')} />
          </>
        ) : (
          list.slice(0, 30).map((l, i, arr) => (
            <ListItem
              key={l.id}
              title={l.workout.title}
              last={i === arr.length - 1}
              subtitle={`${shortDate(l.completedAt)} · ${Math.round((l.durationSec ?? 0) / 60)} min${l.perceivedEffort ? ` · effort ${l.perceivedEffort}/10` : ''}`}
            />
          ))
        )}
      </Card>
    </Screen>
  );
}

function TrendRow({ title, t }: { title: string; t: Trend }) {
  if (t.loggedDays === 0)
    return (
      <View style={{ paddingVertical: 6 }}>
        <Text style={{ fontWeight: '500' }}>{title}</Text>
        <Text variant="caption">Nothing logged yet.</Text>
      </View>
    );
  return (
    <View style={{ paddingVertical: 6, gap: 6, borderBottomWidth: 1, borderBottomColor: colors.line }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Text style={{ fontWeight: '500' }}>{title}</Text>
        <Text variant="caption">{t.loggedDays} of {t.days} days logged</Text>
      </Row>
      <Row style={{ justifyContent: 'space-between' }}>
        <Mini label="Avg kcal" value={`${fmt(t.avgCalories)}`} sub={`target ${fmt(t.targetCalories)}`} />
        <Mini label="Avg protein" value={`${t.avgProteinG} g`} sub={`target ${t.targetProteinG} g`} />
        <Mini label="Near target" value={`${t.daysNearTarget}`} sub="days ±10%" />
      </Row>
    </View>
  );
}

function Mini({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <View style={{ alignItems: 'center', flex: 1 }}>
      <Text style={{ fontSize: 20 }}>{value}</Text>
      <Text variant="caption">{label}</Text>
      <Text variant="caption">{sub}</Text>
    </View>
  );
}
