import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { View } from 'react-native';
import { Badge, Card, EmptyState, FadeIn, Loader, PressableScale, Row, Screen, SegmentBar, Text, useApi } from '@gym/ui';

interface Challenge {
  id: string; title: string; description: string; startsAt: string; endsAt: string; joinBy: string; status: string;
  activeDaysRequired: number; rewardPremiumDays: number; participants: number; entry: null | { status: string; activeDays: number };
}
const d = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

/** 60-day challenges (PRD §09): consistency, not weight loss. */
export default function Challenges() {
  const { data, error, reload } = useApi<{ challenges: Challenge[] }>('/challenges');
  useFocusEffect(useCallback(() => void reload(), [reload]));
  if (!data) return <Loader error={error} onRetry={reload} />;
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Challenges' }} />
      {data.challenges.length === 0 && <EmptyState title="No challenges right now" body="New challenges are announced in your inbox." />}
      {data.challenges.map((c, i) => (
        <FadeIn key={c.id} delay={i * 50}>
          <PressableScale accessibilityRole="button" onPress={() => router.push({ pathname: '/challenges/[id]', params: { id: c.id } })} scaleTo={0.98}>
            <Card tone={c.entry?.status === 'ACTIVE' ? 'dark' : 'light'}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text variant="heading" style={{ flex: 1 }}>{c.title}</Text>
                {c.entry ? <Badge label={c.entry.status === 'ACTIVE' ? 'Joined' : c.entry.status.toLowerCase().replace('_', ' ')} tone="accent" /> : c.status === 'COMPLETED' ? <Badge label="Ended" /> : null}
              </Row>
              <Text variant="caption">{d(c.startsAt)} – {d(c.endsAt)} · {c.participants} taking part</Text>
              <Text>{c.description}</Text>
              {c.entry ? (
                <View style={{ gap: 4 }}>
                  <View style={{ flexDirection: 'row' }}>
                    <SegmentBar progress={c.entry.activeDays / c.activeDaysRequired} segments={20} height={10} />
                  </View>
                  <Text variant="caption">{c.entry.activeDays} of {c.activeDaysRequired} active days</Text>
                </View>
              ) : (
                <Text variant="caption">Finish with {c.activeDaysRequired} active days to earn a badge and {c.rewardPremiumDays} days of Premium. Join by {d(c.joinBy)}.</Text>
              )}
            </Card>
          </PressableScale>
        </FadeIn>
      ))}
    </Screen>
  );
}
