import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { Badge, Banner, Button, Card, Joined, ListItem, Loader, Screen, Text, TopBar, useApi } from '@gym/ui';
import { WORDMARK } from '../../lib/format';

/**
 * Coach tab (PRD §02/§05/§06). Phase 1 shows coaching status and reviewed recommendations.
 * The AI assistant, in-app chat and video sessions arrive in phases 2 and 4.
 */
export default function Coach() {
  const today = useApi<any>('/me/today');
  useFocusEffect(useCallback(() => void today.reload(), [today.reload]));
  if (!today.data) return <Loader error={today.error} onRetry={today.reload} />;
  const { entitlement, coaching, recommendation } = today.data;
  const picks: any[] = recommendation.workouts.slice(0, 2);

  return (
    <Screen safeTop tabBarSpace>
      <TopBar wordmark={WORDMARK} badge="Coach" />
      <Joined>
        <Card style={{ paddingVertical: 22 }}>
          <Text variant="display">Guidance,{'\n'}when you want it.</Text>
        </Card>
        <Card>
          <Badge label="Coming soon" tone="accent" />
          <Text style={{ fontWeight: '500' }}>AI fitness coach</Text>
          <Text variant="caption">
            Ask about exercises, swaps and meal ideas. Suggestions will always be labelled as AI and never replace medical advice.
          </Text>
        </Card>
      </Joined>

      <Card tone="light">
        <Text variant="label">Reviewed picks for today</Text>
        {picks.map((w, i) => (
          <ListItem key={w.slug} title={w.title} subtitle={`${w.durationMin} min`} last={i === picks.length - 1} onPress={() => router.push(`/workout/${w.slug}`)} />
        ))}
      </Card>

      {coaching ? (
        <Card tone="accent">
          <Text variant="label">Your trainer</Text>
          {coaching.status === 'ACCEPTED' ? (
            <>
              <Text variant="heading">{coaching.trainerName}</Text>
              <Text>Chat and in-app video sessions will appear here.</Text>
            </>
          ) : (
            <>
              <Text variant="heading">Matching in progress</Text>
              <Text>We're pairing you with a trainer based on your preferences. You'll get an in-app notification.</Text>
            </>
          )}
        </Card>
      ) : (
        <Card>
          <Text variant="label">Human coaching</Text>
          <Text variant="title">Train with a real coach</Text>
          <Text muted>
            Personal training (₹12,999) or a 10-person group cohort (₹15,000 for 90 days). Both include Premium, so you're never charged ₹199 on top.
          </Text>
          <Button title="See coaching plans" onPress={() => router.push('/plans')} />
        </Card>
      )}

      {!entitlement.premium && !coaching && (
        <Banner text="Premium (₹199/month) covers digital tools only. Human coaching is a separate package." />
      )}
      <Banner text="All coaching happens inside the app. Trainers will never ask you to pay or meet outside it." />
    </Screen>
  );
}
