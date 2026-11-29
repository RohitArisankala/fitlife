import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { api, Badge, Banner, Button, Card, Chip, Input, Loader, Row, Screen, Text, colors, useApi } from '@gym/ui';

const KINDS: Array<[string, string]> = [
  ['SESSION_ISSUE', 'Problem with a session'],
  ['COMPLAINT', 'Complaint'],
  ['TRAINER_CHANGE', 'Ask for a different trainer'],
  ['OTHER', 'Something else'],
];

/** Complaints, session issues and trainer-change requests (PRD §06), handled by operations in the console. */
export default function Support() {
  const { sessionId } = useLocalSearchParams<{ sessionId?: string }>();
  const list = useApi<{ cases: Array<{ id: string; kind: string; subject: string; status: string; resolution: string | null; createdAt: string }> }>('/me/coaching/support');
  const [kind, setKind] = useState(sessionId ? 'SESSION_ISSUE' : 'COMPLAINT');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  async function send() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ message: string }>('/me/coaching/support', { body: { kind, subject: subject.trim(), body: body.trim(), ...(sessionId ? { sessionId } : {}) } });
      setMsg({ tone: 'success', text: r.message });
      setSubject('');
      setBody('');
      void list.reload();
    } catch (e) {
      setMsg({ tone: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Support' }} />
      <Card tone="light">
        <Text variant="label">What do you need help with?</Text>
        <Row>{KINDS.map(([k, label]) => <Chip key={k} label={label} selected={kind === k} onPress={() => setKind(k)} />)}</Row>
        <Input label="Subject" value={subject} onChangeText={setSubject} maxLength={120} placeholder="A short summary" />
        <Input label="Details" value={body} onChangeText={setBody} maxLength={2000} multiline style={{ minHeight: 110, textAlignVertical: 'top', paddingTop: 12 }} placeholder="What happened, and when?" />
        {msg && <Banner tone={msg.tone} text={msg.text} />}
        <Button title="Send" loading={busy} disabled={subject.trim().length < 3 || body.trim().length < 5} onPress={send} />
        <Text variant="caption">Never share bank details or pay a trainer outside the app. Report anyone who asks.</Text>
      </Card>
      {!list.data ? (
        <Loader error={list.error} onRetry={list.reload} />
      ) : (
        list.data.cases.length > 0 && (
          <Card tone="light">
            <Text variant="label">Your requests</Text>
            {list.data.cases.map((c) => (
              <View key={c.id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line, gap: 4 }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Text style={{ fontWeight: '500', flex: 1 }}>{c.subject}</Text>
                  <Badge label={c.status.replace('_', ' ').toLowerCase()} tone={c.status === 'RESOLVED' ? 'success' : 'neutral'} />
                </Row>
                {c.resolution ? <Text variant="caption">{c.resolution}</Text> : null}
              </View>
            ))}
          </Card>
        )
      )}
    </Screen>
  );
}
