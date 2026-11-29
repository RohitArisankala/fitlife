import { Stack, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { api, Banner, Button, Card, EmptyState, FadeIn, Loader, Row, Screen, Text, colors, useApi } from '@gym/ui';

/** Badges earned from challenges; members choose whether to share them. */
export default function Badges() {
  const { data, error, reload } = useApi<{ badges: Array<{ code: string; title: string; earnedAt: string }> }>('/me/badges');
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  useFocusEffect(useCallback(() => void reload(), [reload]));
  if (!data) return <Loader error={error} onRetry={reload} />;

  async function share(code: string) {
    setMsg(null);
    try {
      await api('/community/share', { body: { kind: 'BADGE', code } });
      setMsg({ tone: 'success', text: 'Shared to the community.' });
    } catch (e) {
      setMsg({ tone: 'error', text: (e as Error).message });
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Badges' }} />
      {msg && <Banner tone={msg.tone} text={msg.text} />}
      {data.badges.length === 0 && <EmptyState title="No badges yet" body="Join a 60-day challenge to start earning them." />}
      {data.badges.map((b, i) => (
        <FadeIn key={b.code} delay={i * 40}>
          <Card tone="light">
            <Row style={{ flexWrap: 'nowrap' }}>
              <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontSize: 22 }}>🏅</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '600' }}>{b.title}</Text>
                <Text variant="caption">{new Date(b.earnedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</Text>
              </View>
              <Button title="Share" variant="secondary" compact onPress={() => share(b.code)} />
            </Row>
          </Card>
        </FadeIn>
      ))}
      <Text variant="caption" style={{ textAlign: 'center' }}>Nothing is shared unless you choose to.</Text>
    </Screen>
  );
}
