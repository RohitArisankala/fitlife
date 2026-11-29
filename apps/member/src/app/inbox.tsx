import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { View } from 'react-native';
import { api, Badge, Button, EmptyState, FadeIn, Loader, PressableScale, Screen, Text, colors, useApi } from '@gym/ui';

interface Inbox { unread: number; notifications: Array<{ id: string; kind: string; title: string; body: string; link: string | null; read: boolean; createdAt: string }> }

/** In-app inbox: reminders, schedule changes and replies (PRD §11). */
export default function InboxScreen() {
  const { data, error, reload } = useApi<Inbox>('/me/notifications');
  useFocusEffect(useCallback(() => void reload(), [reload]));
  if (!data) return <Loader error={error} onRetry={reload} />;

  async function open(n: Inbox['notifications'][number]) {
    if (!n.read) await api('/me/notifications/read', { body: { ids: [n.id] } }).catch(() => undefined);
    if (n.link?.startsWith('/session/')) router.push({ pathname: '/session/[id]', params: { id: n.link.split('/')[2] } });
    else if (n.link === '/coaching') router.push('/coaching');
    else if (n.link?.startsWith('/chat/')) router.push({ pathname: '/chat/[id]', params: { id: n.link.split('/')[2] } });
    else if (n.link === '/challenges' || n.link === '/badges' || n.link === '/safety') router.push(n.link);
    else if (n.link === '/community') router.push('/(tabs)/community');
    else void reload();
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Inbox' }} />
      {data.unread > 0 && <Button title="Mark all as read" variant="ghost" compact onPress={async () => { await api('/me/notifications/read', { body: {} }); void reload(); }} />}
      {data.notifications.length === 0 ? (
        <EmptyState title="Nothing here yet" body="Session reminders, plan updates and replies from your trainer appear here." />
      ) : (
        data.notifications.map((n, i) => (
          <FadeIn key={n.id} delay={Math.min(i, 10) * 30} distance={6}>
            <PressableScale accessibilityRole="button" onPress={() => open(n)} scaleTo={0.985}
              style={{ flexDirection: 'row', gap: 12, padding: 14, borderRadius: 18, borderWidth: 1, borderColor: n.read ? colors.line : colors.brick, backgroundColor: n.read ? colors.canvas : colors.surface }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, marginTop: 7, backgroundColor: n.read ? 'transparent' : colors.brick }} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontWeight: n.read ? '400' : '600' }}>{n.title}</Text>
                <Text variant="caption">{n.body}</Text>
                <Text variant="caption">{new Date(n.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</Text>
              </View>
              {n.kind === 'SESSION_REMINDER' && <Badge label="Soon" tone="accent" />}
            </PressableScale>
          </FadeIn>
        ))
      )}
    </Screen>
  );
}
