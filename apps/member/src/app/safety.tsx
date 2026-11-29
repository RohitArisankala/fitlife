import { Stack, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { api, Badge, Banner, Button, Card, Input, Loader, Row, Screen, Text, colors, useApi } from '@gym/ui';

interface Safety {
  guidelines: string[];
  restrictions: Array<{ id: string; kind: string; reason: string; endsAt: string | null }>;
  decisions: Array<{ reportId: string; targetKind: string; action: string; reason: string | null; decidedAt: string }>;
  appeals: Array<{ id: string; status: string; body: string; decisionNote: string | null; createdAt: string }>;
}
const KIND: Record<string, string> = { NO_POSTING: 'No posting or comments', NO_CHAT: 'No messages', SUSPENDED_COMMUNITY: 'Community suspension' };

/** Guidelines, moderation decisions about you, appeals and blocked people (PRD §09). */
export default function SafetyScreen() {
  const s = useApi<Safety>('/safety');
  const blocks = useApi<{ blocks: Array<{ userId: string; name: string }> }>('/chat/blocks');
  const [appealFor, setAppealFor] = useState<{ reportId?: string; restrictionId?: string } | null>(null);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  useFocusEffect(useCallback(() => {
    void s.reload();
    void blocks.reload();
  }, [s.reload, blocks.reload]));
  if (!s.data) return <Loader error={s.error} onRetry={s.reload} />;

  async function appeal() {
    setMsg(null);
    try {
      const r = await api<{ message: string }>('/appeals', { body: { ...appealFor, body: text.trim() } });
      setMsg({ tone: 'success', text: r.message });
      setAppealFor(null);
      setText('');
      await s.reload();
    } catch (e) {
      setMsg({ tone: 'error', text: (e as Error).message });
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Safety' }} />
      {msg && <Banner tone={msg.tone} text={msg.text} />}
      {s.data.restrictions.map((r) => (
        <Card key={r.id} tone="danger">
          <Text variant="heading">{KIND[r.kind] ?? r.kind}</Text>
          <Text>{r.reason}</Text>
          <Text variant="caption">{r.endsAt ? `Until ${new Date(r.endsAt).toLocaleDateString('en-IN')}` : 'Until reviewed'}</Text>
          <Button title="Appeal" variant="secondary" compact onPress={() => setAppealFor({ restrictionId: r.id })} />
        </Card>
      ))}
      {s.data.decisions.length > 0 && (
        <Card tone="light">
          <Text variant="label">Moderation decisions about your content</Text>
          {s.data.decisions.map((d) => (
            <View key={d.reportId} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.line, gap: 4 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={{ fontWeight: '500' }}>{d.targetKind.toLowerCase()} · {d.action.toLowerCase()}</Text>
                <Text variant="caption">{new Date(d.decidedAt).toLocaleDateString('en-IN')}</Text>
              </Row>
              {d.reason ? <Text variant="caption">{d.reason}</Text> : null}
              <Button title="Appeal" variant="ghost" compact onPress={() => setAppealFor({ reportId: d.reportId })} />
            </View>
          ))}
        </Card>
      )}
      {appealFor && (
        <Card tone="accent">
          <Text variant="heading">Appeal</Text>
          <Text>Tell us why the decision should change. A moderator will review it and reply in your inbox.</Text>
          <Input label="Your appeal" value={text} onChangeText={setText} multiline maxLength={1500} style={{ minHeight: 90, textAlignVertical: 'top', paddingTop: 12 }} />
          <Button title="Send appeal" disabled={text.trim().length < 10} onPress={appeal} />
          <Button title="Cancel" variant="ghost" compact onPress={() => setAppealFor(null)} />
        </Card>
      )}
      {s.data.appeals.length > 0 && (
        <Card tone="light">
          <Text variant="label">Your appeals</Text>
          {s.data.appeals.map((a) => (
            <View key={a.id} style={{ paddingVertical: 6, gap: 4 }}>
              <Badge label={a.status === 'OPEN' ? 'In review' : a.status === 'OVERTURNED' ? 'Successful' : 'Decision stands'} tone={a.status === 'OVERTURNED' ? 'success' : 'neutral'} />
              {a.decisionNote ? <Text variant="caption">{a.decisionNote}</Text> : null}
            </View>
          ))}
        </Card>
      )}
      <Card tone="light">
        <Text variant="label">Blocked</Text>
        {(blocks.data?.blocks ?? []).length === 0 && <Text variant="caption">You haven't blocked anyone.</Text>}
        {blocks.data?.blocks.map((b) => (
          <Row key={b.userId} style={{ justifyContent: 'space-between' }}>
            <Text>{b.name}</Text>
            <Button title="Unblock" variant="ghost" compact onPress={async () => { await api(`/chat/blocks/${b.userId}`, { method: 'DELETE' }); void blocks.reload(); }} />
          </Row>
        ))}
      </Card>
      <Card tone="light">
        <Text variant="label">Community guidelines</Text>
        {s.data.guidelines.map((g) => <Text key={g} variant="caption">• {g}</Text>)}
      </Card>
    </Screen>
  );
}
