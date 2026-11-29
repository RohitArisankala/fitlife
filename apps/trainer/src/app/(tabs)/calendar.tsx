import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { SESSION_STATUS_LABEL, type SessionStatus } from '@gym/shared';
import { Badge, Button, Card, EmptyState, FadeIn, Loader, PressableScale, Row, Screen, Text, TopBar, colors, useApi } from '@gym/ui';

interface CalSession { id: string; kind: 'PT' | 'GROUP'; startsAt: string; durationMin: number; status: SessionStatus; title: string }

const dayLabel = (d: Date) => {
  const today = new Date();
  const tomorrow = new Date(Date.now() + 86400000);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === tomorrow.toDateString()) return 'Tomorrow';
  return d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' });
};

/** Trainer calendar (PRD §08): upcoming personal and group sessions; rooms open 15 minutes before. */
export default function Calendar() {
  const app = useApi<any>('/trainer/application');
  const approved = app.data?.application.status === 'APPROVED';
  const cal = useApi<{ sessions: CalSession[] }>(approved ? '/trainer/calendar' : null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  useFocusEffect(useCallback(() => {
    void app.reload();
    void cal.reload();
  }, [app.reload, cal.reload]));

  if (!app.data) return <Loader error={app.error} onRetry={app.reload} />;
  if (!approved)
    return (
      <Screen safeTop tabBarSpace>
        <TopBar wordmark="FITLIFE COACH" badge="Calendar" />
        <EmptyState title="Your calendar opens after approval" body="Sessions with members appear here once you start coaching." />
      </Screen>
    );
  if (!cal.data) return <Loader error={cal.error} onRetry={cal.reload} />;

  const groups = new Map<string, CalSession[]>();
  for (const s of cal.data.sessions) {
    const k = new Date(s.startsAt).toDateString();
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }

  return (
    <Screen safeTop tabBarSpace>
      <TopBar wordmark="FITLIFE COACH" badge="Calendar" />
      <Button title="Weekly availability" variant="secondary" compact onPress={() => router.push('/availability')} />
      {cal.data.sessions.length === 0 && <EmptyState title="No sessions booked" body="Members book from your weekly availability. Group schedules are published by operations." />}
      {[...groups.entries()].map(([k, list]) => (
        <Card key={k} tone="light">
          <Text variant="label">{dayLabel(new Date(k))}</Text>
          {list.map((s, i) => {
            const start = new Date(s.startsAt).getTime();
            const open = ['SCHEDULED', 'LIVE'].includes(s.status) && now >= start - 15 * 60000 && now <= start + (s.durationMin + 30) * 60000;
            return (
              <FadeIn key={s.id} delay={i * 30} distance={4}>
                <PressableScale accessibilityRole="button" onPress={() => router.push({ pathname: '/session/[id]', params: { id: s.id } })} scaleTo={0.98}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }}>
                  <View style={{ width: 62 }}>
                    <Text style={{ fontWeight: '600' }}>{new Date(s.startsAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</Text>
                    <Text variant="caption">{s.durationMin} min</Text>
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ fontWeight: '500' }}>{s.title}</Text>
                    <Text variant="caption">{s.kind === 'PT' ? 'Personal' : 'Group'} · {SESSION_STATUS_LABEL[s.status]}</Text>
                  </View>
                  {open ? <Badge label="Room open" tone="success" /> : s.status === 'CANCELED' ? <Badge label="Cancelled" /> : null}
                </PressableScale>
              </FadeIn>
            );
          })}
        </Card>
      ))}
      <Row style={{ justifyContent: 'center' }}>
        <Text variant="caption">Showing yesterday to three weeks ahead.</Text>
      </Row>
    </Screen>
  );
}
