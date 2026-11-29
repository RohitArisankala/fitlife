import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { Badge, Banner, Button, Card, Joined, ListItem, Loader, Row, Screen, Text, TopBar, useApi } from '@gym/ui';
import { WORDMARK } from '../../lib/format';

/**
 * Coach tab (PRD §02/§05/§06): the AI coach, reviewed picks and human coaching status.
 * In-app chat with a trainer and video sessions arrive with Phase 4.
 */
export default function Coach() {
  const today = useApi<any>('/me/today');
  const convos = useApi<{ conversations: Array<{ id: string; title: string | null; updatedAt: string }> }>('/me/coach/conversations');
  const status = useApi<{ usage: { remaining: number; limit: number; premium: boolean } }>('/me/coach/status');
  const inbox = useApi<{ unread: number }>('/me/notifications');
  useFocusEffect(
    useCallback(() => {
      void today.reload();
      void convos.reload();
      void status.reload();
      void inbox.reload();
    }, [today.reload, convos.reload, status.reload, inbox.reload]),
  );
  if (!today.data) return <Loader error={today.error} onRetry={today.reload} />;
  const { entitlement, coaching, recommendation } = today.data;
  const picks: any[] = recommendation.workouts.slice(0, 2);
  const recent = convos.data?.conversations.slice(0, 4) ?? [];
  const usage = status.data?.usage;

  return (
    <Screen safeTop tabBarSpace>
      <TopBar wordmark={WORDMARK} badge="Coach" />
      <Joined>
        <Card style={{ paddingVertical: 22 }}>
          <Text variant="display">Guidance,{'\n'}when you want it.</Text>
        </Card>
        <Card>
          <Row style={{ justifyContent: 'space-between' }}>
            <Badge label="AI coach" tone="accent" />
            {usage && <Text variant="caption">{usage.remaining} of {usage.limit} messages left today</Text>}
          </Row>
          <Text style={{ fontWeight: '500' }}>Ask about workouts, form, swaps and meals</Text>
          <Text variant="caption">Answers are labelled as AI, use reviewed workouts and meals, and never replace medical advice.</Text>
          <Button title="Ask the coach" onPress={() => router.push('/coach')} />
        </Card>
      </Joined>

      {recent.length > 0 && (
        <Card tone="light">
          <Text variant="label">Recent conversations</Text>
          {recent.map((c, i) => (
            <ListItem key={c.id} title={c.title ?? 'Conversation'} subtitle={new Date(c.updatedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} last={i === recent.length - 1} onPress={() => router.push({ pathname: '/coach', params: { id: c.id } })} />
          ))}
        </Card>
      )}

      <Card tone="light">
        <Text variant="label">Reviewed picks for today</Text>
        {picks.map((w, i) => (
          <ListItem key={w.slug} title={w.title} subtitle={`${w.durationMin} min`} last={i === picks.length - 1} onPress={() => router.push(`/workout/${w.slug}`)} />
        ))}
      </Card>

      {coaching || entitlement.groupCoaching ? (
        <Card tone="accent">
          <Text variant="label">Human coaching</Text>
          {coaching?.status === 'ACCEPTED' ? (
            <>
              <Text variant="heading">{coaching.trainerName}</Text>
              <Text>Book sessions, join live video, see your plan and send weekly check-ins.</Text>
            </>
          ) : coaching ? (
            <>
              <Text variant="heading">Matching in progress</Text>
              <Text>We're pairing you with a trainer based on your preferences. You'll get a message in your inbox.</Text>
            </>
          ) : (
            <>
              <Text variant="heading">Your group</Text>
              <Text>Live sessions, announcements and your group plan.</Text>
            </>
          )}
          <Button title="Open my coaching" onPress={() => router.push('/coaching')} />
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
      <ListItem
        title={`Inbox${inbox.data?.unread ? ` · ${inbox.data.unread} new` : ''}`}
        subtitle="Session reminders, plan updates and replies"
        onPress={() => router.push('/inbox')}
      />
      <Banner text="All coaching happens inside the app. Trainers will never ask you to pay or meet outside it." />
    </Screen>
  );
}
