import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { MOODS } from '@gym/shared';
import {
  api, Badge, Banner, Button, Card, Chip, CountUp, Joined, ListItem, Loader, numberStyle, Row, Screen, SegmentBar, Stat, Text, TopBar, useApi,
} from '@gym/ui';
import { TrackingCards } from '../../components/TrackingCards';
import { tierLabel, titleCase, WORDMARK } from '../../lib/format';

interface Today {
  displayName: string | null;
  weeklyGoal: number;
  entitlement: { tier: string; premium: boolean; sources: string[] };
  moodToday: { mood: string } | null;
  workoutsThisWeek: number;
  recommendation: {
    intensity: string;
    maxMinutes: number;
    reasons: string[];
    alternatives: string[];
    workouts: Array<{ slug: string; title: string; durationMin: number; category: string; access: string }>;
  };
  coaching: { status: string; trainerName: string | null } | null;
}

const MOOD_LABEL: Record<string, string> = {
  energetic: 'Energetic',
  tired: 'Tired',
  stressed: 'Stressed',
  'low-energy': 'Low energy',
  other: 'Something else',
};

export default function TodayScreen() {
  const { data, error, reload, setData } = useApi<Today>('/me/today');
  const [saving, setSaving] = useState(false);
  useFocusEffect(useCallback(() => void reload(), [reload]));

  async function checkIn(mood: string) {
    setSaving(true);
    try {
      const r = await api<{ recommendation: Today['recommendation'] }>('/me/mood', { body: { mood } });
      setData((d) => (d ? { ...d, moodToday: { mood }, recommendation: r.recommendation } : d));
    } finally {
      setSaving(false);
    }
  }

  if (!data) return <Loader error={error} onRetry={reload} />;
  const rec = data.recommendation;
  const pick = rec.workouts[0];
  const progress = Math.min(data.workoutsThisWeek / Math.max(data.weeklyGoal, 1), 1);
  const lockedPick = pick && pick.access === 'PREMIUM' && !data.entitlement.premium;

  return (
    <Screen safeTop tabBarSpace>
      <TopBar wordmark={WORDMARK} badge={tierLabel(data.entitlement)} />

      <Joined>
        <Card style={{ paddingVertical: 22 }}>
          <Text variant="title">{data.displayName ? `${data.displayName},` : 'Hello,'}</Text>
          <Text variant="title" muted style={{ marginTop: -8 }}>welcome back</Text>
        </Card>
        <Card>
          <Text style={{ fontWeight: '500' }}>Your week</Text>
          <Text variant="caption">
            {data.workoutsThisWeek} of {data.weeklyGoal} workouts. Rest days count too.
          </Text>
          <Row style={{ flexWrap: 'nowrap', gap: 14, marginTop: 4 }}>
            <CountUp value={Math.round(progress * 100)} format={(n) => `${Math.round(n)}%`} style={numberStyle} />
            <SegmentBar progress={progress} />
          </Row>
        </Card>
      </Joined>

      <TrackingCards />

      {pick && (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 10, gap: 12 }}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ fontWeight: '500' }}>Suggested today</Text>
            <Row gap={6}>
              <Badge label={`${pick.durationMin} min`} />
              <Badge label={`${rec.intensity} intensity`} />
              {lockedPick && <Badge label="Premium" tone="premium" />}
            </Row>
            <Text variant="heading">{pick.title}</Text>
          </View>
          <Button title={lockedPick ? 'View' : 'Start'} compact onPress={() => router.push(`/workout/${pick.slug}`)} />
        </View>
      )}

      <View style={{ flexDirection: 'row', gap: 4 }}>
        <Card style={{ flex: 1 }}>
          <Stat label="This week" caption="Workouts done">
            <CountUp value={data.workoutsThisWeek} style={numberStyle} />
          </Stat>
        </Card>
        <Card style={{ flex: 1 }}>
          <Stat label="Session cap" caption="Suggested length">
            <CountUp value={rec.maxMinutes} format={(n) => `${Math.round(n)} min`} style={numberStyle} />
          </Stat>
        </Card>
      </View>

      <Card>
        <Text style={{ fontWeight: '500' }}>How are you feeling?</Text>
        <Text variant="caption">Optional and private. It helps set the right intensity.</Text>
        <Row style={{ marginTop: 4 }}>
          {MOODS.map((m) => (
            <Chip key={m} label={MOOD_LABEL[m]} selected={data.moodToday?.mood === m} onPress={() => !saving && checkIn(m)} />
          ))}
        </Row>
        {rec.reasons.map((r) => (
          <Text key={r} variant="caption">· {r}</Text>
        ))}
      </Card>

      {rec.workouts.length > 1 && (
        <Card tone="light">
          <Text variant="label">More for today</Text>
          {rec.workouts.slice(1).map((w, i, arr) => (
            <ListItem
              key={w.slug}
              title={w.title}
              subtitle={`${w.durationMin} min · ${titleCase(w.category)}`}
              last={i === arr.length - 1}
              right={w.access === 'PREMIUM' && !data.entitlement.premium ? <Badge label="Premium" tone="premium" /> : undefined}
              onPress={() => router.push(`/workout/${w.slug}`)}
            />
          ))}
          <Text variant="caption">Or try: {rec.alternatives.join(' · ')}</Text>
        </Card>
      )}

      {data.coaching ? (
        <Card tone="accent">
          <Text variant="label">Your coaching</Text>
          <Text variant="heading">
            {data.coaching.status === 'ACCEPTED' ? `Training with ${data.coaching.trainerName}` : 'Matching you with a trainer'}
          </Text>
          {data.coaching.status !== 'ACCEPTED' && <Text>You'll be notified in the app.</Text>}
        </Card>
      ) : !data.entitlement.premium ? (
        <Card tone="accent">
          <Text variant="label">Premium</Text>
          <Text variant="heading">Unlock the full library</Text>
          <Text>Every workout, programme and meal plan for ₹199/month. Cancel anytime.</Text>
          <Button title="See plans" onPress={() => router.push('/plans')} />
        </Card>
      ) : null}

      <Banner text="Stop if you feel pain, dizziness or shortness of breath, and seek medical advice." />
    </Screen>
  );
}
